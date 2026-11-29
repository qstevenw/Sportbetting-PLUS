#!/usr/bin/env bash
# 由專案資料夾產生 Firebase 網站資料夾（排除非網頁檔）
set -eu
APP="${SBPLUS_APP:-/opt/sbplus}"; SITE="${SBPLUS_SITE:-/opt/sbplus-site}"
mkdir -p "$SITE/public"
rsync -a --delete \
  --exclude '.git' --exclude '.github' --exclude 'node_modules' --exclude '.venv' --exclude '.ops_state' \
  --exclude 'tests' --exclude 'docs' --exclude 'ops' --exclude '*.py' --exclude '*.cmd' --exclude '*.vbs' \
  --exclude 'package.json' --exclude 'package-lock.json' --exclude 'requirements*.txt' --exclude 'test_*.js' \
  "$APP/" "$SITE/public/"
cat > "$SITE/firebase.json" <<'JSON'
{
  "hosting": {
    "public": "public",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
    "headers": [
      { "source": "**/*.@(json|gz)", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] },
      { "source": "**/*.@(html|js|css)", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] }
    ]
  }
}
JSON
printf '{\n  "projects": { "default": "sportbetting-plus-2026" }\n}\n' > "$SITE/.firebaserc"
echo "網站資料夾就緒：$SITE（$(find "$SITE/public" -type f | wc -l) 個檔案）"
