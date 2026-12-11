#!/bin/bash
set -Eeuo pipefail
exec </dev/null

usage() { echo "usage: $0 <slack-bot-image>" >&2; exit 2; }
[ $# -eq 1 ] || usage
NEW=$1
SRV=${OMNIVERIFY_SRV:-/srv/omniverify}
ENV_FILE=$SRV/compose.env
STEADY_SECONDS=20

stamp() { echo "$(date +%T) $*"; }
abort() { stamp "ABORT: $*" >&2; exit 1; }
dc() { docker compose --project-directory "$SRV" --env-file "$ENV_FILE" "$@"; }
image_of() { sed -n "s/^$1=//p" "$ENV_FILE"; }
set_image() { sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; }
running() { [ -n "$(dc ps -q --status running slack-bot)" ]; }
state() { docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$(dc ps -q slack-bot)"; }

drop_staged_refresh() {
  [ -e "$SRV/refresh-slack-bot.pending" ] || return 0
  mv "$SRV/refresh-slack-bot.pending" "$SRV/refresh-slack-bot.superseded"
  stamp "staged refresh superseded: it would put back an older image"
}

recreate() {
  dc up -d --no-deps --force-recreate slack-bot 2>&1 | tail -1
  sleep "$STEADY_SECONDS"
  [ "$(state)" = "running 0" ] || { stamp "slack-bot is $(state) after $STEADY_SECONDS s"; return 1; }
  stamp "slack-bot running on $(image_of SLACK_BOT_IMAGE), no restart in $STEADY_SECONDS s"
}

roll_back() {
  trap - ERR
  stamp "deploy failed; rolling back to $PREV"
  set_image SLACK_BOT_IMAGE "$PREV"
  dc up -d --no-deps --force-recreate slack-bot 2>&1 | tail -1
  exit 1
}

prune() {
  local ref
  while read -r ref; do
    [ "$ref" = "$NEW" ] || [ "$ref" = "$PREV" ] || docker rmi "$ref" >/dev/null
  done < <(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '(^|/)(lekkertech/bender|slack-bot/app):')
  stamp "slack-bot images kept: $NEW and $PREV"
}

exec 9>"$SRV/deploy.lock"
flock 9
drop_staged_refresh
PREV=$(image_of SLACK_BOT_IMAGE)
[ -n "$PREV" ] || abort "no SLACK_BOT_IMAGE line in $ENV_FILE"
docker image inspect "$NEW" >/dev/null 2>&1 || docker pull -q "$NEW" >/dev/null
stamp "pulled $NEW; previous $PREV"
if running; then
  trap roll_back ERR
  set_image SLACK_BOT_IMAGE "$NEW"
  recreate
  trap - ERR
else
  set_image SLACK_BOT_IMAGE "$NEW"
  stamp "slack-bot is not running on this host: SLACK_BOT_IMAGE set to $NEW, not started"
fi
prune
stamp "deployed $NEW"
