#!/usr/bin/env bash
# 家用電腦離線時的備援：Stake（冰球／籃球）與 bet365 籃球對日本 IP 封鎖，只能靠台灣家用電腦抓。
# 家用電腦超過 10 分鐘沒回報（.ops_state/pc_heartbeat）→ 請 GitHub（美國機房）代抓一輪，結果經
# fallback_receive.sh 傳回主機、由主機照常發布。家用電腦在線時 GitHub 完全不跑。由 round.sh 每輪呼叫。
set -u
APP="${SBPLUS_APP:-/opt/sbplus}"; ST="$APP/.ops_state"; CONF="$ST/fallback.env"
[ -f "$CONF" ] || { echo "（未設定 GitHub 備援，略過）"; exit 0; }
# shellcheck disable=SC1090
. "$CONF"   # GH_REPO=帳號/倉庫  GH_TOKEN=細粒度權杖（只開該倉庫 Actions 讀寫）；檔案權限 600
[ -n "${GH_REPO:-}" ] && [ -n "${GH_TOKEN:-}" ] || { echo "WARN fallback.env 缺 GH_REPO 或 GH_TOKEN"; exit 0; }
now=$(date +%s)
age() { [ -f "$1" ] && echo $(( now - $(stat -c %Y "$1") )) || echo 999999; }
hb=$(age "$ST/pc_heartbeat")
if [ "$hb" -le 600 ]; then echo "家用電腦在線（${hb} 秒前回報）→ GitHub 備援不啟動"; exit 0; fi
[ "$(age "$ST/fallback_last_dispatch")" -lt 240 ] && { echo "4 分鐘內已請過 GitHub，略過"; exit 0; }
b365=false; [ "$(age "$ST/fallback_last_b365")" -ge 840 ] && b365=true   # bet365 要開瀏覽器較慢 → 約 15 分鐘一次
code=$(curl -sS -o /tmp/sbplus-dispatch.out -w '%{http_code}' --max-time 20 -X POST \
  -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$GH_REPO/actions/workflows/fallback-stake.yml/dispatches" \
  -d "{\"ref\":\"main\",\"inputs\":{\"bet365\":\"$b365\"}}")
if [ "$code" = 204 ]; then
  touch "$ST/fallback_last_dispatch"; [ "$b365" = true ] && touch "$ST/fallback_last_b365"
  echo "家用電腦離線 ${hb} 秒 → 已請 GitHub 代抓（bet365=$b365）"
else
  echo "WARN GitHub 備援呼叫失敗 HTTP $code：$(head -c 200 /tmp/sbplus-dispatch.out)"
fi
