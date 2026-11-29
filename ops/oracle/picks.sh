#!/usr/bin/env bash
# 玩運彩明牌（每 5 分鐘被叫一次，由 expert_alarm.js 決定這次該不該抓；與 GitHub 工作流同邏輯）
# 用法：picks.sh nhl｜nba
set -u
lg="${1:?需要聯盟參數 nhl 或 nba}"
APP="${SBPLUS_APP:-/opt/sbplus}"
cd "$APP" || exit 1
export EP_TRANSPORT=sidecar PYTHON_BIN="${PYTHON_BIN:-$APP/.venv/bin/python}"
exec 7>"/tmp/sbplus-picks-$lg.lock"
flock -n 7 || { echo "$lg 明牌上一波還在跑，略過"; exit 0; }
ST="$APP/.ops_state"; mkdir -p "$ST"
LAST=$(cat "$ST/lastw_$lg" 2>/dev/null || node -pe "try{require('./data/expert_picks_$lg.json').updated||''}catch(e){''}" 2>/dev/null || echo "")
W=$(node expert_alarm.js --league="$lg" --after="$LAST" 2>/dev/null) || { echo "鬧鐘失敗"; exit 0; }
SL=$(node -pe 'JSON.parse(process.argv[1]).sleepSec' "$W"); MODE=$(node -pe 'JSON.parse(process.argv[1]).mode' "$W")
DEEP=$(node -pe 'JSON.parse(process.argv[1]).deep' "$W"); LABEL=$(node -pe 'JSON.parse(process.argv[1]).label' "$W")
echo "· $(date -u +%FT%TZ) $lg wave=$LABEL mode=$MODE deep=$DEEP sleep=${SL}s"
[ "$MODE" = "skip" ] && exit 0
[ "$SL" -gt 290 ] && exit 0          # 下一波還超過 5 分鐘 → 交給下一次計時器
[ "$SL" -gt 0 ] && sleep "$SL"
if EP_LEAGUE="$lg" EP_MODE="$MODE" EP_DEEP="$DEEP" timeout 2700 node expert_picks.js 2>&1 | grep -v -E "WARNING|INFO: |Patchright|═|║|╔|╚|^\s*$" | tail -4; [ "${PIPESTATUS[0]}" -eq 0 ]; then
  date -u +%FT%TZ > "$ST/lastw_$lg"
  bash "$APP/ops/oracle/publish.sh"
else
  echo "WARN $lg 明牌抓取失敗，下一次計時器再試"
fi
