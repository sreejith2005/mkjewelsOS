#!/usr/bin/env bash
# Sets up, updates and checks the Store Intelligence server. On the server:  sudo bash setup.sh
# Run it again after changing .env or getting newer code: it asks only what is missing (sudo bash setup.sh ask = everything again,
# sudo bash setup.sh live = only the choice of the live text).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
cd "$(dirname "$0")"
umask 077
touch .env
again=${1:-}
backup=/jewelos/recorder/env # AWS Parameter Store, encrypted: a new server gets its settings back from here.

value() { sed -n "s/^$1=//p" .env | tail -1; }
put() { # name value: replaces the line or adds it
  local rest; rest=$(grep -v "^$1=" .env || true)
  printf '%s\n%s=%s\n' "$rest" "$1" "$2" | sed '/^$/d' > .env.new && mv .env.new .env
}
known_to_sarvam() { # key: asks for a job that does not exist, which costs nothing. No connection is no verdict, and neither is a 403 of
  # another kind: Sarvam also gives it to a key that it knows but does not let use a service.
  local reply; reply=$(printf 'api-subscription-key: %s' "$1" | curl -s -m 15 -w ' %{http_code}' -H @- \
    https://api.sarvam.ai/speech-to-text/job/v1/00000000-0000-4000-8000-000000000000/status || true)
  case $reply in *invalid_api_key*|*' 401') return 1 ;; esac
}
known_to_soniox() { # key: a list of models costs nothing. A key works in one region only, so the answer also says where the audio would go.
  local region reply
  for region in in. ''; do
    reply=$(printf 'Authorization: Bearer %s' "$1" | curl -s -m 15 -o /dev/null -w '%{http_code}' -H @- "https://api.${region}soniox.com/v1/models" || true)
    case $reply in 200) put RECORDER_SONIOX_HOST "stt-rt.${region}soniox.com"; return ;; 401|403) ;; *) return ;; esac # No connection is no verdict.
  done
  return 1
}
valid() { # name answer: catches an answer that belongs to another question
  case $1 in
    RECORDER_DOMAIN) hint="Only the name, for example rec.yourdomain.com"
      [[ $2 =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ ]] ;;
    RECORDER_ORIGINS) hint="The addresses people open JewelOS with, each with https:// and separated by commas. Not the address of this server"
      [[ $2 =~ ^https://[a-z0-9.-]+(:[0-9]+)?(,https://[a-z0-9.-]+(:[0-9]+)?)*$ && ",$2," != *"//$(value RECORDER_DOMAIN),"* ]] ;;
    RECORDER_EDGE_URL) hint="A full address that starts with https://"
      [[ $2 =~ ^https://[a-z0-9.-]+/[^[:space:]]+$ ]] ;;
    PROCESSOR_ENGINE) hint="sarvam, indic_conformer or whisper"
      [[ $2 =~ ^(sarvam|indic_conformer|whisper)$ ]] ;;
    PROCESSOR_SARVAM_KEY)
      case $2 in
        sk_samvaad*) hint="This is a key of Sarvam's Voice Agents, which works only there. Make one at dashboard.sarvam.ai/key-management"; return 1 ;;
        sk_*) hint="Sarvam does not know this key. ${#2} characters arrived. Make a new one at dashboard.sarvam.ai/key-management, not under Voice Agents, and paste it once only; it stays invisible" ;;
        *) hint="This is not a Sarvam key: those begin with sk_. ${#2} characters arrived. Paste it once only; it stays invisible" ;;
      esac
      [ "${#2}" -ge 16 ] && known_to_sarvam "$2" ;;
    RECORDER_LIVE_ENGINE) hint="both, sarvam, soniox or off"
      [[ $2 =~ ^(both|sarvam|soniox|off)$ ]] ;;
    PROCESSOR_SONIOX_KEY) hint="Soniox does not know this key. ${#2} characters arrived. Make one at console.soniox.com, in the project, under API keys, and paste it once only; it stays invisible"
      [ "${#2}" -ge 16 ] && known_to_soniox "$2" ;;
    PROCESSOR_HF_TOKEN) hint="That is too short for a key. Copy it again"
      [ "${#2}" -ge 16 ] ;;
    *) hint="This one is needed"
      [ -n "$2" ] ;;
  esac
}
ask() { # name question default [secret]
  local now answer hint refused=; now=$(value "$1")
  if [ -n "$now" ] && ! valid "$1" "$now"; then
    if [ "${4:-}" = secret ]; then refused=1; echo "The saved answer to the next question cannot be right. $hint."; echo "   Enter without an answer leaves it for later: everything else is updated."; else echo "The saved answer to the next question cannot be right: $now"; fi; now=
  elif [ -n "$now" ] && [ "$again" != ask ]; then return; fi
  now=${now:-$3}
  while :; do
    answer=
    if [ "${4:-}" = secret ]; then read -r -s -p "$2 ${now:+[Enter keeps the saved one] }: " answer || [ -n "$answer" ] || { echo; echo "No answer."; exit 1; }; echo
      if [ -n "$refused" ] && [ -z "$answer" ]; then echo "   Left for later."; return; fi
    else read -r -p "$2 ${now:+[$now] }: " answer || [ -n "$answer" ] || { echo; echo "No answer."; exit 1; }; fi
    answer=$(printf %s "${answer:-$now}" | tr -d '[:space:][:cntrl:]' | sed -E 's#\[20[01]~##g; s#/(,|$)#\1#g') # [200~ and [201~: what some windows put around a paste.
    [ "$1" != RECORDER_DOMAIN ] || answer=${answer#https://}
    if valid "$1" "$answer"; then break; fi
    echo "   $hint."
  done
  put "$1" "$answer"
  case $1 in RECORDER_DOMAIN|RECORDER_ORIGINS) rm -f .supabase-saved ;; esac # Supabase needs the new value too.
}

[ ! -t 0 ] || while read -r -s -t 0.3 _; do :; done # Lines pasted together with the command are not answers.
echo "== 1. Settings"
command -v aws >/dev/null || snap install aws-cli --classic
# Bucket, key and region come from the CloudFormation stack (aws.yaml).
region=$(sed -n 's/^AWS_DEFAULT_REGION=//p' /opt/jewelos/aws.env 2>/dev/null || true); region=${region:-ap-south-1}
if [ -z "$(value RECORDER_BACKEND_SECRET)" ]; then
  if aws ssm get-parameter --region "$region" --name "$backup" --with-decryption --query Parameter.Value --output text > .env.new 2>/dev/null; then mv .env.new .env; echo "Settings of the earlier server restored."; else rm -f .env.new; fi
fi
if [ -f /opt/jewelos/aws.env ]; then while IFS='=' read -r name found; do [ -z "$name" ] || put "$name" "$found"; done < /opt/jewelos/aws.env; fi
[ -n "$(value AWS_DEFAULT_REGION)" ] || put AWS_DEFAULT_REGION "$region"
ask RECORDER_DOMAIN "Address of this server, such as rec.yourdomain.com" ""
ask RECORDER_ORIGINS "Addresses of JewelOS" "https://app.mkjewels.net"
ask RECORDER_EDGE_URL "Supabase function" "https://yimafxhuwgfhvzczqqdd.supabase.co/functions/v1/recorder-ingest"
ask RECORDER_BUCKET "Audio bucket (CloudFormation output Bucket)" ""
ask RECORDER_KMS_KEY_ARN "Key ARN (CloudFormation output KeyArn)" ""
ask PROCESSOR_ENGINE "Speech to text: sarvam, or on a GPU server indic_conformer or whisper" sarvam
gpu=false
case $(value PROCESSOR_ENGINE) in
  sarvam) unused=speech-gpu; ask PROCESSOR_SARVAM_KEY "Sarvam API key" "" secret; put COMPOSE_PROFILES cloud; put RECORDER_WORKERS 2 ;;
  indic_conformer|whisper) unused=speech; ask PROCESSOR_HF_TOKEN "Hugging Face token (starts with hf_)" "" secret; put COMPOSE_PROFILES gpu; put RECORDER_WORKERS 1; gpu=true ;;
esac
[ "$again" != live ] || { put RECORDER_LIVE_ENGINE ""; put PROCESSOR_SONIOX_KEY ""; rm -f .soniox-abroad; }
ask RECORDER_LIVE_ENGINE "Live text while a chat goes on: both (Sarvam writes, Soniox tells the voices apart), sarvam, soniox or off" sarvam
if [[ $(value RECORDER_LIVE_ENGINE) =~ ^(soniox|both)$ ]]; then
  ask PROCESSOR_SONIOX_KEY "Soniox API key" "" secret
  if [ "$(value RECORDER_SONIOX_HOST)" = stt-rt.soniox.com ] && [ ! -f .soniox-abroad ]; then
    echo "This Soniox key belongs to a project in the United States: what is said in the shop would be sent there."
    echo "For India: console.soniox.com > Security & compliance > Region access > India. Once it is approved, make a project in India and use its key."
    read -r -p "   Type yes to use this key anyway, or press Enter to use Sarvam for now: " answer || true
    if [ "$answer" = yes ]; then touch .soniox-abroad; else put RECORDER_LIVE_ENGINE sarvam; put PROCESSOR_SONIOX_KEY ""; fi
  fi
fi
[[ ! $(value RECORDER_LIVE_ENGINE) =~ ^(sarvam|both)$ ]] || ask PROCESSOR_SARVAM_KEY "Sarvam API key" "" secret
if [ "$(value RECORDER_LIVE_ENGINE)" = off ]; then unused="$unused live"; checker=analysis; else put COMPOSE_PROFILES "$(value COMPOSE_PROFILES),live"; checker=live; fi
[ -n "$(value RECORDER_GPU_TOKEN)" ] || put RECORDER_GPU_TOKEN "$(openssl rand -hex 32)"
[ -n "$(value RECORDER_BACKEND_SECRET)" ] || put RECORDER_BACKEND_SECRET "$(openssl rand -hex 32)"
# Settings that were never set start with their defaults from .env.example.
while IFS='=' read -r name found; do grep -q "^$name=" .env || put "$name" "$found"; done < <(grep -E '^[A-Z_]+=' .env.example)
if [ "$(value RECORDER_ANALYZER_KIND)" = ollama ]; then put COMPOSE_PROFILES "$(value COMPOSE_PROFILES),ollama"; gpu=true; else unused="$unused ollama"; fi
aws ssm put-parameter --region "$region" --name "$backup" --type SecureString --overwrite --value file://.env >/dev/null 2>&1 || echo "Note: the settings could not be backed up to AWS. Everything else goes on."

echo "== 2. Programs"
command -v docker >/dev/null || { apt-get update -qq; apt-get install -y -qq docker.io docker-buildx docker-compose-v2; }
docker compose version >/dev/null 2>&1 || { apt-get update -qq; apt-get install -y -qq docker-compose-plugin || apt-get install -y -qq docker-compose-v2; }
if $gpu; then docker run --rm --gpus all ubuntu:22.04 nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || { echo "This choice needs a GPU server (aws.yaml, Server size g4dn.xlarge or larger), and no GPU is visible to Docker."; exit 1; }; fi

echo "== 3. Build and start (the first time takes a few minutes; with a GPU it downloads several GB)"
docker compose build --pull
docker compose --profile '*' rm -sf $unused >/dev/null 2>&1 || true # What an earlier choice left running.
docker compose up -d --remove-orphans
# The web server keeps the Caddyfile it started with, even after an update replaced the file.
docker compose exec -T caddy cat /etc/caddy/Caddyfile 2>/dev/null </dev/null | cmp -s - ../Caddyfile || docker compose restart caddy
docker image prune -f >/dev/null
if [ "$(value RECORDER_ANALYZER_KIND)" = ollama ]; then docker compose exec -T ollama ollama pull "$(value RECORDER_ANALYZER_MODEL)"; fi

if [ ! -f .supabase-saved ]; then # Shown until it has been confirmed once; delete the file to see it again.
  cat <<TEXT

== 4. Copy these into Supabase now
   Supabase > jewelos-prod > Edge Functions > Secrets. Add these four:
     RECORDER_INGEST_SECRET     $(value RECORDER_BACKEND_SECRET)
     RECORDER_UPLOAD_URL        https://$(value RECORDER_DOMAIN)
     RECORDER_STREAM_URL        wss://$(value RECORDER_DOMAIN)
     RECORDER_ALLOWED_ORIGINS   $(value RECORDER_ORIGINS)
   The first one is a password: paste it only there.
TEXT
  read -r -p "   Press Enter when all four are saved. " _
  touch .supabase-saved
fi

echo "== 5. Check"
docker compose run --rm $checker python check.py
