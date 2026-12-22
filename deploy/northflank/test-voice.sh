#!/bin/bash
# Run with bash inside the runtime image. Stop before the real preflight or DB.
set -euo pipefail
unset VOICE_PAID_HINDI VOICE_STT_LANGUAGE RETAIL_INTENT_LLM_ENABLED VOICE_PAID_TEXT
export CORS_ORIGINS=https://p01--smart-kirana--9phrmsmpt8r6.code.run
export VOICE_ENABLED=true VOICE_STT_PROVIDER=openrouter_groq OPENROUTER_API_KEY=fixture
node() {
  [[ "$1" == scripts/check-deployment.js ]]
  if [[ "$expected" == on ]]; then
    [[ "$VOICE_PAID_HINDI" == true && "$VOICE_STT_LANGUAGE" == hi ]]
    [[ "$VOICE_STT_PROVIDER" == openrouter_gemini ]]
    [[ "$RETAIL_INTENT_LLM_ENABLED" == true && "$VOICE_PAID_TEXT" == openai/gpt-oss-20b ]]
  else
    [[ "${VOICE_PAID_HINDI-false}" == false && -z "${VOICE_PAID_TEXT-}" ]]
    [[ "${VOICE_STT_PROVIDER-browser}" != openrouter_gemini ]]
  fi
  exit 0
}
(expected=on; source ./start.sh)
(expected=on; VOICE_STT_PROVIDER=openrouter_gemini; source ./start.sh)
(expected=off; VOICE_PAID_HINDI=false; source ./start.sh)
(expected=off; CORS_ORIGINS=https://another.test; source ./start.sh)
(expected=off; VOICE_ENABLED=false; source ./start.sh)
(expected=off; unset OPENROUTER_API_KEY; source ./start.sh)
(expected=off; VOICE_STT_PROVIDER=browser; source ./start.sh)
echo "All seven runtime checks passed"
