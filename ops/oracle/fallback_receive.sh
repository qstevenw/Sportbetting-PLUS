#!/usr/bin/env bash
# GitHub 備援專用 SSH 金鑰的「強制指令」：這把金鑰只能做三件事，不能登入、不能執行其他指令。
# authorized_keys 寫法：command="/opt/sbplus/ops/oracle/fallback_receive.sh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding ssh-ed25519 AAAA… github-fallback
#   download <檔名>：回傳主機 data/<檔名>（只限白名單三個檔）。GitHub 從主機最新版接著累積盤口歷史；
#                    網站要等主機下一輪發布才更新，連續兩次代抓若都從網站拿，會把前一次的紀錄蓋掉。
#   upload <檔名>  ：stdin 傳 json，只收白名單三個檔、大小 ≤ 60 MB（bet365 籃球檔 11/29 已 12 MB）、能解析才原子覆蓋 data/<檔名>
#   status         ：回報家用電腦最後一次回報距今幾秒
#   2026-12-21 加 Stake 單節大小盤（使用者：電腦斷線要改由 GitHub 雲端抓）：
#   download nba_stake_quarters/<YYYY-MM-DD>.json：回傳主機 data/archive/ 的單節盤日檔
#   merge-quarters ：stdin 傳 {日期: 日檔}（≤ 20 MB），由 merge_quarters.js 跟主機的檔合併（只增不減，不覆蓋）
set -u
APP="${SBPLUS_APP:-/opt/sbplus}"
read -r cmd name extra <<< "${SSH_ORIGINAL_COMMAND:-}"
allowed() { case "$1" in stake_api_odds.json|nba_stake_odds.json|nba_bet365_odds.json) return 0 ;; *) return 1 ;; esac; }
qday() { [[ "$1" =~ ^nba_stake_quarters/20[0-9]{2}-[01][0-9]-[0-3][0-9]\.json$ ]]; }
case "$cmd" in
  status)
    hb="$APP/.ops_state/pc_heartbeat"
    [ -f "$hb" ] && echo "pc_heartbeat_age=$(( $(date +%s) - $(stat -c %Y "$hb") ))" || echo "pc_heartbeat_age=none" ;;
  download)
    if qday "${name:-}"; then f="$APP/data/archive/$name"; elif allowed "${name:-}"; then f="$APP/data/$name"; else echo "denied: ${name:-}" >&2; exit 1; fi
    [ -z "${extra:-}" ] || { echo "denied" >&2; exit 1; }
    [ -f "$f" ] || { echo "missing: $name" >&2; exit 1; }
    cat "$f" ;;
  merge-quarters)
    [ -z "${name:-}" ] || { echo "denied"; exit 1; }
    tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
    head -c 20000001 > "$tmp"
    [ "$(stat -c %s "$tmp")" -le 20000000 ] || { echo "too large"; exit 1; }
    flock -w 60 /tmp/sbplus-quarters.lock node "$APP/ops/oracle/merge_quarters.js" < "$tmp" > /dev/null && echo "ok merge-quarters" ;;
  upload)
    allowed "${name:-}" || { echo "denied: ${name:-}"; exit 1; }
    [ -z "${extra:-}" ] || { echo "denied"; exit 1; }
    tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
    head -c 60000001 > "$tmp"
    [ "$(stat -c %s "$tmp")" -le 60000000 ] || { echo "too large"; exit 1; }
    node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$tmp" 2>/dev/null || { echo "invalid json: $name"; exit 1; }
    cp "$tmp" "$APP/data/.$name.tmp" && mv "$APP/data/.$name.tmp" "$APP/data/$name" && echo "ok $name" ;;
  *) echo "denied"; exit 1 ;;
esac
