export const realtimeEnabled = () => process.env.VOICE_OPENROUTER_REALTIME_ENABLED === 'true' &&
  Boolean(process.env.OPENROUTER_API_KEY);
