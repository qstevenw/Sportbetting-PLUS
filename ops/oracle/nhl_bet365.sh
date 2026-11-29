#!/usr/bin/env bash
# 冰球 bet365（每 10 分鐘、單獨跑）：住宅／部分機房 IP 會被 403 → 改走隱形瀏覽器，一輪可能要 10 分鐘以上，
# 放在 5 分鐘主輪裡會拖垮其他資料（2026-11-22 使用者電腦實測 ~11 分）。
set -u
APP="${SBPLUS_APP:-/opt/sbplus}"
cd "$APP" || exit 1
export EP_TRANSPORT=sidecar PYTHON_BIN="${PYTHON_BIN:-$APP/.venv/bin/python}"
exec 6>/tmp/sbplus-nhl-bet365.lock
flock -n 6 || { echo "上一輪冰球 bet365 還在跑，略過"; exit 0; }
echo "· $(date -u +%T) node nhl_bet365_odds.js"
timeout 900 node nhl_bet365_odds.js 2>&1 | grep -v -E "WARNING|INFO: |Patchright|═|║|╔|╚|^\s*$" | tail -3
[ "${PIPESTATUS[0]}" -eq 0 ] && bash "$APP/ops/oracle/publish.sh" || echo "  WARN 冰球 bet365 失敗或逾時"
