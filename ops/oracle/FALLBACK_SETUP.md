# GitHub 備援設定（家用電腦離線時代抓 Stake／bet365 籃球）

流程：家用電腦每 5 分鐘先從主機下載三個盤口檔 → 抓 Stake 冰球／籃球＋bet365 籃球 → 上傳主機，並 `touch /opt/sbplus/.ops_state/pc_heartbeat`。
主機每輪（round.sh 尾段 `fallback_dispatch.sh`）看心跳：超過 10 分鐘沒回報 → 呼叫 GitHub `fallback-stake.yml`
（美國機房）代抓一輪 → 用「只能下載／上傳三個檔」的專用金鑰從主機拿最新檔、抓完傳回主機 → 主機照常發布。
家用電腦在線時 GitHub 不跑。兩邊都從主機最新檔接著累積，所以斷線期間 GitHub 抓的盤口歷史在電腦恢復後會自動保留，不用人工補。

三個盤口檔：`stake_api_odds.json`（Stake 冰球）、`nba_stake_odds.json`（Stake 籃球）、`nba_bet365_odds.json`（bet365 籃球）。

## Stake 單節大小盤（2026-12-21 加）
- 電腦：排程 `SBP-Local-Stake-Quarters` 每 15 分跑 `ops/pc-runner/stake_quarters.js`（只抓開賽前）→ 把有變的日檔送主機
  `merge_quarters.js` 合併（主機回傳合併結果存回電腦）→ 同一條連線 `touch .ops_state/pc_quarters`。
- 主機：`pc_quarters` 超過 25 分沒更新 → `fallback_dispatch.sh` 呼叫 `fallback-stake.yml`（`quarters=true`，約 15 分一次；
  電腦其他排程正常時 `stake=false`，只抓單節盤）。
- GitHub：用專用金鑰 `download nba_stake_quarters/<日期>.json` 拿主機前天～明天的日檔 → 跑 `nba_stake_quarters.js`
  （新列帶 `src:"github"`）→ `merge-quarters` 送回主機合併。兩邊都是合併、只增不減，交接時不會互相蓋掉。
- 存檔：`data/archive/nba_stake_quarters/<台灣日期>.json`，永不刪除。

## 一次性設定（憑證一律由使用者本人輸入；Claude 不代填、不轉述）

1. **建立備援專用金鑰（只能下載／上傳三個 json）**：在家用電腦產生，公鑰加到主機並綁強制指令
   ```
   ssh-keygen -t ed25519 -N "" -f D:/sbplus-local/fallback_key/sbplus_fallback -C github-fallback
   # 主機 ~/.ssh/authorized_keys 加一行：
   command="/opt/sbplus/ops/oracle/fallback_receive.sh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding <sbplus_fallback.pub 的內容>
   ```
   驗證：`ssh -i D:/sbplus-local/fallback_key/sbplus_fallback ubuntu@<主機IP> status` 只回 `pc_heartbeat_age=…`，其他指令一律 `denied`。
2. **GitHub 新倉庫 → Settings → Secrets and variables → Actions → New repository secret**（使用者本人貼）：
   - `ORACLE_FALLBACK_KEY`：用記事本開 `D:\sbplus-local\fallback_key\sbplus_fallback`，整份貼上（含 BEGIN/END 兩行）
   - `ORACLE_HOST`：主機 IP（公開倉庫不寫在檔案裡）
   - `ORACLE_KNOWN_HOSTS`：`D:\sbplus-local\fallback_key\known_hosts.txt` 的那一行（`ssh-keyscan -t ed25519 <主機IP>` 的結果）
3. **GitHub 新帳號建立細粒度權杖**（Settings → Developer settings → Fine-grained tokens）：
   只選這個倉庫、Repository permissions → **Actions：Read and write**，其他不開。
4. **主機：寫入呼叫設定**（使用者本人貼權杖；檔案權限 600）
   ```
   umask 077; printf 'GH_REPO=<新帳號>/<倉庫名>\nGH_TOKEN=<權杖>\n' > /opt/sbplus/.ops_state/fallback.env
   ```
5. **家用電腦**：`D:\sbplus-local\runner\stake_push.js`（SBP-Local-Stake-Push）每輪開頭先從主機下載三個盤口檔（任何一個失敗就跳過該輪，不用本機舊檔），
   上傳成功後 `touch /opt/sbplus/.ops_state/pc_heartbeat`（用原本的主機金鑰）。

## 驗證
- 停用家用電腦的 SBP-Local-Stake-Push 約 15 分鐘 → 主機 `journalctl -u sbplus-round -n 40` 出現「已請 GitHub 代抓」
  → GitHub Actions 出現 fallback-stake 執行紀錄、最後一步「傳回主機 N 個檔案」→ 網站 stake_api_odds.json 時間更新。
- 記下某一場冰球 history 筆數與最新一筆時間 → 恢復排程跑一輪 → 同一場 history 仍含 GitHub 時段紀錄、且多了電腦的新紀錄。
- 恢復後主機記錄「家用電腦在線 → GitHub 備援不啟動」。

## 用量
家用電腦在線：0 次。離線時：約每 5 分鐘一次（Stake 約 1 分鐘；每 15 分鐘帶一次 bet365，約 3 分鐘）。
倉庫設 **Public**（公開倉庫的 Actions 分鐘數不限；私人倉庫每月免費 2000 分鐘，長時間離線會用完）。
