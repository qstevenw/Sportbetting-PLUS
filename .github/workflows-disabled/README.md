# 已停用的舊工作流（2026-11）

GitHub 原帳號停權後，自動化改由 Oracle 大阪主機（`ops/oracle/`）＋使用者家用電腦執行，網站改由 Firebase Hosting 發布。
這裡的檔案**不會被 GitHub 執行**（只有 `.github/workflows/` 底下才會）。請勿搬回去：
它們是 5 小時長迴圈＋自我接棒的設計，搬回去會讓 GitHub Actions 24 小時滿載。

目前唯一啟用的工作流是 `.github/workflows/fallback-stake.yml`：家用電腦離線時才由主機呼叫，平常不跑。
