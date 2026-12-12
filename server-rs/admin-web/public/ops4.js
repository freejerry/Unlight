// Phase 4 views: avatar asset fixes (M4) and master data (M11).
// Loaded before app.js; uses its helpers (h, api, apiPost, page, panel, dataTable, ...) when called.
"use strict";

const FIX_KINDS = { cards: ["card", "角色卡", "只能收回卡冊裡的卡；放在牌組裡的請先請玩家移回卡冊。"],
  slots: ["slot", "武器／裝備／事件卡", "只能收回卡冊裡的卡。"],
  items: ["item", "道具", "只能收回未使用的道具。"],
  parts: ["part", "外觀部件", "只能收回沒有穿戴的部件。"] };

function canFix() {
  const m = (ME.modules || []).find((x) => x.id === "M4");
  return ME.can_direct && m && m.on && m.ready;
}

function onlineNote(o) {
  return o.online
    ? h("div", { class: "error" }, "玩家目前在線上：伺服器會用記憶體裡的資料覆蓋修改，請等玩家離線再改。")
    : h("div", { class: "note" }, o.online_by === "gateway" ? "依連線閘道回報，玩家目前離線。" : "依登入旗標，玩家目前離線。");
}

// The gems panel on the avatar page.
function gemsPanel(o, focus) {
  if (!canFix()) return null;
  if (focus) setTimeout(() => { const el = document.getElementById("fix-panel"); if (el) el.scrollIntoView({ block: "start" }); }, 0);
  const a = o.avatar;
  const box = h("div");
  const gems = h("input", { type: "number", min: 0, value: a.gems, size: 10 });
  const reason = h("input", { placeholder: "原因（必填）", size: 22 });
  const confirm = h("input", { placeholder: `輸入角色名稱「${a.name}」確認`, size: 22, autocomplete: "off" });
  const p = panel("資產修正", [
    h("p", { class: "note" }, "直接修改資料庫；只在玩家離線時可以改。要補發東西請用「補償發獎」，那是遊戲自己會讀的入口。每次修改的前後值都記入稽核紀錄。"),
    onlineNote(o),
    h("form", { class: "row", onsubmit: async (e) => {
      e.preventDefault();
      try {
        await apiPost(`/avatars/${a.id}/assets`, { kind: "gems", gems: Number(gems.value), expect: a.gems, reason: reason.value.trim(), confirm: confirm.value.trim() });
        msg(box, "寶石已更新", "ok");
        setTimeout(render, 800);
      } catch (err) { msg(box, err.message); }
    } }, h("span", { class: "note" }, `寶石 ${fmtNum(a.gems)} →`), gems, reason, confirm, h("button", { type: "submit", class: "danger" }, "修改寶石")),
    box,
  ]);
  p.id = "fix-panel";
  return p;
}

// A section table with row checkboxes and a "take back" bar, for the sections M4 can fix.
function assetSection(t, current, o, art) {
  const fix = FIX_KINDS[current];
  if (!fix || !canFix() || !t.rows.length) return [dataTable(t, { section: current, art })];
  const [kind, label, rule] = fix;
  const picked = new Set();
  const count = h("b", {}, "0");
  const withBox = (r) => h("span", { class: "pick-cell" },
    h("input", { type: "checkbox", onclick: (e) => e.stopPropagation(), onchange: (e) => {
      if (e.target.checked) picked.add(r.id); else picked.delete(r.id);
      count.textContent = String(picked.size);
    } }), art ? art(r) : null);
  const box = h("div");
  const reason = h("input", { placeholder: "原因（必填）", size: 22 });
  const confirm = h("input", { placeholder: `輸入角色名稱「${o.avatar.name}」確認`, size: 22, autocomplete: "off" });
  return [
    dataTable(t, { section: current, art: withBox }),
    h("form", { class: "row fixbar", onsubmit: async (e) => {
      e.preventDefault();
      try {
        const r = await apiPost(`/avatars/${o.avatar.id}/assets`, { kind, ids: [...picked], reason: reason.value.trim(), confirm: confirm.value.trim() });
        msg(box, `已收回${r.done}`, "ok");
        setTimeout(render, 900);
      } catch (err) { msg(box, err.message); }
    } }, h("span", {}, "已選 ", count, " 筆", label), reason, confirm, h("button", { type: "submit", class: "danger" }, "收回選取的")),
    h("p", { class: "note" }, rule + "收回的每一筆完整內容都記在稽核紀錄裡。"),
    box,
  ];
}

// ---------------------------------------------------------------- M11 master data

async function viewMaster(table, q) {
  renderNav("M11");
  const list = await api("/master");
  const pick = h("select", { onchange: () => go("master/" + pick.value) },
    h("option", { value: "" }, "選擇資料表…"),
    list.tables.map((t) => h("option", { value: t.table, selected: t.table === table }, `${t.title}（${t.file}）`)));
  const head = [
    list.pending_restart ? h("div", { class: "okbox" }, `有修改等待重新啟動，預定 ${fmtTime(list.pending_restart)} 生效（可在「對戰頻道」頁改成立刻重啟）。`) : null,
  ];
  if (!table) {
    const rows = h("table", {},
      h("thead", {}, h("tr", {}, ["資料", "原版檔案", "資料表", "筆數", "快取"].map((c) => h("th", {}, c)))),
      h("tbody", {}, list.tables.map((t) => h("tr", { class: "click", onclick: () => go("master/" + t.table) },
        h("td", {}, t.title), h("td", {}, t.file), h("td", {}, h("code", {}, t.table)), h("td", { class: "num" }, fmtNum(t.rows)),
        h("td", {}, t.cached ? h("span", { class: "tag warn" }, "快取一小時") : "")))));
    page("主資料", "MASTER DATA", null, head,
      panel("主資料表", rows),
      h("p", { class: "note" }, "這 30 張表對應原版 data/csv 的檔案。伺服器啟動時把部分主資料讀進記憶體，其他也會快取一小時，所以匯入後要重新啟動才會完整生效。"));
    return;
  }
  const t = await api(`/master/${table}` + qs({ page: q.page || 1 }));
  const csv = h("a", { href: API + `/master/${table}/csv`, download: "" }, h("button", { class: "ghost", type: "button" }, "匯出 CSV"));
  page("主資料", "MASTER DATA", h("span", {}, h("a", { href: "#/master" }, "主資料"), " / ", t.title),
    head, h("div", { class: "filters" }, pick),
    panel(`${t.title}（${t.file}）`, [dataTable(t, { section: "master" }), pager(t, (p) => go("master/" + table, { page: p }))], csv),
    ME.can_direct ? importPanel(table, t) : null);
}

function importPanel(table, t) {
  const box = h("div");
  const out = h("div");
  const file = h("input", { type: "file", accept: ".csv,text/csv" });
  const tcn = h("input", { type: "checkbox", checked: true });
  const zero = h("input", { type: "checkbox", checked: true });
  const confirm = h("input", { placeholder: `輸入資料表名稱「${table}」確認`, size: 28, autocomplete: "off" });
  const later = h("input", { type: "checkbox" });
  let text = null;
  async function read() {
    const f = file.files[0];
    if (!f) return null;
    const buf = await f.arrayBuffer();
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch (_) {
      return new TextDecoder("shift_jis").decode(buf); // the original files are Shift_JIS
    }
  }
  const doImport = h("button", { type: "button", class: "danger", disabled: true, onclick: async () => {
    doImport.disabled = true;
    msg(box, "匯入中…", "ok");
    try {
      const r = await apiPost(`/master/${table}/import`, { csv: text, use_tcn: tcn.checked, empty_zero: zero.checked, confirm: confirm.value.trim(), restart: later.checked ? "none" : "scheduled" });
      msg(box, `匯入完成：${fmtNum(r.rows_before)} 筆 → ${fmtNum(r.rows_after)} 筆。` + (r.restart_at ? `${fmtTime(r.restart_at)} 重新啟動後生效。` : "需要重新啟動才會完整生效。"), "ok");
      out.replaceChildren(h("pre", { class: "out" }, r.output || ""));
    } catch (err) { msg(box, err.message); doImport.disabled = false; }
  } }, "匯入並取代整張表");
  const previewBtn = h("button", { type: "button", onclick: async () => {
    msg(box, "");
    out.replaceChildren();
    doImport.disabled = true;
    try {
      text = await read();
      if (!text) { msg(box, "請先選擇 CSV 檔"); return; }
      const p = await apiPost(`/master/${table}/preview`, { csv: text, use_tcn: tcn.checked, empty_zero: zero.checked });
      const d = p.diff;
      out.replaceChildren(...[
        h("dl", { class: "kv" },
          h("dt", {}, "筆數"), h("dd", {}, `目前 ${fmtNum(p.rows_now)} 筆 → 匯入後 ${fmtNum(p.records)} 筆`),
          h("dt", {}, "匯入的欄位"), h("dd", { class: "wrap" }, p.used.join("、")),
          h("dt", {}, "略過的欄位"), h("dd", { class: "wrap" }, p.dropped.length ? p.dropped.join("、") : "—"),
          h("dt", {}, "繁中取代"), h("dd", {}, tcn.checked ? `${fmtNum(p.tcn_replaced)} 個值改用 _tcn 欄位` : "未使用"),
          h("dt", {}, "空白填 0"), h("dd", {}, zero.checked ? `${fmtNum(p.zeroed)} 格` : "未使用"),
          h("dt", {}, "和目前資料比"), h("dd", {}, d.by_id
            ? (d.changed || d.added || d.removed ? `${fmtNum(d.changed)} 筆有變、新增 ${fmtNum(d.added)} 筆、刪除 ${fmtNum(d.removed)} 筆` : "內容完全相同")
            : "檔案沒有 id 欄位，無法逐筆比對")),
        d.by_id && d.columns.length ? h("table", {},
          h("thead", {}, h("tr", {}, ["欄位", "改變筆數", "例子（id：目前 → 匯入後）"].map((c) => h("th", {}, c)))),
          h("tbody", {}, d.columns.map((c) => h("tr", {}, h("td", {}, c.column), h("td", { class: "num" }, fmtNum(c.rows)),
            h("td", { class: "wrap" }, c.examples.map((e) => h("div", {}, `#${e.id}：${e.before === "" ? "（空白）" : e.before} → ${e.after === "" ? "（空白）" : e.after}`))))))) : null,
        p.warnings.length ? h("ul", { class: "note" }, p.warnings.map((w) => h("li", {}, w))) : null,
        h("div", { class: "scroll-x" }, h("table", {}, h("thead", {}, h("tr", {}, p.header.map((c) => h("th", {}, c)))),
          h("tbody", {}, p.sample.map((r) => h("tr", {}, r.map((c) => h("td", { class: c.length > 40 ? "wrap" : null }, c))))))),
      ].filter(Boolean));
      doImport.disabled = false;
    } catch (err) { msg(box, err.message); }
  } }, "預覽");
  return panel("以 CSV 更新", [
    h("p", { class: "note" }, "照原版 import_csv_data 的流程：整張表刪掉重建，再匯入這份 CSV（created_at、updated_at 由匯入時填上）。可以先「匯出 CSV」改好再上傳。原版檔案是 Shift_JIS，會自動辨識；繁中翻譯在原版的 data/csv/tcn，沒有的再用 data/csv/ja。預覽會逐筆列出和目前資料不同的地方。"),
    h("div", { class: "row" }, file, h("label", { class: "chk" }, tcn, "使用繁體中文欄位（name_tcn 等有值時填入 name 等欄位；目前遊戲資料是繁中）"),
      h("label", { class: "chk" }, zero, "數字欄位空白時填 0（目前資料是這樣存的）")),
    h("div", { class: "row" }, previewBtn),
    out,
    h("div", { class: "row" }, confirm, h("label", { class: "chk" }, later, "先不要排重新啟動"), doImport),
    box,
  ]);
}

// M4's own entry: find the player, then open the avatar page at its fix panels.
async function viewAssets(q) {
  renderNav("M4");
  const params = { q: q.q || "", page: q.page || 1 };
  const t = params.q ? await api("/players" + qs(params)) : null;
  const input = h("input", { value: params.q, placeholder: "帳號名稱、角色名稱或 ID", size: 28 });
  const box = h("div");
  const form = h("form", { class: "filters", onsubmit: (e) => { e.preventDefault(); go("assets", { q: input.value.trim() }); } },
    input, h("button", { type: "submit" }, "搜尋"));
  const open = async (r) => {
    try {
      const d = await api("/players/" + r.id);
      const rows = (d.avatars && d.avatars.rows) || [];
      if (!rows.length) { msg(box, "這個帳號還沒有角色"); return; }
      const first = rows[0];
      const aid = Array.isArray(first) ? first[(d.avatars.columns || []).indexOf("id")] : first.id;
      go(`avatar/${aid}/items`, { from: "assets" });
    } catch (err) { msg(box, err.message); }
  };
  page("資產修正", "ASSETS", null,
    panel("找要修正的角色", [form, box,
      t ? dataTable(t, { section: "players", onRow: open }) : null,
      t ? pager(t, (p) => go("assets", { ...params, page: p })) : h("div", { class: "empty" }, "輸入帳號名稱、角色名稱或 ID 搜尋，點選後會開啟該角色的資產修正（寶石、角色卡、武器／裝備／事件卡、道具、部件）。")]),
    h("p", { class: "note" }, "修正只能在玩家離線時進行，每次修改的前後值都會記入稽核紀錄。要補發東西請用「補償發獎」。"));
}
