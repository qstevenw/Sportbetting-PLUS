#!/usr/bin/env bash
# Sportbetting-PLUS：Oracle 免費主機一鍵安裝（Ubuntu 24.04；ARM／x86 皆可）
# 用法（在主機上，一定要用 bash 執行，最後一步要你貼 Firebase 授權碼）：
#   curl -fsSL <網址>/install.sh -o install.sh && bash install.sh
set -euo pipefail
SRC_URL="${SRC_URL:-__SRC_URL__}"
APP=/opt/sbplus; SITE=/opt/sbplus-site; U="$(id -un)"; H="$HOME"
step() { echo; echo "===== $* ====="; }

step "1/7 系統套件（約 2 分鐘）"
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates python3-venv python3-pip rsync tar >/dev/null
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - >/dev/null
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs >/dev/null
fi
echo "node $(node -v)、python $(python3 -V | cut -d' ' -f2)"

step "2/7 下載專案（含 11/21 為止的資料）"
sudo mkdir -p "$APP" "$SITE" && sudo chown -R "$U:$U" "$APP" "$SITE"
curl -fsSL "$SRC_URL" -o /tmp/sbplus-src.tar.gz
tar -xzf /tmp/sbplus-src.tar.gz -C "$APP" --strip-components=1
echo "專案檔案 $(find "$APP" -type f | wc -l) 個"

step "3/7 Node 套件"
(cd "$APP" && npm ci --no-audit --no-fund --silent)

step "4/7 Python 與隱形瀏覽器（約 3 分鐘）"
python3 -m venv "$APP/.venv"
"$APP/.venv/bin/pip" install -q --upgrade pip
"$APP/.venv/bin/pip" install -q "scrapling[fetchers]==0.4.15"
"$APP/.venv/bin/python" -m playwright install chromium
"$APP/.venv/bin/python" -m patchright install chromium   # scrapling 的隱形瀏覽器用 patchright 自己的 Chromium 版本（2026-11-22 主機實測缺它全掛）
sudo "$APP/.venv/bin/python" -m playwright install-deps chromium >/dev/null

step "5/7 Firebase 工具與網站資料夾"
sudo npm i -g firebase-tools@13 --silent --no-audit --no-fund
bash "$APP/ops/oracle/build_site.sh"

step "6/7 每 5 分鐘自動排程（開機自動跑，不用登入）"
for f in "$APP"/ops/oracle/systemd/*; do
  sed -e "s|__USER__|$U|" -e "s|__HOME__|$H|" "$f" | sudo tee "/etc/systemd/system/$(basename "$f")" >/dev/null
done
sudo systemctl daemon-reload

step "7/7 登入 Firebase（用手機授權，把授權碼貼回這裡）"
firebase login --no-localhost
firebase projects:list | grep -q sportbetting-plus-2026 || { echo "❌ 這個 Google 帳號看不到 sportbetting-plus-2026，請改用北越專案那個帳號重跑：firebase login --reauth --no-localhost"; exit 1; }
sudo systemctl enable --now sbplus-round.timer sbplus-nhl-bet365.timer sbplus-picks@nhl.timer sbplus-picks@nba.timer

step "試跑一輪（約 3～5 分鐘）"
sudo systemctl start sbplus-round.service || true
journalctl -u sbplus-round.service -n 30 --no-pager
echo
echo "✅ 安裝完成：之後每 5 分鐘自動更新 https://sportbetting-plus-2026.web.app"
echo "   看最近一輪紀錄：journalctl -u sbplus-round.service -n 40 --no-pager"
