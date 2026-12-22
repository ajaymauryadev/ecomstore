#!/bin/bash
set -euo pipefail

# Port 8080 belongs to Caddy; the API is reached through loopback only.
export PORT=5000
export TRUSTED_PROXY_CIDRS=127.0.0.1/32
# Paid Hindi was approved for this deployment only. Move its existing OpenRouter
# Groq speech setting to Gemini; keep the paid-Hindi opt-out and other services.
if [[ "${CORS_ORIGINS-}" == "https://p01--smart-kirana--9phrmsmpt8r6.code.run" &&
      "${VOICE_ENABLED-}" == true &&
      ( "${VOICE_STT_PROVIDER-}" == openrouter_groq || "${VOICE_STT_PROVIDER-}" == openrouter_gemini ) &&
      -n "${OPENROUTER_API_KEY-}" && "${VOICE_PAID_HINDI-true}" == true ]]; then
  export VOICE_STT_PROVIDER=openrouter_gemini
  export VOICE_PAID_HINDI=true
  export VOICE_STT_LANGUAGE="${VOICE_STT_LANGUAGE-hi}"
  export VOICE_FAST_BROWSER="${VOICE_FAST_BROWSER-true}"
  export VOICE_OPENROUTER_REALTIME_ENABLED="${VOICE_OPENROUTER_REALTIME_ENABLED-false}"
  export VOICE_PAID_TEXT="${VOICE_PAID_TEXT-openai/gpt-oss-20b}"
  export RETAIL_INTENT_LLM_ENABLED="${RETAIL_INTENT_LLM_ENABLED-true}"
  export RETAIL_INTENT_PROVIDER="${RETAIL_INTENT_PROVIDER-openrouter}"
  export RETAIL_INTENT_MODEL="${RETAIL_INTENT_MODEL-scaledown/toolcall-fast:free}"
fi
node scripts/check-deployment.js --ephemeral
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

node server.js &
api_pid=$!
caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
edge_pid=$!

shutdown() {
  trap - TERM INT
  kill -TERM "$api_pid" "$edge_pid" 2>/dev/null || true
  wait "$api_pid" 2>/dev/null || true
  wait "$edge_pid" 2>/dev/null || true
}
trap 'shutdown; exit 0' TERM INT

# Restart the entire container if either process exits, even with status zero.
set +e
wait -n "$api_pid" "$edge_pid"
status=$?
shutdown
if [ "$status" -eq 0 ]; then status=1; fi
exit "$status"
