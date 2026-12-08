# 第二十四輪盲審：複查 rust-backend 8cbb0c5

完整報告在 `r24/recheck.md`，Ruby 實測腳本也放在 `r24/`。

## 結果：沒有高或中嚴重度的問題

本輪的範圍：
- 複查 11 個未結項目：2 項已修好，2 項有變化，7 項仍未修。
- 審查全部 10 段改動。
- 新發現 3 項，都是低嚴重度。

### 已修好
- **封包 F3（很大的 Float 打包）**：Rust 現在先對 2^64 取餘數。15 個數值都和 Ruby 2.7.8 的 pack 結果一致。
- **r19-A F7**：clear_all 那行日誌已改到 UPDATE 之前。

### 有變化
- **N22-1（開機時的技能資料檢查）**：我把 feat.rb 原封不動載入，用 Ruby 2.7.8 跑了 28 筆特製資料。會讓 `require` 失敗的情況有四種：
  - `feat_no` 為 NULL，而且條件帶有 `__FEAT__` 卡片代號
  - 條件為 NULL
  - caption 不是合法的 UTF-8
  - 條件不是合法的 UTF-8，又被標成 UTF-8

  Rust 13 台伺服器現在在這四種情況下的結果都和 Ruby 一致。仍有兩個差異：`unlight-admin` 不執行這個檢查；另外兩個殘留見下方 N24-1、N24-2。
- **封包 F2（session_key 為 nil 或空字串）**：主要路徑已和 Ruby 一致。Rust 會換成長度為 0 的 crypt、不送 nego_cert，下一個 chunk 進來時程序崩潰（divided by 0）。殘留見下方 N24-3。

### 新發現（低）
- **N24-1**：技能資料欄位的 SQLite 儲存型別不是 TEXT 時（BLOB、INTEGER、REAL），Ruby 與 Rust 誰能開機的結果不同。Rust 的對戰伺服器與非對戰伺服器之間也不一致。只有營運資料出錯時才會發生。
- **N24-2**：`feat_no` 為 NULL 的那一列現在可以開機，但執行時 Rust 把它當成 0，Ruby 保留 nil。在覆寫或複製技能的路徑上，Ruby 打包 nil 時會拋 TypeError，Rust 則送 0 給 client。
- **N24-3（正常遊玩觸發不到）**：crypt 長度為 0 時，Rust 仍會以明文送出封包；Ruby 每次送出都會拋 ZeroDivisionError。

### 仍未修（7 項）
- N23-1：Quest、Watch 的登出吞掉 `@no` 為 nil 的錯誤
- N23-2、N23-3、N23-4
- N21-3：SIGINT 下的競態
- 狀態 F3：Game 讀 `current_avatar` 的問題，以及 Match
- N20-1：`cs_debug_code`
