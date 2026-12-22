import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import AssistantBudget from '../models/AssistantBudget.js';
import AssistantRequest from '../models/AssistantRequest.js';
import CounterBill from '../models/CounterBill.js';
import Product from '../models/Product.js';
import Store from '../models/Store.js';
import { AppError } from '../utils/AppError.js';
import { assistantAvailability, validateAssistantPlan } from './assistantPlan.js';

const API = 'https://openrouter.ai/api/v1';
const MAX_INPUT_TOKENS = 4096;
const MAX_OUTPUT_TOKENS = 512;
const validId = (value) => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const safeInt = (value, fallback = 0) => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;
const dateKeys = () => { const day = new Date().toISOString().slice(0, 10).replaceAll('-', ''); return { day, month: day.slice(0, 6) }; };
const cap = (env, maximum) => Math.min(safeInt(process.env[env]), maximum);

async function verifiedModel(modelId, paid) {
  const response = await fetch(`${API}/models`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new AppError('Model registry is unavailable. Use manual text.', 503);
  const models = (await response.json()).data;
  const model = Array.isArray(models) && models.find((entry) => entry.id === modelId);
  if (!model || !model.supported_parameters?.includes('structured_outputs'))
    throw new AppError('Configured model does not support structured output.', 503);
  const input = Number(model.pricing?.prompt);
  const output = Number(model.pricing?.completion);
  const request = Number(model.pricing?.request ?? 0);
  const reasoning = Number(model.pricing?.internal_reasoning ?? 0);
  if (![input, output, request, reasoning].every((value) => Number.isFinite(value) && value >= 0))
    throw new AppError('Model price cannot be verified.', 503);
  if (!paid && (input !== 0 || output !== 0 || request !== 0 || reasoning !== 0))
    throw new AppError('Free model is no longer free. Use manual text.', 503);
  if (paid && (input > Number(process.env.ASSISTANT_MAX_INPUT_USD_PER_TOKEN || 0) ||
      output > Number(process.env.ASSISTANT_MAX_OUTPUT_USD_PER_TOKEN || 0)))
    throw new AppError('Model price exceeds server limit.', 503);
  return { input, output, request, reasoning };
}

const planSchema = { type: 'object', additionalProperties: false, required: ['actions'], properties: {
  actions: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', additionalProperties: false,
    required: ['evidence', 'command', 'intent'], properties: {
      evidence: { type: 'string', maxLength: 300 }, command: { type: 'string', maxLength: 300 },
      intent: { type: 'string', enum: ['add', 'hold', 'resume', 'quote', 'lookup', 'clarify'] },
    } } },
} };

async function compactContext(req, text) {
  const tokens = [...new Set(text.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,30}/gu) || [])].slice(0, 8);
  const products = tokens.length ? await Product.find({ tenantId: req.tenantId, isActive: true,
    $or: tokens.map((token) => ({ $or: [{ name: { $regex: token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
      { aliases: { $regex: token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }] })) })
    .select('name aliases variants._id variants.name variants.sku variants.isActive').limit(6).lean() : [];
  const bills = await CounterBill.find({ tenantId: req.tenantId, actorId: req.user._id, status: { $in: ['open', 'held'] } })
    .select('_id version status lines.variantId').sort({ updatedAt: -1 }).limit(10).lean();
  return { candidates: products.map((product) => ({ productId: String(product._id), name: product.name,
    aliases: (product.aliases || []).slice(0, 3), variants: (product.variants || []).filter((variant) => variant.isActive)
      .slice(0, 4).map((variant) => ({ variantId: String(variant._id), name: variant.name, sku: variant.sku })) })),
  bills: bills.map((bill) => ({ billId: String(bill._id), version: bill.version, status: bill.status,
    variantIds: bill.lines.slice(0, 20).map((line) => String(line.variantId)) })) };
}

async function reserve(req, mode, model, amount, settings) {
  if (mode === 'free' && cap('ASSISTANT_FREE_DAILY_REQUESTS', 20) === 0)
    throw new AppError('Assistant free quota is disabled. Use manual text.', 429);
  const { day, month } = dateKeys();
  const period = mode === 'free' ? 'openrouter-free' : 'openrouter-paid';
  const filter = { _id: `${req.tenantId}:${period}` };
  await AssistantBudget.updateOne(filter, { $setOnInsert: { ...filter, tenantId: req.tenantId, period,
    reservedMicroUsd: 0, billedMicroUsd: 0, requests: 0 } }, { upsert: true });
  if (mode === 'free') {
    const budget = await AssistantBudget.findOneAndUpdate({ ...filter, unresolvedCost: { $ne: true },
      [`freeDays.${day}`]: { $not: { $gte: cap('ASSISTANT_FREE_DAILY_REQUESTS', 20) } } },
    { $inc: { [`freeDays.${day}`]: 1, requests: 1 } }, { new: true });
    if (!budget) throw new AppError('Assistant free quota exhausted. Use manual text.', 429);
    return { period, day, month, model };
  }
  const globalPeriod = 'openrouter-paid-global';
  const globalFilter = { _id: globalPeriod };
  await AssistantBudget.updateOne(globalFilter, { $setOnInsert: { ...globalFilter,
    tenantId: new mongoose.Types.ObjectId('000000000000000000000000'), period: globalPeriod,
    reservedMicroUsd: 0, billedMicroUsd: 0, requests: 0 } }, { upsert: true });
  const storeLimits = {
    unresolvedCost: { $ne: true },
    reservedMicroUsd: { $lte: settings.paidLifetimeMicroUsd - amount },
    [`days.${day}`]: { $not: { $gt: settings.paidDailyMicroUsd - amount } },
    [`months.${month}`]: { $not: { $gt: settings.paidMonthlyMicroUsd - amount } },
  };
  const globalLimits = { unresolvedCost: { $ne: true },
    reservedMicroUsd: { $lte: cap('ASSISTANT_GLOBAL_LIFETIME_MICRO_USD', 1000000) - amount },
    [`days.${day}`]: { $not: { $gt: cap('ASSISTANT_GLOBAL_DAILY_MICRO_USD', 1000000) - amount } },
    [`months.${month}`]: { $not: { $gt: cap('ASSISTANT_GLOBAL_MONTHLY_MICRO_USD', 1000000) - amount } } };
  const inc = { reservedMicroUsd: amount, [`days.${day}`]: amount, [`months.${month}`]: amount, requests: 1 };
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const store = await AssistantBudget.findOneAndUpdate({ ...filter, ...storeLimits }, { $inc: inc }, { session, new: true });
      if (!store) throw new AppError('Store assistant budget exhausted. Use manual text.', 429);
      const global = await AssistantBudget.findOneAndUpdate({ ...globalFilter, ...globalLimits }, { $inc: inc }, { session, new: true });
      if (!global) throw new AppError('Assistant global budget exhausted. Use manual text.', 429);
    });
  } finally { await session.endSession(); }
  return { period, globalPeriod, day, month, model };
}

export async function assistantStatus(req) {
  const store = await Store.findById(req.tenantId).select('assistantSettings').lean();
  const budgets = await AssistantBudget.find({ tenantId: req.tenantId }).select('-_id period reservedMicroUsd billedMicroUsd requests promptTokens completionTokens reasoningTokens unresolvedCost').lean();
  const unknownRequests = await AssistantRequest.countDocuments({ tenantId: req.tenantId, state: { $in: ['unknown', 'reserved'] } });
  return { settings: store?.assistantSettings || {}, availability: assistantAvailability(store?.assistantSettings), usage: budgets, unknownRequests };
}

export async function planAssistantCommand(req) {
  const { text, requestId, mode = 'free' } = req.body;
  if (typeof text !== 'string' || !text.trim() || text.length > 500 || !validId(requestId) || !['free', 'paid'].includes(mode))
    throw new AppError('Invalid assistant request.', 400);
  const store = await Store.findById(req.tenantId).select('assistantSettings').lean();
  const settings = store?.assistantSettings || {};
  const availability = assistantAvailability(settings);
  if (mode === 'free' && !availability.freeReady || mode === 'paid' && !availability.paidReady)
    throw new AppError('Assistant is disabled for this mode. Use manual text.', 503);
  const model = mode === 'free' ? availability.freeModel : availability.paidModel;
  const existing = await AssistantRequest.findOne({ tenantId: req.tenantId, actorId: req.user._id, requestId });
  if (existing) throw new AppError('Assistant request was already submitted. Review the bill before retrying.', 409);
  const pricing = await verifiedModel(model, mode === 'paid');
  const amount = mode === 'free' ? 0 : Math.ceil((pricing.request + MAX_INPUT_TOKENS * pricing.input +
    MAX_OUTPUT_TOKENS * (pricing.output + pricing.reasoning)) * 1e6);
  if (mode === 'paid' && (amount <= 0 || amount > cap('ASSISTANT_MAX_RESERVE_MICRO_USD', 1000000)))
    throw new AppError('Model worst-case request exceeds the approved cap.', 503);
  const context = await compactContext(req, text);
  const payload = JSON.stringify({ model, temperature: 0, max_tokens: MAX_OUTPUT_TOKENS, usage: { include: true },
    provider: { allow_fallbacks: false, require_parameters: true },
    response_format: { type: 'json_schema', json_schema: { name: 'retail_actions', strict: true, schema: planSchema } },
    messages: [{ role: 'system', content: 'Return only proposed commands for operator review. Each evidence field must be an exact contiguous substring of the user text, in order. Use 1-4 actions. Never assert payment, invent products, prices or IDs. If unclear use clarify. Commands must be accepted by the deterministic retail command grammar. No direct execution.' },
      { role: 'user', content: JSON.stringify({ text, context }) }] });
  if (Buffer.byteLength(payload, 'utf8') > MAX_INPUT_TOKENS)
    throw new AppError('Assistant context is too large. Use a shorter command or manual search.', 413);
  const requestKey = createHash('sha256').update(`${req.tenantId}:${req.user._id}:${requestId}`).digest('hex');
  let usage;
  try { usage = await AssistantRequest.create({ _id: requestKey, tenantId: req.tenantId, actorId: req.user._id, requestId,
    provider: 'openrouter', model, reservedMicroUsd: amount });
  } catch (error) {
    if (error.code === 11000) throw new AppError('Assistant request was already submitted. Review the bill before retrying.', 409);
    throw error;
  }
  let reservation;
  try { reservation = await reserve(req, mode, model, amount, settings); }
  catch (error) { await usage.updateOne({ state: 'released' }); throw error; }
  const start = Date.now();
  try {
    const response = await fetch(`${API}/chat/completions`, { method: 'POST', signal: AbortSignal.timeout(12000), headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json',
      'X-Title': 'Smart Kirana Assistant',
    }, body: payload });
    if (!response.ok) throw new AppError(response.status === 429 ? 'Assistant rate limit reached. Use manual text.' : 'Assistant provider unavailable. Use manual text.', response.status === 429 ? 429 : 503);
    const result = await response.json();
    const raw = result.choices?.[0]?.message?.content;
    const reportedCost = result.usage?.cost == null ? NaN : Number(result.usage.cost);
    const billed = Number.isFinite(reportedCost) && reportedCost >= 0 ? Math.ceil(reportedCost * 1e6) : null;
    const tokens = { promptTokens: safeInt(result.usage?.prompt_tokens), completionTokens: safeInt(result.usage?.completion_tokens),
      reasoningTokens: safeInt(result.usage?.completion_tokens_details?.reasoning_tokens) };
    await AssistantBudget.updateMany({ _id: { $in: [`${req.tenantId}:${reservation.period}`, reservation.globalPeriod].filter(Boolean) } }, {
      $inc: { billedMicroUsd: billed ?? 0, ...tokens,
        ...(mode === 'paid' && billed !== null && { reservedMicroUsd: billed - amount,
          [`days.${reservation.day}`]: billed - amount, [`months.${reservation.month}`]: billed - amount }) },
      ...(billed === null || mode === 'free' && billed > 0 ? { $set: { unresolvedCost: true } } : {}),
    });
    usage.state = billed === null ? 'unknown' : 'billed';
    await usage.updateOne({ state: usage.state, billedMicroUsd: billed,
      ...tokens, latencyMs: Date.now() - start });
    if (billed !== null && billed > amount) throw new AppError('Provider cost exceeded reserved estimate. Assistant needs review.', 503);
    const actions = validateAssistantPlan(JSON.parse(raw), text);
    return { status: 'review', actions, model, mode, usage: { ...tokens, billedMicroUsd: billed, reservedMicroUsd: amount },
      message: 'Review each proposed command. Applying it uses the regular text command and current bill checks.' };
  } catch (error) {
    if (usage.state === 'reserved') {
      await usage.updateOne({ state: 'unknown', latencyMs: Date.now() - start });
      await AssistantBudget.updateMany({ _id: { $in: [`${req.tenantId}:${reservation.period}`, reservation.globalPeriod].filter(Boolean) } },
        { $set: { unresolvedCost: true } });
    }
    if (error instanceof AppError) throw error;
    throw new AppError('Assistant response failed validation or timed out. Bill was not changed.', 503);
  }
}
