#!/usr/bin/env bash
# 把最新 data/、state/ 同步到網站資料夾；內容有變才部署 Firebase（專案 sportbetting-plus-2026）
set -u
APP="${SBPLUS_APP:-/opt/sbplus}"; SITE="${SBPLUS_SITE:-/opt/sbplus-site}"
FIREBASE="${FIREBASE_BIN:-firebase}"
exec 8>/tmp/sbplus-publish.lock
flock 8
rsync -a --checksum --exclude="*.tmp" "$APP/data/" "$SITE/public/data/"   # 寫入／上傳中的暫存檔（*.tmp）不發布（2026-12-06）
rsync -a --checksum --exclude="*.tmp" "$APP/state/" "$SITE/public/state/"
H=$(cd "$SITE/public" && find data state -type f -print0 | sort -z | xargs -0 sha1sum | sha1sum | cut -c1-40)
[ "$H" = "$(cat "$SITE/.last_hash" 2>/dev/null)" ] && { echo "資料沒變，不部署"; exit 0; }
if (cd "$SITE" && timeout 600 "$FIREBASE" deploy --only hosting --project sportbetting-plus-2026 --non-interactive -m "auto $(date -u +%FT%TZ)" >/tmp/sbplus-deploy.log 2>&1); then
  echo "$H" > "$SITE/.last_hash"; echo "已部署 $(date -u +%T)"
else
  echo "WARN 部署失敗（詳見 /tmp/sbplus-deploy.log）"; tail -3 /tmp/sbplus-deploy.log
fi
