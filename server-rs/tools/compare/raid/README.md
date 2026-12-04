# 渦（Raid）獎勵分配差分

在 cmd-cov 場景（`../cmd-cov/stage.sh`，cr 原版 Ruby、cx Rust，13 個服務）執行：

`python3 raidrw.py SEED N`

- 兩邊資料庫放入假玩家與角色 500–559。
- 每案建一個已結束的渦（profound `900+SEED*100+case`，data 1001、6 或 14，隨機 set_defeat_reward、發現者與擊破者），再給 cq（角色 2）與 0–55 個假角色放 profound_inventories（隨機狀態：解決、失敗、放棄、進行中；隨機分數、傷害；cq 的 reward_state 0 或 1）。
- 以 RaidData 協定送 `cs_request_notice`、`cs_check_profound_reward`、`cs_request_notice`，比對回覆（排名、參加／排名／擊破／發現獎勵的通知字串）與全部資料表。
- 時間欄位用固定時刻寫入兩邊，避免兩次寫入相差一秒造成假差異。

2026-12-04 種子 1（2 案）、3（40 案）：全部一致。
