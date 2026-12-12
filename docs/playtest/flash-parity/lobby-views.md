# 原版大廳子畫面遷移盤點

查核基準為 `Unlight-lobby-integrated` 的 `cc2ef53`、原始 ActionScript／Ruby、雲端繁中 Flex 建置及固定素材鏡像。此處座標指原始 760×680 美術區的舞台或父元件局部座標，Web 容器固定 780×680。以下是唯讀查核，未消耗票券、道具或序號。 [原始舞台](../../../app/client/src/Main.as#L27) · [繁中建置](../../../tools/legacy-build/build.sh#L101)

## 共用進出與建置分支

- LobbyView 等待 ConstData 及 Lobby、Data、GlobalChat，再依玩家狀態進初次創角或大廳。常態圖層為 `BG → LobbyStandChara → AvatarView → Entrance`。進場後才查公告、角色更新、排名、成就及多人求助。 [LobbyView.as](../../../app/client/src/view/LobbyView.as#L131) · [LobbyView.as](../../../app/client/src/view/LobbyView.as#L287)
- EntranceSet 以 named SimpleButton 綁入原始繁中素材。全畫面路徑經 `eventSet → handler → Player.STATE_* → waiting`，慣例播放大廳點擊音 `ulse02.mp3` 並查角色更新。隱藏時先卸舊 listeners 與場景圖層，再由子 view 使用同一登入。正常 Back 結束子 view，依 `checkRaid` 回大廳。`STATE_LOGOUT` 走上層登出。側邊面板與序號留在同一場景。 [EntranceSet.as](../../../app/client/src/view/image/lobby/EntranceSet.as#L52) · [LobbyView.as](../../../app/client/src/view/LobbyView.as#L414) · [LobbyView.as](../../../app/client/src/view/LobbyView.as#L649) · [Click2SE.as](../../../app/client/src/sound/se/Click2SE.as#L9)
- Entrance 進出約 470.6 ms sine-out（`0.8/SPEED`）。Back 是 `AvatarView.exitButton → gene.swf 的 back`，大廳隱藏 Back，AvatarDetailBase 另外隱藏 logout、exit、log。一般大廳 BGM 為 `ulbgm02.mp3`，常用 Back／操作音為 `ulse01.mp3`。 [Entrance.as](../../../app/client/src/view/scene/lobby/Entrance.as#L731) · [AvatarView.as](../../../app/client/src/view/scene/common/AvatarView.as#L427) · [AvatarDetailBase.as](../../../app/client/src/view/image/common/AvatarDetailBase.as#L46) · [LobbyBGM.as](../../../app/client/src/sound/bgm/LobbyBGM.as#L12)
- 目前 TCN 建置實際開啟 `LOCALE_TCN`、`CHARA_COST_DRAW_ON`、`VOICE_ON`、`LOT_ON`、`FRIEND_MAIL_ON`、`WEAPON_COMBINE_ON`、`RAID_EVENT_ON`，並使用 `NOT_PAYMENT`。源碼的無語系 Embed 檔名經建置對應到素材鏡像的繁中 `_ch` 檔名。 [編譯設定起點](../../../app/client/src/Unlight-config_sandbox.xml#L35) · [繁中建置設定套用](../../../tools/legacy-build/build.sh#L109)

| 入口 | 原版實際去向 | 退回 | 音樂 |
| --- | --- | --- | --- |
| `btn_h` 設定 | `STATE_OPTION → OptionView` | Back 回同一大廳 | 大廳 BGM 延續 |
| `btn_g` 牌組 | `STATE_EDIT → DeckEditView` | 保存及等待同步後回大廳 | 大廳 BGM 延續 |
| `btn_c` 圖書館 | `STATE_LIBRARY → LibraryView` | 關故事先回圖書館，Back 回大廳 | 通常延續大廳，故事 `bgm013.mp3` |
| `btn_e` 道具 | `STATE_ITEM → ItemView` | 子 view `_END`，恢復大廳 alerts | 大廳 BGM 延續 |
| `btn_i` 商店 | `STATE_SHOP → ShopView(stage,0)` | 子 view `_END`，恢復大廳 alerts | 大廳 BGM 延續 |
| `btn_j` 暗房 | `STATE_LOT → LotView` | 收尾後回大廳 | 先停大廳，暗房 `bgm012.mp3` |
| `btn_serial` 序號 | `SerialInputPanel` | 關閉恢復 TopView | 延續 |
| 右側 `btn_achi` 紀錄 | `AchievementListView` | 收合回同一大廳 | 延續 |
| 右側 `btn_f_list` 好友 | `FriendListView` | 停更新 timer，收合 | 延續 |
| 右側 `btn_map_item` 道具 | `ItemListView` | 速查面板橫向滑出 | 延續 |
| `btn_info` | `EventInfoPanel` | 事件資訊面板收合。繁中 `entrance_ch.swf` 把按鈕放在舞台外，玩家點不到 | 延續 |

[全場景入口與返回](../../../app/client/src/view/LobbyView.as#L484) · [設定與牌組](../../../app/client/src/view/LobbyView.as#L784) · [道具與商店](../../../app/client/src/view/LobbyView.as#L915) · [暗房與圖書館](../../../app/client/src/view/LobbyView.as#L1060) · [序號與事件資訊入口](../../../app/client/src/view/scene/lobby/Entrance.as#L763)

## 大廳入口點擊範圍

- 2026-12-05 依 `entrance.swf` 各 DefineButton2 的 hitTest 記錄重做：DUEL、QUEST、RAID 是半徑 80 px 的圓（shape 20，RAID 另縮放 1.0006），新版原本是 156 px 方塊，四角多、圓邊少。ITEM 除了 112 px 方塊還有 124×124 的 shape 77，所以 ITEM 圖下方到 y 156 的字帶也會亮；暗房寬 208（不是 grid 的 216）；設定是 (536,160) 104×32，教學是 (640,160) 120×32，原本只有 97×29、113×26；序號 104×24。外框 `li` 不再接滑鼠，只有按鈕本身是點擊範圍，按鈕不再有 8px 圓角。
- 量測方式：新的游標比對腳本讀 Ruffle 播放器的 CSS 游標（SimpleButton 上會變成 pointer），與新版 `elementFromPoint` 的游標逐點比對。大廳 195 點網格原本 8 點不同。修正後剩下的差異都在 Ruffle 自身：它的圓形 hitTest 在對角方向到 84 px、下方到 82 px，並把右緣算進去，與 SWF 幾何不符，新版照 SWF 幾何。

## 大廳 AP 懸停與到期

- 原版 `social_ap.swf` 提供 AP 心形。提示由 ActionScript 建立，舞台固定右緣 `x=760`、上緣 `y=610`、高 20 px，依滿值、秒、分、時使用寬 120、158、176、196 px。使用原版 `minchoB` 10 px、1 px 字距、黑底與淺灰邊。滑入與滑出都以 200 ms sine-out 淡變，沒有播放音效，也不依全域工具提示開關改變。新版保留心形圖層並提供鍵盤焦點。[原版尺寸及動作](../../../app/client/src/view/image/common/ActionPointGauge.as#L268) · [原版樣式](../../../app/client/data/css/UL.css.cn#L1378) · [新版樣式](../../../source-login/lobby-ap-tooltip.css)
- 倒數以已驗證的時間快照為錨，每秒更新文字。原版 `SC17` 回傳現有 AP 及整秒剩餘時間，`SC18` 提供上限，`SC45` 提供回復間隔。滿值或溢出顯示「現在的AP是最大值。」到零仍未回復時暫顯原版回復間隔。Ruby 截去小數秒，新版以該次回覆起算再等過最後一秒，沿用 2 秒節流送 `CS17`。只在 Ruby 回覆後改變數字和心形。[原版大廳更新入口](../../../app/client/src/controller/LobbyCtrl.as#L619) · [Ruby 回復規則](../../../app/server/src/model/avatar.rb#L1611) · [新版倒數](../../../source-login/lobby-ap-tooltip.js)

## 設定

- `Option` 標題基點 `(15,5)`，繁中「選項設定」偏移 `(+85,+7)`。背景用 `option/config.swf`，鏡像繁中 `option/config_ch.swf`，73,595 bytes、SHA-256 `2e9e56e2e17697194309e6fe37f73fcff5d6e5c460a18d8841e79f59ca65f077`。容器有背景、HelpPanel、SoundPanel 和共用 `PL_AVATAR_MATCH`。Back 按下播放 Click、轉 `STATE_LOBBY`。原標題淡入 470.6ms，退出標題及容器 1 秒 sine-out，再清理 avatar 和 listeners。 [OptionView.as](../../../app/client/src/view/OptionView.as#L65) · [OptionView.as](../../../app/client/src/view/OptionView.as#L149) · [Options BG.as](../../../app/client/src/view/image/option/BG.as#L18)
- Help Option 為 `(230,100) 300×100`，繁中「顯示工具提示」「顯示箭形符號嚮導」。Sound Option 為 `(230,210) 300×225`，VOICE_ON 時高度 +50。BGM／SE／VOICE slider 寬 200、0–100、刻度 10，拖動與 change 均直接更新。`SharedObject("volume")` 三音預設 50、help/arrow=true。工具提示 setter 同步全域 ToolTipManager。設定是本機偏好，入口另做有限流的 Lobby AvatarUpdateCheck，Ruby 呼叫 `avatar.update_check`。 [HelpPanel.as](../../../app/client/src/view/image/option/HelpPanel.as#L97) · [SoundPanel.as](../../../app/client/src/view/image/option/SoundPanel.as#L53) · [Option.as](../../../app/client/src/model/Option.as#L32) · [LobbyCtrl.as](../../../app/client/src/controller/LobbyCtrl.as#L619) · [Lobby Ruby controller](../../../app/server/src/controller/lobby_controller.rb#L167)

- 游標網格（2026-12-05）：Halo CheckBox 與 HSlider 在 Flash 是箭頭游標，新版原本是手形，已改；其餘 1,326 點一致。

- 全域按鍵（2026-12-05）：`MainView.startTitle` 在 RELEASE 版從標題起監聽舞台 `KEY_DOWN`，F1 切換 `Option.help`（存入 `toolTip`、通知設定頁），F12 進全螢幕。新版原本都沒有，現在 F1 同樣切換提示設定並同步設定頁勾選框。F12 照 `fullScreenSourceRect` (0,0,760,680)：整頁全螢幕，以 CSS `zoom` 把 760×680 等比放大到螢幕較短的一邊、置中、其餘黑底，舞台右側 20 px 灰邊裁掉。縮放後瀏覽器的游標與方框座標是螢幕像素，新版以 `stage-zoom.js`（`stageRect`／`stagePoint`）集中換回舞台像素，提示、道具窗、確認窗、牌組拖曳與九宮格畫布都經過它。Flash 的 `FULL_SCREEN`（非 INTERACTIVE）不接受打字，新版全螢幕時也擋下文字輸入。1600×1360 視窗（放大 2 倍）實測大廳、道具頁、道具窗、牌組拖曳中的卡影與提示、建房窗與展開的選單，縮回一半後與一般模式逐點相同，只差文字反鋸齒。
- Flex 按鈕游標（2026-12-05）：mx `Button`、`ComboBox`、`TabNavigator` 分頁、`TitleWindow` 關閉鈕與 `HSlider` 都沒有 `buttonMode`（Flex 只有 `LinkButton` 開啟），Flash 是箭頭。建房窗的 Ruffle 網格證實後，一併把登入鈕、各確認窗的 Yes／No、商店與道具確認、序號視窗（關閉、分頁、送出）、好友邀請（複製、關閉）、戰績分類選單、成就選單、搜索結果 OK 與時間滑桿、Raid 的 Flex 鈕、選單與關閉鈕改成箭頭。「Create New Account」是 `LinkButton`，維持手形。之後以 Ruffle 逐點比對：序號視窗 315 點一致；戰績視窗 783 點中，各列的技能皮是 SimpleButton（手形），`AchievementClip` 兩個 Label 只擴大點擊範圍、不是手形，所以最後一列下方與皮右側是箭頭。新版原本整個 Label 範圍都是手形，現在點擊範圍不變、只在各列的皮上是手形，與 Flash 一致（只差 Ruffle 的 1 px 右偏）。

## 牌組

- 成本版使用 `edit_deck_base_cost_ch.swf`、`deckcase.swf` 與卡片素材。主容器有背景、卡詳情、Binder、Deck、排序／篩選，合成容器、角色／標題及複製確認在較高 stage 深度。Binder 裁切 `(5,42) 652×382`，卡格步距 `88×122`，Deck 容器 `(215,443)`，標題 `(15,5)`。進場約 470.6ms。 [DeckEditView.as](../../../app/client/src/view/DeckEditView.as#L271) · [BinderArea.as](../../../app/client/src/view/scene/edit/BinderArea.as#L87) · [DeckArea.as](../../../app/client/src/view/scene/edit/DeckArea.as#L121) · [Deck BG.as](../../../app/client/src/view/image/edit/BG.as#L16)
- 角色／武器／事件／怪物／其他入口，怪物和其他共享部分角色資料區。Deck 左右切換與 Binder 各自分頁。選卡、拖放、刪除、合成／系譜／複製有不同 handler。編輯頁箭頭只切換瀏覽中的牌組。「設定目前牌組」在此版本留於註解。原版 Back 經 `DeckEditor.finalize` 存檔，庫存仍在同步時顯示原 loading。新版已在實際牌組頁接入角色與支援的武器、事件卡拖放，按 Back 才將草稿送原服。 [原版分頁](../../../app/client/src/view/DeckEditView.as#L505) · [原版存檔](../../../app/client/src/model/DeckEditor.as#L758) · [新版編輯](../../../source-login/lobby-deck.js) · [目前逐項驗收](#牌組商店與暗房的瀏覽驗收)
- 同副牌組在角色、怪物或其他分頁放滿三張時才能拖曳互換兩席。武器及事件卡跟隨各自角色，怪物無法換到首位。卡冊角色拖到有空位的牌組時加到末尾，滿三張時滑回卡冊。單張拖回卡冊時，移除位置後方的角色、武器與事件卡依原順序往前補。原版會比較剩餘最後一張人類卡與最後一張怪物卡的原站位，決定混編牌組是否整副退回卡冊。牌組本身保留。大廳立繪取自圖書館的最愛角色設定。 [原版換位](../../../app/client/src/view/scene/edit/BaseDeckClip.as#L377) · [原版補位](../../../app/client/src/model/CharaCardDeck.as#L245) · [原版混編判定](../../../app/client/src/model/CharaCardDeck.as#L333) · [立繪實跑](/workspace/shared/unlight-web-port/flash-parity/lobby-stand-deck-order/original-flash/README.md)
- 牌組 COST 顯示角色成本補正與附掛武器、事件卡加總。Ruby 保存的 `max_cost` 預設為 45，每次牌組升級加一。原版編輯器只顯示總值，拖入與存檔沒有套用該欄位作為門檻。對戰房間建立、加入與快速對戰另依所屬頻道的 COST 規則檢查。每席的原始值依補正套用黃或紅，額外補正保留白色。武器及事件卡的右側 COST 值顯示原版滑鼠提示：Flex `ToolTip` 的可見外框從游標 + (14, 23) 起，靠右時停在距舞台右緣 3 px 處，底下是 95% 黑底，細節見[狀態效果圖示的說明提示](multiplayer.md#狀態效果圖示)。 [原版顯示](../../../app/client/src/view/scene/edit/DeckArea.as#L554) · [Ruby 牌組數值](../../../app/server/src/model/chara_card_deck.rb#L510) · [原版頻道規則](../../../app/client/src/model/Channel.as#L249) · [新版提示實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-confirmations/native-deck-weapon-cost-tooltip.png)
- 角色、怪物和其他卡右側的詳情牌面可翻面，武器和事件卡維持單面。使用原版卡背、300 毫秒旋轉及 `ulse23.mp3`。選過其他卡再回到同一卡號時，保留正反面與所選技能。實跑以古魯瓦爾多 Lv2 驗證點擊翻背、查看第二項技能、切離再切回、鍵盤翻回正面，全程不送存檔。 [原版詳情](../../../app/client/src/view/scene/edit/DataArea.as#L701) · [原版翻面](../../../app/client/src/view/scene/common/CharaCardClip.as#L853) · [新版實跑](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-confirmations/native-mutation-evidence.json)
- 牌組底部各卡位的成本隨卡匣及分類狀態更新。新進牌組時切武器／事件仍可看到已占用卡位的成本，於武器分頁經空牌組前後切換時依原版清除，回角色分頁恢復。鄰側卡匣的露出分頁保留原版命中區。角色、武器及事件卡主檔一次讀取失敗會重試缺少的定義。多個批次只取得部分資料時，已確認資料保留，需缺漏資料驗證的寫入維持停用。 [原版 DeckArea](../../../app/client/src/view/scene/edit/DeckArea.as) · [實拍與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-control-audit/README.md)
- 相鄰牌組依原始舞台中心、15° 視角及卡匣 Y 軸角度投影。舊網頁與 Ruffle 的平面卡匣會重疊。新版右側預覽最右到 x555.23，側欄從 x566 開始。點白色紙面保持原頁，側籤切換分類，左下箭頭循環切換瀏覽中的牌組。用隔離原服的預設三副及已購買第四副逐副實測，瀏覽與 Back 都保留已存牌組。原服上限為十副可出戰牌組。 [原版相機](../../../app/client/src/view/MainView.as#L90) · [原版開放規則](../../../app/server/src/model/avatar.rb) · [新版七組對照](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-carousel-perspective/README.md)
- 古魯瓦爾多 Lv2 #22 在卡冊可選取並查看原始卡面。已有 Lv1 #21 時，把 Lv2 拖到有效牌位，放開才顯示「警告」與「無法放入相同的角色」，播放 `ulse02` 並讓卡片滑回。警告視窗為 `(303,290) 174×100`，阻擋操作直到確認。兩版的卡冊與牌組存檔均維持原值。Ruby 另在 `SC34(17)` 回覆「牌組裡已有同樣的角色卡」。 [原版條件](../../../app/client/src/model/CharaCardDeck.as#L280) · [Lv2 卡面並排](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-grunwald-controls/grunwald-lv2-comparison.png) · [警告並排](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-grunwald-controls/duplicate-grunwald-comparison.png)
- 共用 `AvatarView` 的 Gem 與 Exp 沿用同一個繁中裝置字型與 12px 基線，分別右齊到 `x=357` 和 `x=587`。大廳與牌組皆已實測，包含十位數 Gem 和最高等級的 Exp。Exp 斜線在 Chromium 與原版尚有 1px 反鋸齒差異。 [原版狀態列](../../../app/client/src/view/scene/common/AvatarView.as#L321) · [底欄並排與量測](/workspace/shared/unlight-web-port/flash-parity/lobby-status-gem-baseline/native/README.md)
- 逐筆核對原版牌組卡表，封裝 1,445 張角色、怪物及其他 `CharaCards`、351 張武器卡和全部 105 張事件卡。角色圖原始 SWF 位元組相同才共用檔案。事件卡圖依原版 `EventCard` 到實體 `ActionCard` 的對應匯出。查過的鏡像缺少 124 個卡號引用的 82 個卡面 SWF 路徑。81 張轉生卡及 42 張武器在固定版一般流程未找到入口。巴克貝亞德有繁中活動關卡，卡面和立繪皆缺。 [缺檔與可達性盤點](missing-card-art.md) · [角色與怪物索引](../../../source-login/card-art/index.json) · [武器索引](../../../source-login/lobby-deck-weapon-art/index.json) · [事件卡索引](../../../source-login/lobby-deck-art/event-actions.json)

- 2026-12-03 盤點補上牌組的 STORY 鈕：`DeckEditView` 把 `BG.story` 交給角色資料區，`DataArea.showCard` 在選中卡片 `bookExist` 時顯示它，按下開 `CharaCardClip.pushStoryHandler` 的 `StoryClip`。新版原本沒有這個鈕。現在從 `edit_deck_base_cost_ch.swf` 匯出 `story` 鈕（`(584,584)` 65×57），只在角色分頁且該卡有故事時出現，閱讀器沿用圖書館的故事閱讀（含求援暫停與故事曲）。兩版都以持有艾伯李斯特 R1（卡 6）的帳號選卡，鈕的位置與圖樣一致，新版按下開啟「泥濘」，關閉回到原畫面。 [Flash 與新版](images/deck-story-button-flash-vs-new.jpg)
- 2026-12-03 盤點補上牌組的「CARD+1」複製券：`DeckEditView` 把 `BG.dupe`（深度 43，在 STORY 鈕之下）交給角色資料區，`DataArea.dupeVisibleUpdate` 在卡片稀有度小於 6、不是租借卡（kind 12）且持有複製券（道具 10）時顯示它與 `(553,639)` 128×32 的「持有數N」；租借卡不改變兩者原本的狀態，裝備與事件分頁兩者都藏，回到角色分頁再依選中卡片顯示。按下播 `SE.playClick`，開 `DupeSendPanel`（`(255,230)` 250×150、「確認」「是否複製這張卡片嗎？」、Yes `(40,100)` 與 No `(150,100)`，不變暗、Yes/No 不播音效）。Yes 送 Lobby CS31 `cs_copy_card(卡號)`；Ruby 依序回 SC28（用掉一張券）、SC31（新卡）、SC40 `sc_copy_card_success`，Flash 跳「訊息／已成功複製卡片。」並重載卡冊與券數，失敗是錯誤 73 的「警告」。新版原本沒有這個功能，現在 `session.sendLobbyCopyCard` 送 CS31，SC40 與錯誤 73 以大廳事件回到牌組畫面。驗證：`SEED_ITEMS=10,10`（`match-3v3-fixture.rb` 新參數）加角色卡 1，兩版畫面一致（面板外框是使用者要求的九宮格）；新版連續複製兩次後卡冊從 0/1 變 2/3、鈕在券用完後消失，SQLite 確認卡 1 有三張、兩張券都是 state 2。Flash 切到裝備分頁再回角色分頁，鈕與持有數都重新出現，新版相同。 [Flash 與新版](images/deck-dupe-flash-vs-new.jpg)
- 2026-12-03 盤點補上牌組的「reset」鈕（`BG.deckdelete`）：`DeckEditView.pushDeleteButtonHandler` 播 `SE.playClick` 後執行 `DeckEditor.deleteDeck`，渦（Raid）中的牌組跳 `CharaCardDeck.checkUseRaidDuel` 的「警告／由於正在參與渦的戰鬥所以無法變更」，否則從最後一個站位起把全部角色連同裝備退回卡冊，牌組本身保留。新版原本把這個鈕停用。現在依同樣順序建立退回草稿，按 Back 才送原版命令，與拖出卡片相同。兩版以 `[1,11,21]` 牌組按 reset 後畫面一致，按 Back 後 SQLite 三張卡都回到 Binder、三副牌組仍在。 [Flash 與新版](images/deck-reset-flash-vs-new.jpg)
- 2026-12-03 盤點補上牌組改名：`DeckArea._name` 是 `ValidTextInput`（`(80,636)` 110×17、最多 23 字、不收 `"` 與 `,`），點下會全選，按 Enter 由 `DeckEditor.renameDeck` 改本機牌組名並由 `LobbyServer` 送 Lobby CS7 `cs_update_deck_name(index, name)`（沒有回覆，渦中的牌組跳「由於正在參與渦的戰鬥所以無法變更」）。切換牌組時欄位重讀，未按 Enter 的修改會消失。新版原本只顯示名稱，現在換成同位置的輸入欄並送 CS7。兩版點名稱後輸入「AB」再按 Enter，畫面一致，按 Back 後 SQLite 的 Deck 1 都變成「AB」；新版輸入的 `"` 與 `,` 會被濾掉，切到下一副再回來仍是「AB」。 [Flash 與新版](images/deck-rename-flash-vs-new.jpg)

- 游標網格（2026-12-05，1,326 點）：卡冊與牌組內的卡片是沒有 buttonMode 的 clip，Flash 一直是箭頭，新版原本是手形，已改。卡冊上一頁／下一頁是 `BG` 的 SimpleButton，只有一頁時仍可懸停（手形與 over 圖），按了頁碼不變；新版原本停用它們，現在保留可按、翻頁不動作。Ruffle 不畫兩側牌組的 3D 斜面，所以右側牌組一帶的差異不算。 [原版翻頁](../../../app/client/src/view/DeckEditView.as#L646) · [原版按鈕](../../../app/client/src/view/image/edit/BG.as#L101)
- 卡冊滾輪（2026-12-05）：`BinderArea.mouseWheelHandler` 只在 `MouseEvent.delta` 大於等於 3 時翻上一頁、小於等於 -3 時翻下一頁，頭尾循環，不播音效。Flash Player 外掛的 delta 是瀏覽器 wheelDelta 除以 40（滾一格 120 → 3），觸控板的小步不會翻頁。新版原本任何 deltaY 都翻頁，現在照同樣換算（`flashWheelDelta`）。40 張卡（3 頁）實測：右箭頭兩版都從 1/3 到 2/3；Flash（Ruffle）往下滾 300px 翻到 2/3、滾 4px 不動，新版相同。Ruffle 把 100px 算成小於 3 的 delta，換算比例不能當基準，方向與門檻一致。 [原版滾輪](../../../app/client/src/view/scene/edit/BinderArea.as#L548)
- 成長面板（2026-12-05，游標網格與逐點懸停）：`RequirementsView` 的目標卡是沒有 buttonMode 的 `CharaCardClip`，卡面是箭頭；它下面 `compo_cardbase` 的 SimpleButton（卡片比例下 -4,-4 183×257）露出的邊（卡片下緣 y280–289）才是手形。新版原本整張卡都是手形，現在卡面箭頭、外框手形。來源大卡、目標卡、材料卡與結果卡都是 `_EDIT_HELP`，懸停顯示「所擁有的角色卡。」（外框也算這張卡），新版原本沒有。選中配方後右下的大卡（`_cccSelect`）由 `getShowThread` 顯示，與牌組右側卡相同：懸停出銀色 CLICK、點擊翻到技能面；卡面本身沒有提示，名稱與 HP／ATK／DEF 的 Label 各有「角色名稱。」「角色的最大生命值」等提示。新版原本是靜態卡面，現在用牌組右側同一套翻面元件，兩版懸停、提示與翻面後畫面一致。 [原版成長樹](../../../app/client/src/view/RequirementsView.as#L363) · [原版卡片提示](../../../app/client/src/view/scene/common/CharaCardClip.as#L251)
- 選了卡片的牌組頁（2026-12-05，游標網格與懸停）：右側大卡（`DataArea`，`getShowThread`）的名稱與 HP／ATK／DEF Label 有「角色名稱。」「角色的最大生命值」等提示，游標停在 Label 上時 CLICK 提示不出現，點 Label 仍會翻面；新版原本沒有這四個提示，現在與成長面板的大卡共用。卡冊的 `_binderBase` 是沒有圖形的 UIComponent，只有卡片接收滑鼠與滾輪；新版原本整個 652×382 卡冊區都接收，蓋住大卡左側 x580–657，使那裡點不到翻面，已改成只有卡片接收。右側資料欄（`_status`）都是可選取的 mx `Text`，整格是 I 形游標（ID 欄高 49），新版照做。reset 的點擊形狀依 `edit_deck_base` 是 (220,634) 56×20，比圖小，新版照 SWF。牌組左右箭頭上緣 y632–639 在 Ruffle 是箭頭，是 Ruffle 把兩側牌盒畫平後的範圍蓋住，與右下 x550–650 的差異同屬已知項目。
- 武器合成面板游標網格（2026-12-05，598 點）：合成時的卡冊翻頁鈕與牌組頁相同，都是 `BG.binderPrev/binderNext`，只有一頁時仍是手形且按了不動；`DeckEditView` 的處理只改頁碼、不播音效。新版原本在單頁時停用並變暗、翻頁時播點擊音，已改。合成時牌組名稱輸入框原本仍在面板下接收滑鼠（I 形游標），現在與牌組一起隱藏。其餘一致。
- 武器合成卡冊滾輪（2026-12-05）：合成時的卡冊就是 `DeckEditView` 的武器 `BinderArea`，`init` 掛的 `MOUSE_WHEEL` 仍在，delta 3 以上翻一頁、頭尾循環、不播音效。新版原本沒有接滾輪，現在與牌組卡冊相同。
- 圖書館游標格點（2026-12-05，598 點）全數一致，只有 x=712 與 760 兩欄差一格：Back 的點擊形狀依 `gene.swf` 是 (712,0) 48×32，新版相同，Ruffle 量測整體向右偏 1px。

## 圖書館及故事

- `library_cost_ch.swf` 是選定繁中成本版，`getcard.swf`、`story_title.swf`、`btn_deco.swf` 等支援卡片與故事記號。標題 `(15,5)`、翻譯偏移 `(+80,+7)`，角色列表 `(20,132)`、故事列表 `(272,130)`，共用 `PL_AVATAR_EDIT`。初始 tab2 角色卡，含 Unlight／復活次分類、角色故事與怪物卡。原始任務故事 tab 直接禁止滑鼠操作。入場與各退場段以約 470.6ms tween。 [LibraryView.as](../../../app/client/src/view/LibraryView.as#L112) · [LibraryView.as](../../../app/client/src/view/LibraryView.as#L327) · [Library BG.as](../../../app/client/src/view/image/library/BG.as#L34) · [CharaCardListScene.as](../../../app/client/src/view/scene/library/CharaCardListScene.as#L1408) · [CharaStoryListScene.as](../../../app/client/src/view/scene/library/CharaStoryListScene.as#L34)
- 選卡和翻頁取真正卡集。故事按鈕依 `bookExist` 顯示，進 `StoryClip`、`story/story.swf` 和故事 BGM，關閉回同一個圖書館畫面。閱讀進度由 `StoryTextArea` 保存至關窗。最愛另有原服寫入。 [DataArea.as](../../../app/client/src/view/scene/edit/DataArea.as#L994) · [CharaCardClip.as](../../../app/client/src/view/scene/common/CharaCardClip.as#L1271) · [StoryClip.as](../../../app/client/src/view/scene/common/StoryClip.as#L69) · [StoryTextArea.as](../../../app/client/src/view/scene/common/StoryTextArea.as#L201)

### 圖書館首段瀏覽

- 從正式大廳 `btn_c` 進入，同樣先做角色刷新及 `CS25(0)` 查詢。原圖、控制、卡片標記、故事臉圖與字型沿用繁中 SWF。`PL_AVATAR_EDIT` 的底部狀態列使用登入名稱、Gems、AP 與星星。Back 等原版的退場段後恢復大廳入口焦點，音樂及四條登入連線延續。 [原版轉場](../../../app/client/src/view/LibraryView.as#L180) · [素材來源](../../../source-login/lobby-library-art/index.json)
- 普通、復活和怪物名冊用原版順序、持有卡及任務旗標決定標記與可選角色。固定帳號驗未持有的艾伯李斯特 Lv2、Lv1 與 R2 詳情、前後翻頁、復活卡、蝙蝠和登入最愛標記。人物故事列表顯示 R1「泥濘」與 R2「晚餐會」，任務故事分頁維持原版停用狀態。瀏覽期間存檔維持原值。 [重跑步驟](qa.md#重跑圖書館瀏覽) · [兩版畫面與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-library-premium/library/README.md)

### 故事閱讀

- 持有艾伯李斯特 R2 的固定帳號從卡片 STORY 按鈕讀取 #12「晚餐會」，也可從年代列表開啟 #1「泥濘」。鎖定的 #4、#14 保留標題，點擊時不送內文請求。兩篇透過已認證的 Data `CS6`／`SC10` 讀取；回覆的繁中內容與 Ruby 原表逐位元組一致。本次登入重開已取得的篇章時沿用快取。 [原版 Data 控制器](../../../app/server/src/controller/data_controller.rb) · [兩版畫面與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-story-reader/README.md)
- 固定舞台依原版 `StoryClip` 疊入 200 ms 黑幕、`(20,96) 720×512` 插畫及 `(38,113) 695×475` 文字區。閱讀先顯示標題，點文字區逐字揭示一句，再按可完成正在揭示的句子。關閉後回到原分頁與選取。故事曲 `bgm013.mp3` 和大廳曲 `ulbgm02.mp3` 切換時，原曲各以十步、共一秒淡出。閱讀期間保持四條登入連線，原服沒有已讀寫入。 [閱讀器原碼](../../../app/client/src/view/scene/common/StoryClip.as) · [文字原碼](../../../app/client/src/view/scene/common/StoryTextArea.as) · [關閉及音訊驗收](/workspace/shared/unlight-web-port/flash-parity/lobby-story-reader/README.md)
- 兩版「晚餐會」的第一句在同一位置換行，下一個閱讀區塊皆從第 18 句「每一位都是有權勢者的女兒吧。」開始。繁中 Flash 與 Chromium 的文字抗鋸齒、正文像素基線仍略有差異。 [逐句與段落畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-story-reader/README.md)
- 302 篇繁中資料對應 299 個原始插畫檔，依來源雜湊載入實際 JPEG 或無損位圖。`ch40_c.swf` 與其餘素材都依原版 `BaseLoadImage` 顯示首格。字型沿用繁中原始標題及內文子集。 [插畫來源](../../../source-login/lobby-story-art/illustration-sources.json) · [字型與外框來源](../../../source-login/lobby-story-art/index.json) · [原版載入時停格](../../../app/client/src/view/image/BaseLoadImage.as#L92)

### 最愛角色與大廳立繪

- **全角色立繪對照（2026-12-05）。** `tools/legacy-web/capture_lobby_favorites.py` 把 `favorite-stands.json` 的 102 個角色（含復活角色 4001 起）逐一寫進隔離帳號的 `favorite_chara_id`，分別登入新版與 Ruffle 中的原版 Flash 拍大廳。立繪範圍（舞台 x 0–300、y 80–330）每個角色差超過 40 階的像素都是 0.71%，全落在 Flash 除錯版左上角的 `GCS[...]` 連線字樣上，立繪本身一致。
- 原版最愛按鈕在持有的角色列 `(512,134)` 起，每列相隔 24 px。選中位置顯示原版靜態標記，未持有角色及怪物無可按的最愛入口。點擊立即送出 Lobby `CS43`，Ruby 保存 `avatars.favorite_chara_id` 後以 `SC63` 回傳同一 ID，這時才換標記。Back 只返回大廳。新版等待回覆時避免重複送出。 [Flash 清單與按鈕](../../../app/client/src/view/scene/library/CharaCardListScene.as#L1619) · [Ruby 寫入](../../../app/server/src/model/avatar.rb#L4927) · [兩版畫面與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-library-favorite/README.md)
- 大廳從圖書館設定的最愛角色 ID 載入 `Charactor.lobbyImage` 的 `up` 素材，外層依原版從 x−580 滑到 x−80、y80。兩版測例維持牌組首位為古魯瓦爾多 #21，同時在最愛設定依序選取艾伯李斯特 `1` 與復活艾伯李斯特 `4001`。重新登入保留 `4001`。 [Flash 大廳立繪](../../../app/client/src/view/scene/lobby/LobbyStandChara.as#L78) · [立繪素材來源](../../../source-login/lobby-art/favorite-stands.json) · [重跑驗收](qa.md#重跑圖書館最愛角色)

### 戰果圖切換

- 角色列同時有持有角色卡及相符的肖像券才出現 A／B，原始命中區為 16×16，第一列在 `(192,135)`，每列相隔 24 px。切換不播放音效。Ruby 在同一肖像券的實體列保存 A `0` 或 B `1`，保留道具及最愛角色 ID。沒有配對券的布列依斯維持原樣。 [Flash 角色列](../../../app/client/src/view/scene/library/CharaCardListScene.as#L1652) · [Ruby 寫入](../../../app/server/src/model/avatar.rb#L4935)
- Flash 點擊時立即改變標記。新版在 Lobby `CS44` 後等同一連線的 `CS3`／`SC35` 順序回覆，再更新當次登入顯示。重新登入用 Data `SC6` 讀回原服保存的道具狀態。離開圖書館時，最愛角色依目前選擇載入一般 `up` 或原版 `_res0` 立繪。 [Flash 切換](../../../app/client/src/view/scene/library/CharaCardListScene.as#L1737) · [原服命令](../../../app/server/src/controller/lobby_controller.rb#L437) · [實拍、存檔及重跑證據](/workspace/shared/unlight-web-port/flash-parity/lobby-library-result/README.md)
- 古魯瓦爾多的 A 立繪採用原版 `up` 的內嵌位圖與座標。以舞台 `(0,203)` 至 `(295,433)` 為取樣範圍，與 Flash 完全一致的像素由 61.601% 提高到 96.859%，差距在一個 RGB 色階內的比例為 98.609%。數值適用於這次立繪局部取樣。 [素材清單](../../../source-login/lobby-art/favorite-stands.json) · [大廳 A 實拍並排](/workspace/shared/unlight-web-port/flash-parity/lobby-library-result/lobby-a-reset-packaged-bitmap-comparison.png)

## 道具與外觀

- **全部外觀部件已兩版對照（2026-12-05）。** `tools/legacy-web/capture_avatar_parts.py` 把 `AvatarParts.csv` 的 824 個部件依類型輪流排成 150 套服裝，逐套寫進隔離資料庫，再分別登入新版與 Ruffle 中的原版 Flash 拍大廳角色。對照找到並修正兩處：
  - 164 個部件影片（趴頭娃娃、手提公仔、妖精、部分髮型等）第一格是 `gotoAndStop(起始 + Math.floor(Math.random() * N))`，每次載入亂數停在 N 種樣式之一。新版原本只有匯出時碰巧停到的一格。現在 `extract_avatar_variants.py` 用 FFDec 讀出各影片的亂數範圍（`source-login/avatar-variants.json`，共 1,991 種樣式），`AvatarAssetExport.as` 以 `名稱@格` 逐格匯出，圖集 `index.json` 帶 `variants`；`lobby-avatar.js` 照 `AvatarClip.CASHED_CONTAINER`（以裝備清單為鍵、整頁共用）為每套清單各擲一次亂數。
  - `AvatarClip` 的 `DrawThread` 把部件容器畫進快取圖後，1 秒後又不清空再畫一次，半透明邊緣因此比單次合成深。新版改為先合成再畫兩次。
  - 結果：每套挑選最接近 Flash 的樣式後，角色區差超過 40 階的像素中位數 0.50%、最多 0.92%，只在輪廓的反鋸齒與大廳動畫的 5/5 徽章上（之前有亂數部件的服裝最多 4.77%）。其餘多幀但沒有影格腳本的 11 個影片兩格相同，不影響畫面。

- `btn_e` 是整頁 `ItemView`。繁中 `item_inventory_ch.swf` 置於 `(0,0)`，`item_panel`／`item_base` 支援分類、列表、卡格及操作。道具／身體／衣服／飾品，預設第一頁。道具列表 `(24,104)`、部件數 `(449,630)`，共用 `PL_AVATAR_QUEST`。入退場 tween 約 470.6ms，入場程式在 join 之後才掛主容器，不能直接據該值推斷每層可見順序。 [ItemView.as](../../../app/client/src/view/ItemView.as#L74) · [ItemView.as](../../../app/client/src/view/ItemView.as#L220) · [ItemInventoryImage.as](../../../app/client/src/view/image/item/ItemInventoryImage.as#L23) · [ItemListPanel.as](../../../app/client/src/view/scene/item/ItemListPanel.as#L55)
- 固定繁中道具頁依序是虛擬人物、任務、對戰、突擊、特殊。只按原版主分類放入整頁，類型 5 歸特殊。原版道具格每頁 5×3，子分類與翻頁用 `item_panel_ch` 的命名按鈕。道具沿用已認證的實體庫存，外觀頁從 `SC6`／`SC4` 保留實體部件、裝備位元、期限及容量。整合原版 456 筆道具與 824 筆部件。資產清單記錄超出原影片範圍的 14 筆既有畫格引用，以原檔末幀顯示。[素材與座標盤點](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-source/source-audit.md) · [登入庫存欄位](../../../app/server/src/protocol/command/datacommand.rb#L187) · [原始資料及圖集](../../../source-login/item-inventory-art/index.json)
- **Flash 實跑。** 從大廳原大型 `btn_e` 進整頁道具，經黑色過場進場。切四個外層分頁再按 `(736,16)` 返回大廳。入口實測送出 Lobby `CS17` 和 `CS25(0)`。全程保留既有 Lobby 與 Data，隔離角色的實體道具、六件外觀及付款列一致。Ruffle 的同一個音訊 context 持續運作。[四個完整畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-source/original-four-tabs.png) · [原版進出證據](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-source/README.md)
- **新版實跑。** 接入大廳實際入口與原版黑幕，核對四個外層分頁與各子分類、魔女秘藥詳情、空對戰分頁、容量 `6/30` 及同登入返回。入場實測 `CS17` 後送 `CS25(0)`，瀏覽期間無寫入，BGM 延續。頁首採同一原圖，容量列下方沿用原 SWF 的 `#858585` 向量層。[分項畫面與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-live/README.md) · [重跑步驟](qa.md#重跑大廳整頁道具)

### 整頁道具使用魔女秘藥

- 原版確認框 `(255,230) 250×150`，完整拉伸 `panel_gene`。開啟時暫停內層道具操作，外層分類與 Back 保持可用。實跑按 No 保留選取、兩瓶及 AP 4/5，沒有使用命令。按 Yes 先收起確認框，再送一次第一瓶實體 ID 的 `CS18`。開窗和 Yes、No 都使用 `ulse01`。[原版 UseSendPanel](../../../app/client/src/view/image/item/UseSendPanel.as#L37) · [確認框並排](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-potion-live/confirmation-comparison.png)
- 兩版實跑 `SC17(5,0)` 與 `SC28`。新版暫緩真正 `SC28` 後，AP 已到 5/5，仍保留兩瓶及原選取。放行後只扣除已配對實體，數量變成一瓶，開啟「訊息／使用了魔女秘藥」。按 OK 回同一選取。大廳 BGM、連線及剩餘實體 ID 維持。確認鍵文字、細字抗鋸齒與成功遮罩的模糊尚有差異。[回覆暫緩與成功並排](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-potion-live/README.md) · [重跑步驟](qa.md#重跑整頁道具使用魔女秘藥)
- 魔女秘藥 #3 的重複點擊與晚到回覆用同一登入的實體 ID 鎖定。整頁道具重測從 4/5 AP 和兩瓶開始，按 No 保留兩瓶。暫緩原服消耗回覆時先更新 AP，放行後才顯示訊息及扣除一瓶。其他類型的道具、外觀裝卸和丟棄各有後續驗收。 [整頁道具並排](/workspace/shared/unlight-web-port/flash-parity/lobby-user-regressions/main-item-potion/potion-use-comparison.png) · [新版重測封包](/workspace/shared/unlight-web-port/flash-parity/lobby-user-regressions/main-item-potion/native-potion-wire.json)
- 本次回歸再以兩瓶魔女秘藥及 4/5 AP 的固定帳號進入整頁道具。取消保留兩瓶，確認後等原服消耗回覆才扣除同一實體並顯示成功訊息，返回維持同一登入。 [新版成功畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/item/09-main-item-real-consumption-notice.png) · [本次封包](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/item/lobby-main-item-wire.json)

### 整頁使用精靈之藥與古代妙藥

- 精靈之藥 #1 回復 3 AP，古代妙藥 #2 回復 10 AP，依原服狀態在行動力上限停止。確認窗共用魔女秘藥的原素材、座標與點擊音。No 保留庫存，Yes 傳送選取那一瓶的實體 ID。AP 依 `SC17` 更新。收到對應的 `SC28` 才扣該瓶，並顯示「訊息／使用了精靈之藥」或「訊息／使用了古代妙藥」。 [原版確認](../../../app/client/src/view/scene/item/ItemListPanel.as#L147) · [Ruby 道具效果](../../../app/server/src/model/avatar_item.rb#L100) · [整頁成功提示](../../../app/client/src/net/server/LobbyServer.as#L1218)
- 滿 AP 時，原服接受一次使用嘗試。藥水保留可用狀態，嘗試時間寫入，沒有消耗回覆或成功提示。新版用同一 Lobby 連線的完整 AP 更新查詢確認結果，關窗後保留選取與庫存。 [Ruby 消耗及失敗狀態](../../../app/server/src/model/item_inventory.rb#L55) · [重跑步驟](qa.md#重跑整頁使用精靈之藥與古代妙藥)
- 兩版由大廳直達道具頁，確認取消後依序從 2→5→15→16 AP，再以兩種藥各嘗試一次。五筆使用的實體 ID 依序為 5、7、6、4、8，三筆消耗回覆及最終卡冊相同。新版重開保持原庫存，魔女秘藥的既有測例也重跑通過。 [截圖、封包與讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-ap-medicines/README.md)
- 同款的實體選取依原版登入與整頁開啟時的兩次數字排序。確認消耗後只移除那一瓶，新增道具接在原列之後。確認窗與成功提示已在帶裝置字型的 Flash 逐像素比對（2026-12-04，`check_lobby_basis_items.py` 兩版各跑一次，新版另存 `NN-item-ID-confirm.png`）：成功提示的訊息原本高 3px、偏右 1px，確認窗的訊息低 2px、偏右 2px，已修正，十種道具的訊息列與按鈕列都和 Flash 同一行；成功遮罩取樣差異平均不到 1 個色階。確認窗標題列較矮是先前約定的九宮格；Flash 把「？」畫成半形寬度，所以訊息左端差 9px，右端對齊。實體順序現在放在 session（`sortAvatarItems`），和 Flash 一樣在每個道具面板初始化時重排：整頁道具、進商店、第一次開道具小窗，以及每場對戰載入（GameView、QuestView、RaidView 都會顯示 ResultScene 的道具窗）。小窗整個造訪只建一次：之後新種類接在最後，用完的種類移除，不再依編號重排；整頁道具開著時也一樣。使用時送出該款在共用順序中的第一份（`getInventory`）。兩版實跑（2026-12-04，`main-item-basis` 角色）：先在設定頁開小窗，再到商店買一瓶沒有的 #1，回來重開小窗，兩版第二頁都是 53、85、233、261、1，新道具接在最後（[左原版、右新版](lobby-basis-items/quick-window-new-kind.jpg)）。 [原版登入排序](../../../app/client/src/model/Avatar.as#L269) · [原版開頁排序](../../../app/client/src/view/scene/common/BaseItemListPanel.as#L119) · [小窗只建一次](../../../app/client/src/view/ItemListView.as#L71) · [新種類接在最後](../../../app/client/src/view/scene/common/BaseItemListPanel.as#L533) · [對戰載入的道具窗](../../../app/client/src/view/scene/game/ResultScene.as#L279)

### 整頁使用其他基本道具

- Flash `ItemListPanel` 對所有「虛擬人物」分頁（`ITEM_BASIS`，種類 0）的道具都顯示「使用」，按 Yes 送 Lobby `CS18`。繁中資料共 32 種，除三種行動力藥水外，還有好友上限（餅乾、巧克力、日記本、糖果）、衣櫃、特製蘑菇萃取液、至寶的神藥、青／紅色淨化之炎、寶石袋、妖精方塊、牌組之書和週年紀念幣。新版原本只開放三種藥水，現改為比照原版開放全部 32 種。 [原版使用分流](../../../app/client/src/view/scene/item/ItemListPanel.as#L159) · [Ruby 道具效果表](../../../app/server/src/model/avatar_item.rb#L100)
- 效果由 Ruby 各自推送：`SC18` 行動力上限、`SC19` 好友上限、`SC20` 衣裝容量、`SC17` 行動力（蘑菇可超過上限）、`SC25` Gem、`SC26` 戰績與 BP，牌組之書送 `SC7` 新增一個空牌組，最後 `SC28` 移除道具並顯示「使用了…」。新版補上 `SC7` 的解碼，在牌組清單尾端加入同名空牌組；淨化之炎的 `SC26` 在對戰外也套用。#261 對應 `not_use`，Ruby 不回任何封包，Flash 也沒有任何提示。新版以一次 Lobby 更新查詢確認道具仍在，之後恢復可用狀態，不顯示訊息。
- 兩版用同一個 `main-item-basis` 測例各跑一次：從 4/5 AP、好友 10、容量 30、1,000 Gems、3 勝 2 敗 1 和、1600 BP、四個牌組開始，依序使用 10 種道具。每一步的存檔兩版完全相同，最後是 54/6 AP、好友 11、容量 35、1,504 Gems、戰績歸零、1500 BP、五個牌組，#261 仍未使用。畫面上蘑菇後的 `54/5`、#261 使用後保留選取、容量列 `6/35` 皆一致。 [Flash 與新版並排](lobby-basis-items/01-flash-vs-native-basis-items.jpg) · [每步存檔](lobby-basis-items/saves.json) · [驗收腳本](../../../tools/legacy-web/check_lobby_basis_items.py)

- 至寶的神藥 #39／#46 分別提高 1／5 點 AP 上限。固定時鐘下，Ruby 與 Rust 皆以 Lobby `SC18` 更新上限，再以 `SC28` 扣除選中的實體，當下 AP 與回復基準維持原值。#46 在回復截止當刻先把 5/5 改成 5/10，後續 `CS17` 才依舊基準回復至 6/10。已超上限的 55/5 用藥後維持 55/10；查詢更新回復基準時也維持 55。14 筆 Lobby 操作、6 次 Data 登入與 SQLite 快照一致。 [封包、存檔與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/lobby-ap-cap-medicines/README.md)

- 青色淨化之炎 #40 清除勝敗和，保留 BP 及排名列。赤色 #41 將 BP 設為 1500，保留勝敗和，並更新既有排名列或新增缺少的排名列。兩種皆先回 `SC26`，再以 `SC28` 確認實體消耗。Ruby 與 Rust 的 10 筆 Lobby 操作、4 次 Data 登入及 SQLite 快照一致，涵蓋依相反次序使用、排名存在或缺少、再次使用及歷史對戰紀錄。 [封包、存檔與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/lobby-purification-flames/README.md)

- 神秘衣櫃（#37）即使配件欄已滿也能使用。Ruby 與 Rust 先以 Lobby `SC20` 增加容量 5 格，再以 `SC28` 扣除同一實體道具，原先的配件保留。新版從滿欄 6/6 實跑，整頁先確認並顯示「訊息／使用了神秘衣櫃」，大廳右下速查直接使用並維持開啟。重登仍顯示 6/16，剩餘的一件神秘衣櫃也保留。原版道具資料把 #37 歸於虛擬人物類，未指定任務副分類，因此任務道具窗不列它。 [原版道具分類](../../../app/server/data/csv/ja/AvatarItems.csv#L38) · [Ruby 與 Rust 的封包及存檔](/workspace/shared/unlight-web-port/parity-continuation/lobby-mystery-wardrobe-parity/README.md) · [兩個入口與重新登入的畫面](/workspace/shared/unlight-web-port/parity-continuation/lobby-mystery-wardrobe-parity/native-wardrobe-flow.jpg)

### 整頁配件的裝備、卸下與丟棄

- Flash `BodyListPanel` 的「使用」和「卸下」都送 Lobby `cs_set_avatar_part`（`CS32`），「拋掉」先開 `ConfirmPanel`「確認／真的要刪除這個道具嗎？」，按 YES 才送 `cs_part_drop`（`CS34`）。配件數超過上限時「使用」只跳出「警告：配件已滿／虛擬人物配件超過最大持有數量。請捨棄任一配件。」。有時效且未啟用的配件會先問「時效道具的確認」。Ruby 以 `SC43` 回報裝上與被換下的實體，丟棄送 `SC50`。新版原本只顯示按鈕，現已接上這三個動作，成功後依原版清除選取並重畫人物。 [原版按鈕處理](../../../app/client/src/view/scene/item/BodyListPanel.as#L477) · [Ruby 裝備規則](../../../app/server/src/model/avatar.rb#L822)
- 2026-12-03 盤點補上限時配件的到期收回：`AvatarPartInventory.setEndAt` 把登入資料與每個 `SC43` 帶的剩餘秒數換成到期時間（相差不到 10 秒的只記一次），`timerCheck` 只為最早的一個計時，到期 1.5 秒後 `vanishCheck` 送 Lobby CS33 `cs_parts_vanish_check`，並丟掉這個時間、不再自動排下一個。Ruby `check_time_over_part` 以 `SC50`（alert 為真）收回，`LobbyServer.scVanishPart` 跳出沒有標題的 Alerter「效果時間結束，（配件名）的效果消失了」，其他提示開著時不跳。新版原本從不送 CS33，也沒有這個提示。現在 session 照同樣規則計時送出，到期事件在任何畫面都開提示。驗證：`SEED_PARTS=57:45`（`match-3v3-fixture.rb` 新參數，穿上神秘的髮冠I 並把結束時間改成 45 秒後），兩版的 Lobby 紀錄都在到期約 1.5 秒後出現 `chck_time_over`，SQLite 該配件被移除，提示的文字與位置一致。 [Flash 與新版](images/part-expired-flash-vs-new.jpg)
- 兩版用 `main-item-parts` 測例各跑一次：黑色襯衫 #69、黑眼罩 #83、30 天的魔女耳環 #63，配件 9/8 超過上限。依序：超量時使用（只警告）、丟棄 #83、裝上 #69（換下 #42）、卸下 #69、啟用 #63（`used=3`、寫入到期時間）。每步的配件存檔兩版完全相同。「配件已滿」警告已對齊 Flash 的 `Alerter`（2026-12-02 以帶繁中字型的 Ruffle 重拍）：高度固定 100、寬度隨單行訊息展開（268 px）、置中於舞台，背後有半透明遮罩；原本新版是 174 px 寬、訊息折成三行並把框撐高，也沒有遮罩。Flash 啟用耳環後人物旁另有效果小圖示（已於「虛擬人物的加成圖示」補上）。 [Flash 與新版並排](lobby-parts/01-flash-vs-native-parts.jpg) · [每步存檔](lobby-parts/saves.json) · [驗收腳本](../../../tools/legacy-web/check_lobby_parts.py)

- 有時效的權杖 #332、#333 已以固定時鐘對照原版 Ruby 與 Rust。裝備、卸下、重裝及同部位換裝都送 Lobby `CS32`，Gem 加成隨回覆切換為 150%、100%、150% 和 200%。到期時刻仍保有配件及其加成，晚一微秒才由 `CS33` 收回。若直接在到期後登入，原版第一次 `SC6` 還會帶那件配件的零秒資料，Gem 加成已重算為 100%，下一次登入的清單才移除。Rust 的封包與 SQLite 讀回一致。 [封包及存檔驗收](/workspace/shared/unlight-web-port/parity-continuation/lobby-timed-wand-parity/README.md)
- 限時部件在自然到期查詢前仍可手動丟棄。隔離測例以容量 30、持有 31 件且部件未穿戴的角色走 Lobby `CS34`，截止前一微秒、截止當下與截止後一微秒都收到 `SC50` 且未開到期提示。若 `CS33` 先收回，才顯示到期提示，後續手動丟棄不會再移除。兩版的 11 筆 Lobby 操作、10 次 Data 登入及 SQLite 快照逐位元組一致。 [手動丟棄與自然到期驗收](/workspace/shared/unlight-web-port/parity-continuation/lobby-timed-part-discard/README.md)
- 到期重穿的 `CS32` 與自然到期的 `CS33` 已連原版 Ruby 和 Rust 對照。截止當下仍可穿戴，晚於截止且仍持有時會收到 `SC50(true)` 與空 `SC43`，部件只移除一次。新版正式入口在截止後 172 毫秒實點已啟用而未穿戴的 #332，收到原版無標題提示，庫存從 8 變為 7。關閉提示後，#333 可正常啟用並裝備。 [階段截圖](/workspace/shared/unlight-web-port/parity-continuation/lobby-expired-part-re-equip/reequip-grace-stage.jpg) · [兩版封包與存檔](/workspace/shared/unlight-web-port/parity-continuation/lobby-expired-part-re-equip/README.md)

### 右側道具速查

- 大廳、設定、商店及暗房的速查視窗停在固定舞台 `(498,107)`，尺寸 `208×360`。原版與新版實拍套用相同邊緣樣本量測。新版另驗證視窗置中、捲動、重新開啟和 1.25 倍像素比時仍對齊舞台。牌組編輯頁的原版 AvatarView 會隱藏右下三個入口。 [並排截圖與定位量測](/workspace/shared/unlight-web-port/flash-parity/lobby-item-quick-position/README.md)
- 大廳與設定的 `btn_map_item` 開啟 `WindowItemListPanel`。固定窗體 208×360，沿 `x798→498`、`y107` 用 200 ms Quad-out 滑入，150 ms sine-out 退出。按道具編號排序後每頁最多六組，箭頭循環翻頁。選取播放 `ulse01`。翻頁保留選取詳情，關閉後重開保留頁次並清除詳情。沿用所在場景的 BGM。[原版入口](../../../app/client/src/view/image/common/ItemListButton.as#L78) · [窗體轉場](../../../app/client/src/view/ItemListView.as#L40) · [素材與字體](../../../source-login/lobby-item-art/index.json)
- 讀取已登入角色的 Data `SC6` 實體道具清單。新角色快照來自 Lobby `SC4`，後續依 `SC27` 及 `SC28` 按實體 ID 更新。速查只列這個場景的虛擬人物類道具，已收錄 32 筆繁中定義。開關、選取和翻頁沿用現有連線與資料，瀏覽不發送寫入。[原始使用路由](../../../app/client/src/view/scene/item/WindowItemListPanel.as#L193) · [庫存解碼](../../../web-client/data-bootstrap.js)
- 行動力道具 #1、#2、#3 送 Lobby `CS18`。原版用同一組道具的第一筆實體庫存，收到對應 `SC28` 才扣除，AP 由 `SC17` 獨立更新。大廳把 Lobby 提示關閉，魔女秘藥在原版實跑中維持速查窗與選取，數量由 2 降至 1，無彈窗或使用音效。整頁道具介面的確認窗有自己的入口。藥水 #3 已用原版與新版的隔離角色實跑，#1、#2 與其餘道具效果待各自驗收。[大廳提示開關](../../../app/client/src/view/LobbyView.as#L123) · [繁中使用回覆](../../../app/client/src/net/server/LobbyServer.as#L1218) · [整頁確認](../../../app/client/src/view/scene/item/ItemListPanel.as#L147) · [並排截圖及封包](/workspace/shared/unlight-web-port/flash-parity/lobby-item-quick-live/README.md)

- **圖書館明細文字（2026-12-02 比對）。** `LibraryDataArea` 繼承牌組的 `DataArea`，欄位是 `EditCharaCardParam` 的 10 px 裝置字。新版原本以 Arial 顯示英數並用 14 px 行高，說明每行比 Flash 少一個字；現改用與牌組相同的裝置字、12 px 行高，並比照 TextField 不把行尾字距算進行寬。名字、英文名稱、數值與說明三行的換行位置和 Flash 一致。角色名稱列上移 1 px。怪物卡分頁的未取得列（`----------`）與 Flash 相同。

## 商店與暗房

- `ShopView(0)` 等 `Shop.ID(type)` 商品表，掛 `shop_ch.swf`、`PL_AVATAR_MATCH` 和初始分類。道具／卡／身體／衣服／飾品／Premium，原版 Premium 在持有卡 10011 時才顯示。Gem `(96,574)`、幣 `(89,602)`、入場 tween 約 117.6ms。購買需確認價格及數量，各類走原 Lobby 命令，以庫存／扣款真回覆才顯示成交。付費 `RealMoneyShopView` 是獨立流程。 [ShopView.as](../../../app/client/src/view/ShopView.as#L171) · [ShopView.as](../../../app/client/src/view/ShopView.as#L301) · [ShopItemListPanel.as](../../../app/client/src/view/scene/shop/ShopItemListPanel.as#L426) · [Lobby Ruby controller](../../../app/server/src/controller/lobby_controller.rb#L183)
- 商品格（2026-12-05）：每格是 `ShopBaseInventoryClip`，建構時 `mouseChildren = false`，所以格內 `btn_base` 收不到滑鼠，Flash 懸停和按下都不變色，游標是箭頭；新版原本會出粉紅 over 底，已拿掉。點擊範圍是整個 clip 的子物件聯集，包含 80×30 的價格 Label，所以格子下緣以下到 y+102 仍算這格。兩版逐點點擊量測：x 31–111、y 到 206（第一格在 24,104）都選中第一格，30、112、207 以外不選，新版現在相同。 [原版 mouseChildren](../../../app/client/src/view/scene/shop/ShopBaseInventoryClip.as#L119) · [新版樣式](../../../source-login/lobby-shop.css)
- 商品說明 `_selectItemCaption` 是 mx `Text`，預設可選取，所以 (145,463) 165×100 整格在 Flash 顯示 I 形游標，沒選商品時也一樣（Ruffle 游標網格量到 x150–310、y470–550）。新版商店與整頁道具都加上同尺寸的文字游標區，說明文字可選取；道具頁的游標網格與商店同樣只有這一處不同。 [原版宣告](../../../app/client/src/view/scene/common/BaseItemListPanel.as#L82)
- 道具格與道具視窗（2026-12-05，有道具的帳號重跑游標網格）：整頁道具格（`ItemInventoryClip`／`PartInventoryClip`）與大廳右下道具視窗的列（`WindowItemInventoryClip`）都只掛 `ItemTileList` 的 CLICK，Flash 是箭頭，新版原本是手形，已改。道具視窗的說明 `WindowItemListPanel._selectItemCaption` 也是可選取的 mx `Text`，(5,227) 130×100（視窗在 x498 時為舞台 503–633、334–434），沒選道具時同樣是 I 形游標；新版原本把說明放在未選取時隱藏的明細層，現在說明欄留在視窗上並可選取。左上 (10–100,40–70) 的差異是 Flash 除錯字蓋住分頁。
- 暗房說明文字是 Flex `TextArea`（`LotViewCaption`，wt004 14px），行距是字高 14.42px 加預設 leading 2，與 Flash 實拍同為約 16px（新版原本 19px，第二行低 3px，2026-12-05 修正）。暗房 `gacha_base_ch.swf`，機率／預覽另用 `gacha_prob` 系列。銅、銀、金依 `RareCardLot`、實際票券與資格。標題進出約 470.6ms。收到原版結果後才展示獎品及另兩張卡的類別、ID、數量。卡中心 `x338`、`y125/250/380`、揭示延遲 0／0.2／0.4s。Ruby 才消耗票券與抽獎，前端按真正結果渲染。現金購票分支須依 PAYMENT／NOT_PAYMENT 與實際館別驗收。 [LotView.as](../../../app/client/src/view/LotView.as#L171) · [LotView.as](../../../app/client/src/view/LotView.as#L343) · [LotView.as](../../../app/client/src/view/LotView.as#L548) · [Lobby Ruby controller](../../../app/server/src/controller/lobby_controller.rb#L291)

### 牌組、商店與暗房的瀏覽驗收

繁中相容 Flash `26364783` 從大廳實際進出牌組、商店及暗房。新版以相同的隔離 Ruby `ee38622` 與固定帳號資料，由正式 `/source-login/` 進出三個場景。兩側均為 780×680，原版畫面保留建置的除錯字。新版核對四條登入連線、返回焦點、音樂及操作前後的庫存。 [原版畫面紀錄](/workspace/shared/unlight-web-port/flash-parity/lobby-halls/original-trace.json) · [固定帳號與測例](qa.md#牌組商店和暗房的固定帳號)

| 場景 | 已驗收 | 待接通與校正 | 畫面 |
| --- | --- | --- | --- |
| 牌組 | 切至空牌組再返回，保持大廳 BGM。已驗角色卡拖入、移回卡冊與補位、附掛武器與事件卡的換位、末張角色連同裝備退回、依原站位清空混編牌組、怪物首位警告，以及普通武器與事件卡的瀏覽、裝卸和重開。牌組草稿在 Back 儲存。可依原版配方逐級升普通 Lv1 至 Lv5、普通 Lv1 至 R1、前階稀有至 R5，並將稀有卡轉成混沌元素。艾伯李斯特及雪莉可從普通 Lv1 製作 Episode 卡。普通 Lv1–3 怪物卡可換同階幣及金幣，配方一致的家族可換白金幣。角色卡成長每批最多 10 張。武器已驗妖魔短劍首合成、升至 Lv3、強化匕首、艾伯李斯特專用凱旋之棘及古魯瓦爾多專用黑之王的裝卸和重新登入。 | 部分 Binder 字形與合成卡資料待對齊。 | [附掛換位](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-equipped-character/original-equipped-deck-saved.png) · [裝卸對照](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-slot-edit/README.md) · [末張退回與混編清空](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-clear-shop-premium/deck/README.md) · [批次與進階普通升級](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-quantity/README.md) · [R1 實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-first/README.md) · [R2 至 R5 實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-chain/README.md) · [混沌元素實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-chaos/README.md) · [Episode 實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-episode/README.md) · [怪物換幣實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-monster-coin/README.md) · [武器合成實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-weapon-combine/README.md) · [合成武器裝卸實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-combined-weapon-slot/README.md) |
| 商店 | 已驗五個常設分類的 102 件商品資料，以及依 EX 幣庫存顯示的 Premium 四分頁與 227 件商品。一般道具、卡片、身體、衣裝、配件及 Premium 五種商品的代表交易都有瀏覽器證據。右側紀錄、好友、道具與用藥訊息已接通。 | 付費商店同屬 `CONFIG::PAYMENT`，目前建置沒有，不列入移植。剩側欄其他社交狀態。 | [衣裝購入對照](/workspace/shared/unlight-web-port/flash-parity/lobby-clothes-purchase-full-ap/README.md) · [商店側欄](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-drawers-darkroom-ap/README.md) · [Premium 五類交易](/workspace/shared/unlight-web-port/flash-parity/lobby-library-premium/premium/README.md) |
| 暗房 | 銅、銀、金獎品預覽及 1／3／5 張票券門檻，票券來自實際庫存，進出切換原本的 `bgm012.mp3`。三個等級已驗扣券、三張結果、獎品入庫及不足提示。道具、紀錄、好友、AP 倒數及滿值提示已接通。 | 購票入口（`RealMoneyShopView.onShopButton`）只在 `CONFIG::PAYMENT` 建置加入，目前 TCN 建置為 `NOT_PAYMENT`，所以沒有這顆按鈕，不列入移植。剩暗房內各種好友關係或成就獎勵的狀態。 | [原版金抽](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/original-gold-finished.png) · [紀錄、好友對照](/workspace/shared/unlight-web-port/flash-parity/lobby-body-accessory-darkroom-panels/README.md) · [暗房 AP](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-drawers-darkroom-ap/README.md) |

- **同一張卡反覆移動後的存檔（2026-12-02 兩版實跑）。** 同樣的起始牌組（古魯瓦爾多、艾伯李斯特、阿貝爾各掛一把武器），依序把首位角色拖回卡冊、再從卡冊拖回牌組末位、再與首位互換，然後按 Back。Flash 依 `DeckEditor.save` 只送每張卡的最後位置，共 6 筆：角色 `CS5` 三筆（依改動先後：阿貝爾 1,1、古魯瓦爾多 1,0、艾伯李斯特 1,2），武器三筆（古魯瓦爾多的武器回卡冊、另兩把跟著角色）。新版逐步重播草稿，共 8 筆（先送移出與補位，再送加入與互換）。兩個帳號在原版 Ruby 資料庫裡的 `card_inventories` 與 `chara_card_slot_inventories` 位置完全相同：角色 0／2／1，被移出角色的武器留在卡冊。封包筆數不同、結果一致，所以維持新版的逐步儲存（每一步都能由 Ruby 個別確認或退回）。同一牌組內多張角色卡的先後由 Flash 的 `sortOn("index")` 決定，Ruffle 是穩定排序，真正的 Flash Player 不保證。 [DeckEditor.as](../../../app/client/src/model/DeckEditor.as#L230) · [CharaCardInventory.as](../../../app/client/src/model/CharaCardInventory.as#L91) · [Flash 步驟](/mnt/project-files/deck-save-order/flash-steps.png) · [新版步驟](/mnt/project-files/deck-save-order/new-steps.png)
- **牌組下方選擇器。** 左右箭頭切換與循環牌組，縮小的左右卡匣載入相鄰牌組實卡。中間的角色、武器和事件側籤沿用 `deckcase.swf` 的原始命中區與狀態圖，和上方卡冊分頁共用選取。箭頭移動後，依 Flash 圖層讓被相鄰卡匣遮住的側籤維持原本命中結果。總成本以原 34 px 字級校正，實拍的 0 與 26 字樣邊界均與 Flash 一致。切換分頁、空牌組與相鄰預覽皆為瀏覽操作。 [牌組卡匣](../../../app/client/src/view/image/edit/DeckCase.as) · [固定座標測例](../../../tools/legacy-web/check_source_halls.py) · [原版與新版實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-user-regressions/deck-selector/README.md)
- **角色主檔與中斷拖曳。** 角色主檔暫未回來時，已登入的牌組仍可切換箭頭及分頁。主檔到達後，同一畫面的實體卡恢復卡面與拖放。新版在指標失去捕捉或視窗失去焦點時清除本次手勢，隨後可重新選卡及拖放。兩版各把同一張卡從卡冊移到空的 Deck 2，重開後從露出的卡面拖回。當時記錄「被卡匣遮住的座標 (185,523) 無反應」；那個座標對應未旋轉、縮為 0.7 的左側卡匣（右緣 x 202），而依原始碼 `rotationY` 投影後左側卡匣只到 x≈87，不會蓋到第一席。新版依投影後的範圍命中，測例已改為從卡匣本身 (60,520) 拖曳無反應（2026-12-03；真實 Flash Player 的 3D 命中範圍尚未另外量測，這是依原始碼的推斷）。按 Back 才取得 `SC67`，使用中的 Deck 1 維持原位。 [原版操作與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/original-flash/README.md) · [新版主檔未回覆](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/native/deck-selector-character-pending/native-mutation-evidence.json) · [兩版重開 Deck 2](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/deck2-restored-comparison.png)
- **牌組慢速素材回歸。** 卡面插畫逐張載入。卡冊及牌組資料就緒時，即可用原座標切換牌組、分頁及拖放，待圖的卡牌先顯示卡名。中央卡匣仍為 `(115,443) 329×156`。第二副牌組的中央武器側籤被鄰近卡匣蓋住，露在右側的武器側籤仍可切換。合法拖放在按 Back 前只更新草稿。 [兩版試跑與慢速載入驗收](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-regressions/README.md)
- **商店與牌組的控制就緒條件。** 商店商品縮圖延遲時，商品資料與點擊區仍可使用，右下紀錄、好友及道具可以開關。牌組控制與原始卡片插畫、底欄美術各自載入。牌組箭頭、分頁和角色卡拖放在卡冊資料就緒後可操作，按 Back 已實測寫入原服並重新讀出同一卡位。購買框的分數像素比切片首次解碼失敗時，先保留原圖的 CSS 切片，下次顯示或改變尺寸時可重試。 [兩版實拍及慢速素材證據](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-recheck/README.md) · [重跑商店與牌組](qa.md#驗證購買銅抽與牌組儲存)
- **懸停素材、事件資料與捲動。** 商店的原始圖片獨立解碼，Reset 懸停圖延遲時也能開關紀錄、好友及道具。牌組事件色彩延遲時可用兩排分頁及牌組箭頭，涉及未知裝備的編輯等資料就緒後才可成立。拖放判定在每次移動與放開時使用 780×680 舞台的當下位置。武器與事件分頁的下方卡匣保留角色底層，頁籤各原始點陣層再分別以 50% 透明度合成。 [畫面與原服回覆](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-followup/README.md)

### 牌組存檔、商店購買與銅抽

- **牌組。** 拖到第一個空位後顯示草稿，播放原裝牌音效，並更新卡冊張數和成本。原版和新版均在按 Back 後才送出 `CS5`，重進可見同一實體卡已寫入。新版等待 `SC67` 與同一條連線的 Pong 後返回；暫緩 `SC67` 時留在牌組。拖到場外與同角色重複放入保持原資料，Ruby 另外驗證重複角色送出時會回 `SC34(17)` 再回 `SC67`。 [原版儲存畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-writes/original-deck-card-saved.png) · [原版回覆紀錄](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-writes/original-deck-trace.json) · [新版儲存後](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-writes/08-native-deck-binder-saved.png)
- **退回帶裝備角色。** 固定牌組 `[21,1004,31]` 的中央怪物卡附掛事件 #17。移回卡冊後，#17 隨實體卡回庫，末位角色與武器 #1、事件 #9 一起補位。兩版都等到 Back 才寫入，三筆 `CS6` 的實體及位置完全一致。Flash 額外送出一筆角色補位 `CS5`，新版沿用 Ruby 移除角色時的自動補位。原服存檔一致，新版也重開核對。另一個帳號把單獨的 #21 拖回卡冊並保留目前牌組，再放回同一張實體卡。[真實指標拖放](/workspace/shared/unlight-web-port/flash-parity/deck-drag-20261129/native-equipped/native-deck-equipped-dragging.png) · [空牌組保留](/workspace/shared/unlight-web-port/flash-parity/deck-drag-20261129/native-sole/native-deck-sole-character-return-saved.png)
- **整副退回卡冊。** 拖出角色時，原版比較剩餘最後一位人類與最後一隻怪物的站位，決定只退該張或從末位至首位退回全副。固定案例分別是帶武器 #208、事件 #1 的單張 #21，以及 `[21,1004,31]` 拖出首位 #21。按 Back 前只有草稿。清空時依序寫角色、武器、事件卡，保留牌組實體 ID 與選用索引。原版 Ruby 拒絕後續角色寫入的封包亦已重播，新版會保留不確定狀態並停下後續寫入。 [原版判定](../../../app/client/src/model/CharaCardDeck.as#L333) · [原版批次](../../../app/client/src/model/DeckEditor.as#L637) · [兩版並排與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-clear-shop-premium/deck/README.md)
- **商店。** 原版與新版都以 1,000 Gems 開啟數量 2 的確認窗。點 No 保留資料，點 Yes 送 `CS20(0,1,2)`，收兩筆實體道具與 Gems 餘額 0，顯示一次「獲得了精靈之藥」。新版提交前透過原版 `CS19` 校對伺服器報價。隔離 Ruby 確認餘額不足回 `SC34(20)`，新版實測關閉提示後仍可返回。數量選單展開時沿用瀏覽器原生控制項，字重與展開樣式仍有差異。 [原版獲得提示](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-writes/original-shop-success.png) · [新版不足提示](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-writes/03-native-shop-insufficient.png)
- **暗房。** 銅抽直接送出 `CS30(0)`。固定亂數的原版 Ruby 消耗一張實體票券，發出兩筆幸運四葉草及 `SC39` 的兩張候選結果。新版暫緩 `SC39` 時維持舊票券畫面；放行後播放三張牌及得獎字樣，動畫結束後顯示零張。第二次銅抽驗到 `SC34(70)` 與「抽獎卷不足」，庫存保持。原版暗房較晚的畫格顯示右側動態角色、AP 和速查，這些圖層已補回。 [原版封包](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-writes/original-ruby-mutations.json) · [新版原服驗收](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-writes/native-mutation-evidence.json)

### 事件卡購買、銀金抽與移回卡冊

- 兩版以 1,000 Gems 購買每張 100 Gems 的「劍1卡」兩張。原版 Lobby `CS21(0,3,1,2)` 回兩筆不同的 `SC30` 實體事件卡、空內容 `SC29` 及 `SC25(800)`。新版在同一商品列更新持有量與錢包，沿用原版事件卡的確認與成交時序。另驗取消及以 800 Gems 購買定價 2,000 的「劍3卡」，Ruby 以 `SC34(20)` 拒絕，卡片與餘額維持。數量選單展開仍有字重和樣式差異。 [原版成交](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/original-event-shop-granted.png) · [新版成交](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/10-native-shop-event-purchased.png)
- 兩版以同一組固定亂數驗證銀抽 `CS30(1)` 及金抽 `CS30(2)`。八張券先扣三張再扣五張，依序入庫魔女秘藥三瓶及「劍7卡」一張，並依 `SC39` 顯示三張結果。新版等齊不同實體券的 `SC28` 和獎品入庫回覆才揭曉。零張券及兩張券時，兩個等級皆由 Ruby 以 `SC34(70)` 拒絕，庫存無變動。零張券及兩張券的拒絕已在新版介面驗證，原版 Ruby 另有兩張券的隔離封包證據。前次銀抽擷取時，預覽在按鈕復位前自行出現。等原版預覽載入後重測銀抽與金抽，兩者均在得獎後維持收合，再次指向抽獎按鈕才開啟。 [原版銀抽](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/original-silver-finished.png) · [新版銀抽](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/13-native-darkroom-silver-complete.png) · [原版兩種指標操作](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-reorder-coin/original-warm-hover-evidence.json)
- 兩版把三張角色卡的中間卡拖回卡冊，後方卡用 200 ms sine-out 補位。草稿期間無存檔，按 Back 後保存，重開核對同一張實體角色卡的位置。Flash 發送移除和後方補位兩筆 `CS5`。新版送移除 `CS5` 後，沿用 Ruby 的 `removed_deck_remain_card_update` 完成後方補位，並等待同一連線的 `SC67` 與 `SC35`。兩版 SQLite 驗到相同位置。這條路徑涵蓋無附掛武器或事件卡的非末張角色卡移除。 [原版封包](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/original-flash-wire.json) · [原版儲存後](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/original-deck-removed-saved.png) · [新版儲存後](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-expanded/21-native-deck-remove-saved.png)

### 牌組換位、武器混合付款與暗房預覽

- **牌組。** 在三張角色卡的牌組將第一張拖到第三格，兩張實體卡依原版 200 ms sine-out 換位。兩版均驗草稿不寫入，Back 依序送 `CS5(1947,1,2)`、`CS5(1950,1,0)`，重開為 `[31,1,21]`。新版先後暫緩兩個真 `SC67`，並等每筆同一連線的 `SC35`。原版 Ruby 第一筆後暫有兩張卡同在第三格，第二筆才完成互換。若第二筆明確被拒絕，新版再核對當前玩家、牌組和附掛欄後嘗試還原第一筆。若結果不明，暫停寫入。怪物首位限制目前以原版文字呈現在牌組狀態區，原版警告窗的外觀仍待接入。 [原版拖曳與命中範圍](../../../app/client/src/view/scene/edit/BaseDeckClip.as#L377) · [原版儲存後](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-reorder-coin/original-deck-reorder-saved.png) · [新版儲存後](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-reorder-coin/27-native-deck-reorder-saved.png)
- **商店。** 兩版以 1,000 Gems、10 枚鐵幣與 1 枚金幣買下「妖魔短劍」#1。實體武器由 `SC30` 入庫，`SC29` 回報 11 枚實體硬幣，`SC25` 回報最終 1,000 Gems。新版暫緩 `SC25` 核對交易等候狀態。兩版成交後再買同一商品，Gems 足額但硬幣短缺，Ruby 回 `SC34(20)`。瀏覽器測例先以另一張武器結清首次成就，首次成就額外發給事件卡 #33 的情境另用真封包重播。商品格沿用原版硬幣標記，滑鼠開確認窗時維持原版購買圖樣。 [原版 Ruby 處理](../../../app/server/src/model/avatar.rb#L2492) · [原版確認](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-reorder-coin/original-shop-weapon-confirm-funded.png) · [新版確認](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-reorder-coin/22-native-shop-coin-confirm.png)
- **暗房。** 按下抽獎時先隱藏 Back、清空標題下的說明並移走抽獎按鈕，已展開的機率預覽維持到真 `SC39` 才開始收合。兩版銅抽均暫緩真實回覆並把游標移開，核對等待中與放行後畫面。原版冷載銀抽曾在揭曉期間自行顯示預覽，符合 `LotItemPreview` 每秒重試載入的路徑。新版依已載入原版的時序呈現。固定的繁中測試建置設定 `PAYMENT=false`，商城票券有原始商品定義，Ruby 可交付已付款訂單。票券結帳仍待原版付款來源。 [原版預覽](../../../app/client/src/view/scene/lot/LotItemPreview.as#L270) · [原版購票開關](../../../app/client/src/view/LotView.as#L221) · [原版等待](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-reorder-coin/original-draw-awaiting-held-reply.png) · [新版等待](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-reorder-coin/22-native-darkroom-bronze-preview-awaiting.png)

### 附掛卡換位、怪物警告與普通人物卡購買

- **附掛卡換位。** 首副 `[21,1004,31]` 交換兩側為 `[31,1004,21]`。按 Back 後依序儲存兩筆 `CS5`、兩筆武器 `CS6`、兩筆事件卡 `CS6`。兩張角色、四張附掛卡及中央不動的怪物和事件卡保留各自實體 ID，貨幣不變。事件卡依各角色原版色槽重算卡內位置。原版另外用中央事件卡卡內位置 0 的舊資料實跑，會額外送一筆把它校正至 1。若 Ruby 明確退回附掛卡，新版依回覆將該實體移回卡冊，保留已確認的換位並顯示未全部儲存。資料無法確認時暫停後續寫入。 [原版儲存順序](../../../app/client/src/model/DeckEditor.as#L232) · [原版重開](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-equipped-character/original-equipped-deck-saved.png) · [舊資料修正](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-equipped-character/original-flash-event-slot-normalization.json)
- **怪物首位。** 中央怪物拖向首位，或首位拖向中央怪物，均開啟「警告／怪物卡無法放置於牌組第一張。」拖曳者依原版 200 ms 滑回。新版使用原版面板尺寸、字形與 `ulse02`，警告期間仍顯示所拖曳卡的詳情，並驗證按鈕與 Esc 關閉後將焦點交回該卡。兩種操作均不建立存檔草稿。 [原版觸發](../../../app/client/src/view/scene/edit/BaseDeckClip.as#L386) · [原版警告](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-equipped-character/original-monster-to-first-warning.png) · [新版警告](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-equipped-character/31-native-deck-monster-first.png)
- **人物卡購買。** 普通商店七個人物卡商品開放以 1,000 Gems 單價購買。固定帳號以 `CS22(0,11,2)` 買兩張「艾依查庫」，確認兩筆不同的 `SC31` 實體卡、空扣幣回覆與 `SC25(0)`。再次購買由原版 Ruby 回 `SC34(20)`。新版依正式庫存更新持有數，並按原版在指標移到數量欄時恢復背景購買按鈕圖樣。原版有可能穿插成就回覆，數量欄焦點樣式與確認窗字重仍有差異。 [原版買入處理](../../../app/server/src/model/avatar.rb#L2515) · [原版 Ruby 封包](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-equipped-character/original-ruby-equipped-character-model.json) · [截圖與驗收](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-equipped-character/README.md)

### 武器與事件卡瀏覽、商店數量欄焦點

- **牌組分頁。** 武器和事件卡各自顯示實際登入庫存、分類與排序、卡冊可用數／總數、已附掛的實體位置和卡片詳情。固定帳號中武器 #2 顯示 2/2，事件卡 #9 顯示 2/3；可用數為零的組比照原版淡出。武器使用原版牌面位置，事件卡使用每角色三欄兩列的卡槽和原版色標。切到空白第二副時保留卡冊，返回首副恢復原裝備列。 [原版武器配置](../../../app/client/src/view/scene/edit/WeaponCardDeckClip.as#L117) · [原版事件卡配置](../../../app/client/src/view/scene/edit/EventCardDeckClip.as#L143) · [兩版畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-slot-browse/README.md)
- **資料來源。** App 從 Data `SC6` 或 Lobby `SC4` 使用附掛位置、實體 ID 和可用的合成旗標。武器與事件卡分頁的名稱、說明、顏色、條件和卡面名來自原版目錄。合成武器依實體 ID 獨立顯示，已接通的卡面以原服提供的等級、經驗值及攻防數值繪製。這批瀏覽未送出裝卸或選定牌組的寫入。 [原版庫存與新目錄](../../../tools/legacy-web/serve.py) · [固定帳號](qa.md#驗證購買銅抽與牌組儲存)
- **排序與角色搜尋選單。** 牌組的排序、角色搜尋及合成頁排序原本使用瀏覽器原生選單，現改為原版 Flex `ComboBox` 的樣式（`flex-select-list.js`）：在欄位下方展開、寬 95、每列 20 px，排序最多五列、角色搜尋十列（`rowCount = 10`），選取列 `#ff7f7f`，附 16 px Halo 捲軸並以整列捲動，重新展開時由選取列的上一列開始。角色搜尋依 `CharaSelectComboBox` 列出 `Const.CHARACTOR_NAME` 的全部 77 名角色（閘道 `/api/deck-character-names`），原本只列出持有的角色。選到未持有的角色時卡冊為空，與 Flash 相同。選棕色奧蘭（55）時依 `CharaCardInventory` 不列出黑白奧蘭（56）。兩版以相同點擊逐步對照，選單內容、捲動位置與結果一致。 [原版選單](../../../app/client/src/view/scene/edit/SelectArea.as#L135) · [逐步對照](/mnt/project-files/shop-quantity/deck-filter-flash-vs-new.png)
- **商店數量欄。** 人物卡確認窗的收合數量欄仍為舞台 `(415,280)`、35×18，套用明朝字形、灰底和原版暗紅焦點外框。鍵盤選到 2 會更新預計餘額，按 No 收回確認窗並將焦點交回購買鍵。展開選單改為原版 `AmountSelectComboBox` 的樣式：在欄位下方展開、寬 50（`dropdownWidth`）、每列 22 px 最多五列，選取列為 `#ff7f7f`，右側是 16 px 的 Halo 捲軸，以整列為單位捲動，重新展開時從選取值的上一列開始。與 Flash 畫面逐像素對照，外框、列高、捲軸按鈕與滑塊位置一致。數字與確認窗文字的字重仍有差異（Ruffle 不畫裝置字粗體）。 [展開選單對照](/mnt/project-files/shop-quantity/flash-vs-new.png) [原版與新版焦點](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-slot-browse/README.md)
- **下拉選單拖曳。** 商店數量與牌組角色篩選共用的 Halo 捲軸可抓住滑塊拖曳，滑鼠移出清單仍能捲至首末列。內容依原版按整列更新，拖曳過程維持原報價，點選列才更改選項。Chromium 用正式元件與樣式，在 0.75 倍與 1.25 倍縮放驗證。 [Node 回歸測試](../../../tools/legacy-web/check_lobby_shop_ui.mjs) · [縮放與滑鼠驗收](/workspace/shared/unlight-web-port/parity-continuation/halo-select-thumb/browser-proof.json)
- 原版 Flash 連上游 Ruby `015d92e4`、新版正式入口連 Rust 各用 6,000 Gems 實跑精靈之藥（#1，單價 500 Gems）。拖曳後選 10 瓶，按 No 都保留錢包與庫存。重開後再確認，兩版都送 Lobby `CS20(0,1,10)`，配發十個實體並回 `SC25(1000)`。新版提交前另以 `CS19(0)` 核對報價，重登後仍顯示 1,000 Gems 和十瓶。 [兩版拖曳與報價並排](/workspace/shared/unlight-web-port/parity-continuation/halo-select-thumb/shop-drag-flash-web.jpg) · [封包、存檔與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/halo-select-thumb/README.md)

### 武器與事件卡裝卸

- 卡冊與牌組沿用原版拖放區域。拖曳卡片保持原尺寸、抓取偏移和 50% 透明度，超出有效區域以 200 ms 正弦緩出回位。正式大廳固定測例先試武器拖入已佔用格，以及白卡拖入無白槽角色。兩次都回位，按 Back 前存檔無變動。 [卡冊拖放](../../../app/client/src/view/scene/edit/BinderArea.as) · [牌組拖放](../../../app/client/src/view/scene/edit/BaseDeckClip.as) · [固定帳號](qa.md#驗證購買銅抽與牌組儲存)
- 單張角色成本與修正由 `DeckArea.loadDeckData` 在角色或怪物分頁載入牌組時顯示；之後只切換到武器或事件卡分頁，已顯示的列會保留，在武器或事件卡分頁換牌組才清掉。 [原版分頁切換](../../../app/client/src/view/scene/edit/DeckArea.as#L810)
- 固定測例的 Flash 裝卸在 Back 依序送出兩筆武器與四筆事件卡 `CS6`。同編號武器依原版數字排序選到第二張實體卡。卸下事件 #17 時，卡冊原有事件 #9 依角色槽位重排，先寫回 #9，再寫入 #17。新版逐筆確認同一條 Lobby 連線的 `SC68` 和 Pong 才返回，重開核對實體及欄位。 [牌組寫入順序](../../../app/client/src/model/DeckEditor.as#L232) · [事件槽位](../../../app/client/src/model/EventCardDeck.as) · [原版數字排序](https://github.com/ruffle-rs/ruffle/blob/v0.8.0/core/src/avm2/globals/array.rs#L788) · [兩版原服畫面及封包](/workspace/shared/unlight-web-port/flash-parity/lobby-hall-slot-edit/README.md)
- 明確 `SC11` 以繁中原文、原警告框和音效顯示。新版依回覆更新該張實體卡，並在部分拒絕時保留牌組畫面供玩家檢查。警告窗已做回覆重播驗收。 [原版警告入口](../../../app/client/src/controller/LobbyCtrl.as) · [新版警告](../../../source-login/login.js)

### 商店衣裝與暗房道具速查

- 商店衣裝使用原圖集的指定畫格。衣裝 #69 選取時顯示卡圖、說明、持有 0、預計 1，以及 6,000 Gems 到 1,000 Gems 的報價。右側角色保持原穿戴的 #42。切換外層分類保留選取，切換內層分頁清除。每個內層分頁有自己的 `ItemTileList`，頁碼各自保留，切回時停在離開前那一頁（新版原本一律回第一頁）。Reset 使用原圖的懸停效果，點擊保持衣裝、選取和錢包。 [原版分頁](../../../app/client/src/view/ShopView.as#L360) · [原版衣裝詳情](../../../app/client/src/view/scene/shop/ShopBodyListPanel.as#L148) · [分頁各自翻頁](../../../app/client/src/view/scene/common/BaseItemListPanel.as#L608)
- 暗房道具按鈕使用原圖及 `(712,576) 48×32` 點擊範圍。道具窗沿用入場、選取音、焦點與原版消耗。使用一瓶魔女秘藥時，`CS18` 對應同一實體，Ruby 的 `SC17` 將 AP 從 4/5 更新至 5/5，`SC28` 將藥水從兩瓶減至一瓶。關窗返回暗房並保持原票券、外觀及 BGM。抽獎等待期間用藥的回覆路徑以固定重播確認，分別核對藥水與票券實體。 [原版暗房角色](../../../app/client/src/view/LotView.as#L247) · [Ruby 道具使用](../../../app/server/src/controller/lobby_controller.rb#L172) · [兩版畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-clothes-darkroom-item/README.md)

### 衣裝購買與滿 AP 再用秘藥

- 衣裝使用原版 `(255,230) 250×150` 單件確認窗。No 保留選取和存檔。Yes 送 `CS23(0,69)`，原服依序發一張未穿戴的 #69、空扣幣列和 1,000 Gems。新版提交前另核對真實報價，等入庫、扣幣和餘額到齊才顯示成功。原 #42 始終穿戴。留在同次選取會保留購買鍵，重複送出時原服回 `SC34(22)` 顯示「已經取得過的裝備」。重新選取已持有衣裝後隱藏購買鍵。 [原版確認和回覆](../../../app/client/src/view/scene/shop/ShopBodyListPanel.as#L198) · [來源確認窗](../../../app/client/src/view/image/shop/BuySendPanel.as) · [兩版驗收](/workspace/shared/unlight-web-port/flash-parity/lobby-clothes-purchase-full-ap/README.md)
- AP 已滿時，原版仍發 `CS18`。Ruby 保留第二瓶可用狀態並記錄嘗試時間，沒有消耗回覆也沒有提示。新版同樣發出使用指令，並以同一條 Lobby 的 `CS17` 完整回覆確認 AP 仍為 5/5、第二瓶仍在、畫面無提示。若先收到同一實體的真 `SC28`，依照原本的消耗處理。較早或不完整的 AP 回覆不會結束本次驗證。 [原版道具使用規則](../../../app/server/src/model/avatar_item.rb#L577) · [固定測試](../../../tools/legacy-web/check_lobby_commerce_race.mjs)

### 身體與配件交易、暗房紀錄與好友

- 原版一般商店有 32 款身體與 4 款配件。這批使用眼睛 #4 和臉部配件 #83 驗單件確認、真實扣款、未穿戴入庫及原穿戴。兩件各 2,000 Gems，原服依序回 `SC44`、空 `SC29` 和 `SC25`，最後餘額 2,000。新版沿用已驗證的單件流程，從原資料核對每筆實體和最終餘額。 [身體商品與確認](../../../app/client/src/view/scene/shop/ShopBodyListPanel.as) · [配件的原分類](../../../app/client/src/view/scene/shop/ShopAccListPanel.as)
- 暗房紀錄沿用快取成就，好友按原角色入口送出 Data `CS8`。Flash 首次開啟送兩筆相同查詢，新版送一筆。空清單的首分頁由真實 `SC12` 確認。好友關閉時檢查原成就，已開始抽獎的情況在抽獎結束後處理該檢查，以保留各自的庫存回覆。兩個視窗沿用原版素材、開關與音樂。 [共用原版角色介面](../../../app/client/src/view/scene/common/AvatarView.as#L249) · [兩版驗收](/workspace/shared/unlight-web-port/flash-parity/lobby-body-accessory-darkroom-panels/README.md)

### 商店側欄與暗房 AP

- `BuySendPanel` 的 250×150 單件與 550×250 數量確認都用原始 `panel_gene.png` 的 X42／78、Y60／64 九宮格。舊的 Ruffle 截圖把整張底圖拉伸，淺色區會隨高度增厚。新版移除整圖縮放，以 SWF 切線及四角像素驗證，所有不透明角落像素與原圖一致。另以倉庫原有的九宮格相容補丁重編繁中 Flash 並實拍，兩種尺寸都在框內第 31 列轉深，數量確認與新版實拍的邊界取樣 RGB 一致。[Flash 確認窗](../../../app/client/src/view/image/shop/BuySendPanel.as) · [重編的 Flash 與新版並排](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-panel-scaling/shop-quantity-live-comparison.png) · [切線與像素證據](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-panel-scaling/README.md)
- 商店的右側共用入口可以查看紀錄、好友與道具，保留商品選取、原穿戴與大廳曲目。道具用藥依真實 `CS18` 和實體 `SC28` 完成。收到 AP 更新 `SC17` 時，只改 AP。消耗回覆到達後，顯示原版「使用了魔女秘藥」並從庫存扣除該瓶。關閉訊息可繼續查看原道具列。 [原版商店](../../../app/client/src/view/ShopView.as) · [原版道具訊息](../../../app/client/src/net/server/LobbyServer.as#L1219)
- 原版單件購買確認顯示時，可以在上方打開紀錄、好友與道具。兩版關閉視窗後保留同一個確認窗，原服的好友關閉檢查和第一瓶魔女秘藥的回覆皆已實跑。購買確認在上層視窗開啟時停止接收輸入，回到確認後選 No 的交易寫入為零。新版保留實際交易送出後的寫入鎖。 [商店共用角色](../../../app/client/src/view/ShopView.as#L194) · [單件確認](../../../app/client/src/view/scene/shop/ShopBodyListPanel.as#L200) · [側欄交疊證據](/workspace/shared/unlight-web-port/flash-parity/lobby-quote-drawers-darkroom-ap-expiry/README.md)
- 原版數量確認也能打開右下角三個入口。新版已從正式商店入口、重新進場與未送出的兩件報價重跑三個側欄。用藥收到原服 AP 及實體消耗回覆後仍保留商品、數量與報價，側欄開啟時確認鍵暫停接收輸入，關閉後按 No 的購買指令數為零。[數量確認與側欄對照](/workspace/shared/unlight-web-port/flash-parity/lobby-user-regressions/shop-quantity-drawers/README.md)
- **商店慢速素材與分數裝置像素比。** 商店側欄和虛擬人物繪圖獨立載入。購買確認窗在商品資料到齊後才建立，現已納入共用九宮格的分數裝置像素比處理。以預設 `classic` 帳號在普通商店、單件確認及數量確認逐一驗證三個入口。 [原版虛擬人物載入](../../../app/client/src/view/scene/common/AvatarView.as#L363) · [慢速角色圖測試](../../../tools/legacy-web/check_lobby_shop_ui.mjs) · [1×、1.25×、1.5× 像素取樣](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-panel-scaling/fractional/README.md) · [兩版實跑](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-regressions/README.md)
- **舞台置中的九宮格。** 單件與數量確認維持原版的 250×150 與 550×250 尺寸。分數裝置像素比下，皮膚畫布依畫面上四邊實際佔用的像素對齊。測例涵蓋固定舞台置於奇數寬高視窗、調整視窗及裝置像素比。1× 的背景逐像素維持，分數倍率仍有邊緣取樣差異。 [原版確認窗取樣](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/original-flash/README.md) · [九宮格前後圖與量測](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-panel-scaling/fractional-device-centering/README.md)
- **商品主檔與交易等候。** 商品主檔暫緩時，商店背景、頁首及三個側窗先啟用。送出購買後暫緩原服錢包 `SC25`，三個側窗可照常瀏覽，可能與購買爭用的寫入在結算後恢復。實跑衣裝 #69 先由 `SC44` 入庫，放行 `SC25` 後，Gems 從 6,000 降到 1,000，顯示一次獲得訊息並回到原側窗選取。另以固定回放核對前一個提示尚未關閉時的購買通知。 [原版單件確認收起](../../../app/client/src/view/scene/shop/ShopBodyListPanel.as#L212) · [新版等待實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/native/shop-pending-drawers/native-shop-pending-item.png) · [封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/native/shop-pending-drawers/native-mutation-evidence.json)
- **側窗主檔與九宮格切線。** 商店分別對齊確認窗外緣與四條九宮格切線，保留原圖紋理在舞台上的取樣位置。兩種確認框的第 60 列接縫已核對為不透明，包含分數倍率及置中的 Retina 視窗。紀錄、好友或道具等候主檔時，可以改開另一個側窗或返回大廳。真實側窗出現後沿用原版視窗鎖，取消的請求也無法在之後開窗。 [Flash 原版與新版回歸](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-control-audit/README.md)
- 暗房心形 AP 使用原版繁中倒數及「現在的AP是最大值。」提示。提示頂端在舞台 `y610`，右緣在 `x760`，以 200 ms 淡入淡出。懸停或滑出維持現有會話和音樂。開啟視窗時收起提示，倒數仍繼續。從 4/5 用藥到 5/5 後再入暗房驗滿值。 [原版 AP 計時器](../../../app/client/src/view/image/common/ActionPointGauge.as) · [兩版驗收](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-drawers-darkroom-ap/README.md)
- 另一個原服固定帳號在暗房等 AP 自然到期。新版維持既有一秒查詢裕量，逐筆暫緩真 `SC17` 後確認 Ruby 已保存 5/5，畫面仍是 4/5 並顯示回復間隔。放行後更新至 5/5。到期查詢和用藥各用獨立帳號，固定測例保持原票券、藥水和裝備。 [Ruby 回復檢查](../../../app/server/src/model/avatar.rb#L1611) · [自然到期對照](/workspace/shared/unlight-web-port/flash-parity/lobby-quote-drawers-darkroom-ap-expiry/README.md)

### Premium 與 EX 幣交易

- `ShopView` 進場時讀取「冥府之印章」#10011 的持有量，分頁保留到本次商店關閉。原始繁中目錄在道具、零部件、卡片、ETC 分頁分別有 4、132、80、11 件 EX 商品。實際扣款使用卡冊的 EX 幣實體。 [Flash 分頁開關](../../../app/client/src/view/ShopView.as#L185) · [Flash Premium 分類](../../../app/client/src/view/scene/shop/ShopPremiumListPanel.as#L112) · [圖集驗證](../../../tools/legacy-web/check_lobby_shop_art.py)
- 兩版使用一枚 EX 幣購買「特製蘑菇萃取液」#38。取消時無購買寫入，確認後以 `CS20(0,38,1)` 取得同一個道具實體、移除對應 EX 幣，Gems 維持 1,000。新版提交前向原服核對 `SC32` 報價，暫緩錢包回覆時保持等待。買完重試收到 `SC34(20)`，新版返回再進場後按目前庫存隱藏分頁。原版的同次登入重進測例停在大廳，另以原版零幣角色驗證分頁隱藏及命中位置。 [兩版並排與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-clear-shop-premium/premium/README.md)
- 隔離原服另驗部件、人物卡、事件卡與武器卡的個別 EX 交易、相符的實體扣除與 Gems。部件確認窗沿用原版數量預覽，提交時按原 `CS23` 取得一個部件。 [Flash 確認處理](../../../app/client/src/view/scene/shop/ShopPremiumListPanel.as#L347) · [五類原服封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-clear-shop-premium/premium/stock-ruby-proof.json)
- 新版以 25 枚 EX 先後購買部件 #269、角色 #301、事件 #59 及武器 #27。四筆交易均以真實入庫、逐枚 EX 庫存和最後 Gems 回覆結算。部件確認窗選 2 時顯示預計扣四枚，原版指令取得一件並扣兩枚。最後一筆耗盡 EX，1,000 Gems 維持，重新進場隱藏分頁。 [四筆瀏覽器證據](/workspace/shared/unlight-web-port/flash-parity/lobby-library-premium/premium/README.md)

## 序號、好友、紀錄

- `Serial CodeInput` 面板 `(280,235) 245×245`，繁中載入普通序號、序號加密碼、Infection。普通 20 字、Infection 15 字英數與連字號，密碼版兩欄各至多 12 位數。非空提交交給對應 Lobby 命令、清空、關閉。伺服器才決定接受、拒絕、獎品及限制。關閉恢復 TopView。 [SerialInputPanel.as](../../../app/client/src/view/scene/lobby/SerialInputPanel.as#L183) · [SerialInputPanel.as](../../../app/client/src/view/scene/lobby/SerialInputPanel.as#L455) · [LobbyCtrl.as](../../../app/client/src/controller/LobbyCtrl.as#L719) · [Lobby Ruby controller](../../../app/server/src/controller/lobby_controller.rb#L389)
- 好友 `friend/btn_f_list.swf → friend/friendlist.swf`，`x125,y−120→150`、0.3s Quad.easeOut，關閉 0.15s sine-out。好友、申請待處理、封鎖、搜尋四 tab，搜尋停刷新且須驗名稱最短限制，等回覆暫停輸入。Data 搜尋、Lobby 更新／申請／確認／刪除，5 分鐘檢查、限流後延 3s 更新，關閉停 timer。寄任務是另一個僅開好友 tab 的模式。不能以本機假結果代替權限、回覆或失敗提示。 [FriendListButton.as](../../../app/client/src/view/image/common/FriendListButton.as#L67) · [FriendListView.as](../../../app/client/src/view/FriendListView.as#L250) · [FriendListView.as](../../../app/client/src/view/FriendListView.as#L398) · [FriendListContainer.as](../../../app/client/src/view/scene/common/FriendListContainer.as#L148) · [Lobby Ruby controller](../../../app/server/src/controller/lobby_controller.rb#L235)
- 右側「紀錄」實為 `AchievementListView`，`achievement/achievement.swf`，`x52,y−120→100`、0.3s Quad.easeOut，關閉 0.15s sine-out。顯示真正成就狀態及條件，開啟會刷新本機列表。另有 `LogListView`（`x152,y150`，須 `activate`）及 AvatarDetailBase 的 `log` 符號被隱藏。與右側成就、原生獨立戰鬥紀錄皆為不同入口。 [AchievementListButton.as](../../../app/client/src/view/image/common/AchievementListButton.as#L51) · [AchievementListView.as](../../../app/client/src/view/AchievementListView.as#L45) · [AchievementListContainer.as](../../../app/client/src/view/scene/common/AchievementListContainer.as#L255) · [LogListView.as](../../../app/client/src/view/LogListView.as#L63)
- 原版每次大廳進場序列完成後，另以同一 Lobby 連線送 `CS35(true)` 檢查成就。新版已接上就緒時的檢查、直接獎勵通知、實體道具和卡片，以及 Gem 絕對餘額。q568 先前原版試跑在終局返回後也發放「突破初期地區」的道具 3 和 3,000 Gem。[原版進場順序](../../../app/client/src/view/LobbyView.as#L319) · [Ruby 成就檢查](../../../app/server/src/controller/lobby_controller.rb#L351) · [q568 大廳成就紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-highlow-terminal-exit-original/high/lobby-grant-proof.json)

### 右側好友清單

- 大廳與設定的好友按鈕實際點擊區是 `(712,528,48,32)`，原紅色提示圖在 `(712,521)`。只以已讀關係中待本人確認的狀態 1 啟用紅色提示。兩種待確認總數含送出與收到。528×408 窗體以 300 ms Quad-out 從 `(125,-120)` 到 `(125,150)`，關閉用 150 ms sine-out。開啟時阻止底層點擊。每頁五欄兩列，卡片從原始裝備部件繪製角色，旁列真實角色名、等級及上線狀態。[按鈕狀態](../../../app/client/src/view/image/common/FriendListButton.as#L67) · [進退場](../../../app/client/src/view/FriendListView.as#L249) · [窗體與名片素材](../../../source-login/lobby-friend-art/index.json)
- 好友、等待、封鎖由已認證 Data `CS8` 以類型 1、0、2 取每頁十筆，`SC12` 另帶各類總數。顯示已披露的正整數角色 ID 時送 `CS5` 等 `SC9`，介面只使用實際角色資料。好友容量取已認證的 Data `SC6` 或創角 Lobby `SC4`，後續由 Lobby `SC19` 更新。同登入短時間內翻回及重開沿用五分鐘快取。原分頁在總數恰為十的倍數時多一空頁。封鎖資料可能包含被對方封鎖的關係，畫面只列本人封鎖，且不補取對方封鎖列的角色名片。[原版清單快取](../../../app/client/src/model/FriendLink.as#L175) · [原版資料服務](../../../app/server/src/controller/data_controller.rb#L24) · [封鎖計數與排序](../../../app/server/src/model/friend_link.rb#L84)
- 搜尋以三至十二個 UTF-16 碼元為限，使用 Enter 或按鈕。非空短名稱顯示 `Error` 和「最少需要3個字」，不送封包。有效搜尋由 Data `CS15` 與 `SC26` 確認同伺服器的角色名稱前綴，收到結果後維持原版的一秒等候，再更新名單。無結果清單清空。好友、等待及封鎖分頁顯示原版「邀請」與「邀請Code」，搜尋時兩者收起。關閉會觸發 Lobby `CS35(true)` 成就檢查。[搜尋控制器](../../../app/client/src/view/FriendListView.as#L377) · [原版搜尋限制](../../../app/server/src/controller/data_controller.rb#L152) · [關閉行為](../../../app/client/src/view/FriendListView.as#L319)
- 停留在同一搜尋分頁換關鍵字時保留原頁碼，空回覆清除卡片並保留前次計數。原版若從第 3 頁換查成兩頁，仍顯示 3/2 且無卡，下一頁不動，上一頁退回 2/2。只剩一頁時隱藏箭頭。[原版分頁與重跑](/workspace/shared/unlight-web-port/parity-continuation/friend-search-results-page/source.md)
- 搜尋結果的順序（2026-12-08 改以真正的 Flash Player 為準）：`FriendListContainer` 以 `for (key in FriendLink.getLinkSet())` 列出搜尋結果，`__linkSet` 是以角色 ID 為鍵的一般 `Object`，順序是 AVM2 雜湊表的槽位順序，不是數值排序。新版在同一登入期間記錄好友關係與搜尋紀錄寫入這個物件的過程，依 Adobe 開源的 avmplus（`avmplusHashtable.cpp`、`ScriptObject.cpp`）重現：角色 ID 是整數鍵，從「ID 除以配對數的餘數」起二次探測，初始 2 對，`5×(size+1) ≥ 2×capacity` 時倍增（有刪除時原尺寸重排），刪除的槽不重用，`for..in` 先列整數鍵。例如冷啟搜到 ID 24–34 時表格長到 16 對，順序為 32、33、34、24…31。先前的版本是照 Ruffle v0.8.0 的 hashbrown 次序（冷啟 32、33、34、28…31、24…27），使用者決定以 Flash Player 為準後已換掉；Ruffle 截圖不能當這一項的基準。 [列舉來源](../../../app/client/src/view/scene/common/FriendListContainer.as#L514) · [模型與測例](../../../tools/legacy-web/friend-search-order/README.md)
- **已實跑。** 原版與新版均驗證 10+1 分頁、等待與封鎖的兩個方向、空清單、短名稱、同服搜尋及設定。原 `SC26` 回傳角色 ID 20、19，原版畫面依序呈現 19、20，新版沿用該畫面次序。鼠標點選後的橙字皮膚跨設定保留。關閉時檢查成就，瀏覽前後關係列一致。[原版搜尋物件迭代](../../../app/client/src/view/scene/common/FriendListContainer.as#L514) · [並排截圖及封包](/workspace/shared/unlight-web-port/flash-parity/lobby-friend-live/README.md)

- **游標與按鈕狀態（2026-12-05）。** 以 [friend-fixture.rb](../../../tools/legacy-server/friend-fixture.rb) 種 12 位好友，在兩版逐點比對游標。原版好友卡的「送信」接 `clickMail`，在 `FRIEND_MAIL_ON` 下只寫紀錄；左上「邀請」（`_inviteButton`）沒有點擊處理。兩者仍是可用的 SimpleButton，會顯示手形和懸停、按下外框，按了沒有反應。新版原本停用這兩顆，現在改為可懸停但不動作。刪除鈕只在滑入卡片時出現，從卡片內移過去時兩版相同；從卡片外直接落在右上角時，原版卡片在該處沒有點擊區，新版仍會先觸發卡片懸停。首次開窗時原版名稱 Label（卡片 y100–128）先疊在按鈕上方，按鈕頂端約 6px 顯示箭頭；換頁或換分頁重新呼叫 `setStatus` 後，按鈕會回到最上層，新版依照之後的狀態。 [送信處理](../../../app/client/src/view/scene/common/FriendListContainer.as#L1401) · [邀請按鈕](../../../app/client/src/view/FriendListView.as#L365) · [刪除鈕出現時機](../../../app/client/src/view/scene/common/FriendListContainer.as#L1181)

- **小型提示窗（2026-12-05）。** 原版 125 處提示全走 `Alerter.showWithSize`，高度預設 100。好友搜尋「最少需要3個字」與序號錯誤兩例並排量測後，新版大廳小型提示（好友類與 `lobby-message`）的標題上移 2px，訊息改在 38px 標頭與 y68 的 OK 之間置中，兩例位移皆為 0。好友字型子集缺字時改用同為 cwTeXMing 的完整 `Unlight Device`，序號訊息字寬與原版一致。寬度依內容的提示框，開啟時取整為偶數寬，九宮格切片不再出現細縫。Ruffle 以裝置字型量測提示寬度（序號例 201px，新版 186px），不採為依據。

- **商店內層分頁與暗房提示（2026-12-05）。** 商店內層分頁字原本用系統字，且少了 2px 字框邊距，比原版左偏 3px、上偏 1px。現在比照道具頁的 `ItemListPanelTabLabel`，改用 minchoB 子集，缺字時退回完整對白字型，道具與卡片兩組分頁逐字位移皆為 0。暗房抽獎券不足時，原版提示的模態遮罩會讓抽獎按鈕觸發移出，收起獎品預覽。新版的模態 dialog 不會對底下按鈕送出 `pointerleave`，所以改在拒絕時直接收起。圖書館、道具、牌組頁逐區塊位移掃描只剩已知差異：Flash 除錯字、刻意的九宮格提示框，以及 Ruffle 不畫的牌盒透視。牌盒透視另以原始碼逐點計算核對：`MainView` 設根投影中心 (390,340)、視角 15°（焦距 390/tan 7.5° = 2962.34），`DeckArea.showInventory` 把左右牌盒移到 (42,458)／(492,458)，縮 0.7，`rotationY` -80／70，繞牌盒原點旋轉。Flash 的 2D `rotation` 正值在畫面上順時針，與右手座標（y 向下、z 向內）的 Z 軸旋轉矩陣相同，Y 軸同一規則。用紙面四角 (-100..229, 0..156) 投影，左盒外框為 x21.26–86.03、y452.03–572.61，右盒為 x466.36–555.23、y455.44–579.37。新版 `getBoundingClientRect` 量到的值到小數第二位完全相同。若把旋轉方向反過來，左盒會變成 x38–52，所以方向也已確認。

#### 好友定時刷新與邀請碼

- 好友窗開啟時即檢查一次，開著時每 300 秒再檢查。距本次登入上一輪啟動刷新超過 300 秒時，等三秒後讀取當時的分類及頁次。搜尋分頁略過刷新。新版接收已認證 Data 的 `CS8`／`SC12`，收到正確分類與頁次前保留原名單。大廳與設定共用同一登入的刷新時間。原版關閉時停止週期計時。新版也取消已排程的讀取，避免關窗後才送出查詢。[原版計時及開關](../../../app/client/src/view/FriendListView.as#L249) · [原版讀取分頁](../../../app/client/src/model/FriendLink.as#L175) · [新版好友窗](../../../source-login/lobby-friend.js)
- **刷新後的搜尋排序。** 先前在 Ruffle 量到五分鐘刷新後同一搜尋從 #23、#22 變成 #22、#23，那是 Ruffle 雜湊表的行為。Flash Player 的 `setLink` 對已存在的鍵是原地改值，槽位不變，所以刷新前後順序相同（兩筆結果 #22、#23）。新版仍照 `FriendLink.getLinkList` 的五分鐘規則決定是否重讀分頁。
- 「邀請Code」在舞台 `(260,220)` 開啟 `260×250` 的 `Invite Code`。原版 `panel_gene` 整張拉伸，關閉圖示沿用固定 Flex 素材。進退場分別是 50 ms Quad-out 與 sine-out，底層好友窗可見。「複製連結」沿用 `ulse01` 和原版剪貼簿文字 `orig`。固定來源未提供可替換的邀請網址，窗內顯示的是從登入玩家 ID 算出的九字代碼。固定原版的社群圖示區為空白，對應圖檔未在素材鏡像找到。一般「邀請」在這個建置沒有綁定動作。註冊兌換及任務寄送另有各自的入口。[原版視窗及按鈕](../../../app/client/src/view/scene/common/NewInvitePanel.as#L145) · [原版代碼](../../../app/client/src/model/Player.as#L270) · [固定 Flex 素材](../../../source-login/lobby-friend-invite-art/index.json) · [重跑步驟](qa.md#重跑好友定時刷新與邀請碼)
- **Flash 實跑。** 第 2 頁維持開啟，該頁好友從另一條正常 Auth 連線登入。原版從點擊開窗到定時送出 `CS8(1,10,10)` 實測 305.277 秒，62 ms 後收 `SC12`，原卡顯示 Online。實際點複製也讀回 `orig`，開關子窗期間原版服務未收到業務操作，關係及庫存存檔一致。[原版實測時間](/workspace/shared/unlight-web-port/flash-parity/lobby-friend-invite-refresh-live/original/timing.json) · [原版操作記錄](/workspace/shared/unlight-web-port/flash-parity/lobby-friend-invite-refresh-live/original/trace.json)
- **新版實跑。** 加速主畫面的瀏覽器時鐘，第二帳號實際登入 Ruby。300 秒檢查後滿三秒才送第 2 頁查詢。暫緩真 `SC12` 時，同一張卡仍顯示離線。放行後以同一真回覆顯示 Online。搜尋略過兩個週期，關窗取消待送查詢，設定延續同頁及同次登入的刷新時間。舊清單、分頁、搜尋、關閉及設定測例重跑通過。[上線並排](/workspace/shared/unlight-web-port/flash-parity/lobby-friend-invite-refresh-live/friend-online-comparison.png) · [新版刷新紀錄](/workspace/shared/unlight-web-port/flash-parity/lobby-friend-invite-refresh-live/native-refresh/lobby-friend-refresh-wire.json)
- **新版實跑。** 在原好友窗內開啟邀請碼、複製 `orig` 及以鍵盤關閉，焦點回到原按鈕。測例角色 Player 2 的顯示碼為 `E78JM8M7U`。複製只播一次 `ulse01`，大廳 BGM 持續，四條登入服務的封包計數在操作前後一致。原版與新版在小字的抗鋸齒和複製鍵邊緣仍有差異。[邀請碼並排和實機證據](/workspace/shared/unlight-web-port/flash-parity/lobby-friend-invite-refresh-live/README.md)

#### 好友確認與關係寫入

兩版實跑好友移除的確認窗，YES 與 NO 及名稱訊息均為箭頭。新版的標題與訊息依原版 Flex Label 停用文字選取。邀請視窗的複製與關閉鈕也都是箭頭。原版 Flex TextArea 的無字區域仍是 I 形，新版把邀請說明的文字游標延伸至同一區域，並實際核對複製結果。 [新版確認窗](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/friend-native-confirm-after.png) · [邀請窗](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/friend-native-invite-after.png) · [測點](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/friend-cursor-after.json)


- 搜尋角色卡的「申請」、等待分頁收到的「認證」與卡片滑入後的 X 共用原版 `ConfirmPanel`。窗體在 `y280`，高 150，寬為內文寬加 60，水平以遊戲區的 `x380` 為中心。YES 與 NO 中心為 `(345,391)` 與 `(415,391)`。底層覆原版半透明深灰。取消只收起確認窗。原版 X 在開確認前播放 `ulse01`，YES／NO 操作也播放該音效，伺服器拒絕另走 `Alerter` 的「警告」與 `ulse02`。[原版確認窗](../../../app/client/src/view/utils/ConfirmPanel.as#L50) · [好友操作](../../../app/client/src/view/scene/common/FriendListContainer.as#L1234)

| 操作 | 原版列狀態 | Lobby 封包 | 真實 SQLite |
| --- | --- | --- | --- |
| 申請 | 搜尋結果 7 | `CS27 → SC36` | 建立發送者指向收件者的 type 0 |
| 認證 | 收到申請 1 | `CS28 → SC37` | 同一筆關係改為 type 1，方向相同 |
| 刪除、拒絕或撤回 | 0／1／2／6 的 X | `CS29 → SC38` | 關係列消失 |
| 封鎖 | 搜尋結果 7 的 X | `CS41 → SC62` | 建立本人指向對方的 type 2。本人看到狀態 3，對方的狀態 4 不顯示 |
| 解除封鎖 | 本人封鎖 3 的 X | `CS29 → SC38` | 原封鎖列消失 |

- 請求與成功回覆參數均為對方玩家 ID。接到該筆回覆才更新畫面、待確認提示及相應分頁快取。已發送的操作即使畫面離開仍等候同一 Lobby 的回覆。來源 `SC34` 以錯誤碼 60 至 66 區分拒絕原因，沒有玩家 ID。逾時結果不明時保留舊操作的識別與寫入鎖，資料清單仍可獨立讀取。上一個請求的晚回覆不能當成下一筆操作的結果。[原版命令](../../../app/client/src/net/command/LobbyCommand.as#L348) · [Ruby 關係變更](../../../app/server/src/controller/lobby_controller.rb#L235) · [新版驗證與快取](../../../web-client/session.js)
- **已實跑。** 兩版以隔離角色甲、乙驗取消、申請、認證、刪除、封鎖及解除。認證沿用同一筆關係。被封鎖者讀到狀態 4，畫面維持空白。解除後可再次搜尋對方。另用容量 0 的同服角色觸發真的 `SC34=64`，點原版 OK 後維持原搜尋結果。新版暫緩真 `SC36` 驗證沒有提前移除搜尋列。認證後關閉面板的真 `CS35` 發出首位好友成就 #37、魔女秘藥一份，並銜接 #38 新挑戰。原版在認證後以已驗證的 SQLite 隔離存檔接續下半程。[操作、封包及並排畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-friend-write-live/README.md)

- **封鎖名額與重建關係。** 原版 Ruby 與 Rust 在第十筆本人封鎖、滿額拒絕、解除後新增、重新申請及確認的封包和 SQLite 資料一致。封鎖頁的 `SC12` 可帶收到的狀態 4，名額只計本人封鎖。解除刪除舊封鎖列，下一筆申請建立待確認的新關係，確認沿用該筆。 [兩版封包、存檔與重跑](/workspace/shared/unlight-web-port/parity-continuation/lobby-friend-block-cycle/README.md)

### 右側紀錄清單

- 原始面板 `achievement_ch.swf` 在 `(52,100)` 為 648×520。160×18 的分類選單在 `(532,127)`（Halo `ComboBox`：邊框取 Button 樣式的 #666666、半透明填色疊在深色標頭上，文字 10px 粗體，下拉清單 10px、邊框 #B7BABC；2026-12-05 依 Flash 實拍逐列取色，原本是淺灰底 11px），16 列自 `y=163` 起每隔 16 px 排列，頁碼位於 `(372,428)`。進行中與完成分頁共用六個分類，標題依 `recordname` 畫格切換，選列展開條件、期限、說明及達成代碼。原版實跑入口在大廳和設定，開啟用 300 ms Quad-out，關閉用 150 ms sine-out。場景沿用大廳 BGM，開關、翻頁及選取無專屬音效。[面板滑入滑出](../../../app/client/src/view/AchievementListView.as#L65) · [清單與詳情](../../../app/client/src/view/scene/common/AchievementListContainer.as#L131) · [原版實玩家畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-record-list-live/original/04-original-record-selected.png)
- 紀錄列的點擊範圍照 `AchievementClip`：除了列底圖，還有兩個 28 px 高的 Label（`_name` x 34、`_endTime` x 415，各寬 355），所以在期限欄右側的空白、甚至面板右緣外（例如舞台 (725,212)）按下也會選到該列；下一列的上半部由後加入、疊在上方的下一列取得。新版原本只有列底圖可點，現在每列加上同範圍的透明點擊區。2026-12-05 兩版在 (725,212) 按下都選到「突破初期地區」並顯示詳情。
- 原版清單操作就地使用已認證的成就存檔。登入的 Data `SC7` 傳送壓縮資料，後續 Data、Lobby、Quest 增量更新以成就 ID 合併。既有唯讀 `CS39` 可取得 `SC56`，原版清單開啟不發送這個請求。完成或失敗由原始狀態決定，失敗歸在完成頁並淡顯，從清單移除另有事件。新版依原始狀態與 1,205 筆公開的繁中定義顯示紀錄。原版 `cwming.ttf` 可用的字元以 WOFF 子集載入。[原版清單開啟](../../../app/client/src/view/AchievementListView.as#L81) · [素材來源](../../../source-login/lobby-record-art/index.json) · [資料解碼](../../../web-client/achievement-data.js)
- 已實跑同一登入內通關 q3、回到大廳、讀取 `SC56` 及再次開啟清單。#2、#31 從進行中移至完成，#3、#32 仍進行中。已有角色重新登入時，完整啟動快照來自 Data `SC7`。[原版與新版完成詳情](/workspace/shared/unlight-web-port/flash-parity/lobby-record-list-live/q3-finished-region-comparison.png) · [同一登入的封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-record-list-live/native-q3/lobby-achievement-wire.json)
- 原版 Flash（Ruffle）與新版各用全新帳號，在原版 Ruby `015d92e4` 上創角、完成教學並關閉獎勵通知。兩版在同一登入皆從原 Lobby 連線收到含 12 筆成就的 `SC56`，其中 #1 完成，#2、#31 等 11 筆進行中，ID 和狀態逐筆對上 SQLite。Data `SC7` 的數量為 0，兩版開清單時的 `CS39` 數量也為 0。新版以 `--first-avatar-record` 重跑並核對瀏覽期間四條連線的送出計數。[原版與新版分頁對照](lobby-record/01-first-avatar-record-flash-vs-native.jpg) · [封包與存檔](/workspace/shared/unlight-web-port/parity-continuation/fresh-avatar-record/first-avatar-record-comparison.json)

### 大廳成就的直接獎勵

- 成就完成通知使用 `info_login.swf` 的 Information 外框與 Braw 圖層，標題為 Record。舞台面板 `(116,144)`、`528×416`，OK 中心 `(380,541)`。面板以 300 ms 滑入、150 ms 滑出，獎品掛載後等 200 ms，再用 300 ms 翻牌並播放 `ulse23`。每筆直接獎勵以本機 OK 逐筆確認。新版實跑驗到四次播放、底層入口暫停、最後恢復焦點。[原版通知時序](../../../app/client/src/view/scene/lobby/NoticePanel.as#L893) · [獎品翻面](../../../app/client/src/view/scene/common/TreasureCardClip.as#L316) · [來源素材清單](../../../source-login/lobby-achievement-art/index.json)
- q3 兩版在初次就緒的 Lobby 送 `CS35(true)`，旗標 0 時成就 #2、#31 維持待完成。兩版實跑 Data `SC22` 先於 `SC6` 抵達，抽獎券 ×3 已實際入庫。兩版重新登入同一角色後進入 q3，新版確認未重發抽獎券。[首次登入抽獎券並排](/workspace/shared/unlight-web-port/flash-parity/quest-lobby-record-live/q3/initial-record-ticket-comparison.png)
- q3 原版連打兩場獲勝，Quest `SC26` 先確認旗標 1，離場前為 124 Gem／30 EXP／Lv3／AP 6/6。Back 後同一 Lobby 送 `CS35(true)`，獨立發放抽獎券一張、記憶的碎片七張、魔女秘藥一件和 3,000 Gem。實際面板依序是抽獎券、記憶的碎片、Gem、魔女秘藥，與封包先到魔女秘藥再到 Gem 的次序有差異。四張面板的 OK 均有實際滑鼠操作。原版畫面下方仍顯示 124，原版 Lobby `SC25` 和 SQLite 都記錄 3,124，原版 HUD 顯示更新時點仍待釐清。[原版畫面、封包及存檔](/workspace/shared/unlight-web-port/flash-parity/quest-lobby-record-original/q3/README.md)
- 新版用同一 Lobby 的唯讀 `CS3` 及 Pong 確認此批回覆完整。等候期間依原回覆更新錢包和庫存，通知依原版佇列規則等收齊後才開始。暫緩真 Pong 的實跑已核對四筆真通知、3,124 Gem 及尚未開啟的 Record，放行後依原版順序顯示。新版再進任務和 Back 時實際送新一輪檢查，維持同一 Lobby 且沒有重發。[等候原回覆的畫面](/workspace/shared/unlight-web-port/flash-parity/quest-lobby-record-live/q3/native/42-lobby-records-awaiting-actual-pong.png) · [兩版四筆並排與封包](/workspace/shared/unlight-web-port/flash-parity/quest-lobby-record-live/q3/README.md)

原版 Ruby 與 Rust 在 UTC 午夜前後的 7 次 Lobby 登入、6 次 Data 登入及 SQLite 快照逐位元組一致。午夜整點登入發放每日獎勵、補充免費對戰次數，原週成就在截止時間相等時仍有效。同日再登入沿用週成就狀態。午夜後一微秒首次登入會處理逾期成就，已完成者依週成就規則進階，未完成者記為失敗並重開。測試固定每日獎勵選為原版清單的第一筆。 [封包、存檔與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/lobby-weekly-midnight/README.md)

活動日常成就 #1205 的開放與結束也以原版 Ruby 和 Rust 實跑。活動前載入的空清單會在同一服務跨過開放時刻後繼續生效。活動內由未載入清單的服務首次登入，會收到同一筆 `SC52`／`SC56`，次日清理舊紀錄並重建。結束整點若已有活動清單，會收到新增後立即失敗的狀態。獨立服務在結束整點首次讀取則沒有新增。7 次 Lobby 登入、11 次 `CS35`、9 次 Data 登入及 SQLite 證據相同。 [封包與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/lobby-daily-event-admission/README.md)

### 新挑戰與可選角色卡

繁中 Ruffle 和新版實跑 Lv3 成就的獎勵選單。按鈕、列表和選項的六個代表性測點皆為箭頭。原版有顯示 Halo 捲軸，新版畫面的瀏覽器捲軸沒有顯示。新版改為沿用對戰與 Raid 的 Halo 捲軸，實跑核對七列高的選單、箭頭一次捲一列、滾輪一格捲三列、Home／End／Esc 及點選後預覽卡片。 [原版選單](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/achievement-flash-open.png) · [新版選單](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/achievement-native-halo.png) · [游標測點](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/achievement-panel-cursors.json)


- 「新挑戰」接續直接獎勵進入同一通知佇列，採用 `info_login.swf` 的標誌及既有大廳外框。新手及一般版本各用原始標誌。#2 的條件為 Lv3，按 OK 由客戶端確認，沒有領獎封包。參考 Ruffle 實跑可見完整面板，三處 OK 點擊及 Tab 未能關閉面板。新版按 ActionScript 定義提供本機確認。[原始處理](../../../app/client/src/view/scene/lobby/NoticePanel.as) · [原版畫面及封包](/workspace/shared/unlight-web-port/flash-parity/quest-record-choice-original/README.md)
- Level 3 的 `26:2` 有 21 個按原始索引排列的角色卡。閉合選單在舞台 `(300,493)`、`160×18`。選擇時使用 `ulse22`，預覽翻牌使用 `ulse23`。未選擇時 OK 停用，瀏覽選項及預覽不寫入庫存。新版收到 `SC54` 待領通知，取原成就資料的選項，重新確認單筆待領後送一次 `CS51(成就,索引)`。 [畫面、佇列及音效](../../../source-login/lobby-achievement.js) · [Lobby 封包](../../../app/server/src/protocol/command/lobbycommand.rb)
- 固定 Flash 與歷史驗收用的 Ruby 有命令編號差異。這組實跑的 Flash 送出 `CS52` 及 `CS37`，顯示領取提示，SQLite 只清除待領。新版接回 `015d92e` 的 `CS51`，先確認同連線收到相符的 `SC31` 實體入庫事件，再等 Pong 後顯示情報。原版領取會一次清除所有選獎通知，現有介面支援成就 #2 單筆領取，多筆待領時保留服務端通知。 [原版指令差異](/workspace/shared/unlight-web-port/flash-parity/quest-lobby-record-original/q3/selectable-source-mismatch.json) · [原版 Ruby 領取封包](/workspace/shared/unlight-web-port/flash-parity/stock-ruby-restore/lobby/claim/lobby-selectable-wire.json)

### 大廳的任務禮物通知

- 好友以 `send_quest` 送來任務時，Ruby 在通知內容寫入 `6:贈送者,任務ID`。大廳的成就檢查回覆 `SC54` 帶出整串內容，`LobbyNotice.setNotice` 為它建立 `TYPE_QUEST_PRESENT`，依類型排在成就完成（1）與新成就（2）之後。`NoticePanel` 以 news 模式顯示：標題 Present、左側管家立繪、沒有獎品卡，訊息為「收到了來自 贈送者的禮品任務「任務名」。」。全部通知看完後，`NoticePanel.checkInfo` 送 `cs_notice_clear(列數 − 已選獎勵數, 參數)`，伺服器才清掉內容。
- 新版原本只讀 `SC54` 裡的可選獎勵（26），任務禮物不顯示，也從不送清除，同一則通知每次進大廳都還在伺服器上。現在 `SC54` 的其他列都會解析：任務禮物進入同一個通知佇列，任務名取自任務目錄；佇列清空時送 `CS37`，數量是 26 以外的列數（可選獎勵已各自用 `CS51` 領取）。其餘類型見下一節。
- 實跑（2026-12-04）：`QUEST_GRANT_FRIEND=1 QUEST_GRANT_RECEIVED=1 capture_quest_buffs.py --list-only`。新版依序顯示好友成就、新成就與任務禮物三則，看完後 SQLite 的通知內容清空；Flash 回大廳後同樣三則，按 OK 後送 `CS37`，內容也清空。 [任務禮物通知並排](images/quest-present-notice-flash-vs-new.jpg) · [通知面板](../../../app/client/src/view/scene/lobby/NoticePanel.as#L1094) · [清除時機](../../../app/client/src/view/scene/lobby/NoticePanel.as#L893) · [Ruby clear_notice](../../../app/server/src/model/avatar.rb#L4685)
- Flash 第一次進大廳時，`LobbyView` 的成就檢查在 Ruffle 中早於大廳連線完成認證，伺服器沒有回覆，要再回一次大廳才跳通知；新版在認證後才送檢查，所以第一次進大廳就會跳。這是 Flash 端的時序競爭，不是協定差異。

### 大廳的其他通知（新手禮物、邀請、好友完成任務、回歸、特賣、補償）

- `LobbyServer.scAddNotice` 逐列分派：渦的通知（15–19）交給 `ProfoundNotice`，只在 Raid 顯示，大廳既不畫也不計入 `cs_notice_clear` 的數量；Ruby `clear_notice` 也先把渦與可選獎勵的列移到前面再從尾端清，兩邊一致。新版原本把渦的列算進清除數，現在照 Flash 排除。其餘列由 `LobbyNotice.setNotice` 解析，每個獎品各建一則，依類型排序（同類型的順序沿用 Ruffle qsort 模擬）。2、3、4、5、7、9、22、25 與未知類型只計數不顯示。
- 顯示規則照 `NoticePanel.setNotice`，訊息照繁中 `_MESSAGE_SET`，標題照 `_TITLE_SET`；獎品卡沿用成就獎勵的翻牌動畫與卡面（`TreasureCardClip.createNoticeTreasure`，軸心 (375,383)）：
  - 1 離線完成的成就：同成就獎勵面板（Record）。Flash 看過這類卡會設 `_isUpdAchievement`，清除後再送 `cs_request_achievement_info`（CS39），新版同樣送。
  - 8 邀請成功（Invitation）：訊息第一行空白，好友名另以 14px 標籤疊在同一位置。
  - 10 好友完成贈送的任務（QuestBonus）、11／12 回歸（Comeback）：`_friendName.visible = true` 卻沒有重設文字，所以會疊上「本次大廳最後一則邀請」的好友名；之前沒有邀請就不顯示。新版照做（實跑兩版都疊字）。
  - 13 特賣（Sale）：`setSaleMode`，`info_login.swf` 的 sale 圖（點陣 17，(244,232)）加 64px bradley 白字折扣值 `SALE_DISCOUNT_VALUES[類型]×10`；時間是 `TimeFormat.toDateString(秒/60)`，所以兩小時顯示「開始進行2 H分鐘內的特賣活動！」。清除這列時伺服器才 `set_sale_limit` 開始特賣。
  - 14 新手禮物（Present）、20 週年（Anniversary，訊息帶獎品名）、21 補償（Apology，訊息 11px）、23 被邀請（Invitation）。
- 新版：`SC54` 的每列解析成通知收據，與成就、任務禮物共用同一佇列；所有來自通知內容的收據關閉後才送 `CS37`。假資料用 `tools/legacy-server/lobby-notice-fixture.rb`（依各原始寫入點的格式，透過原版 `Avatar#write_notice` 寫入），兩個擷取工具都讀環境變數 `LOBBY_NOTICES`。
- 實跑（2026-12-04）：`LOBBY_NOTICES=1,8,10,11,12,13,14,21,23`，新版 `capture_quest_buffs.py --list-only`，Flash `capture_quest_flash.py --click 462,240 --click 736,21` 後連按 OK (380,550)。兩版都是 26 則、順序相同（新手禮物 10 則的順序也一致），看完後 SQLite 通知內容清空、`sale_type` 1 與 `sale_limit_at` 兩小時後都寫入。 [並排：邀請、好友完成任務、特賣、新手禮物、補償](images/lobby-notices-flash-vs-new.jpg) · [解析](../../../app/client/src/model/LobbyNotice.as#L208) · [面板](../../../app/client/src/view/scene/lobby/NoticePanel.as#L1029)
- 同時修正：配件說明的 `__POW__` 依 `AvatarPart#trans_caption` 換成數值（例：貪婪的權杖 III「GEM獲得量增加200%」），道具清單與獎品卡共用。
- 抽獎券的「UNLIGHT」字（2026-12-04 補上）：這行白字是 `item_c_d000.swf` 的 DefineText（版本 1，RGB 色，swfdump 印成 `#FFFFFF00` 但 Flash 照畫），用嵌入字型。向量轉換原本略過這類文字，現在用固定版 FFDec 匯出該文字的 SVG 字形，再套 sprite 5 的擺放矩陣，道具清單與獎品卡共用同一張圖。重抽時發現本機 librsvg 2.58 對近乎奇異的 `gradientTransform` 會漏畫「tic」三字的漸層，線性漸層改寫成等價的兩端點，重抽結果與之前的圖逐像素相同。實跑 `LOBBY_NOTICES=23`（被邀請）：兩版券面紅帶上都是倒向的「UNLIGHT」。 [並排](images/lobby-ticket-flash-vs-new.png) · [擷取工具](../../../tools/legacy-web/extract_lobby_achievement_art.py)
- 特賣標示（2026-12-04 補上）：`Entrance.initSaleMC` 用入口 SWF 的 `sale`（點陣 146，192×24，(8.05,146.05)），折扣 Label (35,143) 40×40 白色 bradley 20 置中，剩餘時間 Label (85,147) 90×20 用 `ApRemainArea`（白色 minchoB 9）。剩餘時間是 `剩餘時間[TimeFormat.toString]`，90px 放不下，Flex `truncateToFit` 截成「剩餘時間[01:59...」，新版照樣截斷。`Avatar.isSaleTime` 看的是伺服器最後送來的剩餘秒數是否大於 0：登入資料（Data 頭像資訊的 sale_type、sale_limit_rest_time）與 `sc_update_sale_rest_time`（Lobby SC55）都會更新；開始時淡入、結束時淡出（0.8/1.7 秒 sine-out），每秒重畫，結束後 1.5 秒送 `cs_request_sale_limit_info`（CS38）再確認。任務清單、暗房、付費商店的特賣圖只在 `CONFIG::PAYMENT` 顯示，TCN 建置沒有，不移植。實跑：`LOBBY_NOTICES=13` 看完通知後，兩版左上角都出現「Sale 10 %off 剩餘時間[01:59...」。

## 公告、事件資訊與聊天

- `/public/news.xml` 含一般更新與定時公告。真實 `LobbyNotice/NoticePanel` 在進場後逐項檢查，其餘服務通知又包含好友、獎品及可選獎品。面板上層 `y−120→0`、0.3s Quad.easeOut，關閉 0.15s sine-out，更新文欄 `(260,200) 350×288`。原版清除、獎品選擇及成就更新各有服務協議。原生安全 XML 公告可控制顯示及本頁已讀，但不能替使用者發原服務 clear 或領獎。 [News.as](../../../app/client/lib/News.as#L23) · [LobbyView.as](../../../app/client/src/view/LobbyView.as#L319) · [NoticePanel.as](../../../app/client/src/view/scene/lobby/NoticePanel.as#L893) · [NoticePanel.as](../../../app/client/src/view/scene/lobby/NoticePanel.as#L1407)
- `Announce` 是頂部 760×50 的非互動文字卷軸，依 10 分鐘檢查及公告時間窗。新版 `source-login/announce.js` 照 `Announce.as`／`News.as` 移植（2026-12-04）：每次回標題多起一個公告計時器、第一次顯示標題就讀 news.xml 並依時間窗立刻捲動（Flash 實測在標題畫面約 10 秒內捲出，2026-12-04 修正）、各計時器每 10 分鐘重讀、共用的顯示計時器由最新一個接手、剩餘時間照 `int` 截成 32 位元、`a_date` 固定減 9 小時、維修星期幾到該小時前以維修時間取代已過的公告時間、剩 60/30/15/5 分到過後 30 分的顯示間隔、白色半透明帶與 80 px/s 捲動。以 Playwright 假時鐘（台北時區、2026-12-02 19:38 後快轉 10 分 5 秒）兩版都在頂端捲出「メンテナンスを12/2(三) 20:00から行います…」，對照見 [announce-flash-new.jpg](shell/announce-flash-new.jpg)（左 Flash、右新版；Ruffle 少畫「ー」是字型問題，XML 是「サーバ」）。`btn_info` 是事件資訊面板，從 `(380,340)`、scale0 於 0.15s Quad.easeOut 放大到 `(0,0)`。繁中素材 `entrance_ch.swf` 把 96×24 的 `btn_info` 放在 x −172 至 −76、y 548 至 572，整顆在 760×680 舞台左側之外，原始碼沒有任何地方移動它，其他語系的 entrance 素材同樣把它放在舞台左外（日文、`gc`、`mx`、`n2` x −152，簡中 −160，法文 −162，英文 −240，三個 blank 版 −144 至 −192；`entrance_hg` 沒有這顆按鈕），所以繁中 Flash 開不出這個面板（2026-12-02 在 Ruffle 點擊大廳四處也沒有面板）。新版因此不提供入口，`entrance_info_ch.swf` 也不匯出。`_talkButton.getShowThread` 在原版 LobbyView 註解。GlobalChat 建線服務多人求助更新／接受和路由，未證明大廳有一般聊天 UI。原生目前保留已驗證 GlobalChat 及 XML 公告，聊天區是透明位置。 [Announce.as](../../../app/client/src/view/utils/Announce.as#L35) · [EventInfoPanel.as](../../../app/client/src/view/scene/lobby/EventInfoPanel.as#L35) · [LobbyView.as](../../../app/client/src/view/LobbyView.as#L315) · [GlobalChatCtrl.as](../../../app/client/src/controller/GlobalChatCtrl.as#L148)

## 原生現況

- `source-login` 已接 Auth／Lobby／Data／GlobalChat、原版玫瑰轉場、創角／指引、大廳角色與 AP／免費對戰，大廳每個入口（設定、教學、牌組、對戰、任務、道具、商店、暗房、圖書館、Raid、紀錄、好友、道具速查、序號）都已接到各自的場景並以兩版實跑驗收，見本頁各節、[quest-pve.md](quest-pve.md) 與 [multiplayer.md](multiplayer.md)。設定頁的 BGM／SE／VOICE 與兩個勾選見 [options-reference.md](options-reference.md)。（2026-12-04 更新：原本此處列的「先接 `btn_h`」等首輪交付建議已全部完成。）

## 牌組成長與合成

| 畫面 | 原版構成與操作 | 驗收 |
| --- | --- | --- |
| 成長需求樹 | `DeckEditView.requirements` 移除原卡冊，把退場按鈕交給 `RequirementsView`。載入目前卡、可成長目標、鎖定材料與數量。背景 0.5／1.7 秒進場，卡面 0.2／1.7 秒進場及退場。選取和離開播普通點擊聲，兌換成功播鏈條聲。 [入口](../../../app/client/src/view/DeckEditView.as#L391) · [畫面時序](../../../app/client/src/view/RequirementsView.as#L290) · [數量及兌換](../../../app/client/src/view/RequirementsView.as#L544) | 逐項核對材料不足、數量上下限、選卡、確定或取消、伺服器確認及返回原卡冊選擇。 |
| 武器合成 | `DeckEditView.combines` 以選定庫存 ID 進 `CombinesView`，切換退場按鈕並暫停卡冊分頁。背景 0.5／1.7 秒，左清單、材料與結果區 0.8／1.7 秒淡入，退場 0.2／1.7 秒。確認後顯示實際合成結果，成功使用鏈條聲，返回使用原點擊聲。 [入口](../../../app/client/src/view/DeckEditView.as#L445) · [構成與事件](../../../app/client/src/view/CombinesView.as#L195) · [伺服器結果](../../../app/client/src/view/CombinesView.as#L377) | 核對各材料位命中、有效組合、拒絕、重複提交、獎勵與庫存、取消及卡冊返回。 |

### 合成盤的放入規則與數量（2026-12-04）

- 新版原本只開放幾組已驗證的配方（首合成、浮雕升級、甲羅追加、紋章），其他素材一律擋下，送出前還會核對預期的成品數值。現在照 Flash 移植 `CombineEditDeck` 的完整判斷：`checkCardSetList`（基底、合成化素材、基礎參數加減、上限提昇的順序、怪物與普通武器的加算上限、紋章與被動素材、經驗素材的 Lv20 上限、清單 5 格、22–300 號舊專用武器不可用）、`getNowUseMaxNum` 的數量上限、拿掉素材後 `checkMaterialListTop` 退回失效素材，以及 `getCombineArray` 依卡冊補上同卡的其他張。成品數值照原服 `SC66`／`SC15` 顯示，不再在用戶端預測。合成入口也改照 `DataArea.usefulCompoBaseWeaponCard`：卡冊中非素材、非舊專用武器的武器都能進合成。 [新版規則](../../../source-login/lobby-deck-combine-rules.js) · [原版判斷](../../../app/client/src/model/CombineEditDeck.as#L737) · [規則單元測試](../../../tools/legacy-web/check_combine_rules.mjs)
- 兩版各用一個 Lv5 強化匕首（基礎 `[1,0,0,-1]`、上限 2）的隔離帳號，另放三張神聖刀身 #5001、琉璃的寶玉 #5021 與精鍊的法典 #5022。兩版都在先放法典時顯示「警告／此組合並不會產生效果」，第三張刀身顯示「此卡片無法再追加」，放入寶玉後刀身可增為 3 張。按合成後兩版的原服存檔完全相同：Lv6／180 EXP、基礎 `[4,0,0,-1]`、上限 3，四張素材扣除、法典保留。先前已驗的首合成、浮雕升級、甲羅追加和商店武器作素材四條原版 Ruby 驗收也重跑通過。 [兩版畫面](images/weapon-tray-rules-flash-vs-new.jpg) · [重跑步驟](qa.md#重跑合成盤放入規則)

### 武器首合成與升至 Lv3

- 在牌組的武器分頁選卡冊中的妖魔短劍 #1。合成入口沿用原分頁位置，五格材料列、Reset、庫存數、右側預覽和兩段結果使用原始素材。原版把已裝備的武器留在卡冊中顯示灰色。放入不合的銅之妖精的浮雕時顯示「警告／此卡片與基底卡不合」。兩版都驗證了不合素材、Reset 與合成前 Back 維持庫存，並無合成請求。 [原版合成畫面](../../../app/client/src/view/CombinesView.as) · [兩版截圖與操作](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-weapon-combine/README.md)
- 首合成以 #5000 異化礦材取得 Lv1／5 EXP。試玩用隔離種子讓兩版取得同一種強化匕首 #9005。正式合成的成品由原服決定。按兩次 OK 回到材料頁時，同一張實體卡會重新放入基底。再用 #5025 銅之妖精的浮雕增加 30 EXP，升到 Lv3 並開啟一格空的被動技能槽。結果包含累計經驗動畫、原版升級動畫與提示。 [原版數值與提示](../../../app/client/src/view/scene/edit/CombineResult.as#L705) · [升級並排](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-weapon-combine/level-up-comparison.png)
- 兩版的兩筆 `CS16`、`SC66` 與 `SC15` 逐位元組相同。新版暫緩第一筆 `SC15` 時仍保留材料預覽，放行後才更新卡冊及播放音效。兩項材料各扣一張，Deck 1 裝備的 #208 保留。新版重新登入讀到相同的合成實體、等級及經驗。 [實體及封包比對](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-weapon-combine/comparison.json)
- 妖魔短劍與異化礦材，以及此合成系列的武器與銅之妖精的浮雕，已用原版 Ruby 瀏覽器重測。 [重跑步驟](qa.md#重跑牌組武器合成)

### 用商店武器作合成材料

- 兩版從商店以 1,000 Gems、10 枚鐵幣與 1 枚金幣購買妖魔短劍 #1。合成材料欄只使用 `SC30` 確認的新實體 `15310`。已裝備的同款 `15306` 及成就發出的 Event33 保留原位。新版送購買前用原服 `CS19` 核對報價，兩版實際購買的 `CS21`、入庫與扣款內容一致。 [原版商店封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-ordinary-weapon-material/stock-ruby/README.md)
- Lv1／5 EXP 的強化匕首 #9005 使用一把普通妖魔短劍。原版先以 Lv1 上限結算，原始亂數即使取 +2 也只加 1，再計 5 EXP。兩版使用的 `CS16`、`SC66`、`SC15` 逐位元組一致。基底實體 `15308` 升到 Lv2／10 EXP，基礎近攻 +1 及遠防 −1 保留，近攻加算由 0 增至 1，結果欄近攻合計 2。新版暫緩真正 `SC15` 時保留材料欄和等待狀態，放行後才呈現結算。重新登入用 Data `SC6` 讀回同一武器和數值。 [Flash 材料判定](../../../app/client/src/model/CombineEditDeck.as#L821) · [繁中配方](../../../app/server/data/csv/tcn/CombineCases.csv#L29) · [Ruby 加算](../../../app/server/src/model/chara_card_slot_inventory.rb#L856) · [兩版實拍與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-ordinary-weapon-material/README.md)
- 這次合成恰好到 EXP 10，原版顯示兩行升級提示，計數期間的金色 `LEVELUP` 特效維持隱藏。新版將提示文字依原版排在框內垂直中心，量測兩行及既有三行提示的文字範圍、固定面板與 OK 座標。其他普通武器、其他基底和多材料組合仍待驗。 [原版經驗更新](../../../app/client/src/view/scene/edit/CombineResultExp.as#L346) · [升級提示並排](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-ordinary-weapon-material/level-up-comparison.png)

### 合成武器裝卸

- 非專用合成武器 #9003–9005 共用原版單一武器槽。測例用 Lv3／35 EXP 的強化匕首。把它拖向已佔用的武器槽時，兩版保留原本的 #208 且無寫入。先把 #208 拖回卡冊才可裝入強化匕首。裝卸時沿用同一實體卡，裝備期間卡冊中的該卡顯示灰色。武器回到卡冊後合成入口重新出現。 [原版拖放規則](../../../app/client/src/model/DeckEditor.as) · [兩版實拍](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-combined-weapon-slot/README.md)
- 兩次按 Back 共送四筆相同的 `CS6` 並取得四筆相同的 `SC68`。Flash 批次送出各筆寫入，新版每筆等同一連線的回覆才送下一筆。兩次重新登入讀回同一把武器和最終卡位。其原有攻防值 `[1,0,0,-1]`、Lv3／35 EXP 及空的被動技能槽完整保留。 [封包與 Data 讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-combined-weapon-slot/comparison.json)
- 這個測例的可見總成本是 10→8→9→8→10。武器說明及可見總成本沿用 Flash 的武器主檔成本。實際存檔核對用 Ruby 的有效成本，另計合成武器的有號基礎參數級距。兩者在這個測例的數字相同。同一把強化匕首已用在 Q20380 的近攻、遠防提示與換角驗收。 [Flash 牌組總成本](../../../app/client/src/view/scene/edit/DeckArea.as#L555) · [Ruby 合成成本](../../../app/server/src/model/chara_card_slot_inventory.rb#L698) · [戰鬥卡面](quest-pve.md#戰鬥角色卡上的武器攻防值) · [重跑步驟](qa.md#重跑合成武器裝卸)

### 其他紋章專用武器裝卸

- Flash `DeckEditor.binderToDeckWeaponCard` 對每把武器讀自己的 `WeaponCard.restriction`，不只 #10000。新版先前只承認 #9003–9005 與 #10000 的合成成本，其餘紋章武器（例如黑之王 #10002）在卡冊中無法拖動。現在所有合成武器主檔都用原版 `deck_cost` 規則（主檔成本加基礎參數級距），角色限制照主檔。 [原版限制規則](../../../app/client/src/model/DeckEditor.as#L430) · [原版成本](../../../app/server/src/model/chara_card_slot_inventory.rb#L698)
- 以 `weapon-synthesis-passive-dedicated 10002` 種子實跑：黑之王限定古魯瓦爾多，拖向艾伯李斯特無草稿也無寫入，拖到古魯瓦爾多後總成本 22→23，Back 送 `CS6` 收 `SC68`，重新登入讀回裝備位，卸下後成本回到 22。卡冊中「赤死獸的爪」的綠色「素材1」是原版 `item_b_l000.swf` 本身的佔位圖。 [新版畫面](images/crest-weapon-10002-equip-new.jpg) · [重跑步驟](qa.md#重跑合成武器裝卸)

### 專用合成武器「凱旋之棘」裝卸

- 「凱旋之棘」#10000 的武器主檔限定角色系列 `1`。Flash 檢查裝備位置的 `parentID`。測例第一格的古魯瓦爾多 #21 不符合，第二格的艾伯李斯特 Lv3 #3 因 `parentID=1` 可以裝入。卡冊、裝備位與右側詳情共用原版武器圖、Lv2 合成卡框和固有被動圖示，詳情用原文顯示「艾伯李斯特」。 [原版限制規則](../../../app/client/src/model/DeckEditor.as#L430) · [原版卡面](../../../app/client/src/view/scene/common/WeaponCardClip.as#L240) · [素材索引](../../../source-login/lobby-deck-combine-art/index.json)
- 隔離原版用鐵之妖精的浮雕 #5024 將測試卡冊的 #10000 升成 Lv2／10 EXP。裝備前、裝備後和拆下後均讀回同一實體 `15306`，Deck 1 費用 22→23→22。原服另以固定命令向不符的角色寫入，回傳原版 `SC11(12)` 與 `SC68` 並保留卡冊。由配方取得專用武器及其餘專用卡的裝卸另待驗。 [原版封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-slot/stock-ruby/README.md)
- 兩版從正式牌組進場。拖到古魯瓦爾多的空欄位無草稿或寫入，拖到艾伯李斯特後立即顯示第二格草稿。裝卸各在 Back 送一筆 `CS6`、收 `SC68`，新版等同連線 Pong 再結束儲存。重新登入後讀回同一武器與合成數值。右側詳情依 Flash 樣式使用 10 px 和 1 px 字距，瀏覽器取樣仍有小幅字形差異。共用的角色限制說明浮窗列在後續驗收。 [兩版實拍與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-slot/README.md) · [Flash 欄位樣式](../../../app/client/data/css/UL.css.cn#L684) · [字形取樣](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-slot/dedicated-slot-field-comparison.json)

### 凱旋之棘合成升級

- 原版 `LEVELUP!` 從武器卡冊所選實體開啟，已裝備時隱藏。卡冊 Lv2／10 EXP 的凱旋之棘 #10000 放入一張銅之妖精的浮雕 #5025，原服固定增加 30 EXP，升 Lv3。保持艾伯李斯特限制與固有被動 #41，增加一個空的追加被動槽。結果欄的加算上限由 7 升到 8，四項攻防維持 0。 [原版入口](../../../app/client/src/view/scene/edit/DataArea.as#L1040) · [原版畫面](../../../app/client/src/view/scene/edit/CombineResult.as#L515) · [原服封包與讀回](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-levelup/stock-ruby/README.md>)
- 繁中 Flash 與新版皆從正式大廳完成操作。`CS16`、`SC66`、`SC15` 三筆逐位元組一致。新版暫緩 `SC15` 時保留材料，放行後播放鏈條音效，依序顯示取得武器、經驗動畫、三行升級提示與同一把武器的對照。結果以原版圖層顯示金色固有欄「茨林 +」及第二列空欄，原繁中字型已補齊技能名稱及說明。重新登入由 `SC6` 讀到同一實體 `15306` 的 Lv3／40 EXP 和一個追加空槽，牌組未異動。其他起始等級與升級材料依矩陣繼續驗證。 [兩版實拍、封包與字形差異](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-levelup/README.md>) · [重跑步驟](qa.md#重跑凱旋之棘升級)

### 紋章合成取得專用武器

- Flash 從 Lv5 起允許將瑪爾斯紋章 #6001 或哈烏美亞紋章 #6003 拖進合成列，每種一枚。單用瑪爾斯有 46 種候選，單用哈烏美亞有 40 種，合用時選取兩者共有的 29 種最高優先配方。三種抽選都可能無結果。機率、消耗與武器變更由 Ruby 結算。新版沿用候選清單，收錄共 57 把武器的原版卡圖、角色限制與固有技能字型。 [Flash 紋章限制](../../../app/client/src/model/CombineEditDeck.as#L1137) · [原版候選表](../../../app/server/data/csv/tcn/CombineCases.csv#L476) · [原版權重程式](../../../app/server/src/model/combine_case.rb#L169) · [素材索引](../../../source-login/lobby-deck-combine-art/index.json)
- 實跑以 Lv5／105 EXP 的強化匕首 #9005 開啟 `LEVELUP!`，先用一枚瑪爾斯抽到失敗，保留原材料，再加入哈烏美亞並抽中凱旋之棘。新版暫緩 `SC15` 時維持合成列，放行後才顯示取得武器與 `Parameter Up!!`。兩版核對同一實體 `15306` 轉為 #10000、Lv5／125 EXP，四項加算各 +5，角色限制與「茨林 +」正確，追加欄仍有一個空槽。重新登入保留原武器實體及結果。另以真實原版 Ruby 核對兩種單枚成功與另一個雙紋章結果。 [新舊實拍及逐位元組比對](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-craft/README.md>) · [重跑步驟](qa.md#重跑紋章合成取得專用武器)
- 已依原版經驗門檻支援 Lv5 至 Lv20 的 #9005。兩版以追加被動欄為空的 Lv5／145 EXP 基底實跑，使用兩枚紋章跨過 152 EXP 門檻，升為 Lv6／165 EXP。四項加算各 +5，上限由 5 到 11。五筆封包相同，新版重新登入讀到同一武器及數值。金色升級動畫在 176×150、四行 `Level Up!!&Parameter Up!!` 提示關閉後收起。Lv20 等級上限、滿格顯示及封包能表示的最大 EXP 另以回歸測例核對。其他基底及混合素材依矩陣繼續驗收。 [原版經驗門檻](../../../app/server/src/constants/common_constants.rb#L625) · [原版提示](../../../app/client/src/view/scene/edit/CombineResult.as#L690) · [兩版實拍與封包](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-craft-levelup/README.md>)

### 紋章合成保留追加被動

- 原版卡冊登入資料保存追加技能的索引、剩餘次數和上限。原服 `COMB_PASSIVE_SET` 定義 15 個索引，索引 0 也代表技能，是否佔用依剩餘次數判定。合成回覆先列成品固有技能，再列有剩餘次數的追加技能。用完時原版清掉次數、上限與索引。 [原版索引](../../../app/server/src/model/chara_card_slot_inventory.rb#L70) · [原版消耗](../../../app/server/src/model/chara_card_slot_inventory.rb#L665) · [原版回覆順序](../../../app/server/src/model/chara_card_slot_inventory.rb#L768)
- 隔離原服用玄帝的甲羅 #7001 追加「霸王閃擊 +」，以原版方法消耗兩次，準備 Lv5／120 EXP 與 3／5 次的強化匕首。雙紋章變更成凱旋之棘時，Lv5／140 EXP 的同一實體保留索引 1、追加技能 #44 與 3／5 次，新增固有技能 #41。 [原版固定資料與封包](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-crest-retains-passive/stock-ruby/README.md>)
- 兩版從正式大廳進牌組，實測單枚失敗保留材料，雙枚成功才消耗，五筆封包逐位元組一致。`Parameter Up!!` 外框同為舞台 `(303,265)`、174×150。Flash 比較畫面的上方原卡複本隱藏追加圖示，下方新卡及返回卡冊均顯示 3／5。新版沿用原版 15 格圖示並保留同一顯示規則，重新登入讀回同一實體與 3／5。結果第二列的次數 `3` 沒有加減值，卡面小字的取樣和光暈仍有差異。另以原服 Raid 模型核對扣次與用盡回覆，新版戰鬥畫面的即時扣次與用盡顯示待驗。 [原版比較複本](../../../app/client/src/model/WeaponCard.as#L810) · [兩版畫面與封包](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-crest-retains-passive/README.md>)

### 以玄帝的甲羅追加被動

- 原版武器卡冊選一把尚有空的追加槽的合成武器，進 `LEVELUP!` 後拖入玄帝的甲羅 #7001。原值有一個空槽的強化匕首 #9005 Lv5／105 EXP，合成後保留武器實體和攻防數值，增加 15 EXP 並追加索引 1 的「霸王閃擊 +」#44，剩餘與上限各為 5。Flash 在拖放時判斷空槽和重複技能。 [原版拖放](../../../app/client/src/model/CombineEditDeck.as#L1116) · [原版加算與消耗](../../../app/server/src/model/chara_card_slot_inventory.rb#L877) · [重跑步驟](qa.md#重跑以玄帝的甲羅追加被動)
- 兩版實際從正式牌組拖入第一張甲羅，按合成後播放揭曉，新版亦實測原版鏈條音的播放時機。三筆合成封包相同。比較畫面第一列顯示 `× 5 ( + 5 )`，卡面顯示 `5/5`，結果 OK 後直接返回合成盤。第二張甲羅觸發「警告／被動技能無法再增加」，外框同為舞台 `(303,290)`、174×100，並保留材料。兩版重新登入後皆可看到同一武器與 5／5。小字白色光暈仍有渲染差異。 [兩版畫面與封包](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-add-passive/README.md>)

### 六種追加被動素材

- 強化匕首 #9005 有空槽時可各用一張 #7000 至 #7005。原版獨立 Ruby 以 Lv3／35 EXP 逐款實測，武器均維持 Lv3、升至 50 EXP、增加一個 5／5 技能。索引依序為 `0, 1, 2, 3, 10, 13`。打火石卡面顯示 Lv10，繁中 Flash 實際允許 Lv3 匕首放入並合成。原版拖放查重用索引 9，真正的繁中配方安裝索引 10 的「破岩 x2」。新版保留原卡面文字，依原服回覆顯示技能及剩餘次數。 [繁中配方](../../../app/server/data/csv/tcn/CombineCases.csv#L470) · [原版卡片文字](../../../app/server/data/csv/ja/WeaponCards.csv#L311) · [獨立原版 Ruby](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-materials/stock-ruby/README.md>)
- 新版六種卡均已實際拖放，暫緩真正 `SC15`，再驗揭曉、滿槽拒絕、牌組順位與重新登入。只消耗選中的素材。赤死獸的爪回讀索引 0，銅鑼顯示「滅龍 x2」。繁中 Flash 實拍這兩種與打火石，三款各三筆合成封包都與獨立原服一致。打火石的三筆新版封包也逐位元組一致。打火石結果的 5／5 白色描邊已加強，仍有像素取樣差異。 [並排畫面及逐款驗收](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-materials/README.md>) · [重跑步驟](qa.md#重跑六種追加被動素材)

### 不同武器基底的追加被動

- 六種追加素材的單張配方擴展至 #9000–#9005 與凱旋之棘 #10000。通用武器依原服基礎四項攻防的最高值及並列順序判定卡號，已超過加算或基礎合成上限的資料另需驗證。強化近裝 #9000 的固定測例由原服合成準備 `[1,1,0,-1]`，加一張赤死獸的爪後維持武器種類及原數值，追加索引 0 的「血之恩賜 +」。 [原版通用武器判定](../../../app/server/src/model/chara_card_slot_inventory.rb#L921) · [原版固定資料](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-bases/stock-ruby/README.md>)
- 凱旋之棘 #10000 維持艾伯李斯特限制和固有索引 #41。追加「滅龍 x2」的回覆同時含 `41|130`，原卡與新卡都保留金色固有圖示，追加圖示與 5／5 只在新卡出現。原服另實測先從雙紋章取得凱旋之棘，再追加銅鑼。Lv5／125 EXP 升至 Lv5／140 EXP，保留四項各 +5 及角色限制。其他專用武器及混合素材配方仍列入後續驗收。 [原服紋章成品回歸](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-bases/stock-ruby/10000-crest.json>) · [瀏覽器重跑](qa.md#重跑不同武器基底的追加被動)
- 「血之恩賜 +」的追加索引為 0。原版 Flash 從即時 `SC66` 的字串讀入時，卡面採用金色徽章。重新登入的 `SC6` 按位元讀入索引 0，卡面改用原圖集的綠色徽章。技能名稱及 5／5 都維持。新版依同一資料來源選用圖示，並沿用原圖集的合成上限 2–5 卡框。 [原版字串讀法](../../../app/client/src/model/WeaponCard.as#L443) · [原版位元讀法](../../../app/client/src/model/WeaponCard.as#L383) · [原版素材索引](../../../source-login/lobby-deck-combine-art/index.json)
- 強化近裝與凱旋之棘都從正式大廳實跑合成、第二張素材滿槽拒絕、卡冊順位與重新登入。兩組各五筆合成及順位封包與獨立原服逐位元組一致。通用武器的其餘卡號用原服原始碼的最高值與並列規則測試。兩版的細字與武器邊緣仍有取樣差異。 [兩組並排畫面與封包](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-bases/README.md>)

### 紋章專用武器的追加與重複檢查

- 六種單張追加素材擴展至瑪爾斯與哈烏美亞可取得的 57 把專用武器。寫入前核對原主檔的角色限制與固有技能。黑之王、十握劍、塔敏莎利和異端之書各有一種素材會重複其固有技能。空槽時拖入這些配對，原版用「此卡片無法再追加」拒絕。已滿則先顯示「被動技能無法再增加」。佩莉絲與刻瑞斯另覆蓋的 19 把和混合配方仍依矩陣推進。 [原版排序檢查](../../../app/client/src/model/CombineEditDeck.as#L1116) · [原版素材與候選索引](../../../source-login/lobby-deck-combine-art/index.json)
- 兩版實跑殞星加打火石及黑之王加銅鑼，保留武器實體、固有技能、角色限制和四項各 +5。殞星維持 Lv5、125→140 EXP，黑之王維持 Lv5、115→130 EXP。黑之王在空槽時拒絕重複素材，後續滿槽時保留第二張銅鑼。實跑兩組合成與卡冊順位各五筆封包，並重登確認同一武器、追加技能 5／5。細字與武器邊緣仍有取樣差異。 [兩版重複警告、結果與重登](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-dedicated/README.md>) · [重跑步驟](qa.md#重跑紋章專用武器的追加與重複檢查)

### 合成還卡與卡冊順位

- 原版還卡時先放回材料，再放回基底。每張的順位取當下卡冊中同座位的實體武器數量，同款素材逐張計入。暫時改變順位也會留下異動標記。外層牌組 Back 或再開合成／成長前才儲存，每次按原本的異動順序寫回仍存在的實體。已消耗的素材從清單移除。純瀏覽退出無寫入。 [原版還卡](../../../app/client/src/model/CombineEditDeck.as#L334) · [原版追加順位](../../../app/client/src/model/WeaponCardDeck.as#L104) · [保存入口](../../../app/client/src/view/scene/edit/DataArea.as#L646) · [重跑步驟](qa.md#重跑合成還卡與卡冊順位)
- 兩版先退出空合成，再開合成時保存匕首 `15306` 為順位 2。拖入甲羅後取消，整個牌組 Back 保存甲羅 `15309` 為順位 1，另一張甲羅 `15310` 保持 0。合成盤 Back 與純瀏覽 Back 的寫入為零。兩版取消途中並無合成請求，重新登入後仍持有兩張甲羅與 Lv5／105 EXP 匕首。新版在回覆 `SC68` 和同 Lobby 的 Pong 前保留儲存鎖。 [兩版重開和返回證據](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-combine-binder-rank/README.md>)
- 直接退出已放入一張甲羅的合成盤，兩版都在離開牌組時依序保存甲羅 `15309` 順位 1 和匕首 `15306` 順位 2。成功追加「霸王閃擊 +」後，兩版只保存匕首 `15306` 順位 1，重新登入保留 120 EXP、5／5 次與另一張甲羅。三組順位請求、確認回覆和最終讀回值均核對。Flash 會連送同批兩筆順位，新版沿用逐筆確認。順位超過 127 時照原版變號：Flash 以 [`WeaponCardDeck.addWeaponCardInventory`](../../../app/client/src/model/WeaponCardDeck.as#L108) 把順位設為卡冊武器張數，[`LobbyCommand`](../../../app/client/src/net/command/LobbyCommand.as#L146) 用 `writeByte` 只送低 8 位元，Ruby 照收存檔。2026-12-03 以 `SEED_BINDER_WEAPONS=130:2` 讓卡冊有 130 把武器，再把牌組上的武器拖回卡冊：Flash 與新版都送出 -126，原版 SQLite 都存成 -126；新版本地仍記 130（同 Flash），重新登入時接受負值順位並正常開啟牌組。 [獨立原服與封包比對](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-combine-binder-rank/comparison.json>)

### 普通角色卡升級

- 原版成長樹沿用 `CharaCardRequirements` 的派生順序。艾伯李斯特 Lv1 對應 `#2`、`#6`、`#5001` 三個目標。普通 Lv2 需要兩張只存於卡冊的 Lv1 實體卡，牌組中同編號的卡保留。原版普通成長直接確認。EX 分解走它自己的確認框。 [成長樹來源](../../../app/server/src/model/chara_card_requirement.rb#L42) · [Flash 材料判斷](../../../app/client/src/view/RequirementsView.as#L559)
- 隔離原服實測 `CS15(2,1)` 建立一張新的 Lv2，回 `SC14` 的新實體 ID 與耗用 ID 必須對應同一角色庫存。Ruby 另有成就通知。第二次在材料不足時送原指令，回傳明確失敗，牌組、Gem、AP 和其他道具維持原值。 [Ruby 交換實作](../../../app/server/src/model/avatar.rb#L449) · [原版封包與資料](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth/stock-ruby-proof.json)
- 兩版都從正式大廳進入牌組，驗證返回不送寫入、選取普通 Lv2、暫緩原服成功回覆及放行後的結果。等待期間收起材料欄。新版只套用確定的卡冊異動，播放原版鏈條 `ulse24.mp3` 並在同次登入返回牌組。成長高亮以原始 24 FPS 循環，Episode 預覽依其原始五格時間軸顯示最後一格。 [畫面與封包對照](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth/README.md) · [重跑步驟](qa.md#重跑牌組普通升級)
- 本次回歸從卡冊選取艾伯李斯特 Lv1，透過「成長」製成 Lv2。Ruby `SC14` 確認消耗兩張卡冊實體，原牌組內的 Lv1 保持原位。材料不足重試時維持庫存。 [新版結果畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/growth/native-deck-growth-result-settled.png) · [本次封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/growth/native-deck-growth-proof.json)
- 原版 77 組普通角色的相鄰等級使用同一張卡冊材料，Lv1 至 Lv4 各消耗 2、4、6、12 張。切換成長目標時數量回到 1。原版依卡冊可用張數除以單張需求向下取整，最高可選 10。到最小值隱藏減號，到最大值隱藏加號；兩個箭頭不播放音效。 [原版數量處理](../../../app/client/src/view/RequirementsView.as#L604) · [原版按鈕狀態](../../../app/client/src/view/image/requirements/BG.as#L105)
- 隔離原服以 `CS15(3,2)` 製作兩張 Lv3，接續各製作一張 Lv4、Lv5。四次各有獨立 `SC14`，牌組中的相同角色卡維持原位。該帳號首次登記 Lv5 成就時收到一張複製券，原服在第四筆 `SC14` 之前先送出實體道具與成就。 [實體卡資料、道具及封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-quantity/stock-ruby-proof.json)
- 原版與新版各自實際操作，四筆回覆的新增及消耗實體與最終庫存一致。第一筆就可顯示結果卡，新版等整批回覆後開放 OK。同批收到的成功回覆各播一次鏈條聲。成長樹重新匯出裁切的原版漸層，兩分支紅色橫線實拍的 RGB 通道最大差為 1。目標預覽的小尺寸鏈條仍有取樣差異。 [實拍、回覆與讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-quantity/README.md)

### 普通 Lv1 升 R1

- 原版目錄有 75 條普通 Lv1 到同角色 R1 的配方。每條先列十張普通 Lv1，接續三或四種碎片卡。數量上限取各組卡冊持有量可製作的最小值，同時受每批 10 張限制。材料從右向左依主檔順序顯示，沿用原卡面與四或五條鎖鏈。 [原版配方](../../../app/server/data/csv/ja/CharaCardRequirements.csv) · [Flash 材料及數量](../../../app/client/src/view/RequirementsView.as#L767) · [鎖鏈來源](../../../source-login/lobby-deck-growth-art/index.json)
- 艾伯李斯特 #1→#6 需要普通卡、記憶、時間、靈魂與生命碎片各十張。原服 `SC14` 回覆對應 50 筆實體材料及一張新 R1。生命碎片只有九張時，原服回覆明確失敗，完整庫存及其他存檔不變。放在牌組內的同一卡號不計入材料。 [成功封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-first/stock-ruby-positive.json) · [不足封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-first/stock-ruby-short.json)
- 兩版實拍量測五組材料、成功結果和不足的紅色需求數字，並用實際指標驗證不足時無交換。成功時兩版收到的 `SC14` 位元組一致，回牌組後仍有原實體 Lv1 和新 R1。鎖鏈音效經新版實際播放驗證，繁中文字邊緣及縮小鎖鏈仍有取樣差異。 [兩版畫面、封包及存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-first/README.md)

### R2 至 R5

- 原版含 63 條 R2、51 條 R3、45 條 R4 及 30 條 R5 的同角色相鄰配方。五組材料依序為一張前階稀有卡、十張目標等級的同角色普通卡，再加三組原版素材。兩張角色卡都可開啟同一條配方，第二個指令欄位依實際選中的卡。R5 材料包含混沌元素，另有一條分支可將稀有卡轉成混沌元素。 [原版配方](../../../app/server/data/csv/ja/CharaCardRequirements.csv) · [成長樹順序及轉換分支](../../../app/server/src/model/chara_card_requirement.rb#L42)
- 隔離 Ruby 驗證艾伯李斯特 `CS15(7,6)`、`(8,3)`、`(9,8)`、`(10,5)`。四個正向回覆實際扣除 41、41、51、59 張指定實體卡，各步沿用上一步的稀有卡。R2 成就另發一張複製券，最後可從真正的 Data `SC6` 重新讀到 R5 及原有牌組卡。 [原服封包與讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-chain/stock-ruby-proof.json) · [原版卡面路由](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-chain/card-art-proof.json)
- 兩版各在實際牌組頁交替使用稀有及普通入口完成四階，按 OK 返回牌組並回大廳。四筆 `SC14` 位元組、回覆中的實體卡順序和最終實體庫存一致。成果截圖涵蓋原版鎖鏈仍可見與新版解鎖後的取樣。 [兩版畫面與寫入](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-rare-chain/README.md)

### 稀有卡轉換成混沌元素

- 原版 385 張一般類別稀有卡可用這條分支。每份混沌元素只消耗一張選定種類的卡冊稀有卡，數量最多 10。按釋放會收起材料並顯示「警告」，由 YES 送出實際選定的數量。NO 清除選取並回到成長樹。確認窗沿用原始九宮格和點擊音。結果卡沒有鎖鏈層，成功仍播放原版解鎖音效。 [原版確認與取消](../../../app/client/src/view/RequirementsView.as#L559) · [確認窗布局](../../../app/client/src/view/utils/ConfirmPanel.as#L96) · [原版配方](../../../app/server/src/model/chara_card_requirement.rb#L100)
- 隔離原服以兩筆 `CS15(10012,6)` 消耗實體 `1954` 和 `1953`，分別新增混沌元素 `1955`、`1956`。牌組上的 `1952`、其他物品及資源保留。卡冊材料用完時，隔離原服獨立送出的不足對照得到明確拒絕，最終庫存相同。 [原服回覆與重新登入讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-chaos/stock-ruby-proof.json)
- 原版與新版實際按 NO 與 YES，原服回覆及最終實體庫存一致。固定角色的確認窗在 `(250,280) 260×150`，新版整像素九宮格修正後，兩側切線附近的取樣與原版 RGB 每通道最多差 1。文字仍有取樣差異。同一新版重跑 R2 到 R5，資料證據和前一里程碑相同。 [確認、取消、封包及圖像](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-chaos/README.md)

### 普通 Lv1 製作 Episode

- 原版兩條配方為艾伯李斯特 `#1 → #5001` 與雪莉 `#101 → #5101`，共用五組卡冊材料。順序是普通 Lv1 十張、虛榮與瘋狂碎片各十五張、記憶與死亡碎片各五張。成長樹第三張使用原版金框及藍色 `Ep` 標記。材料齊全時按釋放直接送出，成功後顯示五條鎖鏈的解鎖動畫並播放 `ulse24.mp3`。其餘八張 Episode 卡沒有製作配方，取得的 Episode 卡不顯示成長入口。 [原版配方](../../../app/server/data/csv/ja/CharaCardRequirements.csv) · [成長判斷](../../../app/client/src/model/CharaCard.as#L466) · [釋放流程](../../../app/client/src/view/RequirementsView.as#L544)
- 隔離 Ruby 確認兩條配方各消耗 50 張卡冊實體。新卡進入角色卡冊，裝備中的普通 Lv1 和其他庫存維持原位。艾伯李斯特剩四張死亡碎片時，原版拒絕並維持存檔原值。 [艾伯李斯特實體與讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-episode/stock-ruby/episode-first.json) · [雪莉實體與讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-episode/stock-ruby/episode-sherry.json)
- 艾伯李斯特已在兩版實際操作選取、Back 取消、暫緩真 `SC14`、成功與回角色卡冊。兩版的成功回覆逐位元組相同，回到卡冊可看到新卡。結果卡中央插圖抽樣逐像素一致，縮小的鎖鏈和文字取樣仍有差異。 [畫面與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-episode/README.md)

### 普通怪物卡換幣

- 普通 Lv1–3 共 150 張。原版成長樹由左到右依序是同階幣、金幣及白金幣。鐵、銅、銀幣各消耗一張對應等級的怪物卡。金幣消耗三張同款，白金幣消耗同族 Lv1、Lv2、Lv3 各一張。按釋放直接交換，收到成功回覆後播放 `ulse24.mp3` 並淡入原版錢幣卡。 [原版成長樹](../../../app/server/src/model/chara_card_requirement.rb#L53) · [Flash 材料列](../../../app/client/src/view/RequirementsView.as#L737) · [Flash 結果](../../../app/client/src/view/RequirementsView.as#L899)
- 兩版從大廳進入正式牌組，依序換鐵、金、白金，再到「其他卡」查看結果。三筆請求、成功回覆和實體卡扣除順序逐位元組一致，牌組原有的矮人保留。銅、銀與金幣材料不足的伺服器結果另用原服隔離驗證。白金幣全尺寸畫面及結果的中央取樣逐像素一致，半尺寸怪物素材仍有取樣差異。卡冊持有數字（2026-12-05 整頁並排後修正）：角色卡與裝備、事件卡同為 `CharaCardValueNum` 黑字加白色 strength 16 外光並墊 `CardStock`，新版角色卡原本是白字黑影、底色也不同，現與其他分頁一致。 [兩版實拍與原服讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-monster-coin/README.md)
- 卡冊與合成清單的頁碼（`BinderArea`／`CombineListArea` 的 `_pageNo`）用 `PageLabel`，只設置中，所以是 Flex 預設 10px 裝置字型的黑字，加白色 strength 16 的 `GlowFilter` 外框。新版原本用 Bradley 14px 白字，2026-12-05 依原始碼改正，與 Flash 實拍位置相同。
- 各頁英文標題旁的中文副標（`_titleJ`：商店、暗房、圖書館、道具、教學、牌組、設定、對戰大廳）沒有 styleName，也是預設 10px 裝置字型黑字加白色 strength 16 外框，位置是 Label 的 y 加左側 2px gutter。新版原本是柔和的白色陰影，字偏灰且低 2px 或偏左 2px，2026-12-05 統一改正，並以 Flash 實拍逐頁比對位置。設定頁的英文標題少了左側 2px gutter，一併補上。
- 144 張的白金幣配方在兩邊一致。其餘 37 張（#1137–1139、#20039–20041 與 31 張 Lv5／Lv10）的 Flash 預覽是「卡號 − 等級 + 1」起連續三張，Ruby 的 `CharaCardRequirement.exchange` 則取同角色的前三張卡。Flash 只看卡冊裡有沒有預覽的三張就顯示「釋放」，送出後由 Ruby 決定。2026-12-02 起新版照做，不再擋下這些交易：閘道在配方上另附 Ruby 的材料（`consumes`），收到成功回覆時核對扣掉的是那幾張。兩版以 #1137 對原版 Ruby 實跑：卡冊只有 #1137–1139 時回 `false`，兩版都跳「合成結果／合成失敗」；另有 #1091–1093 時成功，Ruby 扣 #1091–1093、畫面上的 #1137–1139 留著，兩版都顯示白金幣。 [Ruby 白金幣材料](../../../app/server/src/model/chara_card_requirement.rb#L96) · [Flash 預覽](../../../app/client/src/view/RequirementsView.as#L737) · [Flash 實跑](/mnt/project-files/platinum-exchange/flash.png) · [新版實跑](/mnt/project-files/platinum-exchange/new.png)
- 31 張 Lv5／Lv10 怪物沒有對應的同階幣。新版依原版保留左側 Unknown、中央金幣及右側白金幣，中央每次交換使用三張同款卡冊卡。隔離原服實跑 Lv5 #20053 與 Lv10 #20026，核對各自扣除三張實體、牌組內同款卡留在原位，以及材料不足和白金幣預覽時沒有寫入。這批白金幣的 Flash 預覽與 Ruby 材料不同，處理方式見上一點。 [原版分支](../../../app/server/src/model/chara_card_requirement.rb#L49) · [新版實跑與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-monster-coin/high-level-native/README.md)

### 其餘成長分支（2026-12-04）

- Flash 的成長按鈕只看 `CharaCard#isCompositable`：一般角色、怪物、錢幣與轉生角色四類都會顯示。成長樹的目標是 `GrowthTree#up`（Ruby `CharaCardRequirement.up_tree`），材料是目標的 `GrowthTree#down`，卡冊張數夠就能釋放，結果全由 Ruby 的 `exchange` 決定。新版不再只開放已知路線：閘道照 `up_tree` 列出每個目標與鏈條數，稀有度 6 以上的一般角色卡另加混沌元素；用戶端只檢查配方格式，不再依路線旗標擋交易。沒有目標的卡（例如 250 張轉生卡、三種沒有配方的錢幣）照 Flash 只顯示原卡，沒有箭頭和釋放鈕。 [按鈕判斷](../../../app/client/src/model/CharaCard.as#L466) · [成長樹](../../../app/server/src/model/chara_card_requirement.rb#L49) · [Flash 目標排列](../../../app/client/src/view/RequirementsView.as#L364)
- 兩版各用全新原服帳號，以 6 張鐵幣換 1 張記憶的碎片：成長樹、材料列「5／所持數×6」、數量 1、結果卡畫面相同，兩邊存檔都剩 1 張鐵幣、多 1 張碎片。新版另實跑轉生卡艾伯李斯特 #2001 的空成長樹，以及普通升級、R1、混沌元素、怪物換幣四條舊路線回歸。 [兩版對照](images/coin-fragment-flash-vs-new.jpg) · [轉生卡空樹](/mnt/project-files/flash-parity/native-reborn-empty-tree.png) · [重跑步驟](qa.md#重跑錢幣換碎片與空成長樹)

### 卡面 NEXT 進度

- 牌組編輯與成長畫面依原版 `CharaCard.next` 指向的配方繪製 `NEXT`。各格依配方順序及材料持有數上色，總數包含卡冊及所有牌組的實體卡。成長按鈕仍依可消耗的卡冊庫存。成長素材卡與無下一階配方的卡不繪製進度。 [原版進度條](../../../app/client/src/view/scene/common/CharaCardExpTip.as#L85) · [素材卡設定](../../../app/client/src/view/RequirementsView.as#L802)
- 保留現有卡面與操作，庫存收到真實回覆後更新進度。新版實測 Episode 前及等待回覆時為全紅，放行回覆後為半紅。R1 的五組材料顏色與原版抽樣一致。兩副牌組分別裝一張 Lv2、卡冊沒有 Lv2 時，仍顯示 `2/4`，但無法釋放成長。Lv5 與 E1 無下一階。 [畫面、像素與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-next-progress/README.md)
- 半尺寸成長目標沿用原版位圖點取樣。實拍 Lv2 進度列的 56 個像素逐一相同。全尺寸格線邊緣和牌組側架的其他縮放比例仍有取樣差異。 [像素比對](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-next-progress/comparison.json)
- 圖書館正面與一般、Premium 商店人物卡共用原版持有量規則。圖書館以 Lv1、R2 和沒有配方的復活卡核對，買入兩張 #11 的一般商店案例實測格子與詳情的進度從空變滿。商店半尺寸詳情的實心色和原版一致。四分之一尺寸格子按原版取樣，#11 的進度列實拍 27 像素在購入後一致，購入前 26 個一致且其餘色差為 1。 [圖書館與商店對照](/workspace/shared/unlight-web-port/flash-parity/next-progress-scenes/README.md) · [四分之一尺寸實拍](/workspace/shared/unlight-web-port/flash-parity/next-progress-rewards-shop/shop/quarter-strip-comparison.png)
- 暗房獎品預覽依持有量繪製進度，抽選揭露沿用原版的隱藏設定。隔離原服實測銀抽預覽的 #377 顯示五組空進度，銅抽揭露的 #181 不繪製進度。 [原版預覽](../../../app/client/src/view/scene/lot/LotItemPreview.as#L173) · [原版抽選](../../../app/client/src/view/LotView.as#L435) · [新版截圖與封包](/workspace/shared/unlight-web-port/flash-parity/next-progress-scenes/README.md)
- 任務牌組預覽、我方開場陣容、出戰及候補的正面使用相同持有量。Q20380 兩版實際以我方與對手相同 #1 進場，核對我方正面、候補、翻背和敵方展開。敵方與翻背不顯示進度，檢視期間未送出額外戰鬥指令。 [戰鬥雙方並排](/workspace/shared/unlight-web-port/flash-parity/next-progress-scenes/battle-mirror-comparison.png) · [候補並排](/workspace/shared/unlight-web-port/flash-parity/next-progress-scenes/battle-reserve-comparison.png)
- High／Low 的角色獎勵在半尺寸候補、全尺寸中央及領取結果顯示同一持有進度。Q568 的 #23 下一階需六張同款卡。猜中時維持 `0/6`，收到相符的實體卡 `SC38` 時立即入冊，中央與候補的 #23 在原節點更新為 `1/6`。`SC126` 核對成功後才顯示領取結果與可用的結算控制，不會再加入一張卡。 [原版獎勵卡](../../../app/client/src/view/scene/game/ResultScene.as#L667) · [原版入冊](../../../app/client/src/net/server/QuestServer.as#L1004) · [兩版暫緩回覆的實拍](/workspace/shared/unlight-web-port/flash-parity/next-progress-sc38/README.md)
- 任務寶箱依原版省略進度。Q32 的 #21 確認入冊後，寶箱仍只顯示卡面。原本裝在牌組的 #21 留在原位，接續戰鬥的我方卡面由半格變滿。 [原版寶箱入口](../../../app/client/src/view/scene/common/TreasureCardClip.as#L142) · [原版連續實拍與封包](/workspace/shared/unlight-web-port/flash-parity/next-progress-rewards-shop/original/q32-terrain-next-proof.json)

## 2026-12-02 實測回報修正

- 入口提示：十個主功能按鈕在滑入時以原版 `ToolTipManager.createToolTip` 的位置（游標 X 減各按鈕偏移、Y 加 8）顯示說明，右下三顆星在 Option 的提示開啟時顯示於 X 541、游標 Y 減 32。 [原版入口](../../../app/client/src/view/scene/lobby/Entrance.as)
- 入口提示留到下一個畫面：`BaseHideThread.exit` 移除 Entrance 後在同一格呼叫 `Entrance.final`，`final` 拿掉各按鈕的 ROLL_OUT，所以按下入口後游標在 0.8／SPEED 秒的淡出結束時仍停在按鈕上，提示就不會被收掉，會一直蓋在之後的畫面（襲擊、任務、牌組等）上；回到大廳後，同一按鈕的 ROLL_OVER 因 `_xxToolTip` 仍有值不建新的，ROLL_OUT 才把舊的收掉。淡出期間游標離開按鈕則照常收掉。新版依此保留提示（`attachFlexToolTip` 的 `holdKey`，2026-12-04）。Flash 在襲擊畫面實拍到「Raid。可以多人一起挑戰強大的BOSS。」一直留到渦消失之後，新版同樣留著。對照見 [入口提示殘留](raid/18-entrance-tip-held-flash-new.jpg)。 殘留的提示會擋住滑鼠：ToolTip 的 TextField 接下指標，所以游標是箭頭，點提示蓋住的按鈕也不會觸發。2026-12-05 在教學畫面實測，按「遊戲教學」後提示蓋在第二欄第一顆按鈕上，Flash 在 (470,190) 點下去不進教學、游標是箭頭；新版原本穿透進了教學，現在殘留的提示改成接收指標（`.flex-tooltip-held`）。教學頁 1,326 點游標格點因此全數一致。
- **刻意不同（2026-12-12 使用者要求）**：上面這個提示殘留是原版的瑕疵，使用者認為「很明顯有問題」，要求修掉。新版不再保留：大廳任何入口提示都在離開大廳時收掉，進入功能畫面後不會留著，也不會擋住點擊（移除 `holdKey` 與 `.flex-tooltip-held`）。
- 更新情報改為原版 `LoginInfoPanel` 版面：`info_login` 底圖、標題 (310,166)、內文區 (260,200) 350×288 與原版捲軸、OK 鈕。 [原版](../../../app/client/src/view/scene/lobby/LoginInfoPanel.as)
- 進退場依原始碼（`Unlight.SPEED` 1.7）：進場時背景與入口淡入 0.8/SPEED、左側立繪由 −580 滑到 −80、虛擬人物層延遲 0.2/SPEED 後以 1.5/SPEED 淡入。離開時立繪滑出、虛擬人物層以 0.5/SPEED 淡出。虛擬人物自身的滑入只在首次登入或更換部件時播放，返回大廳時原地淡入。
- 刻意不同於原版的兩處（使用者 2026-12-02 要求）：底部 Name／Gem／Exp 三欄改為同一字級並垂直置中；好友邀請代碼視窗與 Raid 的代碼、分享等 `raid-flex-panel` 視窗改用 `panel_gene.png` 的九宮格（左 42、右 78、上 60、下 64）繪製，原版是整張拉伸。好友確認、精簡版提示、任務搜尋結果與主物品使用確認等小視窗也一併改為九宮格。
- 成就通知：Quest、Game、Match、Raid、RaidData 與啟動後 Data 連線送來的成就完成與新成就，現在都進入大廳通知佇列，與原版 `LobbyNotice` 相同。通知原本只認得釘選的 10 個成就與少數獎勵卡，其餘會被略過；現在說明文字取自 Record 目錄的全部成就，獎勵卡面由 `treasure-card-face.js`（`TreasureCardClip`）繪製角色卡、裝備／事件卡、道具與部件。隔離原服實跑任務打贏落日大蝙蝠後回大廳，依序跳出成就 180 的完成通知（艾伯李斯特 Lv1 卡）與成就 181 的新成就通知（`capture_quest_buffs.py --lobby-notices`）。
- 任務：戰鬥右上對手欄顯示「Quest」；戰鬥紀錄可用原版捲軸捲動；地圖選單滑入時在舞台上緣裁切，不在畫布外顯示。
- 任務戰鬥敵方出牌：新前端在收到伺服器封包後 15 ms 內顯示敵方的牌。出牌時間由 Ruby AI 決定（`ChoiceMoveCardAction`：等 1 秒、出機會卡、判斷、再等、出移動卡），與玩家是否出牌無關，而且 AI 沒有合適的牌時不出。兩版同一任務實拍（Flash 影格間隔約 1.5 秒）：Flash 在移動階段開始後 5 秒內已有敵方的牌，新前端另一場在 7.9 秒收到封包。兩場敵方手牌不同，沒有量到新前端自身的延遲。
- 任務戰鬥第一回合發牌到移動階段：以 50 ms 間隔的畫面串流（CDP screencast）重錄兩版。這個環境的 Ruffle 只有每秒 2 至 3 格，Flash 的執行緒每一步至少佔一格，所以 Flash 端量到的秒數（每張牌 0.48 秒對新前端 0.32 秒、發完牌到移動階段 2.3 秒對 0.4 秒）被低格率放大，不能當作原版的節奏。依原始碼計算：事件牌補牌 `getAddEventACThread` 為 0.1/SPEED 延遲加 0.4/SPEED 補間，接 `updateHandMove` 0.2/SPEED，合計約 0.41 秒後 `PhaseArea.toMoveHandler` 亮起 Move，新前端量到 0.455 秒，兩者相符。敵方的牌由伺服器 AI 定時送出，新前端收到後 15 ms 內顯示。結論是沒有找到新前端較慢的地方。其他場景（商店、牌組、圖書館、暗房、任務地圖）以 2x 截圖檢查，未見縮放造成的破圖，尚未與 Flash 逐區比對。
- 可選獎勵的成就共 120 個（113 個選部件、2 個選裝備卡、其餘選角色卡），選項取自主檔的 S 群組，卡面與名稱由 `TreasureCardClip` 的目錄提供。隔離原服以通知 26 實跑成就 895（部件）與 984（裝備卡）：選第二項、翻面、領取後顯示「獲得了…」（`capture_lobby_selectable.py`）。已持有的部件伺服器不回覆，領取仍視為完成。
- 畫面銳利度：原版 SWF 內的圖是 1x 位圖，Flash 放大時不做平滑，高 DPI 螢幕上每個原始像素保持銳利；瀏覽器預設的雙線性放大讓新前端顯得模糊。`body` 改為 `image-rendering: pixelated`，大廳 2x 截圖與 Flash 逐區比對一致。左側立繪在 Flash 是平滑縮放，維持 `auto`。其餘場景內被縮放且在原版有平滑的圖尚未逐一核對。

### 12 點回報的逐項複查（2026-12-02）

使用者認為 12 點沒有全部修好，於是以隔離原版 Ruby 重新拍攝新版與 Flash（Ruffle，2x）逐項核對。複查找出三項仍有問題並修正：

- **右下三顆星的說明（第 1 點）。** `FreeDuelCountScene` 在 `AvatarView` 內的深度是 100，高於 AP 圖示的 99；新版的 AP 按鈕感應區卻蓋在星星上，滑到星星只會出現 AP 的說明。現在 AP 按鈕以 `clip-path` 讓出星星的範圍（大廳與暗房相同），滑入星星時在 X 541、游標 Y 減 32 顯示「不消耗AP可進行的對戰次數」，位置與 Flash 的提示框一致。十個主功能按鈕的說明重拍無誤。
- **更新情報（第 4 點）。** 外框、標題、內文區與 OK 鈕位置原本就與 Flash 相同，但新版閘道預設讀 `source-login/news.example.xml` 的測試公告，Flash 讀的是 `app/client/public/news.xml.orig`，兩邊內容與排版自然不同。新版閘道的預設改為同一個原始檔（仍可用 `--news` 指定）。`readNews` 補上 `TextField.htmlText` 的 `<font color>`、`<p align>`、`<i>`、`<u>`；大廳面板另依 Flash 的換行規則重排：`</p>` 與 `</li>` 才結束一行，`<p>` 不另起一行，所以段落外的文字會接到下一個標題同一行，該行沿用起頭者的對齊。捲軸原本要捲動一次才出現，現在面板開啟時就量測並停在第一行。
- **地圖選單畫到畫布外（第 12 點）。** `QuestSelectMapWindow` 的滑入滑出以 `transform` 搭配 `clip-path` 動畫裁掉舞台上緣以外的部分，但 `transform` 在合成執行緒、`clip-path` 在主執行緒，主執行緒忙的時候（選完地圖正在換資料）兩者會錯開一格，視窗標題就露在舞台上方約 21 像素。位移改用 `margin-top`，兩者同在主執行緒。以 1100×900 視窗錄下開啟、選圖、收起的每一格（約 100 格），舞台外不再有任何像素變化。

其餘各點重拍或量測後維持原結論：

- 第 1 點補充（以可顯示繁中的 Ruffle 重拍）：Flash 閘道加上 `--tcn-device-font <cwming.ttf>` 後，Ruffle 會畫出繁中裝置文字，提示可以直接對照。`UL.css` 的 `ToolTip` 沒有指定 `fontFamily`，Flash 用裝置字（cwTeX 明體、一般字重、句號靠左下）；新版原本用內嵌的 minchoB 粗明體，句號置中、字較粗。現改用 cwming 的子集 `lobby-art/hint-device.woff`（`extract_lobby_hint_font.py --device`），十二個提示的字形、起點與 Flash 一致，寬度差在 1.5 px 內。
- 第 4 點補充：同一方式對照更新公告。`LoginMessageArea` 同樣沒有 `fontFamily`，Flash 的內文是裝置明體、12 px 字、行距 14 px；新版原本是黑體、行距 17 px，同一頁少四行。現改為 14 px 行距，預設公告的字用 cwming 子集 `lobby-art/news-device.woff`（`extract_lobby_hint_font.py --device --news`），其他文字退回系統明體。重拍後段落接續、置中標題、紅字位置與每頁行數都與 Flash 相同；Ruffle 不畫粗體也缺「ー」字形，這兩處以原始標記為準。
- 第 2 點：2x 截圖量到 Name、Gem、Exp 三欄的字級相同，墨跡的垂直中心都落在欄位中線（1337 對 1336.5）。
- 第 3 點：大廳 2x 截圖分 30 區與 Flash 比較邊緣銳利度，各區比值 0.96 至 1.18（左上兩區是 Flash 的除錯文字）。
- 第 5 點：逐段對照 `LobbyView`、`LobbyStandChara`、`AvatarView`、`AvatarClip`、`BG`、`Entrance` 的秒數，新版數值一致（背景與入口淡入淡出 0.8/SPEED；立繪 500 像素滑動 0.8/SPEED；虛擬人物層延遲 0.2/SPEED 後淡入 1.5/SPEED、離開時淡出 0.5/SPEED；登入後第一次另有 2.1/SPEED 的右移 200 像素滑入）。這個環境的 Ruffle 每秒只有 2 至 3 格，無法用 Flash 影格驗證速度，這一點只有程式碼層級的證據。
- 第 6、7 點：好友邀請碼、Raid 輸入代碼與分享面板重拍，四角與邊框沒有被拉伸。
- 第 8 點：任務戰鬥右上角顯示「Quest」。
- 第 9 點：見 quest-pve.md「敵方出牌的節奏與移動階段的 AI 出牌時機」。
- 第 10 點：任務打贏後回大廳，成就完成通知與新成就通知各跳出一次。
  - 指令層：原版有七個伺服器會送 `sc_achievement_clear`、`sc_add_new_achievement`（Lobby、Data、Quest、Game、Match、Raid、RaidData）。逐一以各 `*command.rb` 的 `SEND_COMMANDS` 順序核對 `session.js` 的編號表（Data 22/23、Lobby 51/52、Quest 129/130、Game 100/101、Match 17/18、Raid 100/101、RaidData 14/15），全部相符，七條連線都接到同一個大廳通知佇列。
  - Match 實跑（`capture_match_3v3.py --rule 0 --scenario finish --return --lobby-notices`）：勝方回大廳後依序跳出「對戰勝利場數到達1」的完成通知與「對戰勝利場數到達10」的新成就通知；敗方沒有通知，資料庫也確認敗方沒有新完成的成就。
  - 升級類實跑（同一工具加 `--avatar-exp 28`，一場對戰後雙方升到 Lv3）：敗方依序跳出「虛擬人物Lv到達3」的兩則獎勵通知（抽獎券、記憶的碎片 ×7）、「虛擬人物Lv到達5」的新成就通知與一則自選獎勵通知；勝方另外多出「對戰勝利場數到達1」的完成通知與「對戰勝利場數到達10」的新成就通知。自選獎勵要先在下拉選單選一項，OK 才可按。
- 第 5 點補充：在新前端執行期記錄每一個 Web Animation 的對象、秒數與延遲，背景與入口淡入淡出 471 ms、立繪滑動 500 px 用 471 ms、虛擬人物延遲 118 ms 後淡入 882 ms、隱藏 294 ms、首次登入的 AvatarClip 滑動 200 px 用 1235 ms，與原始碼換算值一致。首次登入時新版是整個大廳容器一起淡入，Flash 只有背景與入口淡入，其餘相同。
- 第 11 點：戰鬥紀錄超出區域後，以實際滾輪由 57 捲到 23（`capture_quest_buffs.py --log-wheel`）。

## 大廳排行榜

- 大廳左下的排行榜由 `RankingArea`、`RankingList` 與 `RankingData` 移植：五個分頁（Battle.P total、Battle.P weekly、Quest.P total、Quest.P weekly、EVENT）、每頁十名、上一頁與下一頁（共十頁）、前三名的皇冠、名次升降箭頭、自己的名次與分數。素材由 `extract_lobby_ranking_art.py` 從 `entrance_rank.swf` 與 `rank_arrow.swf` 重匯出。 [Flash 排行榜](../../../app/client/src/view/scene/ranking/RankingArea.as) · [新前端](../../../source-login/lobby-ranking.js) · [資料模型](../../../web-client/lobby-ranking.js)
- 資料來自原版 Data 伺服器：`cs_request_rank_info`（13）、`cs_request_ranking_list`（14），回覆 `sc_update_rank`（15）與六種 zlib 名單（16 至 21）。每頁只請求一次，十五分鐘後重新請求；封鎖名單內的名字顯示為 `******`。
- 這個建置是 `RANK_EVENT_OFF`：預設選中 Battle.P total，EVENT 分頁不可點。原版分頁順序與 `RankingData.getList()` 的順序在兩個 Quest 分頁上是交叉的（標示 Quest.P total 的分頁讀的是週榜資料，反之亦然），新前端照原版保留。
- 實跑（隔離原版 Ruby）：五個分頁、換頁與自己的分數（1500）都與 Flash 畫面一致，任務榜顯示實際帳號名單。單元測試 `check_lobby_ranking.mjs` 涵蓋請求時機、封鎖名單、名次更新與封包解碼。

## 各場景與 Flash 的逐區銳利度比對

- 方法：同一帳號在 2x 裝置像素比下擷取 Flash（Ruffle）與新前端的大廳、商店、牌組、道具、圖書館、暗房、對戰大廳與任務地圖，把 1560×1360 的畫面切成 6×5 區，逐區比較相鄰像素的平均亮度差（新前端／Flash，1.00 表示一樣銳利）。
- 結果：八個場景整體平均差距在 1.6 至 5.6 個色階內，絕大多數區塊為 0.98 至 1.15。低於 0.9 的區塊逐一檢視後有兩類：左上角是 Flash 除錯版疊加的伺服器位址文字與 Ruffle 缺字的方塊，不是銳利度差異；大廳左側的角色立繪確實比 Flash 模糊（0.86 至 0.91）。
- 修正：240 個 `standchara` SWF 的立繪全部用不平滑的位圖填色（fill type 0x43），Flash 放大時保持像素銳利；新前端原本對大廳立繪另設 `image-rendering: auto`，已移除，改與其他素材一樣用 `pixelated`。修正後該區為 0.99 至 1.00，放大比對與 Flash 一致。

## 虛擬人物的加成圖示

- 原版 `AvatarStateScene` 在虛擬人物右側顯示五種加成圖示：EXP UP、GEM UP、AP CHG UP（AP 回復時間縮短）、QUEST UP（探索數增加）、SEARCH UP（探索時間縮短）。新前端已移植：圖示由 `avatar_state.swf` 重匯出，數值來自 Data 伺服器的角色資料（exp、gem、探索時間倍率與探索數上限）以及 Lobby 的即時更新（回復間隔 45、探索數 46、exp 47、gem 48、探索時間 49）。 [Flash 來源](../../../app/client/src/view/scene/common/AvatarStateScene.as) · [新前端](../../../source-login/avatar-state.js)
- 位置與動態照原版：場景原點在舞台 (785,330)，圖示從右側畫面外滑入到 x−25（0.15 秒），失效的圖示滑出（0.2 秒），其餘依序以 32 px 間距排列（0.1 秒）。滑鼠移上圖示時，說明從右向左滑出（寬度 80 或 110 px）。牌組與圖書館（原版 EDIT 類型）不顯示。
- 實跑（隔離原版 Ruby，`check_lobby_parts.py`）：啟用 30 天的魔女耳環後，AP CHG UP 圖示出現在舞台 (706,330)，與 Flash 畫面的位置一致，說明為「縮短AP回復時間10分鐘」。原版 110 px 寬的說明框放不下這一行，最後一個字換行後被 20 px 的高度裁掉，新前端照同樣的寬高處理。Ruffle 缺中文字形，說明文字的逐像素外觀沒有 Flash 畫面可對照。
- 妖艷的耳環 III（#331）與聖誕老人的鬍鬚（#200）可同時裝備。Ruby 與 Rust 固定時鐘測例先將 AP 回復間隔縮至 600 秒，第 600 秒加裝鬍鬚後改為 300 秒，當次由 2/5 回復至 4/5，再更新下一次回復期限。替換同槽耳環會保留鬍鬚，限時耳環到期後重登，間隔為 1,500 秒。12 筆 Lobby 操作、4 次 Data 登入及 SQLite 快照一致。 [部件疊加、到期與回復證據](/workspace/shared/unlight-web-port/parity-continuation/lobby-ap-recovery-accessories/README.md)

## 牌組的裝備卡類型（EQUIP）

- 依原始碼與主檔確認，原版沒有可操作的「裝備卡」類型，新前端不需要另外移植：`DeckEditView` 的 `tabEquip` 分頁綁的是武器的處理函式（`weaponCardTabClickHandler`），`equipCardTabClickHandler` 沒有任何分頁呼叫；EQUIP 的牌組區與資料區在原始碼中已註解掉；固定版本的主檔 `equip_cards` 資料表是 0 筆（武器 393 筆、事件卡 105 筆）。附掛卡實際只有武器（kind 0）與事件卡（kind 2）兩種，兩者的瀏覽、換位與裝卸已實跑。 [Flash 分頁綁定](../../../app/client/src/view/DeckEditView.as#L318)

### 2026-12-02 明細面板文字與更新情報排版

- **更新情報改為正常排版（刻意不同於 Flash，使用者 2026-12-02 於決策卡選擇「修成正常排版」）。** Flash 的 `TextField.htmlText` 只在 `</p>`、`</li>` 結束一行，`<p>` 不另起一行；預設公告 `news.xml.orig` 又把內文寫在段落外，於是內文接在前一個標題後面、下一個標題接在內文最後一行並沿用靠左對齊，`condenseWhite` 再把多行的 `<li>` 併成一項。新版 `newsBlocks`（`source-login/lobby.js`）改為：每個 `<p>` 自成一個區塊並套用自己的對齊，段落外的文字另起一個靠左區塊，`<li>` 內每一個來源行是一個項目，空段落不佔行。區塊內的來源換行也當作換行（`white-space: pre-line`，縮排、空行與標籤前後的換行不算），所以第一段的紅字「--Oβテスト実施中--」獨立一行。字型、字級、行距、內文區位置與捲軸不變；公告字型在 cwming 子集之後退回完整的 `fonts/device.woff`。
- **牌組卡片明細。** `BinderArea` 對 0 張可用的卡片只移除拖曳監聽並淡化到 0.3，`CharaCardClip` 自己的點擊仍會讓 `DataArea` 顯示明細；新版原本把這種卡片設為 disabled、透明度 0.45，現在可以點選（不播拖曳音效、不能拖曳），透明度 0.3。明細各欄依 `UL.css` 的 `EditCharaCardParam` 改為裝置字 10 px、置中、字距 1（前四列超過 15 字時 9 px），原本是 12 px 靠左；英文名與異名依 `CharaCard.updateParam` 由 `ab_name`（`-異名- 英文名`）拆出，原本異名欄顯示整串。 [BinderArea.as](../../../app/client/src/view/scene/edit/BinderArea.as#L371) · [DataArea.as](../../../app/client/src/view/scene/edit/DataArea.as#L918) · [CharaCard.as](../../../app/client/src/model/CharaCard.as#L167)
- **商店商品明細。** `ShopItemListPanel.textLabelInit` 的名稱欄對所有分類都是 `ItemListNumericRight2`（靠右），效果時間與使用場所在道具、部件、卡片分類一律寫「-」，明細內沒有價格文字；新版原本道具名稱靠左、兩列空白、左下多一行「500 Gems」，已依原始碼修正，說明欄寬改為 165。 [ShopItemListPanel.as](../../../app/client/src/view/scene/shop/ShopItemListPanel.as#L178)
- **好友邀請代碼視窗改為 260×180（刻意不同於 Flash，使用者 2026-12-02 要求找出正確尺寸）。** `NewInvitePanel` 的 260×250 之中，下方 `_hBox`（高度比例 100／210）只用來放 Twitter 分享圖示 `./public/twitter_alt.png`，這個建置沒有該圖檔，所以原版下半是空的。原始碼自己的無圖示版面（`LOCALE_SCN` 分支：`_hBox` 0%、面板高 180）才是不含分享列的設計尺寸，新版改用它：位置仍在 `(260,220)`，文字位置不變，「複製連結」依 90：20 的高度比例由 y 109 移到 137。 [NewInvitePanel.as](../../../app/client/src/view/scene/common/NewInvitePanel.as#L206)
- **「虛擬寶物序號輸入」視窗已移植。** 大廳的 `btn_serial` 原本只有圖，沒有動作；現在開啟 `SerialInputPanel`：`(280,235) 245×245`，繁中三個分頁 Serial（20 字英數與連字號）、Serial&Pass（序號與密碼各 12 位數字）、Infection（15 字）。位置依繁中 Flash 實拍量測（分頁列 y 34、內容區 232×154 `#212E44`、輸入框 136×22、OK 80×22），底圖沿用其他 Panel 視窗的九宮格。欄位空白時 OK 不動作；有值時送 `CS40(serial, pass)` 或 `CS48(serial)`、清空並關閉，回覆以大廳事件呈現：`SC57`／`SC58` 顯示「Info」訊息，錯誤 90 顯示「警告：無效虛擬寶物序號或您已兌換完畢。」。新版對原版 Ruby 實跑：無效序號得到錯誤 90；在隔離資料庫加入一筆 `event_serials` 後輸入有效序號，得到「虛擬寶物序號輸入成功。您獲得魔女秘藥」且該筆狀態改為已兌換。Infection 分頁只驗了畫面與送出，未以有效序號實跑。 [SerialInputPanel.as](../../../app/client/src/view/scene/lobby/SerialInputPanel.as#L183) · [新版模組](../../../source-login/lobby-serial.js) · [Ruby](../../../app/server/src/controller/lobby_controller.rb#L389) 開啟時和 Flash 一樣不把焦點放進輸入框（`SerialInputPanel` 不呼叫 `setFocus`，原本新版會自動聚焦並畫出紅框）；分頁列在面板 paddingTop 33，分頁最下一列不畫，露出面板（2026-12-05 實拍對齊）。


### Flex 提示文字（2026-12-02 盤點）

原版各場景以 `BaseScene.updateHelp` 把說明設成元件的 Flex `toolTip`（約 50 個類別的 `toolTipOwnerArray`）。選項的提示開啟時，游標停在元件上 0.5 秒後出現在游標右下 (11, 22)，10 秒後或移出時消失。新版由 `flex-tooltip.js` 的 `attachFlexComponentToolTips`（以選擇器對應元件）重現。

牌組頁已與繁中 Flash 逐點比對：卡冊與牌組內的角色卡「所擁有的角色卡。」、牌組編號與名稱、卡片資料欄前八格（名稱、英文名稱、稱號、聲優、等級、HP、ATK、DEF；RARITY、COST、ID 與說明沒有提示）、牌組盒「所擁有的牌組。顯示牌組中的卡片。」、Cost 數字「顯示所擁有的牌組。」。裝備與事件卡資料欄依 `_WEAPON_HELP` 補上，2026-12-04 在 Flash 實測：`match-3v3-fixture.rb` 以 `SEED_BINDER_WEAPONS=2:1 SEED_BINDER_EVENTS=2:1` 在卡冊放入妖魔短劍與劍1卡，兩種分頁各點第一張卡後逐欄懸停（Flash 用 `capture_quest_flash.py --click move:X,Y`），名稱、屬性、COST「卡片的牌組需求值。影響牌組編輯。」、耐久力、角色限制、等級限制、說明與新版一致；使用時機欄與卡冊中的裝備／事件卡沒有提示，兩版相同。卡冊底板的提示在原始碼裡是日文字串，繁中 Flash 沒有顯示，新版不加。排序鈕的提示在原始碼中已註解掉。

Ruffle 把相鄰牌組盒畫成平面，所以在 Flash 截圖中 RARITY 一列會出現牌組盒的提示；新版的相鄰牌組盒有 3D 傾斜，不蓋到該列。

尚未移植：對戰畫面（出牌區、HP、階段、距離、必殺技、行動卡）、Match 大廳（頻道、房間、玩家資料）、任務頁（任務清單、地圖、牌組）的提示。

2026-12-02 續：對戰畫面、任務頁與 Match 大廳的提示已加入。

- 對戰畫面（`quest-battle-entry.js`，以元件外框判定，因為舞台上多數元件不接收指標事件）：角色卡的名稱、HP、ATK、DEF，雙方 HP，階段列（依目前階段換字），距離，行動卡與對手牌背，必殺技名稱，出牌區，雙方骰子合計，OK 與移動鈕，對戰紀錄。繁中 Flash 在同一場對戰逐點實測取得文字與位置。測試用的 Debug 版 Flash 把行動卡提示換成「－－事件卡－－ id:N」，新版依 Release 分支顯示「－－行動卡－－…」，事件卡顯示卡片說明。
- 任務頁：2026-12-04 以 `capture_quest_flash.py --click move:X,Y` 在 Flash 逐點懸停，並以 `capture_quest_buffs.py --hover-help` 在新前端同點比對，20 點全數一致。清單「現在可以開始的任務一覽。」、牌組內角色卡「所擁有的角色卡。」、牌組盒（`CharaCardDeckClip`）「所擁有的牌組。\n顯示牌組中的卡片。」、牌組名稱（`QuestDeck`）「在任務中使用的牌組。」、完成度；任務進行中：可進入的地形「現在可以開始的任務。」、角色位置「角色的當前位置。」（提示掛在子元素上，原本套在 0×0 容器上不會觸發）、路線（`QuestPassClip`）與不可進入的地形設空字串，不再往上顯示地圖提示；GIVE UP 與指令按鈕沒有自己的提示，顯示地圖的「任務地圖。移動到選擇的地方，並進行戰鬥。」。Ruffle 換場後殘留的大廳入口提示是 Ruffle 的問題，不列入比對。
- Match 大廳：頻道列表、房間列與玩家名稱、選取房間的資料與玩家數值、房間預覽的角色卡、自己的虛擬人物，已用三個帳號（新版房主、新版與 Flash 各一名觀看者）逐點比對，文字與位置一致；房間列原本的瀏覽器 `title` 提示改為 Flex 樣式。
- 對戰畫面第二輪同場比對：階段列、距離、移動鈕、對手骰子合計、紀錄、HP、必殺技一致。Flash 上自己那一側的骰子合計沒有出現提示（原始碼有設），新版照 Flash 不顯示。
- 合成頁：`CombineSetClip`（`BaseDeckClip` 的提示擁有者）在 Flash 上涵蓋五個材料位與 Reset 鈕，提示「合成卡片用的清單。」；上方說明文字、卡冊、結果區沒有提示。新版以同樣範圍加入，兩版在同一位置停留，文字與位置一致。`CombineSetArea` 的牌組名稱與編號標籤在原始碼中沒有加入畫面（`addChild` 已註解），所以沒有提示。
- 結果畫面獎勵卡（2026-12-04 Flash 實測）：原版 Ruby 加 `--duel-events '1:damage=1/99' --reward-plan 'own_card@12,event_card@11,weapon_card@58,random_card@16'`，以 `--map 22 --quest 579` 進場。Flash 用 `capture_quest_flash.py --after 657,616,12000 --after watch,24,3000 --after move:X,Y … --after 448,189,12000 --after move:X,Y …`，新版用 `capture_quest_buffs.py --hover-reward`（點位在 `HOVER_REWARD`、`HOVER_TAKEN`），領取前 12 點、領取後 7 點兩版一致。大張角色卡本體「可以獲得的卡片」（無句號）、名稱「角色名稱。」、HP／ATK／DEF 數值各自的提示只在 `CharaCardClip` 的數值標籤上（18／66／127,214），卡面印的 HP、ATK、DEF 字樣屬於卡片本體；下方半尺寸的候選卡（含角色卡）整張只顯示容器的「可以獲得的卡片。」；數量標籤只在文字上有提示；GET CHANCE 字樣與 Gem／Exp 列沒有提示。對戰中的角色卡（`.quest-battle-character-inspect`）是同一個 `CharaCardClip`，數值與名稱範圍一併改成同樣的標籤框。
- 其餘有繁中字串的提示類別已逐一核對：狀態圖示（`BuffClip`）、Raid（時間、牌組、紀錄）、註冊（名稱、卡片）、免費對戰次數先前已移植；`DuelAvatars` 的 `updateHelp` 在原始碼中已註解，沒有提示。
