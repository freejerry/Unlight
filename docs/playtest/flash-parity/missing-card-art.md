# 原版卡面 SWF 缺漏與影響

固定版本的原版素材鏡像確實缺少 **82 個卡面 SWF 路徑**，原版卡表有 **124 個卡號**引用它們。角色與怪物的 82 張卡共用 40 個路徑，42 張武器卡各用一個路徑。查核範圍是繁中主資料及正常玩家流程，固定 Ruby 基準為 `ee38622`。 [角色素材索引](../../../source-login/card-art/index.json) · [武器素材索引](../../../source-login/lobby-deck-weapon-art/index.json)

| 卡片 | 卡號數 | 缺少卡面 SWF 數 | 可達性與影響 |
| --- | ---: | ---: | --- |
| 轉生 Lv2–5 | 81 | 39 | 固定版一般流程未找到取得或出場入口。若舊存檔持有，會影響卡冊、牌組與戰鬥卡面。 |
| 巴克貝亞德 | 1 | 1 | 繁中限時活動有明確用途。若下發或重開該活動任務，戰鬥卡面與另用的一份立繪都缺。 |
| 角色專用武器 | 42 | 42 | 固定版一般流程未找到取得或出場入口。若舊存檔持有，會影響卡冊和裝備畫面的武器圖。 |

## 判定依據

- 用 `CharaCards.chara_image` 和 `WeaponCards.image` 逐筆比對原版 Git tree。原版角色卡從 `public/image/` 載入，武器卡從 `public/image/card_weapon/` 載入。固定素材提交是 `0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e`，與 Open Unlight 歷史 Docker 配方的 `assets` gitlink 相同。另比對兩個不同的公開鏡像提交、固定鏡像的四個較早提交，以及 `UnlightCloud/shell` 的 `4e7b49ea` 資源樹。即使忽略檔名大小寫及 `_ch`、`_tc` 等語系尾碼，仍未找到所列檔名。 [固定素材樹](https://github.com/ni-light/Unlight-Images/tree/0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e) · [鏡像一](https://github.com/kashi29/Unlight-Images/tree/371240d99163e367328d029940dc2b179eaa41ac) · [鏡像二](https://github.com/jbblily/Unlight-Images/tree/acfd43ac32974b2ac685b4ff4304af39370d2e00) · [歷史配方](https://github.com/open-unlight/legacy-unlight-docker/tree/0ac93015da404cda8202c0daaab3d0a39bd25fe4) · [歷史客戶端](https://github.com/UnlightCloud/shell/tree/4e7b49ea6e0dd3bf78275cc3977fe8be8ae754cc)
- 可達性以正式繁中資料優先，缺少整張繁中表時沿用共用 `ja` 表。依欄位類型追查取得、成長、商店、暗房、任務敵隊與獎勵、活動及合成。卡號、地形號、CPU 隊伍號及商品號各自查表。例如任務 #488、#10113 都引用地形 #20035，該地形的敵隊是 #10012。巴克貝亞德的卡號同為 #20035，實際出現在另一組關卡。 [原版資料匯入](../../../tools/legacy-build/README.md) · [繁中任務表](../../../app/server/data/csv/tcn/Quests.csv) · [共用地形表](../../../app/server/data/csv/ja/QuestLands.csv)
- 「目前未找到入口」指所查的固定繁中資料及原版流程沒有找到正常取得或出場路徑。它可作為現行一般流程的良性缺漏判定。舊存檔、活動資料與其他發行版仍需按實際持有或下發的卡號判斷。

## 其他公開來源

這一輪逐一追查 **83 個檔名**，包含 82 個卡面和巴克貝亞德立繪。以不分大小寫的檔名和去除語系尾碼後的檔名比對，也查了同名的其他副檔名。下列來源均未找到可驗證的對應檔案。

| 來源 | 查核結果 |
| --- | --- |
| `caminkunick/unlight-resource` | 掃描 `67a6e9a` 全部 7,106 個路徑。`swf/` 的 6,685 個 SWF 均有對應的固定鏡像 `public/image/` 路徑。另抽查 `item_f_zx01.swf`、`item_f_zzj01.swf`，兩者各自與固定鏡像的 SHA-256 相同。現有 PNG 也沒有缺檔的同名項目。 [提交樹](https://github.com/caminkunick/unlight-resource/tree/67a6e9aa352bfb1bd9c18c4bbd9ad5a5fc5f4760) |
| `Unlight-Images` 公開分支與 `UnlightCloud/shell` | 53 個可讀的公開素材鏡像目前指向三個不同提交。沿固定素材及 `jbblily` 歷史和 Shell 的全部六個預覽標籤追查，共去重掃描 98 個提交樹，83 個檔名全數未命中。用 `cc03_02.swf`、`cc11n_01.swf`、`item_f_zx01.swf` 驗證掃描有抓到既存檔。 [Shell 預覽標籤](https://github.com/UnlightCloud/shell/tags) |
| `UnlightCloud/shell` Windows 發佈 ZIP | 直接掃描預覽版 +5 和 +6 的封裝目錄。每份各有 6,936 個項目，含 6,521 個 SWF。兩份都找到相鄰編號的 `standmon070_00.swf`、`standmon072_00.swf`，83 個目標檔全數未命中。 [預覽 +5](https://github.com/UnlightCloud/shell/releases/tag/v0.1.0-preview%2B5) · [預覽 +6](https://github.com/UnlightCloud/shell/releases/tag/v0.1.0-preview%2B6) |
| `houshiner/unlightdocker` | 檢查 `6972835` 的 `Unlight-docker.zip` 內全部 2,029 個項目，沒有 SWF 或內層壓縮檔。 [封裝所在提交](https://github.com/houshiner/unlightdocker/tree/69728359252bb0c0469bdc886ba0417321f4bcf7) |
| `Stvchm9703/unlight-zwei-unity` | `535f713` 沒有 SWF。瑪格莉特的同名 `cc15.ab` 是 Zwei 的角色素材包，唯一轉生封面 `cover_n1.png` 的可見像素與已收錄的原版 Lv1（#2141）相同。包內卡表沒有缺圖的 #2148–2150。 [素材包清單](https://github.com/Stvchm9703/unlight-zwei-unity/blob/535f7138be2cd4eae033ca04f3b822e69caba0ab/Assets/StreamingAssets/mac/cc15.ab.manifest) · [卡表](https://github.com/Stvchm9703/unlight-zwei-unity/blob/535f7138be2cd4eae033ca04f3b822e69caba0ab/Assets/Data/cc15/card_set.json) |
| 其他專案 | `ULGG_Unlight`、`Ix-Tap3/Unlight`、`unlight-copycat` 以及 `unlightvbe` 的 QS、玩家版和 Zeta 所查提交樹沒有 SWF，也沒有這批缺檔的同名素材。 [ULGG](https://github.com/Leway1118/ULGG_Unlight/tree/311e829b6b5eae4116a7cfe876adc53baa69f1a7) · [Ix-Tap3](https://github.com/Ix-Tap3/Unlight/tree/007065195b12a88d61722bbac726f8bb229920f1) · [Copycat](https://github.com/BaeMinCheon/unlight-copycat/tree/837e829e77426c5993007f400bece0b1c3520406) · [QS](https://github.com/unlightvbe/unlightvbe_qs/tree/ec993ba97cc2da5dc1f9d272dbfc8a96eb7c7a5c) · [QS 玩家版](https://github.com/unlightvbe/unlightvbe_qs_user/tree/02aa695bb3b70d217112bb45686bfe076f6f658e) · [Zeta](https://github.com/unlightvbe/unlightvbe_zeta/tree/d718fe54a2e830476fcf3d7d62b48fae1f1b9616) |

2015 年的合作公告可核對活動背景。日文社群資料站有巴克貝亞德的文字條目，也將黑水仙、鐵處女、蝶蛹、巨木之弓等列在未實裝裝備。這些條目只有文字，無法提供對應的原版檔案。歷史 CPA GitHub 素材庫目前回傳 404。Flashpoint、Wayback 及 Software Heritage 相關索引在這次查核中無法讀取，是否有封存仍待確認。 [合作公告](https://gnn.gamer.com.tw/detail.php?sn=113762) · [日文社群資料站](https://wikiwiki.jp/schizo/%E3%83%96%E3%83%A9%E3%82%A6%E3%82%B6%E7%89%88%E6%9C%AA%E5%AE%9F%E8%A3%85%E8%A6%81%E7%B4%A0) · [當年開源紀錄](https://www.ptt.cc/bbs/Unlight/M.1564472505.A.3C0.html)

## 角色與怪物卡

### 81 張轉生卡

這批都是 Lv2–5，稀有度皆為 10。缺圖卡的 `next_id` 皆空白，具有原圖的前階卡也沒有以 `next_id` 指向這些卡。兩方向的角色成長需求、商店、暗房、付費商品、CPU 隊伍及已查的寶箱與獎勵資料均未找到直接入口。原版一般隨機角色獎品也只查卡號 `1–1000` 或 `1–200`。因此這批在固定版的一般流程可視為良性缺漏。瑪格莉特 #2148–2150 直接引用 `cc15.swf`，鏡像另有其他 `cc15_*.swf`。兩者沒有經證實的替代關係。 [角色卡表](../../../app/server/data/csv/ja/CharaCards.csv) · [成長需求表](../../../app/server/data/csv/ja/CharaCardRequirements.csv) · [一般任務獎品](../../../app/server/src/rule/reward.rb#L587)

圖書館的轉生頁仍會列出這 12 名角色，每列只配置可選的 Lv1 欄位。原版先按實際持有量分組，只有能放入欄位的已持有卡才會啟用標記。缺漏的高階卡在這一頁無法選取卡圖。若舊存檔已有高階卡，卡冊、牌組、戰鬥秀牌與戰鬥卡片詳情仍會引用對應卡面。大廳最愛角色和戰鬥站姿使用另一個立繪欄位。 [圖書館轉生列](../../../app/client/src/view/scene/library/CharaCardListScene.as#L1377) · [轉生欄位判斷](../../../app/client/src/view/scene/library/CharaCardListScene.as#L1824) · [原版持有條件](../../../app/client/src/model/CharaCard.as#L551) · [原版卡面載入](../../../app/client/src/view/scene/common/CharaCardClip.as#L448)

### 巴克貝亞德 #20035

原版繁中資料將這張卡配置於《鬼太郎》合作活動。活動任務 #20999–21031 共 33 筆，皆在地圖 #300「斷絕之谷」。原版資料從任務進入地形 #20365–20370，再以 CPU 隊伍 #10175–10177 生成巴克貝亞德。繁中任務文字標示活動結束後消失。對應成就 #675–677 的有效期間為 2015 年 4 月 23 日到 30 日。地圖 #300 是活動用地形，目前的普通地圖選區與普通任務搜尋沒有該入口。 [繁中活動任務表](../../../app/server/data/csv/tcn/Quests.csv#L2487) · [原版地形](../../../app/server/data/csv/ja/QuestLands.csv#L1698) · [敵隊](../../../app/server/data/csv/ja/CpuCardDatas.csv#L311) · [繁中活動成就](../../../app/server/data/csv/tcn/Achievements.csv#L676) · [合作備註](../../../app/server/data/csv/ja/Achievements.csv#L676) · [普通地圖設定](../../../app/server/src/constants/common_constants.rb#L1699)

若有一筆合法且未完成的活動任務庫存，Ruby 的進場檢查仍依持有人、任務狀態、空閒牌組與任務的 1 AP 處理。這使缺圖可以在有效庫存下重現。目前能確認的是原版規則和匯入的任務資料。歷史營運是否清掉舊玩家庫存沒有封存資料可核對。 [原版進場檢查](../../../app/server/src/model/avatar.rb#L3096) · [原版登入清理](../../../app/server/src/model/avatar.rb#L3455)

`mc071_00.swf` 是活動戰鬥的卡面，會影響進場秀牌、戰鬥角色卡與檢視。原版還引用 `standmon071_00.swf` 作為開場及戰鬥立繪，這個獨立檔案也缺於所查素材庫，另記在卡面 82 個路徑之外。原版圖書館的怪物名冊沒有此怪物的角色欄位。 [卡表 #20035](../../../app/server/data/csv/ja/CharaCards.csv#L1239) · [原版戰鬥卡](../../../app/client/src/view/scene/game/DuelCharaCards.as#L173) · [原版開場立繪](../../../app/client/src/view/scene/game/Opening.as#L315) · [原版怪物名冊](../../../app/client/src/view/scene/library/MonsterCardListScene.as)

## 武器卡

42 張都是限定角色的既有專用武器，沒有固有被動，也沒有合成素材次數或經驗。含繁中名稱的 10 張以及 #212，共 11 張的 `weapon_no` 有 Ruby 的直接戰鬥效果。其餘 31 張在 `WEAPON_EFFECTS` 沒有對應項目。 [武器主表](../../../app/server/data/csv/ja/WeaponCards.csv) · [Ruby 武器效果](../../../app/server/src/model/weapon_card.rb#L368)

固定版繁中匯入資料已逐號核對。商店、暗房、付費商品、任務獎勵、寶箱、襲擊寶箱、成就獎勵、CPU 裝備，以及合成的素材和結果都沒有這 42 張的武器引用。一般武器獎勵取 `RewardDatas.weapon_card_id`。自動生成的戰鬥掉落則取稀有度與敵隊指向的 `TreasureData`，兩條路徑均無此批武器。Flash 將 #22–300 視為既有角色專用武器並拒絕放入合成。依目前範圍可列為良性缺漏。 [繁中商店資料](../../../app/server/data/csv/tcn/Shops.csv) · [繁中暗房資料](../../../app/server/data/csv/tcn/RareCardLots.csv) · [任務武器獎勵](../../../app/server/src/rule/reward.rb#L482) · [戰鬥掉落](../../../app/server/src/rule/reward.rb#L500) · [合成限制](../../../app/client/src/model/CombineEditDeck.as#L752) · [限制範圍](../../../app/client/lib/Const.as#L4645)

若舊存檔本來持有其中一張，原版仍會依角色限制判定能否裝備。卡冊、牌組武器槽與武器詳情會載入同一個 SWF。新版在卡片有資料但原圖缺失時，仍繪製原有的卡框和已提供的文字，武器攻防效果由原版 Ruby 的裝備資料決定。 [原版裝備判定](../../../app/server/src/model/chara_card_deck.rb#L324) · [原版武器圖載入](../../../app/client/src/view/scene/common/WeaponCardClip.as#L287) · [新版卡面繪製](../../../source-login/lobby-deck-slot-card.js#L169)

## 逐項清單

角色與怪物檔名位於 `public/image/`。武器檔名位於 `public/image/card_weapon/`。

### 角色與怪物卡

| 角色 | 缺少檔名與對應卡號 |
| --- | --- |
| 雪莉 | `cc11n_02.swf` → #2102–#2104<br>`cc11n_03.swf` → #2105–#2107 |
| 艾茵 | `cc12n_02.swf` → #2112–#2114<br>`cc12n_03.swf` → #2115–#2117 |
| 伯恩哈德 | `cc13n_02.swf` → #2122–#2124<br>`cc13n_03.swf` → #2125–#2127 |
| 弗雷特里西 | `cc14n_02.swf` → #2132–#2134<br>`cc14n_03.swf` → #2135–#2137 |
| 瑪格莉特 | `cc15n_02.swf` → #2142–#2144<br>`cc15n_03.swf` → #2145–#2147<br>`cc15.swf` → #2148–#2150 |
| 多妮妲 | `cc16n_02.swf` → #2152–#2154<br>`cc16n_03.swf` → #2155–#2157 |
| 史普拉多 | `cc17n_02.swf` → #2162–#2164<br>`cc17n_03.swf` → #2165–#2167 |
| 貝琳達 | `cc18n_02.swf` → #2172–#2174<br>`cc18n_03.swf` → #2175–#2177 |
| 羅索 | `cc19n_02.swf` → #2182<br>`cc19n_03.swf` → #2183<br>`cc19n_04.swf` → #2184<br>`cc19n_05.swf` → #2185<br>`cc19n_a.swf` → #2186<br>`cc19n_b.swf` → #2187<br>`cc19n_c.swf` → #2188<br>`cc19n_d.swf` → #2189<br>`cc19n_e.swf` → #2190 |
| 艾妲 | `cc20n_02.swf` → #2192<br>`cc20n_03.swf` → #2193<br>`cc20n_04.swf` → #2194<br>`cc20n_05.swf` → #2195<br>`cc20n_a.swf` → #2196<br>`cc20n_b.swf` → #2197<br>`cc20n_c.swf` → #2198<br>`cc20n_d.swf` → #2199<br>`cc20n_e.swf` → #2200 |
| 薩爾卡多 | `cc22n_02.swf` → #2212–#2214<br>`cc22n_03.swf` → #2215–#2217 |
| 里斯 | `cc24n_02.swf` → #2232–#2234<br>`cc24n_03.swf` → #2235–#2237 |
| 巴克貝亞德 | `mc071_00.swf` → #20035 |

### 武器卡

沒有繁中名稱的列保留共用主表原名。

| 卡號 | 名稱 | 角色限制 | 缺少檔名 |
| --- | --- | --- | --- |
| #176 | 黑水仙 | 古斯塔夫（50） | `item_f_zx00.swf` |
| #179 | 鐵處女 | 尤莉卡（51） | `item_f_zy00.swf` |
| #182 | 蝶蛹 | 林奈烏斯（52） | `item_f_zz00.swf` |
| #185 | 巨木之弓 | 娜汀（53） | `item_f_zza00.swf` |
| #189 | 費理斯 | 迪諾（54） | `item_f_zzb00.swf` |
| #193 | 夏姆緹 | 奧蘭（55） | `item_f_zzc00.swf` |
| #196 | 金蔥帽 | 諾伊庫洛姆（57） | `item_f_zzd00.swf` |
| #199 | 巴拉克的御守 | 出葉（58） | `item_f_zze00.swf` |
| #205 | 光彩的結晶 | 希拉莉（59） | `item_f_zzf00.swf` |
| #209 | 眺望的魔彈 | 克洛維斯（60） | `item_f_zzg00.swf` |
| #212 | アリステリアの武器1 | 艾莉絲泰莉雅（61） | `item_f_zzh00.swf` |
| #215 | ヒューゴの武器1 | 雨果（62） | `item_f_zzi00.swf` |
| #218 | アリアーヌの武器1 | 艾莉亞娜（63） | `item_f_zzj00.swf` |
| #220 | アリアーヌの武器3 | 艾莉亞娜（63） | `item_f_zzj02.swf` |
| #221 | グレゴールの武器1 | 格雷高爾（64） | `item_f_zzk00.swf` |
| #223 | グレゴールの武器3 | 格雷高爾（64） | `item_f_zzk02.swf` |
| #224 | レタの武器1 | 蕾塔（65） | `item_f_zzl00.swf` |
| #226 | レタの武器3 | 蕾塔（65） | `item_f_zzl02.swf` |
| #228 | エプシロンの武器1 | 伊普西隆（66） | `item_f_zzm00.swf` |
| #230 | エプシロンの武器３ | 伊普西隆（66） | `item_f_zzm02.swf` |
| #232 | ポレットの武器1 | 波蕾特（67） | `item_f_zzn00.swf` |
| #234 | ポレットの武器３ | 波蕾特（67） | `item_f_zzn02.swf` |
| #235 | ユハニの武器1 | 尤哈尼（68） | `item_f_zzo00.swf` |
| #237 | ユハニの武器3 | 尤哈尼（68） | `item_f_zzo02.swf` |
| #238 | ノエラの武器１ | 諾艾菈（69） | `item_f_zzp00.swf` |
| #240 | ノエラの武器3 | 諾艾菈（69） | `item_f_zzp02.swf` |
| #241 | ラウルの武器1 | 勞爾（70） | `item_f_zzq00.swf` |
| #243 | ラウルの武器3 | 勞爾（70） | `item_f_zzq02.swf` |
| #244 | ジェミーの武器1 | 潔米（71） | `item_f_zzr00.swf` |
| #246 | ジェミーの武器3 | 潔米（71） | `item_f_zzr02.swf` |
| #247 | セルファースの武器1 | 瑟法斯（72） | `item_f_zzs00.swf` |
| #249 | セルファースの武器3 | 瑟法斯（72） | `item_f_zzs02.swf` |
| #250 | ベロニカの武器1 | 維若妮卡（73） | `item_f_zzt00.swf` |
| #252 | ベロニカの武器3 | 維若妮卡（73） | `item_f_zzt02.swf` |
| #253 | リカルドの武器1 | 里卡多（74） | `item_f_zzu00.swf` |
| #255 | リカルドの武器3 | 里卡多（74） | `item_f_zzu02.swf` |
| #257 | マリネラの武器1 | 瑪麗妮菈（75） | `item_f_zzv00.swf` |
| #259 | マリネラの武器3 | 瑪麗妮菈（75） | `item_f_zzv02.swf` |
| #261 | モーガンの武器1 | 摩根（76） | `item_f_zzw00.swf` |
| #263 | モーガンの武器3 | 摩根（76） | `item_f_zzw02.swf` |
| #264 | ジュディスの武器1 | 茱蒂絲（77） | `item_f_zzx00.swf` |
| #266 | ジュディスの武器3 | 茱蒂絲（77） | `item_f_zzx02.swf` |
