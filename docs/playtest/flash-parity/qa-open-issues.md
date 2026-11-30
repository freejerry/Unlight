# 驗收腳本待處理問題

> **這是暫時性的追蹤檔。** 倉庫的 Issues 功能未啟用，所以先以檔案記錄。四個問題全部解決後請刪除本檔；個別問題解決時可先刪除對應章節。

以下四個問題是在 `codex/unlight-source-login` 的 `12e1bcd` 上，於雲端環境把 `tools/legacy-web/` 的驗收腳本各跑一輪時發現的。每支腳本只跑了預設案例或文件中第一個可重現的案例，其餘 `--case` 沒有涵蓋。執行環境為 Ruby 2.7.8、Python 3.13、Playwright 內建的 Chrome for Testing 158.0.8127.36（軟體繪圖）。

前三項是驗收腳本的預期值沒有跟上後來的程式改動，第四項是像素取樣的容許值問題。

## 1. 牌組成長驗收腳本仍預期舊的卡面插圖路徑

**受影響腳本**

- `tools/legacy-web/check_source_deck_growth.py`（預設案例）
- `tools/legacy-web/check_source_deck_growth_rare.py --case rare-first`

**現象**

- `check_source_deck_growth.py` 的升級流程全部走完，最後在素材清單斷言失敗：`episode_assets` 只有 `card-art/overlay-episode-5.png` 和 `lobby-deck-growth-art/target-focus.png`，缺少預期的 `/source-login/card-illustration/5001.png`。
- `check_source_deck_growth_rare.py` 在 `assert face_paths <= received_art.keys()` 失敗，缺少 `/source-login/card-illustration/6.png` 與 `10006`–`10009.png`。

**原因**

`95a40c1`（Package original deck cards and align battle presentation）把 1,446 張插圖打包進 `source-login/card-art/`。`source-login/character-card.js` 現在先查 `card-art/index.json` 的 `illustrations`，有打包的卡直接讀 `card-art/illustration-{id}.png`，不再請求 `card-illustration/{id}.png`。這個 commit 沒有更新上述兩支腳本；rare 腳本只有 #1 改成新路徑。

**驗證**

在暫存副本把預期路徑改成 `/source-login/card-art/illustration-{id}.png` 後：

- `check_source_deck_growth.py` 通過（`Original Ruby Deck growth passed`）。
- `check_source_deck_growth_rare.py --case rare-first` 通過（另需放寬像素容許值，見第 4 項）。

**建議**

把 `EPISODE_ART` 與 `face_paths` 的插圖路徑改到 `card-art/illustration-{id}.png`。`EPISODE_ART` 的像素雜湊在新路徑下仍然相符。其餘 `--case` 沒有重跑，可能有同樣的舊路徑。

---

## 2. 武器合成驗收預設案例的 `card_position` 斷言在 `28c0a76` 之後不成立

**受影響腳本**

`tools/legacy-web/check_source_deck_weapon_combine.py`（預設案例 `mineral-and-exp`，種子 `lobby-halls-mutation-fixture.rb weapon-synthesis`，已設定 `UNLIGHT_WEAPON_SYNTHESIS_PLAYER` 與 `weapon-synthesis-qa-rng.rb`）

**現象**

第 238 行斷言失敗：

```
assert weapon[1:8] == (master, normals[1][2], level, exp, "Binder", 0, 0), weapon
AssertionError: (15307, 9005, 0, 1, 5, 'Binder', 0, 2, '72058148088709120', 536881152, 0)
```

合成本身成功（成品 #9005、Lv1、5 EXP），但基底武器的 `card_position` 是 2，腳本預期 0。重跑結果相同。

**原因**

- 種子帳號建立後，三張卡冊武器的 `card_position` 都是 0。
- 伺服器端只有 `Avatar#update_slot_card_deck`（由 `cs_update_slot_card_inventory_info` 觸發）會在執行期寫入 `card_position`，`Avatar#combine` 不會動它。
- `28c0a76`（Persist original Binder order after weapon synthesis）讓客戶端記住退回卡冊的武器順位（`source-login/lobby-deck.js` 的 `rememberWeaponReturns`／`pendingWeaponRanks`），並在重新開啟合成或離開牌組時存回伺服器。預設案例在合成前會先拖入、Reset、Back，再重新進入合成，因此順位被寫回。
- 該 commit 新增了 `binder-rank-*` 案例，但預設案例的斷言沒有更新。

**驗證**

在 `28c0a76` 的前一個 commit（`1d66f63`）上，同一個案例通過（`Original Ruby Deck weapon synthesis verified (mineral-and-exp)`）。

**待確認**

改動後的正確預期值尚未確認（這次實跑為 2）。需要對照原版 Flash 的卡冊順位行為後更新斷言。其餘 `--case` 沒有重跑。

---

## 3. `check_source_lobby.py` 預設流程的斷言已過期

**受影響腳本**

`tools/legacy-web/check_source_lobby.py`（只帶 `--port`、`--database`、`--screens` 的預設流程）

**現象與原因**

1. `check_avatar_assets` 的大廳素材清單斷言失敗：

   ```
   AssertionError: (['/source-login/lobby-art/favorite-stands.json',
     '/source-login/lobby-art/favorite-stands/grunwald.png',
     '/source-login/lobby-art/status-digits.woff'],
    ['/source-login/lobby-art/favorite.png'])
   ```

   - `ef79c5d`（Port Library favorite selection and lobby standing artwork）之後，`source-login/lobby.js` 改為讀 `favorite-stands.json` 再載入該角色的立繪，不再固定載入 `favorite.png`。
   - `c601405`（Align Gem and Exp with the original status font）在 `lobby.css` 加入 `lobby-art/status-digits.woff`。
   - 腳本的 `LOBBY_ART` 與 `check_avatar_assets` 沒有這兩項。

2. 在暫存副本略過上述素材後，下一個斷言（第 7385 行附近）也失敗：腳本預期大廳可見按鈕只有 8 個（`lobby-ap-gauge`、`lobby-friend-open`、`lobby-item-open`、`lobby-main-item-open`、`lobby-option-open`、`lobby-quest-load`、`lobby-record-open`、`lobby-tutorial-open`），而 `lobby.js` 現在另有 `lobby-shop-open`、`lobby-darkroom-open`、`lobby-deck-open`、`lobby-library-open`、`lobby-match-open`。

**範圍**

只追到第二個斷言，後面可能還有其他過期的預期值。帶選項的流程（`--lobby-*`、`--quest-*` 等）沒有執行。

---

## 4. 卡面「五項材料」像素取樣在 Chromium 158 差 2 個色階而逾時

**受影響腳本**

- `tools/legacy-web/check_source_library.py`（`r2-five-materials`）
- `tools/legacy-web/check_source_hall_mutations.py --case all`（暗房預覽）
- `tools/legacy-web/check_source_deck_growth_rare.py --case rare-first`（`r1-five-materials`）

**現象**

三支都在 `check_source_lobby.py` 的 `canvas_rgb` 等待 16 秒後逾時。取樣點為 y=36、x=(55, 60, 90, 118, 153)，預期 `[(229,0,0), (76,102,76), (76,0,102), (102,76,76), (76,102,76)]`，容許值 1。

從圖書館的截圖量到的實際值：四個點完全相符，x=90 為 `(75, 0, 100)`，藍色差 2。卡面本身正常繪出。

**環境**

Chrome for Testing 158.0.8127.36（Playwright 內建），軟體繪圖；文件記錄的驗收基線是 Chromium 156。沒有用 156 對照過，版本差異是推測。

**驗證**

在暫存副本把 `canvas_rgb` 的預設 `tolerance` 從 1 改成 2 後：

- `check_source_library.py` 通過。
- `check_source_hall_mutations.py --case all` 通過（shop, darkroom, deck）。
- `check_source_deck_growth_rare.py --case rare-first` 通過這一步（另需修正插圖路徑）。

**建議**

把這組取樣的容許值放寬到 2，或改取樣不落在混色邊緣的座標。
