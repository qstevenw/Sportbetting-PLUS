#!/usr/bin/env bash
# 每 5 分鐘一輪（Oracle 免費主機；取代停權的 GitHub Actions）：
# 冰球／籃球賽程比分 → Stake、bet365 賠率 → 分析師結算 → 冰球收盤存檔 → 永久存檔＋每日備份 → 發布到 Firebase。
# 棒球四聯盟與 WNBA 休季中，未納入；開季時把對應程式加進下面清單即可。
set -u
APP="${SBPLUS_APP:-/opt/sbplus}"
cd "$APP" || exit 1
export EP_TRANSPORT=sidecar PYTHON_BIN="${PYTHON_BIN:-$APP/.venv/bin/python}"
exec 9>/tmp/sbplus-round.lock
flock -n 9 || { echo "上一輪還在跑，這輪略過"; exit 0; }
run() {
  local limit=$1; shift
  echo "· $(date -u +%T) $*"
  timeout "$limit" "$@" 2>&1 | grep -v -E "WARNING|INFO: |Patchright|═|║|╔|╚|^\s*$" | tail -3
  [ "${PIPESTATUS[0]}" -eq 0 ] || echo "  WARN 失敗或逾時：$*"
}
run 240 node nhl_scraper.js
run 300 node nba_scraper.js
# 2026-11-22: Stake 對日本 IP 回 451，改由使用者台灣電腦抓再傳上來
# run 180 node nba_stake_odds.js
# 2026-11-22: bet365 官網對日本 IP 抓不到（官網0），改由使用者台灣電腦抓再傳上來
# run 300 node nba_bet365_odds.js
# run 240 node stake_api_odds.js
run 60 node ops/oracle/pull_picks.js   # 2026-11-29 分析師頁的推薦存在新 GitHub（qstevenw）→ 先拉下來再結算
run 300 node analyst_settle.js
run 120 node nhl_close_archive.js
run 180 node odds_archive.js             # 2026-12-07 所有盤口／賽程／台彩序列永久存檔（data/archive/<來源>/<日期>.json，永不刪）
bash "$APP/ops/oracle/daily_backup.sh"  # 2026-12-07 每天一份 data／state 完整備份（backup/daily，永不刪）
bash "$APP/ops/oracle/fallback_dispatch.sh"   # 家用電腦離線 >10 分 → 請 GitHub 代抓 Stake／bet365 籃球
bash "$APP/ops/oracle/publish.sh"
