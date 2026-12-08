# 第十四輪盲審：複查 rust-backend 94fb1df（78b3098 之後的兩個 commit）

這次改動不大，6 個檔案共 28 行，我自己逐段對照 Ruby 看完，沒有另開 agent。

## 結果：沒有新差異

### 已修好
- **第十二輪 `on_buff` 負的角色索引（中）**：改用 `ruby_index` 從尾端取值。`off_buff_event` 送出的是原始的 -1，和 Ruby 的 `[player, index, ...]` 一致。索引超出範圍時 panic，Ruby 這時也會因為 `nil.status`／`nil.event` 拋錯。
- **第十二輪 牌組等級表的負數等級**：同樣改用 `ruby_index`。
- **第十二輪 SRP `ruby_hex`**：現在只跳過 ASCII 空白，也就是 Ruby `ISSPACE` 的 ` \t\n\v\f\r` 這六個字元。
- **第十一輪 F2b、F3 非 UTF-8 名稱**：invite 和 invited 的查詢前，以及每週排名存檔前，都改成和 Sequel literal 一樣拋錯。

### 仍未修（第十三輪）
- **中**：Skill Drain 遇到負的角色索引會 panic（`rule/feats3.rs:2915`、`rule/override_feats.rs:105`）。這和這次修好的 `on_buff` 是同一個模式，這兩處還沒套用 `ruby_index`。
- **中**：`CardInv.position` 宣告成 `i64`（`db/avatar.rs:104`）。client 送截斷的封包就能寫入 NULL，之後 Rust 的 Data 登入與 Quest 開戰都會失敗。
- 第十三輪其餘的低嚴重度項目。
