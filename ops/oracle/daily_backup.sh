#!/usr/bin/env bash
# 2026-12-07 使用者：「所有資料都保存」。每個台灣日期的第一輪存兩份，永不刪：
#   backup/daily/YYYY-MM-DD.tar.gz          data/（不含 archive/）＋ state/ 整包
#   backup/daily/archive-YYYY-MM-DD.tar.gz  data/archive/ 近 2 天有變的日檔（永久存檔本體在 data/archive，也發布在網站）
# 家用電腦的 stake_push.js 會把這裡的檔案拉一份回 D:\sbplus-backup\daily（異地備份）。
set -u
APP="${SBPLUS_APP:-/opt/sbplus}"
DIR="$APP/backup/daily"; mkdir -p "$DIR"
DAY=$(TZ=Asia/Taipei date +%F)
F="$DIR/$DAY.tar.gz"; FA="$DIR/archive-$DAY.tar.gz"
[ -s "$F" ] && [ -s "$FA" ] && exit 0
cd "$APP" || exit 1
if [ ! -s "$F" ]; then
  tar --exclude='*.tmp' --exclude='data/archive' -czf "$F.part" data state && mv "$F.part" "$F" \
    && echo "每日備份 $F $(du -h "$F" | cut -f1)" || { rm -f "$F.part"; echo "WARN 每日備份失敗"; }
fi
if [ ! -s "$FA" ] && [ -d data/archive ]; then
  find data/archive -name '*.json' -mtime -2 -print0 | tar --null -T - -czf "$FA.part" && mv "$FA.part" "$FA" \
    && echo "存檔增量備份 $FA $(du -h "$FA" | cut -f1)" || { rm -f "$FA.part"; echo "WARN 存檔增量備份失敗"; }
fi
