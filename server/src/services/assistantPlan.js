import { parseRetailCommand } from './retailCommand.parser.js';
import { AppError } from '../utils/AppError.js';

const safeInt = (value) => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
const cap = (env, maximum) => Math.min(safeInt(process.env[env]), maximum);

export function assistantAvailability(settings = {}) {
  const keyReady = Boolean(process.env.OPENROUTER_API_KEY);
  const serverEnabled = process.env.ASSISTANT_ENABLED === 'true';
  const freeModel = process.env.ASSISTANT_FREE_MODEL || '';
  const paidModel = process.env.ASSISTANT_PAID_MODEL || '';
  const enabled = serverEnabled && keyReady && Boolean(settings.enabled);
  return { enabled, freeReady: enabled && Boolean(freeModel) && cap('ASSISTANT_FREE_DAILY_REQUESTS', 20) > 0,
    paidReady: enabled && Boolean(settings.allowPaid && paidModel && settings.paidLifetimeMicroUsd > 0 &&
      settings.paidDailyMicroUsd > 0 && settings.paidMonthlyMicroUsd > 0 &&
      cap('ASSISTANT_GLOBAL_LIFETIME_MICRO_USD', 1000000) > 0 &&
      cap('ASSISTANT_GLOBAL_DAILY_MICRO_USD', 1000000) > 0 &&
      cap('ASSISTANT_GLOBAL_MONTHLY_MICRO_USD', 1000000) > 0),
    mode: !serverEnabled ? 'server_disabled' : !keyReady ? 'key_missing' : !settings.enabled ? 'store_disabled' :
      !freeModel && !paidModel ? 'model_missing' : 'available',
    manualAvailable: true, freeModel, paidModel,
    paidLifetimeMicroUsd: settings.paidLifetimeMicroUsd || 0,
    paidDailyMicroUsd: settings.paidDailyMicroUsd || 0,
    paidMonthlyMicroUsd: settings.paidMonthlyMicroUsd || 0 };
}

export function validateAssistantPlan(plan, original) {
  if (!plan || Object.keys(plan).join() !== 'actions' || !Array.isArray(plan.actions) ||
      plan.actions.length < 1 || plan.actions.length > 4) throw new AppError('AI response did not match the action schema.', 422);
  let cursor = 0;
  return plan.actions.map((action) => {
    if (!action || Object.keys(action).sort().join() !== 'command,evidence,intent' ||
        !['add', 'hold', 'resume', 'quote', 'lookup', 'clarify'].includes(action.intent) ||
        typeof action.evidence !== 'string' || !action.evidence || action.evidence.length > 300 ||
        typeof action.command !== 'string' || action.command.length > 300) throw new AppError('AI action is invalid.', 422);
    const at = original.indexOf(action.evidence, cursor);
    if (at < 0) throw new AppError('AI action lacks exact command evidence.', 422);
    cursor = at + action.evidence.length;
    const parsed = parseRetailCommand(action.command);
    if (parsed.intent !== action.intent) throw new AppError('AI action cannot be validated by the command engine.', 422);
    if (action.intent === 'add' && parsed.items.length > 12) throw new AppError('AI action is too large.', 422);
    return { evidence: action.evidence, command: action.command, intent: action.intent };
  });
}
