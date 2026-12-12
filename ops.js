// Phase 2 views: compensation (M5), notices (M6), serials (M7), news (M8), operator scripts (M10).
// Loaded before app.js; uses its helpers (h, api, apiPost, page, panel, dataTable, ...) when called.
"use strict";

let KINDS = null;
async function kinds() {
  KINDS = KINDS || (await api("/catalog/kinds")).kinds;
  return KINDS;
}

function todayLocal() {
  const off = (ME ? ME.tz_offset_hours : 8) * 3600e3;
  return new Date(Date.now() + off).toISOString().slice(0, 10);
}

function tabs(list, current) {
  return h("div", { class: "tabs" }, list.map(([id, title, href]) => h("a", { class: id === current ? "on" : null, href }, title)));
}

function msg(box, text, kind) {
  box.replaceChildren(text ? h("div", { class: kind === "ok" ? "okbox" : "error" }, text) : "");
}

// One reward: kind, a searchable id, a count. `serialOnly` keeps the kinds a serial can give.
function rewardPicker(all, serialOnly, onChange) {
  const list = all.filter((k) => !serialOnly || k.serial);
  const kind = h("select", {}, list.map((k) => h("option", { value: k.id }, k.name)));
  const search = h("input", { placeholder: "搜尋名稱或 ID", size: 16 });
  const pick = h("select", { class: "pick" });
  const num = h("input", { type: "number", min: 1, value: 1, size: 6, class: "n" });
  const info = h("span", { class: "note" });
  let timer = null;
  const k = () => list.find((x) => x.id === kind.value);
  async function load() {
    const kk = k();
    num.max = kk.max_num;
    info.textContent = `上限 ${fmtNum(kk.max_num)}`;
    search.hidden = pick.hidden = !kk.has_id;
    if (!kk.has_id) { pick.replaceChildren(); onChange && onChange(); return; }
    const r = await api("/catalog/search" + qs({ kind: kk.id, q: search.value.trim() }));
    pick.replaceChildren(...r.rows.map((x) => h("option", { value: x.id }, `#${x.id} ${x.name}`)));
    if (!r.rows.length) pick.append(h("option", { value: "" }, "（找不到）"));
    onChange && onChange();
  }
  kind.addEventListener("change", () => { search.value = ""; load(); });
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  load();
  return {
    el: h("span", { class: "picker" }, kind, search, pick, h("span", {}, "×"), num, info),
    value: () => ({ kind: kind.value, id: Number(pick.value || 0), num: Number(num.value || 0) }),
    label: () => (k().has_id ? (pick.selectedOptions[0] || {}).textContent || "" : k().name) + ` ×${num.value}`,
  };
}

// ---------------------------------------------------------------- M5 compensation

async function viewCompensation(sub, q) {
  renderNav("M5");
  sub = sub || "send";
  const nav = tabs([["send", "發放補償", "#/compensation"], ["pending", "待領取", "#/compensation/pending"], ["grants", "發放紀錄", "#/compensation/grants"]], sub);
  const note = h("p", { class: "note" },
    "補償寫進原版的補償欄位（avatar_apologies），玩家下次登入時由遊戲照原版流程發放，並跳出「補償」通知。同一天的補償會合併成一筆，因為原版同日期只會發最後一筆。");
  if (sub === "pending") {
    const params = { avatar: q.avatar || "", page: q.page || 1 };
    const t = await api("/compensation/pending" + qs(params));
    const av = h("input", { value: params.avatar, placeholder: "角色 ID", size: 10, inputmode: "numeric" });
    const form = h("form", { class: "filters", onsubmit: (e) => { e.preventDefault(); go("compensation/pending", { avatar: av.value.trim() }); } },
      av, h("button", { type: "submit" }, "查詢"));
    const rows = t.rows.length ? h("table", {}, h("thead", {}, h("tr", {}, ["角色", "內容", "更新時間"].map((c) => h("th", {}, c)))),
      h("tbody", {}, t.rows.map((r) => h("tr", {},
        h("td", {}, h("a", { href: `#/avatar/${r.avatar_id}/decks` }, `${r.name || ""} #${r.avatar_id}`)),
        h("td", { class: "wrap" }, r.entries.map((e) => h("div", {}, h("span", { class: "tag teal" }, e.date), e.items.join("、")))),
        h("td", {}, fmtTime(r.updated_at)))))) : h("div", { class: "empty" }, "沒有待領取的補償");
    page("補償發獎", "COMPENSATION", null, nav, panel("尚未領取的補償", [form, rows, pager(t, (p) => go("compensation/pending", { ...params, page: p }))]), note);
    return;
  }
  if (sub === "grants") {
    const t = await api("/compensation" + qs({ page: q.page || 1 }));
    const box = h("div");
    const table = dataTable(t, { hide: ["revoked"] });
    if (t.rows.length && ME.can_entry) {
      const idx = Object.fromEntries(t.columns.map((c, i) => [c, i]));
      table.querySelector("thead tr").append(h("th", {}, ""));
      table.querySelectorAll("tbody tr").forEach((tr, i) => {
        const r = t.rows[i];
        const done = r[idx.revoked_at];
        tr.append(h("td", {}, done ? h("span", { class: "tag" }, `已撤回 ${r[idx.revoked]} 人`)
          : h("button", { class: "ghost", onclick: async (e) => {
            e.target.disabled = true;
            try {
              const x = await apiPost(`/compensation/${r[idx.id]}/revoke`);
              msg(box, `已從 ${x.revoked} 個尚未登入的角色收回；已經領取的不受影響。`, "ok");
              setTimeout(render, 1200);
            } catch (err) { msg(box, err.message); e.target.disabled = false; }
          } }, "撤回未領取")));
      });
    }
    page("補償發獎", "COMPENSATION", null, nav, box, panel("發放紀錄", [table, pager(t, (p) => go("compensation/grants", { page: p }))]),
      h("p", { class: "note" }, "撤回只會收回還沒登入領取的部分；已經發到玩家手上的不會被收回。"));
    return;
  }
  // send
  const all = await kinds();
  const date = h("input", { type: "date", value: todayLocal() });
  const scopeList = h("input", { type: "radio", name: "scope", value: "list", checked: true });
  const scopeAll = h("input", { type: "radio", name: "scope", value: "all" });
  const targets = h("textarea", { rows: 3, cols: 50, placeholder: "角色 ID 或角色名稱，用逗號、空白或換行分隔" }, q.targets || "");
  const reason = h("input", { size: 50, placeholder: "例如：12/12 維護延長補償（只留在紀錄，玩家看不到）" });
  const itemsBox = h("div", { class: "items" });
  const pickers = [];
  const addItem = () => {
    const p = rewardPicker(all, false);
    pickers.push(p);
    const row = h("div", { class: "item-row" }, p.el, h("button", { class: "ghost", type: "button", onclick: () => {
      pickers.splice(pickers.indexOf(p), 1); row.remove();
    } }, "移除"));
    itemsBox.append(row);
  };
  addItem();
  const box = h("div");
  const result = h("div");
  const body = () => ({
    date: date.value, items: pickers.map((p) => p.value()), scope: scopeAll.checked ? "all" : "list",
    targets: targets.value, reason: reason.value,
  });
  scopeAll.addEventListener("change", () => { targets.disabled = true; result.replaceChildren(); });
  scopeList.addEventListener("change", () => { targets.disabled = false; result.replaceChildren(); });
  const previewBtn = h("button", { type: "button", onclick: async () => {
    msg(box, "");
    result.replaceChildren();
    try {
      const pv = await apiPost("/compensation/preview", body());
      const confirmBtn = h("button", { type: "button", disabled: !ME.can_entry || !pv.count, onclick: async () => {
        confirmBtn.disabled = true;
        try {
          const r = await apiPost("/compensation", { ...body(), confirm_count: pv.count });
          msg(box, `已寫入 ${r.applied} 個角色的補償（發放紀錄 #${r.id}）。玩家下次登入時就會收到。`
            + (r.failed.length ? ` 有 ${r.failed.length} 個寫入失敗：${r.failed.join(", ")}` : ""), r.failed.length ? "" : "ok");
          result.replaceChildren();
        } catch (e) { msg(box, e.message); confirmBtn.disabled = false; }
      } }, `確認發給 ${fmtNum(pv.count)} 個角色`);
      result.replaceChildren(panel("預覽", [
        h("dl", { class: "kv" },
          h("dt", {}, "通知日期"), h("dd", {}, pv.date.replaceAll("-", "/")),
          h("dt", {}, "內容"), h("dd", {}, pv.labels.join("、")),
          h("dt", {}, "對象"), h("dd", {}, `${fmtNum(pv.count)} 個角色`,
            pv.sample.length ? h("span", { class: "note" }, "（" + pv.sample.map((s) => `${s.name} #${s.id}`).join("、") + (pv.count > pv.sample.length ? "…" : "") + "）") : null),
          pv.missing.length ? [h("dt", {}, "找不到"), h("dd", {}, h("span", { class: "tag warn" }, pv.missing.join("、")), h("span", { class: "note" }, "（不存在或是 CPU，會略過）"))] : null,
          pv.same_date ? [h("dt", {}, "同日合併"), h("dd", {}, `${pv.same_date} 個角色已有同一天的補償，這次的獎勵會併入同一筆`)] : null,
          h("dt", {}, "寫入格式"), h("dd", {}, h("code", {}, pv.entry))),
        h("div", { class: "actions" }, confirmBtn)]));
    } catch (e) { msg(box, e.message); }
  } }, "預覽");
  page("補償發獎", "COMPENSATION", null, nav, box,
    panel("發放補償", h("div", { class: "form" },
      h("label", {}, h("span", {}, "通知日期"), date),
      h("div", { class: "field" }, h("span", {}, "對象"), h("span", { class: "radios" },
        h("label", { class: "chk" }, scopeList, "指定角色"), h("label", { class: "chk" }, scopeAll, "全部玩家（不含 CPU）"))),
      h("label", {}, h("span", {}, "角色"), targets),
      h("div", { class: "field" }, h("span", {}, "獎勵"), h("div", {}, itemsBox, h("button", { class: "ghost", type: "button", onclick: addItem }, "再加一樣"))),
      h("label", {}, h("span", {}, "原因"), reason),
      h("div", { class: "actions" }, previewBtn))),
    result, note);
}

// ---------------------------------------------------------------- M6 notices

let NOTICE_TYPES = null;

async function viewNotices(q) {
  renderNav("M6");
  NOTICE_TYPES = NOTICE_TYPES || (await api("/notices/types")).types;
  const params = { type: q.type || "", avatar: q.avatar || "", page: q.page || 1 };
  const t = await api("/notices" + qs(params));
  const type = h("select", {}, h("option", { value: "" }, "全部類型"),
    NOTICE_TYPES.map((x) => h("option", { value: x.id, selected: String(x.id) === params.type }, `${x.id} ${x.name}`)));
  const av = h("input", { value: params.avatar, placeholder: "角色 ID", size: 10, inputmode: "numeric" });
  const form = h("form", { class: "filters", onsubmit: (e) => { e.preventDefault(); go("notices", { type: type.value, avatar: av.value.trim() }); } },
    type, av, h("button", { type: "submit" }, "查詢"));
  const rows = t.rows.length ? h("table", {}, h("thead", {}, h("tr", {}, ["帳號", "角色", "未讀通知", "更新時間"].map((c) => h("th", {}, c)))),
    h("tbody", {}, t.rows.map((r) => h("tr", {},
      h("td", {}, r.player_id ? h("a", { href: `#/player/${r.player_id}` }, `${r.player_name || ""} #${r.player_id}`) : "—"),
      h("td", {}, h("a", { href: `#/avatar/${r.avatar_id}/decks` }, `${r.name || ""} #${r.avatar_id}`)),
      h("td", { class: "wrap" }, r.notices.map((n) => h("div", { title: `${n.type}:${n.text}` }, h("span", { class: "tag teal" }, n.type_name), n.summary || n.text))),
      h("td", {}, fmtTime(r.updated_at)))))) : h("div", { class: "empty" }, "沒有符合的未讀通知");
  page("遊戲內通知", "NOTICES", null,
    panel("玩家尚未讀取的通知", [form, rows, pager(t, (p) => go("notices", { ...params, page: p }))]),
    h("p", { class: "note" },
      "這裡只能查看。原版客戶端的每一種通知都對應遊戲自己產生的事件或獎勵，沒有可以自由寫文字的類型（類型 9「廣告」在客戶端沒有實作），"
      + "所以後台不另外寄通知：要附道具的訊息請用「補償發獎」，全體公告請用「公告編輯」。"));
}

// ---------------------------------------------------------------- M7 serials

const SERIAL_STATE = { 0: ["未使用", "ok"], 1: ["已使用", ""], 2: ["已作廢", "bad"] };

async function viewSerials(sub, q) {
  renderNav("M7");
  sub = sub || "list";
  const nav = tabs([["list", "序號列表", "#/serials"], ["new", "產生序號", "#/serials/new"], ["batches", "批次", "#/serials/batches"]], sub);
  const box = h("div");
  const note = h("p", { class: "note" },
    "玩家在遊戲大廳的序號輸入畫面兌換（原版流程）。客戶端只接受英數字與「-」、最多 20 字，大小寫要一致；密碼只能是數字。作廢後玩家輸入會得到和已使用相同的錯誤。");
  if (sub === "new") {
    const all = await kinds();
    const picker = rewardPicker(all, true);
    const count = h("input", { type: "number", min: 1, max: 1000, value: 10, size: 6 });
    const pass = h("input", { size: 14, placeholder: "留空＝不需要密碼", inputmode: "numeric" });
    const prefix = h("input", { size: 6, placeholder: "例如 XMAS", maxlength: 4 });
    const noteIn = h("input", { size: 40, placeholder: "用途（只留在紀錄）" });
    const out = h("div");
    const btn = h("button", { type: "button", disabled: !ME.can_entry, onclick: async () => {
      msg(box, ""); btn.disabled = true;
      try {
        const v = picker.value();
        const r = await apiPost("/serials/generate", { kind: v.kind, item_id: v.id, num: v.num, count: Number(count.value), pass: pass.value, prefix: prefix.value, note: noteIn.value });
        msg(box, `已產生 ${r.serials.length} 組序號（批次 #${r.batch}，${r.label}）。`, "ok");
        out.replaceChildren(panel(`批次 #${r.batch}`, [
          h("textarea", { rows: Math.min(12, r.serials.length + 1), cols: 30, readonly: true }, r.serials.join("\n")),
          h("div", { class: "actions" }, h("a", { href: API + `/serials/batches/${r.batch}/csv`, download: "" }, h("button", { class: "ghost", type: "button" }, "下載 CSV")))]));
      } catch (e) { msg(box, e.message); }
      btn.disabled = false;
    } }, "產生");
    page("序號管理", "SERIALS", null, nav, box,
      panel("產生序號", h("div", { class: "form" },
        h("div", { class: "field" }, h("span", {}, "獎勵"), picker.el),
        h("label", {}, h("span", {}, "組數"), count),
        h("label", {}, h("span", {}, "前綴"), prefix),
        h("label", {}, h("span", {}, "密碼"), pass),
        h("label", {}, h("span", {}, "用途"), noteIn),
        h("div", { class: "actions" }, btn))), out, note);
    return;
  }
  if (sub === "batches") {
    const t = await api("/serials/batches" + qs({ page: q.page || 1 }));
    const rows = t.rows.length ? h("table", {}, h("thead", {}, h("tr", {}, ["批次", "時間", "用途", "獎勵", "組數", "已使用", "已作廢", ""].map((c) => h("th", {}, c)))),
      h("tbody", {}, t.rows.map((r, i) => {
        const x = t.extra[i];
        return h("tr", {}, h("td", {}, `#${r[0]}`), h("td", {}, fmtTime(r[1])), h("td", { class: "wrap" }, r[3]), h("td", {}, x.label),
          h("td", { class: "num" }, r[7]), h("td", { class: "num" }, x.used), h("td", { class: "num" }, x.void),
          h("td", {}, h("a", { href: API + `/serials/batches/${r[0]}/csv`, download: "" }, h("button", { class: "ghost", type: "button" }, "CSV")), " ",
            ME.can_entry && r[7] > x.used + x.void ? h("button", { class: "ghost", type: "button", onclick: async (e) => {
              e.target.disabled = true;
              try { const y = await apiPost(`/serials/batches/${r[0]}/void`); msg(box, `已作廢 ${y.voided} 組未使用的序號。`, "ok"); setTimeout(render, 1000); }
              catch (err) { msg(box, err.message); e.target.disabled = false; }
            } }, "作廢未使用") : null));
      }))) : h("div", { class: "empty" }, "還沒有用後台產生過序號");
    page("序號管理", "SERIALS", null, nav, box, panel("批次", [rows, pager(t, (p) => go("serials/batches", { page: p }))]), note);
    return;
  }
  const params = { q: q.q || "", state: q.state ?? "", page: q.page || 1 };
  const t = await api("/serials" + qs(params));
  const input = h("input", { value: params.q, placeholder: "序號", size: 22 });
  const state = h("select", {}, h("option", { value: "" }, "全部狀態"),
    Object.entries(SERIAL_STATE).map(([v, [l]]) => h("option", { value: v, selected: v === String(params.state) }, l)));
  const form = h("form", { class: "filters", onsubmit: (e) => { e.preventDefault(); go("serials", { q: input.value.trim(), state: state.value }); } },
    input, state, h("button", { type: "submit" }, "查詢"));
  const idx = Object.fromEntries(t.columns.map((c, i) => [c, i]));
  const rows = t.rows.length ? h("table", {}, h("thead", {}, h("tr", {}, ["ID", "序號", "密碼", "獎勵", "狀態", "建立", "更新", ""].map((c) => h("th", {}, c)))),
    h("tbody", {}, t.rows.map((r, i) => {
      const [label, cls] = SERIAL_STATE[r[idx.state]] || [String(r[idx.state]), ""];
      const act = (path, text) => h("button", { class: "ghost", type: "button", onclick: async (e) => {
        e.target.disabled = true;
        try { await apiPost(path); render(); } catch (err) { msg(box, err.message); e.target.disabled = false; }
      } }, text);
      return h("tr", {}, h("td", {}, r[idx.id]), h("td", {}, h("code", {}, r[idx.serial])), h("td", {}, r[idx.pass] === "pass" ? "—" : r[idx.pass]),
        h("td", {}, t.labels[i]), h("td", {}, h("span", { class: "tag " + cls }, label)),
        h("td", {}, fmtTime(r[idx.created_at])), h("td", {}, fmtTime(r[idx.updated_at])),
        h("td", {}, !ME.can_entry ? null : r[idx.state] === 0 ? act(`/serials/${r[idx.id]}/void`, "作廢") : r[idx.state] === 2 ? act(`/serials/${r[idx.id]}/restore`, "恢復") : null));
    }))) : h("div", { class: "empty" }, "沒有序號");
  page("序號管理", "SERIALS", null, nav, box, panel("序號列表", [form, rows, pager(t, (p) => go("serials", { ...params, page: p }))]), note);
}

// ---------------------------------------------------------------- M8 news

// Flash HTML text shown with only the tags the client's TextArea understands; everything else
// becomes plain text, so nothing in the news can run in the console.
function flashHtml(src) {
  const doc = new DOMParser().parseFromString(`<body>${src}</body>`, "text/html");
  const walk = (node) => {
    const out = [];
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { out.push(n.textContent); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = n.tagName.toLowerCase();
      const kids = walk(n);
      if (tag === "br") out.push(h("br"));
      else if (tag === "p") out.push(h("p", { style: { "text-align": ["left", "center", "right"].includes(n.getAttribute("align")) ? n.getAttribute("align") : "left" } }, kids));
      else if (["b", "i", "u", "li"].includes(tag)) out.push(h(tag, {}, kids));
      else if (tag === "font") {
        const c = n.getAttribute("color");
        out.push(h("span", { style: /^#[0-9a-fA-F]{3,6}$/.test(c || "") ? { color: c } : {} }, kids));
      } else if (tag === "a") {
        const href = n.getAttribute("href") || "";
        out.push(/^https?:\/\//.test(href) ? h("a", { href, target: "_blank", rel: "noopener" }, kids) : h("span", {}, kids));
      } else out.push(h("span", {}, kids));
    }
    return out;
  };
  return h("div", { class: "news-preview" }, walk(doc.body));
}

// The game site's own static news.xml (bundled by build.py), read into the editor's fields.
// The editor's DOM back to the Flash HTML subset the client's TextArea reads: <p align>, <b>,
// <i>, <u>, <font color>, <li>, <br>, <a href>. Anything else keeps only its text.
function escText(t) { return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function hexColor(c) {
  if (!c) return null;
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(c)) return ("#" + c.slice(1).split("").map((x) => x + x).join("")).toUpperCase();
  const m = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? "#" + m.slice(1, 4).map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase() : null;
}
function inlineHtml(node) {
  let out = "";
  for (const n of node.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) { out += escText(n.textContent.replace(/\s+/g, " ")); continue; }
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = n.tagName.toLowerCase();
    if (tag === "br") { out += "<br>"; continue; }
    let inner = inlineHtml(n);
    if (!inner) continue;
    const st = n.style || {};
    const color = hexColor(n.getAttribute("color")) || hexColor(st.color);
    if (color) inner = `<font color="${color}">${inner}</font>`;
    if (tag === "b" || tag === "strong" || st.fontWeight === "bold" || Number(st.fontWeight) >= 600) inner = `<b>${inner}</b>`;
    if (tag === "i" || tag === "em") inner = `<i>${inner}</i>`;
    if (tag === "u") inner = `<u>${inner}</u>`;
    if (tag === "a" && /^https?:\/\//.test(n.getAttribute("href") || "")) inner = `<a href="${escText(n.getAttribute("href"))}">${inner}</a>`;
    out += inner;
  }
  return out;
}
const BLOCKS = ["p", "div", "li", "ul", "ol", "h1", "h2", "h3", "h4", "blockquote"];
function editorToFlash(root) {
  const out = [];
  let run = document.createElement("div");
  const flush = () => {
    const x = inlineHtml(run).trim();
    if (/^(<br>)+$/.test(x)) out.push(x); else if (x) out.push(`<p>${x}</p>`);
    run = document.createElement("div");
  };
  const block = (n) => {
    const tag = n.tagName.toLowerCase();
    if (tag === "ul" || tag === "ol") { for (const c of n.children) block(c); return; }
    if (tag === "li") { const x = inlineHtml(n).trim(); if (x) out.push(`<li>${x}</li>`); return; }
    if ([...n.children].some((c) => BLOCKS.includes(c.tagName.toLowerCase()))) { walk(n); return; }
    const x = inlineHtml(n).trim();
    const align = (n.getAttribute("align") || n.style.textAlign || "").toLowerCase();
    const a = ["center", "right"].includes(align) ? ` align="${align}"` : "";
    out.push(x ? `<p${a}>${x}</p>` : "<br>");
  };
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === Node.ELEMENT_NODE && BLOCKS.includes(n.tagName.toLowerCase())) { flush(); block(n); }
      else if (n.nodeType === Node.ELEMENT_NODE && n.querySelector(BLOCKS.join(","))) walk(n); // e.g. <textformat>
      else run.appendChild(n.cloneNode(true));
    }
  };
  walk(root);
  flush();
  return "<textformat>\n" + out.join("\n") + "\n</textformat>";
}

// What-you-see editor for the news, with the raw Flash HTML kept as an advanced view.
function newsEditor(initial, onChange) {
  let source = initial || "";
  const area = h("div", { class: "news-preview news-edit", contenteditable: "true", spellcheck: false });
  const raw = h("textarea", { rows: 16, spellcheck: false, style: { display: "none" } });
  // without the <textformat> wrapper, so paragraphs are the editor's own blocks
  const load = () => {
    let nodes = [...flashHtml(source).childNodes];
    while (nodes.length === 1 && nodes[0].nodeType === Node.ELEMENT_NODE && nodes[0].tagName === "SPAN" && nodes[0].querySelector("p,li")) nodes = [...nodes[0].childNodes];
    area.replaceChildren(...nodes.filter((n) => n.nodeType !== Node.TEXT_NODE || n.textContent.trim()));
  };
  load();
  const sync = () => { source = editorToFlash(area); onChange(source); };
  area.addEventListener("input", sync);
  area.addEventListener("paste", (e) => {
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain"));
  });
  raw.addEventListener("input", () => { source = raw.value; onChange(source); });
  const cmd = (name, value) => (e) => {
    e.preventDefault();
    area.focus();
    document.execCommand("styleWithCSS", false, false);
    document.execCommand(name, false, value);
    sync();
  };
  const btn = (label, title, on) => h("button", { type: "button", class: "ghost tool", title, onmousedown: on }, label);
  const color = h("input", { type: "color", value: "#ff0000", title: "文字顏色" });
  let rawOn = false;
  const toggle = h("button", { type: "button", class: "ghost tool", onclick: () => {
    rawOn = !rawOn;
    if (rawOn) { raw.value = source; raw.style.display = ""; area.style.display = "none"; tools.style.visibility = "hidden"; toggle.textContent = "回到排版編輯"; }
    else { load(); sync(); raw.style.display = "none"; area.style.display = ""; tools.style.visibility = ""; toggle.textContent = "原始碼（進階）"; }
  } }, "原始碼（進階）");
  const tools = h("span", { class: "tools" },
    btn(h("b", {}, "B"), "粗體", cmd("bold")),
    btn("靠左", "靠左對齊", cmd("justifyLeft")),
    btn("置中", "置中", cmd("justifyCenter")),
    btn("• 條列", "條列項目", cmd("insertUnorderedList")),
    btn("A", "套用右邊的顏色", (e) => cmd("foreColor", color.value)(e)), color,
    btn("紅", "紅字（原版公告的標題色）", cmd("foreColor", "#FF0000")),
    btn("清除格式", "移除選取文字的粗體與顏色", cmd("removeFormat")));
  return { el: h("div", { class: "news-editor" }, h("div", { class: "toolbar" }, tools, toggle), area, raw), value: () => source };
}

async function staticNews() {
  try {
    const r = await fetch("game/news.xml", { cache: "no-store" });
    if (!r.ok) return null;
    const x = new DOMParser().parseFromString(await r.text(), "text/xml");
    if (x.querySelector("parsererror")) return null;
    const get = (tag) => ((x.getElementsByTagName(tag)[0] || {}).textContent || "").trim();
    return { announce: get("annouce"), a_date: get("a_date"), mainte_date: get("mainte_date"), news: get("news") };
  } catch (_) { return null; }
}

async function viewNews(q) {
  renderNav("M8");
  const d = await api("/news");
  const fromStatic = !d.current && !q.from;
  let f = (d.current && d.current.fields) || (await staticNews()) || { announce: "", a_date: "", mainte_date: "", news: "" };
  if (q.from) f = (await api("/news/" + q.from)).fields || f;
  const announce = h("input", { size: 60, value: f.announce, placeholder: "例如：維護將於 __TIME__ 開始，伺服器會重新啟動" });
  const aDate = h("input", { size: 22, value: f.a_date, placeholder: "YYYY/MM/DD HH:MM:SS" });
  const mainte = h("input", { size: 10, value: f.mainte_date, placeholder: "3:21:00" });
  const preview = h("div");
  const editor = newsEditor(f.news, (v) => preview.replaceChildren(flashHtml(v)));
  const noteIn = h("input", { size: 40, placeholder: "這次修改的說明（只留在紀錄）" });
  preview.replaceChildren(flashHtml(editor.value()));
  const box = h("div");
  const save = (publish) => async (e) => {
    e.target.disabled = true;
    try {
      const r = await apiPost("/news", { announce: announce.value, a_date: aDate.value, mainte_date: mainte.value, news: editor.value(), note: noteIn.value, publish });
      msg(box, publish ? `已發布版本 #${r.id}。遊戲網站最慢約 1 分鐘後讀到新公告。` : `已存成草稿 #${r.id}（尚未發布）。`, "ok");
      setTimeout(() => go("news"), 1200);
    } catch (err) { msg(box, err.message); }
    e.target.disabled = false;
  };
  const hist = d.history.length ? h("table", {}, h("thead", {}, h("tr", {}, ["版本", "時間", "操作者", "說明", "狀態", ""].map((c) => h("th", {}, c)))),
    h("tbody", {}, d.history.map((r) => h("tr", {}, h("td", {}, `#${r.id}`), h("td", {}, fmtTime(r.at)), h("td", {}, r.email), h("td", { class: "wrap" }, r.note),
      h("td", {}, r.published ? h("span", { class: "tag ok" }, "已發布") : h("span", { class: "tag" }, "草稿")),
      h("td", {}, h("a", { href: "#/news" + qs({ from: r.id }) }, "載入"), " ",
        ME.can_entry ? h("button", { class: "ghost", type: "button", onclick: async (e) => {
          e.target.disabled = true;
          try { const x = await apiPost(`/news/${r.id}/publish`); msg(box, `已重新發布為版本 #${x.id}。`, "ok"); setTimeout(render, 1000); }
          catch (err) { msg(box, err.message); e.target.disabled = false; }
        } }, "重新發布") : null))))) : h("div", { class: "empty" }, "資料庫裡還沒有公告紀錄；遊戲網站目前顯示原本附帶的公告，內容已載入左邊的編輯欄。");
  page("公告編輯", "NEWS", null, box,
    fromStatic ? h("div", { class: "okbox" }, "目前顯示的是遊戲原本附帶的公告內容（資料庫還沒有紀錄）。修改後按「發布」就會存進資料庫，遊戲改用資料庫裡最新發布的版本。") : null,
    h("div", { class: "grid two" },
      panel(fromStatic ? "編輯公告（目前內容：遊戲原本附帶的公告）" : "編輯公告", h("div", { class: "form" },
        h("div", { class: "label-block" }, h("span", { class: "note" }, "最新消息（框內就是遊戲裡的樣子，放大 1.5 倍）"), editor.el),
        h("label", {}, h("span", {}, "維護跑馬燈"), announce),
        h("label", {}, h("span", {}, "跑馬燈時間"), aDate),
        h("label", {}, h("span", {}, "定期維護"), mainte),
        h("label", {}, h("span", {}, "說明"), noteIn),
        h("div", { class: "actions" },
          h("button", { class: "ghost", type: "button", disabled: !ME.can_entry, onclick: save(false) }, "存成草稿"),
          h("button", { type: "button", disabled: !ME.can_entry, onclick: save(true) }, "發布")))),
      panel("預覽（標題畫面與大廳「最新消息」）", preview)),
    panel("版本紀錄", hist),
    h("p", { class: "note" },
      "公告存在資料庫：「存成草稿」只留紀錄，「發布」後遊戲網站最慢約 1 分鐘改用新內容。"
      + "最新消息支援原版的 Flash 文字標籤：<p align=\"center\">、<b>、<font color=\"#FF0000\">、<li>、<br>。"
      + "跑馬燈中的 __TIME__ 會換成跑馬燈時間；定期維護格式是「星期:時:分」，星期 0＝日、3＝三。"
      + "公告內容一改，玩家大廳會再跳一次「更新消息」通知（原版行為）。"));
}

// ---------------------------------------------------------------- M10 scripts

function scriptForm(s) {
  const num = (ph) => h("input", { type: "number", min: 0, size: 6, placeholder: ph });
  const chk = (label) => { const c = h("input", { type: "checkbox" }); return [c, h("label", { class: "chk" }, c, label)]; };
  if (s.id === "extend-limit") {
    const a = num("0"), b = num("0"), c = num("0");
    return { el: h("div", { class: "form" }, h("label", {}, h("span", {}, "特賣期限 +小時"), a), h("label", {}, h("span", {}, "限時部件 +小時"), b), h("label", {}, h("span", {}, "渦的期限 +小時"), c)),
      value: () => ({ sale_hours: Number(a.value || 0), part_hours: Number(b.value || 0), profound_hours: Number(c.value || 0) }) };
  }
  if (s.id === "bp-ranking-reward") {
    const [gw, gwl] = chk("發武器給前 N 名");
    const top = num("名次"), wid = num("武器卡 ID");
    const [ge, gel] = chk("發追加獎勵");
    const ranks = h("input", { size: 16, placeholder: "10,20" });
    const rewards = h("input", { size: 40, placeholder: "2/5005/2/0-3/9/2/0,1/10021/1/0" });
    const [gs, gsl] = chk("BP 1800 以上發冥府印章（角色卡 10011）");
    const [rb, rbl] = chk("重置所有角色 BP 為 1500");
    const [rt, rtl] = chk("重置總合排行");
    const confirm = h("input", { size: 20, placeholder: `輸入「${s.name}」確認` });
    return { el: h("div", { class: "form" },
      h("div", { class: "field" }, h("span", {}, "武器"), h("span", { class: "row" }, gwl, top, wid)),
      h("div", { class: "field" }, h("span", {}, "追加獎勵"), h("span", { class: "row" }, gel, ranks, rewards)),
      h("p", { class: "note" }, "名次區間例：10,20 代表第 1–10 名、第 11–20 名；獎勵每個區間用逗號分隔，同一區間多樣用「-」，每樣是 類型/ID/數量/卡片種類（原版格式）。"),
      h("div", { class: "field" }, h("span", {}, "其他"), h("span", { class: "radios" }, gsl, rbl, rtl)),
      h("label", {}, h("span", {}, "確認"), confirm)),
    value: () => ({ give_weapon: gw.checked, top: Number(top.value || 0), weapon_id: Number(wid.value || 0), give_extra: ge.checked,
      rank_list: ranks.value, reward_list: rewards.value, give_seal: gs.checked, reset_bp: rb.checked, reset_total: rt.checked, confirm: confirm.value }) };
  }
  return { el: null, value: () => ({}) };
}

async function viewScripts(sub, q) {
  renderNav("M10");
  if (sub === "run" && q.id) {
    const r = await api("/scripts/runs/" + q.id);
    const status = { running: ["執行中", "warn"], ok: ["完成", "ok"], failed: ["失敗", "bad"], timeout: ["逾時", "bad"] }[r.status] || [r.status, ""];
    page(`執行 #${r.id}`, "RUN", h("span", {}, h("a", { href: "#/scripts" }, "排行與腳本"), " / 執行結果"),
      panel(`${r.script}`, [
        h("dl", { class: "kv" }, h("dt", {}, "狀態"), h("dd", {}, h("span", { class: "tag " + status[1] }, status[0]), r.exit_code != null ? ` 結束碼 ${r.exit_code}` : ""),
          h("dt", {}, "開始"), h("dd", {}, fmtTime(r.at)), h("dt", {}, "結束"), h("dd", {}, fmtTime(r.finished_at) || "—"), h("dt", {}, "操作者"), h("dd", {}, r.email)),
        h("div", { class: "note" }, "輸入的回答："), h("pre", { class: "out" }, r.input || "（無）"),
        h("div", { class: "note" }, "輸出："), h("pre", { class: "out" }, r.output || (r.status === "running" ? "…" : "（沒有輸出）"))]));
    if (r.status === "running") setTimeout(() => { if (location.hash.includes(`id=${r.id}`)) render(); }, 2000);
    return;
  }
  const d = await api("/scripts");
  const runs = await api("/scripts/runs" + qs({ page: q.page || 1 }));
  const box = h("div");
  const cards = d.scripts.map((s) => {
    const f = scriptForm(s);
    const btn = h("button", { type: "button", disabled: !ME.can_entry || !!s.off || d.running, onclick: async () => {
      btn.disabled = true;
      try { const r = await apiPost(`/scripts/${s.id}/run`, f.value()); go("scripts/run", { id: r.run }); }
      catch (e) { msg(box, e.message); btn.disabled = false; }
    } }, d.running ? "有腳本執行中" : "執行");
    return panel(s.name, [h("p", { class: "note" }, s.about), s.off ? h("p", {}, h("span", { class: "tag warn" }, "不開放"), s.off) : f.el,
      s.risky ? h("p", {}, h("span", { class: "tag bad" }, "高風險"), "會直接修改大量角色資料且不能復原，執行前請先備份。") : null,
      h("div", { class: "actions" }, btn)]);
  });
  page("排行與腳本", "RANKING", null, box,
    h("div", { class: "grid two" }, cards),
    panel("執行紀錄", [dataTable(runs, { section: "scripts", hide: ["input"], onRow: (r) => go("scripts/run", { id: r.id }) }), pager(runs, (p) => go("scripts", { page: p }))]),
    h("p", { class: "note" }, "腳本就是原版 app/server/script 的營運腳本（Rust 移植版），由後台代為輸入原本要手打的回答；同一時間只能跑一個。"
      + "和原版一樣，每次執行都會先清空快取，遊戲接下來幾分鐘的讀取會稍慢。"));
}
