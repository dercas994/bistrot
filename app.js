import { instanceOf, RAID_RE, wingMerges } from "./supabase/functions/bistrot/wings.js?v=54";
// BiStrot - logica del sito.
// Legge il personaggio (Battle.net, tramite la Edge Function) e la lista BiS
// (Wowhead, già salvata nel database) e costruisce il piano per completarla.

const API = "https://gnrkfohmrcjuakqyihxx.supabase.co/functions/v1/bistrot";
const WH = "https://www.wowhead.com/forever"; // sempre la versione Forever!

const $ = (s, root = document) => root.querySelector(s);
const unesc = (s) => { const t = document.createElement("textarea"); t.innerHTML = String(s ?? ""); return t.value; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = { char: null, guides: [], bis: null, easy: (() => { try { return localStorage.getItem("bistrot:easy") === "1"; } catch (_) { return false; } })() };

// ---------------- utilità ----------------
async function api(params) {
  const r = await fetch(`${API}?${new URLSearchParams(params)}`, { cache: "no-cache" });
  const j = await r.json().catch(() => ({ error: `Errore ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `Errore ${r.status}`);
  return j;
}

function status(msg, kind = "info") {
  const el = $("#status");
  if (!msg) { el.hidden = true; return; }
  el.hidden = false;
  el.className = `status ${kind}`;
  el.innerHTML = msg;
}

const cap = (s) => String(s || "").replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

function whUrl(type, id) { return `${WH}/${type}=${id}`; }

const QUALITY = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5, ARTIFACT: 6 };

function link(type, id, name, quality, noIcon = false) {
  const q = quality !== undefined && quality !== null ? ` q${quality}` : "";
  const ni = noIcon ? ' data-wh-icon-added="true"' : "";
  return `<a class="wh${q}" href="${whUrl(type, id)}" target="_blank" rel="noopener"${ni}>${esc(name || `${type} ${id}`)}</a>`;
}

function ent(type, id) {
  const e = state.bis?.entities?.[type]?.[id] || state.bis?.consumables?.entities?.[type]?.[id];
  return e || { name: "" };
}

function entLink(type, id, noIcon = false) {
  const e = ent(type, id);
  return link(type, id, e.name, type === "item" ? e.quality : undefined, noIcon);
}

function icon(id) {
  const e = ent("item", id);
  if (!e.icon) return "";
  return `<img class="icon q${e.quality ?? 1}" src="https://wow.zamimg.com/images/wow/icons/medium/${esc(e.icon)}.jpg" alt="" loading="lazy" width="36" height="36">`;
}

function money(copper) {
  const g = Math.floor(copper / 10000), s = Math.floor((copper % 10000) / 100), c = copper % 100;
  return [g && `<span class="gold">${g}g</span>`, s && `<span class="silver">${s}s</span>`, c && `<span class="copper">${c}c</span>`]
    .filter(Boolean).join(" ") || "0";
}

function renderTokens(tokens) {
  return tokens.map((t) => {
    switch (t.t) {
      case "text": return esc(t.v.replace(/\[\/?[a-z-]+(?:[ =][^\]]*)?\]/gi, "").trim());
      case "money": return money(t.v);
      case "currency": return `${t.qty} × <a class="wh cur" data-cur="${t.id}" href="${whUrl("currency", t.id)}" target="_blank" rel="noopener" data-wh-icon-added="true">${esc(currencyName(t.id))}</a>`;
      case "itemcost": return `${t.qty} × ${entLink("item", t.id)}`;
      default: return entLink(t.t, t.id) + (t.qty ? ` ×${t.qty}` : "");
    }
  }).join(" ").replace(/\s+([,:)])/g, "$1").replace(/\(\s+/g, "(");
}

function refreshTooltips() {
  try { window.$WowheadPower?.refreshLinks(); } catch (_) { /* nulla */ }
  resolveCurrencies();
}

// Nomi delle valute (es. Tarnished Undermine Real): li chiede alle tooltip di Wowhead Forever
// e li ricorda nel browser.
const CUR_KEY = "bistrot:currencies";
const curCache = (() => { try { return JSON.parse(localStorage.getItem(CUR_KEY) || "{}"); } catch (_) { return {}; } })();
function currencyName(id) { return curCache[id]?.name || "valuta"; }
async function resolveCurrencies() {
  const links = [...document.querySelectorAll("a.cur[data-cur]")];
  const ids = [...new Set(links.map((l) => l.dataset.cur))];
  for (const id of ids) {
    if (!curCache[id]) {
      try {
        const j = await fetch(`https://nether.wowhead.com/forever/tooltip/currency/${id}`).then((r) => r.json());
        if (j?.name) { curCache[id] = { name: j.name, icon: j.icon }; localStorage.setItem(CUR_KEY, JSON.stringify(curCache)); }
      } catch (_) { continue; }
    }
    const c = curCache[id];
    if (!c) continue;
    for (const l of links.filter((x) => x.dataset.cur === id)) {
      const img = c.icon ? `<img class="cur-ico" src="https://wow.zamimg.com/images/wow/icons/tiny/${esc(c.icon)}.gif" alt="" width="15" height="15">` : "";
      l.innerHTML = `${img}${esc(c.name)}`;
    }
  }
}

// Pezzi senza nome/icona nei dati della guida (es. quelli dei pianificatori Wowhead):
// li chiede alle tooltip di Wowhead Forever e li ricorda nel browser.
const ITEM_KEY = "bistrot:items";
const itemCache = (() => { try { return JSON.parse(localStorage.getItem(ITEM_KEY) || "{}"); } catch (_) { return {}; } })();
async function fillMissingItems() {
  const E = (state.bis.entities ||= {});
  const items = (E.item ||= {});
  const ids = new Set();
  for (const s of state.bis.sets || []) for (const r of s.rows) if (r.entity?.t === "item") ids.add(r.entity.id);
  const missing = [...ids].filter((id) => !items[id]?.name || !items[id]?.icon);
  let changed = 0;
  const todo = [];
  for (const id of missing) {
    if (itemCache[id]) { items[id] = { ...(items[id] || {}), ...itemCache[id] }; changed++; } else todo.push(id);
  }
  for (const id of todo.slice(0, 80)) {
    try {
      const j = await fetch(`https://nether.wowhead.com/forever/tooltip/item/${id}`).then((r) => r.json());
      if (!j?.name) continue;
      itemCache[id] = { name: j.name, icon: j.icon, quality: j.quality };
      items[id] = { ...(items[id] || {}), ...itemCache[id] };
      changed++;
    } catch (_) { /* tooltip non disponibile */ }
  }
  if (todo.length) { try { localStorage.setItem(ITEM_KEY, JSON.stringify(itemCache)); } catch (_) { /* pieno */ } }
  return changed;
}

// ---------------- slot ----------------
const SLOT_RULES = [
  // l'ordine conta: "Ranged Weapon" è a distanza, non mano principale
  [/ranged|wand|idol|libram|totem|relic|\bbows?\b|\bguns?\b|crossbow|thrown/i, "RANGED"],
  [/off.?hand|offhand|shield|held in/i, "OFF_HAND"],
  [/main.?hand|weapon|two.?hand|^2h|^1h|staff|mace|sword|dagger|polearm|axe|fist/i, "MAIN_HAND"],
  [/head|helm/i, "HEAD"],
  [/neck|amulet/i, "NECK"],
  [/shoulder/i, "SHOULDER"],
  [/back|cloak|cape/i, "BACK"],
  [/chest|robe/i, "CHEST"],
  [/wrist|bracer/i, "WRIST"],
  [/hands?$|glove/i, "HANDS"],
  [/waist|belt/i, "WAIST"],
  [/legs?$|pants/i, "LEGS"],
  [/feet|boots?/i, "FEET"],
  [/ring|finger/i, "FINGER"],
  [/trinket/i, "TRINKET"],
];
const SLOT_IT = {
  HEAD: "Testa", NECK: "Collo", SHOULDER: "Spalle", BACK: "Mantello", CHEST: "Torso", WRIST: "Polsi",
  HANDS: "Mani", WAIST: "Cintura", LEGS: "Gambe", FEET: "Piedi", FINGER: "Anello", TRINKET: "Monile",
  MAIN_HAND: "Mano principale", OFF_HAND: "Mano secondaria", RANGED: "A distanza / Reliquia",
};

function slotKey(label) {
  for (const [re, k] of SLOT_RULES) if (re.test(label)) return k;
  return null;
}

function equippedBySlot(char) {
  const m = {};
  for (const it of char.equipped) {
    const k = (it.slot || "").replace(/_\d$/, "");
    (m[k] ||= []).push(it);
  }
  return m;
}

// In quale classifica Wowhead compare un oggetto (BiS / Great / Good...).
function rankOf(itemId) {
  for (const g of state.bis.rankings || []) {
    const hit = g.items.find((x) => x.entity.t === "item" && x.entity.id === itemId);
    if (hit) return hit.rank;
  }
  return null;
}

// ---------------- analisi ----------------
// La riga "Mano principale" del set è un'arma a due mani (inv 17)? Allora la mano secondaria non serve.
function bisIsTwoHand(set) {
  const main = set.rows.find((r) => slotKey(r.slot) === "MAIN_HAND" && r.entity?.t === "item");
  return !!main && ent("item", main.entity.id).inv === 17;
}

// Liste "basse" (pre-raid, budget...) rispetto a quelle superiori (Phase 1, Raid BiS...)
const LOW_SET = /pre.?(raid|bis)|budget|low|effort|realistic|approachable|cheap/i;
function betterSetOf(itemId, key, curSet) {
  if (!LOW_SET.test(curSet?.name || "")) return null;
  if (state.bis?.upgrades?.[key]?.includes(itemId)) {
    // nome della lista, se è di questa guida; altrimenti una lista superiore di un'altra specializzazione
    const own = (state.bis.sets || []).find((s) => s !== curSet && !LOW_SET.test(s.name) && s.rows.some((r) =>
      slotKey(r.slot) === key && (r.alts?.length ? r.alts : [r.entity?.id]).includes(itemId)));
    return own ? own.name : "lista superiore";
  }
  for (const s of state.bis?.sets || []) {
    if (s === curSet || LOW_SET.test(s.name)) continue;
    for (const r of s.rows) {
      if (slotKey(r.slot) !== key) continue;
      const ids = r.alts?.length ? r.alts : (r.entity?.t === "item" ? [r.entity.id] : []);
      if (ids.includes(itemId)) return s.name;
    }
  }
  return null;
}

function analyse(set, char) {
  const eq = equippedBySlot(char);
  const used = new Set();
  const bis2h = bisIsTwoHand(set);
  const out = set.rows.filter((row) => !(bis2h && slotKey(row.slot) === "OFF_HAND")).map((row) => {
    const key = slotKey(row.slot);
    const worn = key ? (eq[key] || []) : [];
    const ids = row.alts?.length ? row.alts : (row.entity.t === "item" ? [row.entity.id] : []);
    const match = worn.find((w) => ids.includes(w.id) && !used.has(`${key}:${w.id}`));
    if (match) used.add(`${key}:${match.id}`);
    let status = match ? "ok" : "missing";
    if (!ids.length) status = "unknown";
    const current = match ? [match] : worn.filter((w) => !used.has(`${key}:${w.id}`));
    const currentRank = !match && current[0] ? rankOf(current[0].id) : null;
    if (status === "missing" && currentRank && !/^bis/i.test(currentRank)) status = "close";
    // Hai di meglio: il pezzo che indossi è nella stessa posizione di una lista superiore (Phase 1, Raid BiS...)
    let better = null;
    if ((status === "missing" || status === "close") && current[0]) {
      better = betterSetOf(current[0].id, key, set);
      if (better) status = "ok";
    }
    return { row, key, status, current, currentRank, better };
  });
  // Arma a due mani: occupa anche la mano secondaria, che segue lo stato della principale.
  const mh = (eq.MAIN_HAND || [])[0];
  const twoHand = mh && (mh.inv === "TWOHWEAPON" || /two.?hand|2h|staff|polearm/i.test(mh.inv || ""));
  if (twoHand) {
    const main = out.find((r) => r.key === "MAIN_HAND");
    for (const r of out) {
      if (r.key !== "OFF_HAND" || r.status === "ok") continue;
      r.twoHand = true;
      r.current = [mh];
      r.status = main?.status === "ok" || main?.status === "close" ? "close" : "missing";
      r.currentRank = main?.currentRank || null;
    }
  }
  return out;
}

// Quest nella versione della fazione del personaggio (1 = Alleanza, 2 = Orda, 3 = entrambe).
function pickSide(list) {
  const pref = state.char?.faction === "ALLIANCE" ? 1 : state.char?.faction === "HORDE" ? 2 : null;
  return list.find((q) => q.side === pref) || list.find((q) => q.side === 3) || list[0];
}

// Raggruppa i pezzi mancanti in "attività" (istanza, quest, craft, ...).
function buildPlan(rows) {
  const acts = new Map();
  const add = (id, base, piece) => {
    if (!acts.has(id)) acts.set(id, { ...base, pieces: [] });
    acts.get(id).pieces.push(piece);
  };
  for (const r of rows) {
    if (r.status === "ok") continue;
    const srcs = r.row.sources;
    const kinds = srcs.map((s) => s.kind);
    const all = srcs.flatMap((s) => s.tokens);
    const first = kinds.includes("craft") ? "craft" : (srcs[0]?.kind || "other");
    const npc = all.find((t) => t.t === "npc");
    const inst = instanceOf(all, { zone: (id) => ent("zone", id).name, npc: (id) => ent("npc", id).name });
    // Fonte = un altro oggetto (cassa, token): se è la ricompensa di una quest, la tappa è quella quest.
    const boxId = (() => {
      for (const s of srcs) {
        if (s.kind === "craft") continue;
        const f = s.tokens.find((t) => t.t !== "text");
        if (f?.t === "item") return f.id;
      }
      return null;
    })();
    const box = boxId && state.bis.items?.[boxId];
    const rq = box?.rewardFrom?.length ? pickSide(box.rewardFrom) : null;
    if (rq && first !== "craft") {
      add(`quest:${rq.id}`, { type: "quest", quest: rq.id, title: rq.name, box: boxId }, { r });
    } else if ((first === "drop" || first === "zonedrop") && inst) {
      add(`zone:${inst.key}`, { type: "zone", zone: inst.zoneId, title: inst.name, base: inst.base, wing: inst.wing }, { r, npc: first === "drop" ? npc?.id : null, anyWing: !inst.wing });
    } else if (kinds.includes("quest") && all.some((t) => t.t === "quest")) {
      const q = all.find((t) => t.t === "quest");
      add(`quest:${q.id}`, { type: "quest", quest: q.id, title: ent("quest", q.id).name || "Quest" }, { r });
    } else if (first === "quest") {
      add(`questtext`, { type: "questtext", title: "Catene di quest" }, { r });
    } else if (first === "craft") {
      add("craft", { type: "craft", title: "Da craftare" }, { r });
    } else if (first === "reputation") {
      const f = all.find((t) => t.t === "faction");
      add(f ? `rep:${f.id}` : "rep", { type: "rep", title: f ? ent("faction", f.id).name : "Reputazione" }, { r });
    } else if (first === "vendor" || first === "token") {
      // Stesso venditore, o stesso "pacchetto" (token) che dà più pezzi: un'unica tappa.
      const tok = srcs[0].tokens.find((t) => t.t === "item");
      if (npc) add(`vendor:npc:${npc.id}`, { type: "vendor", title: `Da ${ent("npc", npc.id).name || "un venditore"}` }, { r });
      else if (tok) add(`vendor:item:${tok.id}`, { type: "vendor", title: ent("item", tok.id).name || "Acquisto" }, { r });
      else add("vendor", { type: "vendor", title: "Da comprare o scambiare" }, { r });
    } else if (first === "drop") {
      add("drop", { type: "drop", title: "Drop (boss senza istanza indicata)" }, { r, npc: npc?.id });
    } else {
      add("other", { type: "other", title: "Altre fonti / da verificare" }, { r });
    }
  }
  const ORDER = { zone: 0, quest: 1, questtext: 2, craft: 3, vendor: 4, drop: 5, rep: 6, other: 7 };
  const G = state.gains;
  // drop di tutta Stratholme (o Dire Maul, Blackrock Spire): dentro l'ala che fai comunque
  for (const [from, to] of wingMerges(new Map([...acts].filter(([k]) => k.startsWith("zone:"))), (x) => x.pieces.length)) {
    const dst = acts.get(to);
    dst.pieces.push(...acts.get(from).pieces);
    if (!dst.zone) dst.zone = acts.get(from).zone;
    acts.delete(from);
  }
  for (const a of acts.values()) a.gain = G ? a.pieces.reduce((s, p) => s + Math.max(0, G[p.r.idx] || 0), 0) : null;
  return [...acts.values()].sort((a, b) =>
    (a.type === "other") - (b.type === "other") ||
    (G ? (b.gain - a.gain) || b.pieces.length - a.pieces.length : b.pieces.length - a.pieces.length) ||
    ORDER[a.type] - ORDER[b.type] || a.title.localeCompare(b.title));
}

// ---------------- rendering ----------------
const SLOT_ORDER = ["HEAD", "NECK", "SHOULDER", "BACK", "CHEST", "WRIST", "HANDS", "WAIST", "LEGS", "FEET", "FINGER", "TRINKET", "MAIN_HAND", "OFF_HAND", "RANGED"];
const TYPE = {
  zone: { ico: "🏰", label: "Istanza" },
  quest: { ico: "📜", label: "Quest" },
  questtext: { ico: "📜", label: "Quest" },
  craft: { ico: "🔨", label: "Da craftare" },
  vendor: { ico: "🛒", label: "Da comprare" },
  rep: { ico: "🤝", label: "Reputazione" },
  drop: { ico: "⚔️", label: "Drop" },
  other: { ico: "❔", label: "Da verificare" },
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function slotName(r) {
  if (!r.key) return r.row.slot;
  const n = (r.row.slot.match(/\d/) || [])[0];
  return SLOT_IT[r.key] + ((r.key === "FINGER" || r.key === "TRINKET") && n ? ` ${n}` : "");
}

function nowText(r) {
  const cur = r.current.map((c) => link("item", c.id, c.name, QUALITY[c.quality])).join(", ");
  if (r.twoHand) {
    return `<span class="muted">Occupata dall'arma a due mani</span> ${cur}${r.currentRank ? ` <span class="chip amber">già ${esc(r.currentRank)}</span>` : ""}`;
  }
  if (!r.current.length) return `<span class="muted">Slot vuoto</span>`;
  if (r.better) return `<span class="chip green">hai di meglio</span> ${cur} <span class="muted">(${esc(r.better)})</span>`;
  if (r.status === "ok") return `<span class="chip green">ce l'hai</span>`;
  const rank = r.currentRank ? ` <span class="chip amber">già ${esc(r.currentRank)}</span>` : "";
  return `<span class="muted">Al posto di</span> ${cur}${rank}`;
}

function pieceRow(p, extra = "") {
  const r = p.r;
  const rep = repBlock(r.row);
  if (rep) extra = rep + extra;
  if (r.status !== "ok") { const hb = hardBlock(r.row); if (hb) extra = hb + extra; }
  if (r.key === "MAIN_HAND" && r.current[0]?.inv === "TWOHWEAPON" && state.bis.sets.length && ent("item", r.row.entity?.id).inv !== 17) {
    extra = `<div><span class="muted">Usi un'arma a due mani: per passare a questa ti serve anche la mano secondaria della lista.</span></div>` + extra;
  }
  return `<div class="piece" id="piece-${r.idx}">
    ${icon(r.row.entity.id) || '<span class="icon ph"></span>'}
    <div class="piece-main">
      <div class="piece-title">${entLink(r.row.entity.t, r.row.entity.id, true)} <span class="chip">${esc(slotName(r))}</span> ${r.status !== "ok" ? gainChip(state.gains?.[r.idx]) : ""}</div>
      <div class="piece-now">${nowText(r)}</div>
      ${extra ? `<div class="piece-src">${extra}</div>` : ""}
    </div>
  </div>`;
}

function questChain(qid) {
  let q = state.bis.quests?.[qid];
  if (q && /javascript is disabled/i.test(q.name || "")) q = null;
  if (!q) return `<p class="muted small">Catena non disponibile: apri la quest su Wowhead.</p>`;
  const steps = q.series?.length ? q.series : [{ id: q.id, name: q.name, current: true }];
  const info = [
    q.start && `Inizia da ${link(q.start.t, q.start.id, q.start.name)}`,
    q.level && `livello ${q.level}${q.reqLevel ? ` (richiede ${q.reqLevel})` : ""}`,
    q.side && q.side !== "Both" && `${q.side === "Alliance" ? "Alleanza" : q.side === "Horde" ? "Orda" : q.side}`,
    q.type && esc(q.type),
  ].filter(Boolean).join(" · ");
  return `<div class="sub"><p class="sub-title">Catena di quest${steps.length > 1 ? ` · ${steps.length} passaggi` : ""}</p>
    <ol class="chain">${steps.map((s) =>
      `<li class="${s.current ? "final" : ""}">${link("quest", s.id, s.name)}${s.current ? ' <span class="chip gold">dà il pezzo</span>' : ""}</li>`).join("")}</ol>
    ${info ? `<p class="muted small">${info}</p>` : ""}</div>${questRequires(q)}`;
}

function sourceBlock(r, kinds) {
  return r.row.sources.filter((s) => !kinds || kinds.includes(s.kind))
    .map((s) => `<div>${renderTokens(s.tokens)}</div>`).join("");
}

function stepTitle(a) {
  if (a.type === "zone") return a.title;
  if (a.type === "quest") return ent("quest", a.quest).name || a.title;
  if (a.type === "craft") {
    const profs = new Set();
    for (const p of a.pieces) for (const s of p.r.row.sources) for (const t of s.tokens) {
      if (t.t === "skill") profs.add(ent("skill", t.id).name);
      if (t.t === "text") (t.v.match(/tailoring|leatherworking|blacksmithing|engineering|enchanting|alchemy|jewelcrafting/gi) || []).forEach((m) => profs.add(cap(m.toLowerCase())));
    }
    profs.delete("");
    return profs.size ? [...profs].join(" · ") : a.title;
  }
  return a.title;
}

function renderStep(a, i) {
  let body = "";
  if (a.type === "zone") {
    const byBoss = new Map();
    for (const p of a.pieces) {
      const k = p.npc ? `npc:${p.npc}` : "zona";
      if (!byBoss.has(k)) byBoss.set(k, []);
      byBoss.get(k).push(p);
    }
    body = `<p class="muted small">${a.zone ? entLink("zone", a.zone) : esc(a.title)} · ${plural(a.pieces.length, "pezzo", "pezzi")} in un'unica visita</p>` +
      [...byBoss.entries()].map(([k, ps]) => `<div class="sub">
        <p class="sub-title">${k === "zona" ? (a.wing && ps.some((p) => p.anyWing) ? `Drop casuale da ${esc(a.base)} (cade in tutte le ali)` : "Drop casuale nell'istanza") : `Boss: ${entLink("npc", +k.slice(4))}`}</p>
        ${ps.map((p) => pieceRow(p)).join("")}</div>`).join("");
  } else if (a.type === "quest" && a.box) {
    body = `<p class="muted small">Ricompensa della catena: ${entLink("item", a.box)}, che contiene i pezzi qui sotto.</p>` +
      a.pieces.map((p) => {
        const alt = p.r.row.sources.slice(1).map((s) => renderTokens(s.tokens)).join(" · ");
        return pieceRow(p, alt ? `<div><span class="muted">Wowhead indica anche:</span> ${alt}</div>` : "");
      }).join("") + questChain(a.quest);
  } else if (a.type === "quest") {
    body = a.pieces.map((p) => pieceRow(p)).join("") + questChain(a.quest);
  } else if (a.type === "craft") {
    const mats = new Map();
    body = a.pieces.map((p) => {
      const line = p.r.row.sources.find((x) => x.kind === "craft") || p.r.row.sources[0];
      const si = line.tokens.findIndex((t) => t.t === "skill");
      if (si >= 0) for (const t of line.tokens.slice(si + 1)) if (t.t === "item") mats.set(t.id, (mats.get(t.id) || 0) + (t.qty || 1));
      return pieceRow(p, sourceBlock(p.r));
    }).join("");
    if (mats.size) {
      body += `<div class="sub"><p class="sub-title">Lista della spesa · ${plural(mats.size, "materiale", "materiali")}</p>
        <ul class="mats">${[...mats.entries()].map(([id, n]) => `<li><b>${n}×</b> ${entLink("item", id)}</li>`).join("")}</ul></div>`;
    }
  } else {
    body = a.pieces.map((p) => pieceRow(p, sourceBlock(p.r))).join("");
    if (a.type === "questtext") body += `<p class="muted small">Wowhead indica la quest solo a parole: controlla la guida per la catena completa.</p>`;
  }
  const t = TYPE[a.type];
  const minis = a.pieces.map((p) => icon(p.r.row.entity.id)).join("");
  return `<details class="step ${a.type}" id="step-${i}"${i === 0 ? " open" : ""}>
    <summary>
      <span class="num">${i + 1}</span>
      <span class="st"><span class="kind">${t.ico} ${t.label}</span><strong>${esc(stepTitle(a))}</strong></span>
      <span class="minis">${minis}</span>
      <span class="count">${a.gain ? `<b class="gain-txt">+${a.gain.toFixed(1)}%</b> · ` : ""}${plural(a.pieces.length, "pezzo", "pezzi")}</span>
    </summary>
    <div class="step-body">${body}</div>
  </details>`;
}

function renderOverview(set, rows) {
  const ok = rows.filter((r) => r.status === "ok").length;
  const close = rows.filter((r) => r.status === "close").length;
  const sorted = [...rows].sort((a, b) => (SLOT_ORDER.indexOf(a.key) + 99) % 99 - (SLOT_ORDER.indexOf(b.key) + 99) % 99 || a.idx - b.idx);
  const ST = { ok: "✓", close: "~", missing: "✗", unknown: "?" };
  const TIP = { ok: "hai il BiS", close: "hai un'alternativa buona", missing: "da prendere", unknown: "da verificare" };
  const tiles = sorted.map((r) => {
    const bis = ent("item", r.row.entity.id).name || "";
    return `<button type="button" class="tile ${r.status}" data-piece="${r.idx}" title="${esc(slotName(r))}: ${esc(bis)} (${r.better ? `hai di meglio: ${esc(r.better)}` : TIP[r.status]})">
      ${icon(r.row.entity.id) || '<span class="icon ph"></span>'}
      <span class="tile-slot">${esc(slotName(r))}</span>
      <span class="tile-st">${ST[r.status]}</span>
    </button>`;
  }).join("");
  const pct = (n) => `${Math.round((n / rows.length) * 100)}%`;
  return `<div class="ov-head">
      <div><h2>Il tuo set</h2><p class="muted small">Lista: ${esc(set.name)}</p>
        ${state.promoted && state.promoted.to === set.name ? `<p class="promoted">🎉 Hai completato <b>${esc(state.promoted.from)}</b> (tutti BiS o buone alternative): ti mostro la lista successiva. <button type="button" class="linkish" id="backToPre">Torna a ${esc(state.promoted.from)}</button></p>` : ""}</div>
      <div class="ov-score"><b>${ok}<small>/${rows.length}</small></b><span>pezzi BiS</span></div>
    </div>
    <label class="switch"><input type="checkbox" id="easyToggle"${state.easy ? " checked" : ""}>
      <span><b>Percorso facile</b> · sostituisce i pezzi difficili (reputazioni alte, drop rari o casuali) con l'alternativa migliore facile da ottenere${state.easy && set.replaced ? ` · <b>${set.replaced}</b> ${set.replaced === 1 ? "pezzo sostituito" : "pezzi sostituiti"}` : ""}</span></label>
    <div class="pbar"><i class="ok" style="width:${pct(ok)}"></i><i class="close" style="width:${pct(close)}"></i></div>
    <p class="legend"><span><i class="dot ok"></i>Hai il BiS</span><span><i class="dot close"></i>Alternativa buona</span><span><i class="dot missing"></i>Da prendere</span>
      <span class="muted">Tocca uno slot per vedere dove si prende</span></p>
    <div class="slot-grid">${tiles}</div>`;
}

function renderCharacter() {
  const c = state.char;
  const armory = `https://worldofwarcraft.blizzard.com/it-it/forever/${c.region}/armory/character/${encodeURIComponent(c.slug)}`;
  $("#charInfo").innerHTML = `
    <p class="kind">${esc(c.race || "")} ${esc(c.class || "")} · livello ${esc(c.level)}${c.faction ? ` · ${c.faction === "ALLIANCE" ? "Alleanza" : "Orda"}` : ""}</p>
    <h2>${esc(c.name)}${c.surname ? ` ${esc(c.surname)}` : ""}</h2>
    <p class="meta">${c.demo ? "Personaggio inventato: indossa metà del set più economico." : `<a href="${armory}" target="_blank" rel="noopener">Apri sull'armory</a>`}</p>`;
}

function guideLabel(g) {
  const v = g.variant ? ` (${cap(g.variant)})` : "";
  return `${cap(g.spec.replace(/-/g, " "))}${v}`;
}

function renderPickers(selectedPath, selectedSet) {
  const cls = (state.char.class || "").toLowerCase().replace(/\s+/g, "-");
  const mine = state.guides.filter((g) => g.class === cls);
  const list = mine.length ? mine : state.guides;
  $("#guide").innerHTML = list.map((g) =>
    `<option value="${esc(g.path)}"${g.path === selectedPath ? " selected" : ""}>${esc(mine.length ? guideLabel(g) : `${cap(g.class)} · ${guideLabel(g)}`)}</option>`).join("");
  const sets = state.bis.sets;
  $("#set").innerHTML = sets.map((s, i) =>
    `<option value="${i}"${s.name === selectedSet ? " selected" : ""}>${esc(s.name)}</option>`).join("");
  const saved = new Date(state.bis.savedAt).toLocaleDateString("it-IT", { day: "numeric", month: "long" });
  $("#guideMeta").innerHTML = `Fonte: <a href="${esc(state.bis.url)}" target="_blank" rel="noopener">${esc(unesc(state.bis.title) || "guida Wowhead")}</a>
    ${state.bis.updated ? ` · aggiornata da Wowhead il ${esc(state.bis.updated)}` : ""} · letta da BiStrot il ${saved}`;
}

function render() {
  const baseSet = state.bis.sets[+$("#set").value || 0];
  const set = effectiveSet(baseSet);
  const rows = analyse(set, state.char).map((r, idx) => ({ ...r, idx }));
  state.gains = computeGains(rows);
  const plan = buildPlan(rows);
  const stepOf = {};
  plan.forEach((a, i) => a.pieces.forEach((p) => { stepOf[p.r.idx] = i; }));

  const news = changesFor(set);
  renderNews(set, news);
  $("#overview").innerHTML = renderOverview(set, rows);
  rows.forEach((r) => {
    if (r.status === "ok") return;
    const mark = r.row.easyFrom ? '<span class="tile-easy" title="Alternativa facile">💡</span>' : r.row.hard ? '<span class="tile-easy" title="Pezzo difficile">⚠️</span>' : "";
    if (mark) $(`#overview .tile[data-piece="${r.idx}"]`)?.insertAdjacentHTML("beforeend", mark);
  });
  const newSlots = new Set(news.filter((c) => c.unseen && c.slot).map((c) => c.slot));
  rows.forEach((r) => {
    if (!newSlots.has(r.row.slot)) return;
    $(`#overview .tile[data-piece="${r.idx}"]`)?.insertAdjacentHTML("beforeend", '<span class="tile-new">NEW</span>');
  });

  $("#routeHead").innerHTML = plan.length
    ? `<h2>Il percorso</h2><p class="muted small">${plural(plan.length, "tappa", "tappe")}, in ordine: ${state.gains ? "prima quelle che migliorano di più il personaggio (stima dalla priorità delle statistiche)" : "prima quelle che ti danno più pezzi in un colpo solo"}.</p>`
    : `<h2>Il percorso</h2><p>Hai già tutto il set. Complimenti, chef! 🍽️</p>`;
  $("#plan").innerHTML = plan.map(renderStep).join("");

  const okRows = rows.filter((r) => r.status === "ok");
  $("#doneList").innerHTML = okRows.length
    ? `<details class="card done-list"><summary>✓ Già a posto · ${plural(okRows.length, "pezzo", "pezzi")}</summary>
        ${okRows.map((r) => pieceRow({ r })).join("")}</details>`
    : "";

  $("#backToPre")?.addEventListener("click", () => {
    const i = state.bis.sets.findIndex((s) => s.name === state.promoted?.from);
    if (i < 0) return;
    $("#set").value = String(i);
    $("#set").dispatchEvent(new Event("change"));
  });
  $("#easyToggle")?.addEventListener("change", (e) => {
    state.easy = e.target.checked;
    try { localStorage.setItem("bistrot:easy", state.easy ? "1" : ""); } catch (_) { /* ok */ }
    render();
  });
  $("#overview").querySelectorAll(".tile").forEach((t) => t.addEventListener("click", () => {
    const idx = +t.dataset.piece;
    let target;
    if (stepOf[idx] !== undefined) {
      const st = $(`#step-${stepOf[idx]}`);
      st.open = true;
      target = $(`#piece-${idx}`, st) || st;
    } else {
      const d = $("#doneList details");
      if (d) { d.open = true; target = $(`#piece-${idx}`); }
    }
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.classList.add("flash");
    setTimeout(() => target?.classList.remove("flash"), 1400);
  }));

  renderRaid();
  renderEnchants();
  renderTalents();
  renderStats();
  refreshTooltips();
  saveUrl();
}

// ---------------- "Pronto per il raid": incantamenti e consumabili ----------------
function renderRaid() {
  const c = state.bis.consumables;
  const el = $("#raidView");
  if (!c?.sections?.length) {
    el.innerHTML = `<section class="card"><h2>Consumabili</h2>
      <p>La guida Wowhead di questa specializzazione non ha ancora una sezione di consumabili.</p></section>`;
    return;
  }
  const keyBase = `bistrot:check:${state.char.region}:${state.char.slug}:${state.bis.path}`;
  const done = JSON.parse(localStorage.getItem(keyBase) || "{}");
  let n = 0;
  const order = c.sections.filter((s) => s.kind === "consumables");
  if (!order.length) {
    el.innerHTML = `<section class="card"><h2>Consumabili</h2>
      <p>La guida Wowhead di questa specializzazione non ha una sezione di consumabili.
      <a href="${esc(c.url)}" target="_blank" rel="noopener">Apri la guida</a></p></section>`;
    return;
  }
  // ID stabile di una voce: il primo oggetto citato (così le spunte restano anche se la guida cambia ordine)
  const keyOf = (toks, fallback) => { const f = toks.find((t) => t.id); return f ? `${f.t}${f.id}` : fallback; };
  const checkItem = (id, label, i, ordered) => `<li><label><input type="checkbox" data-check="${id}"${done[id] ? " checked" : ""}>
      ${ordered ? `<span class="num">${i + 1}.</span>` : ""}<span>${label}</span></label></li>`;
  const rowLabel = (t, r) => {
    const first = renderTokens(r[0]);
    const rest = r.slice(1).map((cell, ci) => cell.length ? `<span class="ref-meta"><i>${esc(t.head[ci + 1] || "")}</i> ${renderTokens(cell)}</span>` : "").join("");
    return `<span class="ref-item">${first}</span>${rest}`;
  };
  const body = order.map((s, si) => {
    // Se la guida ha una checklist (elenco), si spunta solo quella; le tabelle sono il catalogo delle alternative.
    const lists = s.blocks.filter((b) => b.list && b.list.length >= 3);
    const hasChecklist = lists.length > 0;
    const checkBlocks = hasChecklist ? lists : s.blocks.filter((b) => b.table);
    const refBlocks = hasChecklist ? s.blocks.filter((b) => !lists.includes(b)) : s.blocks.filter((b) => !b.table);
    const checks = checkBlocks.map((b, bi) => {
      const h = b.heading ? `<h3>${esc(b.heading)}</h3>` : "";
      const items = b.list
        ? b.list.map((toks, i) => checkItem(keyOf(toks, `s${si}b${bi}i${i}`), renderTokens(toks), i, b.ordered)).join("")
        : b.table.rows.map((r, i) => checkItem(keyOf(r.slice(1).flat(), `s${si}b${bi}r${i}`), rowLabel(b.table, r), i, false)).join("");
      return `${h}<ul class="checklist">${items}</ul>`;
    }).join("");
    const refs = refBlocks.map((b) => {
      const h = b.heading ? `<h4>${esc(b.heading)}</h4>` : "";
      if (b.list) return `${h}<ul class="ref-list">${b.list.map((toks) => `<li>${renderTokens(toks)}</li>`).join("")}</ul>`;
      return `${h}<ul class="ref-list">${b.table.rows.map((r) => `<li>${rowLabel(b.table, r)}</li>`).join("")}</ul>`;
    }).join("");
    const refHtml = refs ? `<details class="catalog"><summary>Tutte le alternative per categoria</summary>${refs}</details>` : "";
    return `<section class="card raid" data-section><header class="raid-head"><div><p class="kind">Consumabili</p><h2>${esc(s.title)}</h2></div>
      <span class="progress" data-progress></span></header>${checks}${refHtml}</section>`;
  }).join("");
  const saved = c.updated ? ` · aggiornata da Wowhead il ${esc(c.updated)}` : "";
  el.innerHTML = `<section class="card"><h2>Consumabili per il raid</h2>
    <p class="meta">Flask, elisir, cibi, pozioni e buff per le armi consigliati per questa specializzazione.
    Spunta quello che hai già in borsa: BiStrot se lo ricorda per questo personaggio.</p>
    <p class="meta">Fonte e spiegazioni: <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(unesc(c.title) || "guida Wowhead")}</a>${saved}</p>
    <div class="raid-tools"><span id="raidTotal" class="progress"></span>
      <button type="button" id="raidReset" class="ghost">Ricomincia (nuovo raid)</button></div></section>${body}`;
  const update = () => {
    el.querySelectorAll("[data-section]").forEach((sec) => {
      const all = sec.querySelectorAll("[data-check]");
      const ok = [...all].filter((x) => x.checked).length;
      sec.querySelector("[data-progress]").textContent = all.length ? `${ok}/${all.length}` : "";
    });
    const all = el.querySelectorAll("[data-check]");
    const ok = [...all].filter((x) => x.checked).length;
    $("#raidTotal").textContent = `Pronti: ${ok} di ${all.length}`;
  };
  el.querySelectorAll("[data-check]").forEach((cb) => cb.addEventListener("change", () => {
    done[cb.dataset.check] = cb.checked;
    cb.closest("tr")?.classList.toggle("checked", cb.checked);
    localStorage.setItem(keyBase, JSON.stringify(done));
    update();
  }));
  $("#raidReset").addEventListener("click", () => {
    localStorage.removeItem(keyBase);
    renderRaid();
    refreshTooltips();
  });
  update();
}

const VIEWS = ["gearView", "statView", "raidView", "enchView", "talView", "guildView"];
document.querySelectorAll(".tabs [data-view]").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs [data-view]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
  for (const v of VIEWS) $(`#${v}`).hidden = b.dataset.view !== v;
  if (b.dataset.view === "guildView") loadGuild();
  refreshTooltips();
}));

// ---------------- scelta guida / set ----------------
const TREE_TO_SPEC = { "feral combat": "feral" };

function guessGuide(char) {
  const cls = (char.class || "").toLowerCase().replace(/\s+/g, "-");
  const mine = state.guides.filter((g) => g.class === cls);
  if (!mine.length) return state.guides[0]?.path;
  const remembered = localStorage.getItem(`bistrot:guide:${char.region}:${char.slug}`);
  if (remembered && mine.some((g) => g.path === remembered)) return remembered;
  let spec = (char.activeSpec || "").toLowerCase();
  if (!spec && char.trees?.length) {
    const top = [...char.trees].sort((a, b) => b.points - a.points)[0];
    if (top.points > 0) spec = top.name.toLowerCase();
  }
  spec = (TREE_TO_SPEC[spec] || spec).replace(/\s+/g, "-");
  const hit = mine.find((g) => g.spec === spec && g.variant !== "tank") || mine.find((g) => g.spec === spec);
  return (hit || mine[0]).path;
}

function defaultSet(sets) {
  const i = sets.findIndex((s) => /pre.?(raid|bis)/i.test(s.name) && !/low|budget|effort/i.test(s.name));
  if (i >= 0) return i;
  const j = sets.findIndex((s) => /pre.?(raid|bis)/i.test(s.name));
  return j >= 0 ? j : 0;
}

// Lista "successiva" alla pre-raid: la prima che non è pre-raid/budget (Phase 1, Raid BiS, Tier 1...).
function higherSet(sets, from) {
  const LOW = /pre.?(raid|bis)|budget|low|effort|realistic|approachable|cheap/i;
  const cands = sets.map((s, i) => ({ s, i })).filter(({ s, i }) => i !== from && !LOW.test(s.name));
  return (cands.find(({ s }) => /phase|raid|tier|bis/i.test(s.name)) || cands[0])?.i ?? -1;
}

// Pre-raid completata (ogni pezzo BiS o già una buona alternativa)? Allora si passa alla lista superiore.
function autoSet(sets) {
  const d = defaultSet(sets);
  state.promoted = null;
  if (!state.char || state.char.demo || !/pre.?(raid|bis)/i.test(sets[d]?.name || "")) return d;
  const rows = analyse(effectiveSet(sets[d]), state.char);
  if (rows.some((r) => r.status !== "ok" && r.status !== "close")) return d;
  const up = higherSet(sets, d);
  if (up < 0) return d;
  state.promoted = { from: sets[d].name, to: sets[up].name };
  return up;
}

const setKey = (path) => state.char ? `bistrot:set:${state.char.region}:${state.char.slug}:${path}` : null;

async function loadGuide(path, setName, keep = false) {
  status("Preparo la lista BiS…");
  state.bis = await api({ action: "bis", path });
  // scelta fatta a mano dall'utente (resta finché non la cambia); altrimenti scelta automatica
  let manual = null;
  try { manual = setKey(path) && localStorage.getItem(setKey(path)); } catch (_) { /* ok */ }
  const want = keep ? setName : manual;
  const idx = want ? state.bis.sets.findIndex((s) => s.name === want) : -1;
  if (idx >= 0) state.promoted = null;
  renderPickers(path, state.bis.sets[idx >= 0 ? idx : autoSet(state.bis.sets)].name);
  status("");
  render();
  // nomi e icone mancanti: arrivano dopo, poi si ridisegna
  fillMissingItems().then((n) => { if (n) render(); }).catch(() => {});
}

// ---------------- personaggio ----------------
function parseInput(raw, fallbackRegion) {
  const s = raw.trim();
  const m = s.match(/\/forever\/(eu|us|kr|tw)\/armory\/character\/([^/?#]+)/i)
    || s.match(/armory\/character\/(eu|us|kr|tw)\/([^/?#]+)/i);
  if (m) return { region: m[1].toLowerCase(), slug: decodeURIComponent(m[2]).toLowerCase() };
  if (/^https?:/i.test(s)) return null;
  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length === 2) return { region: fallbackRegion, slug: parts.join("-").toLowerCase() };
  if (parts.length === 1 && parts[0].includes("-")) return { region: fallbackRegion, slug: parts[0].toLowerCase() };
  return null;
}

// Personaggio di prova (?demo): Druido con metà del set "economico" addosso.
const DEMO = {
  region: "eu", slug: "demo", name: "Personaggio", surname: "di prova", level: 60,
  class: "Druid", race: "Night Elf", faction: "ALLIANCE", activeSpec: "Restoration", trees: [], equipped: [], demo: true,
};

function fillDemoGear() {
  const sets = state.bis.sets;
  const cheap = sets[sets.length - 1];
  const seen = {};
  state.char.equipped = cheap.rows.filter((_, i) => i % 2 === 0).map((r) => {
    const k = slotKey(r.slot);
    seen[k] = (seen[k] || 0) + 1;
    const e = ent("item", r.entity.id);
    return { slot: k === "FINGER" || k === "TRINKET" ? `${k}_${seen[k]}` : k, id: r.entity.id, name: e.name, quality: Object.keys(QUALITY)[e.quality ?? 1] };
  }).filter((x) => x.slot);
}

async function lookup(region, slug, path, setName) {
  status(`Cerco <b>${esc(slug)}</b> sull'armory…`);
  $("#result").hidden = true;
  try {
    const demo = slug === "demo";
    const [char, guides] = await Promise.all([
      demo ? { ...DEMO } : api({ action: "character", region, slug }),
      state.guides.length ? state.guides : api({ action: "guides" }),
    ]);
    state.char = char;
    state.guides = guides;
    renderCharacter();
    if (demo) {
      state.bis = await api({ action: "bis", path: path || "druid/restoration/bis-gear" });
      fillDemoGear();
    }
    await loadGuide(path || guessGuide(char), setName);
    if (!char.demo) rememberChar(char);
    $("#result").hidden = false;
    $("#empty").hidden = true;
  } catch (e) {
    status(esc(e.message), "error");
  }
}

function saveUrl() {
  if (!state.char) return;
  const p = new URLSearchParams({
    r: state.char.region, c: state.char.slug, g: $("#guide").value,
    s: state.bis.sets[+$("#set").value || 0].name,
  });
  history.replaceState(null, "", `?${p}`);
}

// ---------------- eventi ----------------
$("#lookup").addEventListener("submit", (e) => {
  e.preventDefault();
  const who = parseInput($("#armory").value, $("#region").value);
  if (!who) { status("Non riconosco il link. Incolla l'indirizzo dell'armory Forever oppure scrivi <b>Nome Cognome</b>.", "error"); return; }
  lookup(who.region, who.slug);
});

$("#guide").addEventListener("change", async () => {
  localStorage.setItem(`bistrot:guide:${state.char.region}:${state.char.slug}`, $("#guide").value);
  if (!state.char.demo) rememberChar(state.char);
  try { await loadGuide($("#guide").value); } catch (e) { status(esc(e.message), "error"); }
});
$("#set").addEventListener("change", () => {
  // scelta manuale: la ricordo per questo personaggio e questa guida
  try { const k = setKey($("#guide").value); if (k) localStorage.setItem(k, state.bis.sets[+$("#set").value || 0].name); } catch (_) { /* ok */ }
  state.promoted = null;
  render();
});

// Link condivisibile: ?r=eu&c=nome-cognome&g=druid/restoration/bis-gear&s=...
const q = new URLSearchParams(location.search);
if (q.get("c")) {
  $("#armory").value = q.get("c").replace("-", " ");
  $("#region").value = q.get("r") || "eu";
  lookup(q.get("r") || "eu", q.get("c"), q.get("g"), q.get("s"));
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------------- aggiornamento BiS (estensione BiStrot Helper) ----------------
const EXT_ID = "kammldiiglcgahaeedpblnmocgjbcbpi";
const ZIP_URL = "bistrot-helper.zip";

function extSend(msg) {
  return new Promise((resolve) => {
    try {
      if (!window.chrome?.runtime?.sendMessage) return resolve(null);
      chrome.runtime.sendMessage(EXT_ID, msg, (r) => resolve(chrome.runtime.lastError ? null : r));
    } catch (_) { resolve(null); }
  });
}

const isDesktopChromium = () => !!window.chrome && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

async function showFreshness() {
  try {
    if (!state.guides.length) state.guides = await api({ action: "guides" });
    const last = Math.max(...state.guides.map((g) => +new Date(g.updated_at)).filter((n) => n > 0));
    if (!Number.isFinite(last)) return;
    const days = Math.floor((Date.now() - last) / 864e5);
    const when = new Date(last).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
    const el = $("#freshness");
    el.textContent = `BiS letti da Wowhead il ${when}${days >= 7 ? ` · sono passati ${days} giorni, conviene aggiornarli` : ""}`;
    el.classList.toggle("stale", days >= 7);
  } catch (_) { /* nessuna informazione */ }
}

function installSteps() {
  return `
    <p>L'aggiornamento lo fa la piccola estensione <b>BiStrot Helper</b>: legge le guide di Wowhead dal tuo browser
      (Wowhead non risponde ai server) e le salva su BiStrot. Si installa una volta sola, su Chrome, Edge o Brave da PC.</p>
    <ol>
      <li><a class="btn-link" href="${ZIP_URL}" download>Scarica BiStrot Helper</a> ed estrai lo zip in una cartella che non cancellerai.</li>
      <li>Apri la pagina delle estensioni: scrivi <code>chrome://extensions</code> nella barra degli indirizzi (su Edge <code>edge://extensions</code>).</li>
      <li>Attiva <b>Modalità sviluppatore</b> (in alto a destra; su Edge in basso a sinistra).</li>
      <li>Premi <b>Carica estensione non pacchettizzata</b> e scegli la cartella <code>bistrot-helper</code>.</li>
      <li>Premi l'icona del puzzle 🧩, apri <b>BiStrot Helper</b>, incolla il <b>codice BiStrot</b> e premi Salva.</li>
      <li>Torna qui e <a href="" onclick="location.reload();return false;">ricarica la pagina</a>.</li>
    </ol>`;
}

async function openUpdater() {
  const dlg = $("#updater");
  const body = $("#updBody");
  dlg.showModal();
  if (!isDesktopChromium()) {
    body.innerHTML = `<p>L'aggiornamento si avvia da <b>Chrome, Edge o Brave su PC</b>, con l'estensione BiStrot Helper.</p>
      <p class="meta">I dati sono condivisi: quando qualcuno li aggiorna dal PC, qui li vedi già aggiornati.</p>`;
    return;
  }
  body.innerHTML = `<p class="meta">Cerco l'estensione…</p>`;
  const ping = await extSend({ type: "ping" });
  if (!ping) { body.innerHTML = installSteps(); return; }
  if (!ping.hasCode) {
    body.innerHTML = `<p>BiStrot Helper è installata ✓ ma manca il <b>codice BiStrot</b>.</p>
      <p>Premi l'icona del puzzle 🧩 → <b>BiStrot Helper</b>, incolla il codice e premi Salva. Poi riapri questa finestra.</p>`;
    return;
  }
  const st = await extSend({ type: "status" });
  if (st?.running) return trackUpdate();
  body.innerHTML = `<p>BiStrot Helper è pronta ✓</p>
    <p>Aprirà Wowhead in una scheda in background, leggerà le guide BiS di tutte le classi e le catene di quest,
      poi chiuderà la scheda. Ci vogliono un paio di minuti: puoi continuare a usare il sito.</p>
    <button id="startUpd" type="button">Avvia l'aggiornamento</button>`;
  $("#startUpd").addEventListener("click", async () => { await extSend({ type: "update" }); trackUpdate(); });
}

async function trackUpdate() {
  const body = $("#updBody");
  body.innerHTML = `<p id="updStep">Avvio…</p><div class="bar"><i id="updFill"></i></div><p id="updCount" class="meta"></p>`;
  for (;;) {
    const j = await extSend({ type: "status" });
    if (!j) { body.innerHTML = `<p class="meta">L'estensione non risponde: riprova tra poco.</p>`; return; }
    const pct = j.total ? Math.round((j.current / j.total) * 100) : 3;
    $("#updFill").style.width = `${j.done && !j.error ? 100 : pct}%`;
    $("#updStep").textContent = j.error ? `Errore: ${j.error}` : j.step || "In corso…";
    $("#updCount").textContent = j.total ? `${j.current} di ${j.total}` : "";
    if (j.done) {
      if (!j.error) {
        body.insertAdjacentHTML("beforeend", `<p>✓ BiS aggiornati${j.log?.length ? ` (${j.log.length} avvisi)` : ""}.</p>`);
        state.guides = [];
        await showFreshness();
        if (state.char && state.bis) {
          try { await loadGuide($("#guide").value, state.bis.sets[+$("#set").value || 0].name, true); } catch (_) { /* ok */ }
        }
      }
      return;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
}

$("#openUpdater").addEventListener("click", openUpdater);

// ---------------- addon in gioco ----------------
// Lo zip si costruisce qui: codice dell'addon dal sito + Data.lua sempre aggiornato dal server.
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src; s.onload = res; s.onerror = () => rej(new Error("Non riesco a caricare " + src));
    document.head.appendChild(s);
  });
}
const fmtVer = (v) => { const m = String(v).match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]} UTC` : String(v); };
async function openAddon() {
  $("#addonDlg").showModal();
  $("#addonVer").textContent = "Controllo la versione dei dati…";
  try {
    const v = await api({ action: "addon-version" });
    $("#addonVer").textContent = `Dati attuali: versione ${v.version} (${fmtVer(v.version)}).`;
  } catch (e) { $("#addonVer").textContent = ""; }
}
async function downloadAddon() {
  const b = $("#addonDownload");
  b.disabled = true; b.textContent = "Preparo lo zip...";
  try {
    // lo zip lo prepara il server: codice più recente dal repo + dati aggiornati
    const r = await fetch(`${API}?action=addon-zip&t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error("server non disponibile");
    const blob = await r.blob();
    const ver = ((r.headers.get("Content-Disposition") || "").match(/BiStrot-(\d+)/) || [])[1] || "";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `BiStrot${ver ? "-" + ver : ""}.zip`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    b.textContent = "Scaricato ✓";
  } catch (e) {
    b.textContent = "Errore: " + e.message;
  } finally {
    setTimeout(() => { b.disabled = false; b.textContent = "Scarica l'addon"; }, 3000);
  }
}
$("#openAddon").addEventListener("click", openAddon);
$("#addonDownload").addEventListener("click", downloadAddon);
showFreshness();

// ---------------- reputazioni ----------------
const TIERS = ["hated", "hostile", "unfriendly", "neutral", "friendly", "honored", "revered", "exalted"];
const TIER_IT = ["Odiato", "Ostile", "Inamichevole", "Neutrale", "Amichevole", "Onorato", "Reverito", "Osannato"];

function repBlock(row) {
  const toks = row.sources.flatMap((s) => s.tokens);
  const f = toks.find((t) => t.t === "faction");
  if (!f || !state.char) return "";
  const text = toks.filter((t) => t.t === "text").map((t) => t.v).join(" ").toLowerCase();
  const need = TIERS.findIndex((t) => text.includes(t));
  const r = (state.char.reputations || []).find((x) => x.id === f.id);
  const name = ent("faction", f.id).name || r?.name || "Reputazione";
  if (state.char.demo) return "";
  if (!r) {
    return `<div class="rep"><b>${esc(name)}</b>: fazione non ancora incontrata${need >= 0 ? ` · serve ${TIER_IT[need]}` : ""}</div>`;
  }
  const tier = r.tier ?? TIERS.indexOf(String(r.standing || "").toLowerCase());
  const pct = r.max ? Math.min(100, Math.round((r.value / r.max) * 100)) : 100;
  const done = need >= 0 && tier >= need;
  const goal = need < 0 ? "" : done ? ` · <span class="ok-txt">requisito raggiunto ✓</span>` : ` · serve <b>${TIER_IT[need]}</b>`;
  return `<div class="rep"><div><b>${esc(name)}</b>: ${TIER_IT[tier] || esc(r.standing)} ${r.max ? `${r.value.toLocaleString("it-IT")}/${r.max.toLocaleString("it-IT")}` : ""}${goal}</div>
    <div class="rbar${done ? " done" : ""}"><i style="width:${pct}%"></i></div></div>`;
}

// ---------------- incantamenti ----------------
const normName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

function renderEnchants() {
  const el = $("#enchView");
  const c = state.bis.consumables;
  const secs = (c?.sections || []).filter((s) => s.kind === "enchants");
  if (!secs.length) {
    el.innerHTML = `<section class="card"><h2>Incantamenti</h2><p>La guida Wowhead di questa specializzazione non ha una sezione di incantamenti.</p></section>`;
    return;
  }
  const eq = equippedBySlot(state.char);
  const mh = (eq.MAIN_HAND || [])[0];
  const is2h = mh?.inv === "TWOHWEAPON";
  const PILL = { ok: "✓ Consigliato", alt: "~ Alternativa", other: "Diverso", none: "Manca", empty: "Slot vuoto", skip: "Non serve", na: "—" };
  let tot = 0, good = 0;
  const body = secs.map((s, si) => {
    const ORDER = { none: 0, other: 1, alt: 2, empty: 3, ok: 4, skip: 5, na: 6 };
    const blocks = s.blocks.filter((b) => b.table).map((b) => {
      const items = b.table.rows.map((r) => {
        const label = r[0].filter((t) => t.t === "text").map((t) => t.v).join(" ") || (r[0][0]?.id ? ent(r[0][0].t, r[0][0].id).name : "");
        const key = slotKey(label);
        const recs = r.slice(1).flatMap((cell) => cell.filter((t) => t.t === "spell" || t.t === "item"));
        const best = recs[0];
        const items = key ? (eq[key] || []) : [];
        const ench = items.flatMap((i) => (i.enchantments || []).filter((e) => e.slot !== "TEMPORARY"));
        let st, cur = "";
        if (!key || !recs.length) st = "na";
        else if (key === "MAIN_HAND" && mh && ((/2h|two/i.test(label) && !is2h) || (/1h|one/i.test(label) && is2h))) st = "skip";
        else if (key === "OFF_HAND" && is2h) st = "skip";
        else if (!items.length) st = "empty";
        else if (!ench.length) st = "none";
        else {
          const names = ench.map((e) => normName(e.sourceName));
          if (best && names.includes(normName(ent(best.t, best.id).name))) st = "ok";
          else if (recs.some((t) => names.includes(normName(ent(t.t, t.id).name)))) st = "alt";
          else st = "other";
          cur = ench.map((e) => esc(e.sourceName || e.text)).join(", ");
        }
        if (si === 0 && ["ok", "alt", "other", "none"].includes(st)) { tot++; if (st === "ok" || st === "alt") good++; }
        const curText = st === "none" ? `<span class="muted">nessun incantamento</span>`
          : st === "empty" ? `<span class="muted">slot vuoto</span>`
          : st === "skip" ? `<span class="muted">${key === "OFF_HAND" ? "usi un'arma a due mani" : "non è il tuo tipo di arma"}</span>`
          : cur || `<span class="muted">—</span>`;
        // prima colonna dopo lo slot = consigliato; le altre con la loro intestazione
        const extra = r.slice(2).map((cell, ci) => {
          const txt = renderTokens(cell);
          if (!cell.length || !txt.trim()) return "";
          return `<div class="ench-line"><span class="lbl">${esc(b.table.head[ci + 2] || "")}</span><span>${txt}</span></div>`;
        }).join("");
        const slotName = key ? (SLOT_IT[key] + (/2h|two/i.test(label) ? " (2 mani)" : /1h|one/i.test(label) ? " (1 mano)" : "")) : label;
        const html = `<div class="ench e-${st}">
          <div class="ench-head"><b>${esc(slotName)}</b><span class="pill ${st}">${PILL[st]}</span></div>
          <div class="ench-line"><span class="lbl">Consigliato</span><span>${renderTokens(r[1] || [])}</span></div>
          ${extra}
          ${st === "na" ? "" : `<div class="ench-line"><span class="lbl">Sul tuo pezzo</span><span>${curText}</span></div>`}
        </div>`;
        return { st, html };
      }).sort((x, y) => ORDER[x.st] - ORDER[y.st]);
      const h = b.heading ? `<h3>${esc(b.heading)}</h3>` : "";
      return `${h}<div class="ench-list">${items.map((x) => x.html).join("")}</div>`;
    }).join("");
    if (!blocks) return "";
    return `<section class="card raid"><p class="kind">Incantamenti</p><h2>${esc(s.title)}</h2>${blocks}</section>`;
  }).join("");
  const demo = state.char.demo ? `<p class="meta">Il personaggio di prova non ha incantamenti: prova con un personaggio vero.</p>` : "";
  el.innerHTML = `<section class="card"><div class="ov-head"><div><h2>Incantamenti</h2>
      <p class="muted small">Confronto tra gli incantamenti consigliati da Wowhead e quelli che hai sui pezzi (dall'armory).</p></div>
      <div class="ov-score"><b>${good}<small>/${tot}</small></b><span>come consigliato</span></div></div>
      <div class="pbar"><i class="ok" style="width:${tot ? Math.round((good / tot) * 100) : 0}%"></i></div>
      <p class="meta">Fonte: <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(unesc(c.title) || "guida Wowhead")}</a></p>${demo}</section>${body}`;
}

// ---------------- talenti ----------------
function decodeBuild(code, trees) {
  const segs = code.replace(/_t\d+.*$/, "").replace(/\/.*$/, "").replace(/^[a-z]+/, "").split("-");
  return segs.map((seg, ti) => {
    const order = trees ? [...trees[ti].talents].sort((a, b) => a.row - b.row || a.col - b.col) : [];
    return [...seg].map((d, i) => ({ t: order[i] || null, points: +d }));
  });
}

function renderTalents() {
  const el = $("#talView");
  const tb = state.bis.talentBuilds;
  const tt = state.bis.talentTrees?.trees || null;
  if (!tb?.builds?.length) {
    el.innerHTML = `<section class="card"><h2>Talenti</h2><p>Le build di questa specializzazione non sono ancora state scaricate: premi <b>Aggiorna i BiS</b> in alto.</p></section>`;
    return;
  }
  const cls = state.bis.class;
  const builds = tb.builds.filter((b) => b.cls === cls);
  const list = builds.length ? builds : tb.builds;
  const mine = new Map((state.char.talents || []).map((t) => [t.id, t.rank || 0]));
  const hasMine = mine.size > 0;
  const scored = list.map((b, i) => {
    const dec = decodeBuild(b.code, tt);
    const pts = dec.map((t) => t.reduce((a, x) => a + x.points, 0));
    let diff = 0;
    if (tt) {
      const all = new Map();
      dec.flat().forEach((x) => { if (x.t) all.set(x.t.id, x.points); });
      for (const [id, p] of all) diff += Math.abs(p - (mine.get(id) || 0));
      for (const [id, p] of mine) if (!all.has(id)) diff += p;
    }
    return { b, i, dec, pts, diff };
  });
  const closest = hasMine && tt ? [...scored].sort((a, b) => a.diff - b.diff)[0].i : 0;
  if (state.talSel === undefined || state.talSel >= scored.length || state.talKey !== tb.url) { state.talSel = closest; state.talKey = tb.url; }
  const sel = scored[state.talSel];
  const treeNames = tt ? tt.map((t) => t.name) : ["Albero 1", "Albero 2", "Albero 3"];
  const myPts = tt ? tt.map((t) => t.talents.reduce((a, x) => a + (mine.get(x.id) || 0), 0)) : (state.char.trees || []).map((t) => t.points);

  const chips = scored.map((s) => `<button type="button" class="build${s.i === state.talSel ? " on" : ""}" data-build="${s.i}">
      <b>${esc(s.b.name)}</b><span>${s.pts.join("/")}${s.b.section && !s.b.name.startsWith(s.b.section) ? ` · ${esc(s.b.section)}` : ""}</span>
      ${hasMine && tt && s.i === closest ? '<em>la più vicina a te</em>' : ""}</button>`).join("");

  let detail = "";
  if (tt) {
    const tname = (t) => t.spell
      ? `<a class="wh" href="${whUrl("spell", t.spell)}" target="_blank" rel="noopener" data-wh-rename-link="true">${esc(t.name)}</a>`
      : esc(t.name);
    const add = [], rem = [];
    const cols = sel.dec.map((tree, ti) => {
      const map = new Map(tree.filter((x) => x.t).map((x) => [x.t.id, x.points]));
      const rows = [...tt[ti].talents].sort((a, b) => a.row - b.row || a.col - b.col)
        .map((t) => ({ t, want: map.get(t.id) || 0, have: mine.get(t.id) || 0 }));
      for (const x of rows) {
        if (!hasMine) continue;
        if (x.have < x.want) add.push({ ...x, tree: treeNames[ti] });
        if (x.have > x.want) rem.push({ ...x, tree: treeNames[ti] });
      }
      const lis = rows.filter((x) => x.want).map((x) => {
        const diff = hasMine && x.have !== x.want ? ` <span class="you">tu: ${x.have}</span>` : "";
        const st = !hasMine ? "plan" : x.have === x.want ? "ok" : "missing";
        return `<li class="t-${st}"><span class="tname">${tname(x.t)}</span>${diff}<span class="tn">${x.want}<small>/${x.t.max ?? "?"}</small></span></li>`;
      }).join("");
      return `<div class="tree"><h3>${esc(treeNames[ti] || `Albero ${ti + 1}`)} <span class="muted">${sel.pts[ti]} punti</span></h3>
        <ul class="tlist">${lis || '<li class="muted">nessun punto</li>'}</ul></div>`;
    }).join("");
    const nAdd = add.reduce((s, x) => s + x.want - x.have, 0);
    const nRem = rem.reduce((s, x) => s + x.have - x.want, 0);
    const item = (x, sign) => `<li><span class="tname">${tname(x.t)} <span class="muted">· ${esc(x.tree)}</span></span>
      <b class="${sign > 0 ? "plus" : "minus"}">${sign > 0 ? "+" : "−"}${Math.abs(x.want - x.have)}</b>
      <span class="from">da ${x.have} a ${x.want}</span></li>`;
    let todo;
    if (!hasMine) todo = `<p class="meta">Questo personaggio non ha talenti da confrontare: sotto trovi la build completa.</p>`;
    else if (!add.length && !rem.length) todo = `<p class="ok-txt"><b>✓ I tuoi talenti sono già identici a questa build.</b></p>`;
    else todo = `<div class="tchanges">
        <div class="tc add"><h4>➕ Da aggiungere <span>${nAdd} ${nAdd === 1 ? "punto" : "punti"}</span></h4><ul>${add.map((x) => item(x, 1)).join("") || '<li class="muted">niente</li>'}</ul></div>
        <div class="tc rem"><h4>➖ Da togliere <span>${nRem} ${nRem === 1 ? "punto" : "punti"}</span></h4><ul>${rem.map((x) => item(x, -1)).join("") || '<li class="muted">niente</li>'}</ul></div>
      </div>`;
    detail = `${todo}<details class="fullbuild"${hasMine && (add.length || rem.length) ? "" : " open"}>
        <summary>Build completa, albero per albero <span class="muted">(punti della build / massimo)</span></summary>
        <div class="trees">${cols}</div></details>`;
  } else {
    detail = `<p class="meta">Per il confronto talento per talento servono gli alberi della classe: arrivano con il prossimo "Aggiorna i BiS".</p>`;
  }
  const calc = `https://www.wowhead.com/forever/talent-calc/${encodeURIComponent(sel.b.cls)}/${encodeURIComponent(sel.b.code)}`;
  el.innerHTML = `<section class="card"><div class="ov-head"><div><h2>Talenti</h2>
      <p class="muted small">Le build consigliate da Wowhead confrontate con i talenti del tuo personaggio.</p></div>
      ${hasMine ? `<div class="ov-score"><b>${myPts.join("/")}</b><span>i tuoi punti</span></div>` : ""}</div>
      <div class="builds">${chips}</div>
      <p class="meta">Fonte: <a href="${esc(tb.url)}" target="_blank" rel="noopener">${esc(unesc(tb.title) || "guida Wowhead")}</a></p></section>
    <section class="card"><div class="ov-head"><div><p class="kind">Build</p><h2>${esc(sel.b.name)}</h2></div>
      <a class="btn-link" href="${calc}" target="_blank" rel="noopener">Apri nel calcolatore</a></div>${detail}</section>`;
  el.querySelectorAll("[data-build]").forEach((b) => b.addEventListener("click", () => {
    state.talSel = +b.dataset.build;
    renderTalents();
    refreshTooltips();
  }));
}


// ---------------- i miei personaggi ----------------
const CHARS_KEY = "bistrot:chars";
const CLASS_COLOR = { druid: "#ff7c0a", hunter: "#aad372", mage: "#3fc7eb", paladin: "#f48cba", priest: "#ffffff", rogue: "#fff468", shaman: "#0070dd", warlock: "#8788ee", warrior: "#c69b6d" };
const CLASS_IT = { druid: "Druido", hunter: "Cacciatore", mage: "Mago", paladin: "Paladino", priest: "Sacerdote", rogue: "Ladro", shaman: "Sciamano", warlock: "Stregone", warrior: "Guerriero" };

function loadChars() { try { return JSON.parse(localStorage.getItem(CHARS_KEY) || "[]"); } catch (_) { return []; } }
function saveChars(list) { try { localStorage.setItem(CHARS_KEY, JSON.stringify(list.slice(0, 12))); } catch (_) { /* pieno */ } }

function rememberChar(c) {
  const list = loadChars().filter((x) => !(x.region === c.region && x.slug === c.slug));
  list.unshift({ region: c.region, slug: c.slug, name: c.name, surname: c.surname, cls: (c.class || "").toLowerCase(), level: c.level, at: Date.now() });
  saveChars(list);
  renderChars();
}

function renderChars() {
  const el = $("#myChars");
  const list = loadChars();
  el.hidden = !list.length;
  if (!list.length) { el.innerHTML = ""; return; }
  const cur = state.char ? `${state.char.region}:${state.char.slug}` : "";
  el.innerHTML = `<p class="mychars-title">I tuoi personaggi</p><div class="mychars-list">${list.map((c, i) => `
    <span class="mychar${`${c.region}:${c.slug}` === cur ? " on" : ""}" style="--cc:${CLASS_COLOR[c.cls] || "var(--gold)"}">
      <button type="button" class="mychar-go" data-i="${i}">
        <b>${esc(c.name)}${c.surname ? ` ${esc(c.surname)}` : ""}</b>
        <span>${esc(CLASS_IT[c.cls] || c.cls)} ${esc(c.level ?? "")} · ${esc(c.region.toUpperCase())}</span>
      </button>
      <button type="button" class="mychar-x" data-x="${i}" aria-label="Togli ${esc(c.name)}">×</button>
    </span>`).join("")}</div>`;
  el.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => {
    const c = loadChars()[+b.dataset.i];
    if (!c) return;
    $("#armory").value = `${c.name}${c.surname ? ` ${c.surname}` : ""}`;
    $("#region").value = c.region;
    lookup(c.region, c.slug);
  }));
  el.querySelectorAll("[data-x]").forEach((b) => b.addEventListener("click", () => {
    const list2 = loadChars();
    list2.splice(+b.dataset.x, 1);
    saveChars(list2);
    renderChars();
  }));
}
renderChars();

// ---------------- novità nella lista BiS ----------------
function changesFor(set) {
  const seen = +(localStorage.getItem(`bistrot:seen:${state.bis.path}`) || 0);
  return (state.bis.changes || [])
    .filter((c) => c.set === set.name || c.kind === "set_added" || c.kind === "set_removed")
    .map((c) => ({ ...c, unseen: +c.id > seen }));
}

function changeItem(it) {
  if (!it) return '<span class="muted">—</span>';
  const ico = it.icon ? `<img class="cur-ico" src="https://wow.zamimg.com/images/wow/icons/tiny/${esc(it.icon)}.gif" alt="" width="15" height="15">` : "";
  return `${ico}${link(it.t || "item", it.id, it.name, it.quality, true)}`;
}

function renderNews(set, news) {
  const el = $("#news");
  const unseen = news.filter((c) => c.unseen);
  if (!unseen.length) { el.hidden = true; el.innerHTML = ""; return; }
  const when = new Date(unseen[0].at).toLocaleDateString("it-IT", { day: "numeric", month: "long" });
  const line = (c) => {
    if (c.kind === "set_added") return `<li>Nuova lista nella guida: <b>${esc(c.set)}</b></li>`;
    if (c.kind === "set_removed") return `<li>Lista tolta dalla guida: <b>${esc(c.set)}</b></li>`;
    if (c.kind === "added") return `<li><span class="chip">${esc(c.slot)}</span> nuovo: ${changeItem(c.to)}</li>`;
    if (c.kind === "removed") return `<li><span class="chip">${esc(c.slot)}</span> tolto: ${changeItem(c.from)}</li>`;
    return `<li><span class="chip">${esc(c.slot)}</span> ${changeItem(c.from)} <span class="arrow">→</span> ${changeItem(c.to)}</li>`;
  };
  el.hidden = false;
  el.innerHTML = `<div class="ov-head"><div><p class="kind">🆕 Novità</p><h2>La lista BiS è cambiata</h2>
      <p class="muted small">Wowhead ha modificato "${esc(set.name)}" (ultimo cambio rilevato il ${when}).</p></div>
      <button type="button" id="newsSeen" class="ghost">Ho visto</button></div>
    <ul class="news-list">${unseen.map(line).join("")}</ul>`;
  $("#newsSeen").addEventListener("click", () => {
    const max = Math.max(...(state.bis.changes || []).map((c) => +c.id));
    localStorage.setItem(`bistrot:seen:${state.bis.path}`, String(max));
    render();
  });
}

// ---------------- statistiche e valore dei pezzi ----------------
// Il valore è una STIMA: peso dalla posizione nella priorità di Wowhead × "costo" della
// statistica sugli oggetti (1 di rating vale meno di 1 % di critico, ecc.).
const STAT_COST = { str: 1, agi: 1, sta: 1, int: 1, spi: 1, sp: 0.86, heal: 0.45, spelldmg: 0.86, crit: 1, hit: 1, haste: 1, mp5: 2.5, ap: 0.5, def: 1, dodge: 1, parry: 1, block: 1, blockval: 0.65, exp: 1, splpen: 0.8, armor: 0.07 };
const STAT_IT = { str: "Forza", agi: "Agilità", sta: "Stamina", int: "Intelletto", spi: "Spirito", sp: "Potere magico", heal: "Cure", spelldmg: "Danno magico", crit: "Critico", hit: "Colpire", haste: "Celerità", mp5: "Mana ogni 5 s", ap: "Potere d'attacco", def: "Difesa", dodge: "Schivata", parry: "Parata", block: "Blocco", blockval: "Valore di blocco", exp: "Expertise", splpen: "Penetrazione", armor: "Armatura", wskill: "Abilità con l'arma", avoid: "Elusione" };
// stat della priorità → statistiche degli oggetti che la forniscono
const PRIO_TO_ITEM = { heal: ["heal", "sp"], sp: ["sp", "spelldmg"], ap: ["ap"], avoid: ["dodge", "parry"], wskill: [] };

function blizzStatsToKeys(stats) {
  const out = {};
  const add = (k, v) => { out[k] = (out[k] || 0) + v; };
  for (const [t, v] of Object.entries(stats || {})) {
    const T = t.toUpperCase();
    if (T === "INTELLECT") add("int", v); else if (T === "STAMINA") add("sta", v); else if (T === "SPIRIT") add("spi", v);
    else if (T === "STRENGTH") add("str", v); else if (T === "AGILITY") add("agi", v);
    else if (T === "SPELL_POWER") add("sp", v); else if (T === "SPELL_HEALING_DONE") add("heal", v); else if (T === "SPELL_DAMAGE_DONE") add("spelldmg", v);
    else if (/CRIT/.test(T)) add("crit", v); else if (/HIT/.test(T)) add("hit", v); else if (/HASTE/.test(T)) add("haste", v);
    else if (/ATTACK_POWER/.test(T)) add("ap", v); else if (/DEFENSE/.test(T)) add("def", v); else if (/DODGE/.test(T)) add("dodge", v);
    else if (/PARRY/.test(T)) add("parry", v); else if (T === "BLOCK_VALUE") add("blockval", v); else if (/BLOCK/.test(T)) add("block", v);
    else if (/EXPERTISE/.test(T)) add("exp", v); else if (/PENETRATION/.test(T)) add("splpen", v);
    else if (/MANA_REGEN|MP5/.test(T)) add("mp5", v); else if (T === "ARMOR") add("armor", v);
  }
  return out;
}

const isCasterPrio = (list) => list.items.some((x) => (x.stats || [x.stat]).some((s) => s === "sp" || s === "heal"));

// Valore attuale del personaggio per una voce con cap (Difesa, Colpire %, Expertise).
function capCurrent(item, caster) {
  const st = state.char?.statistics;
  if (!st || !item.cap) return null;
  if (item.stat === "def") return st.defense;
  if (item.stat === "hit") return caster ? st.spellHit : st.meleeHit;
  if (item.stat === "exp") return st.expertise;
  return null;
}

function currentPrioList() {
  const sp = state.bis?.statPriority;
  if (!sp?.lists?.length) return null;
  const i = Math.min(state.prioSel || 0, sp.lists.length - 1);
  return sp.lists[i];
}

// Pesi per statistica degli oggetti, tenendo conto dei cap già raggiunti.
function statWeights(list) {
  if (!list) return null;
  const caster = isCasterPrio(list);
  const items = list.items.filter((x) => x.stat);
  const n = items.length;
  const w = {};
  items.forEach((it, i) => {
    const weight = n > 1 ? 1 - (0.7 * i) / (n - 1) : 1;
    const keys = (it.stats?.length ? it.stats : [it.stat]).flatMap((k) => PRIO_TO_ITEM[k] || [k]);
    const cur = capCurrent(it, caster);
    let ww = weight;
    if (it.cap && !it.after && cur !== null && cur >= it.cap.value) {
      // cap raggiunto: vale come la voce "dopo il cap", se c'è, altrimenti poco
      const later = items.slice(i + 1).find((x) => x.stat === it.stat && x.after);
      ww = later ? 1 - (0.7 * items.indexOf(later)) / Math.max(1, n - 1) : 0.1;
    }
    if (it.after) {
      if (cur !== null && it.cap && cur < it.cap.value) return; // non ancora al cap: conta la voce "prima"
    }
    for (const k of keys) if (w[k] === undefined || ww > w[k]) w[k] = ww;
  });
  return w;
}

function scoreStats(stats, w) {
  let s = 0;
  for (const [k, v] of Object.entries(stats || {})) if (w[k]) s += v * (STAT_COST[k] ?? 1) * w[k];
  return s;
}

// Guadagno stimato di ogni riga mancante, in % sul valore dell'equipaggiamento attuale.
function computeGains(rows) {
  const w = statWeights(currentPrioList());
  if (!w || !state.char?.equipped?.length || state.char.demo) return null;
  const total = state.char.equipped.reduce((a, it) => a + scoreStats(blizzStatsToKeys(it.stats), w), 0);
  if (!total) return null;
  const gains = {};
  for (const r of rows) {
    if (r.status === "ok") continue;
    const bis = ent("item", r.row.entity.id).stats;
    if (!bis) continue;
    const cur = r.twoHand ? 0 : (r.current[0] ? scoreStats(blizzStatsToKeys(r.current[0].stats), w) : 0);
    gains[r.idx] = ((scoreStats(bis, w) - cur) / total) * 100;
  }
  return gains;
}

const gainChip = (g) => g === undefined ? "" : g > 0.05
  ? `<span class="chip gain">+${g.toFixed(1)}%</span>` : `<span class="chip">≈ 0</span>`;

// ---------------- scheda Statistiche ----------------
function renderStats() {
  const el = $("#statView");
  const sp = state.bis.statPriority;
  if (!sp?.lists?.length) {
    el.innerHTML = `<section class="card"><h2>Statistiche</h2><p>La priorità delle statistiche di questa specializzazione non è ancora stata scaricata: premi <b>Aggiorna i BiS</b>.</p></section>`;
    return;
  }
  const list = currentPrioList();
  const caster = isCasterPrio(list);
  const st = state.char.statistics || {};
  // somme: equipaggiamento attuale vs set BiS scelto
  const mine = {};
  for (const it of state.char.equipped || []) for (const [k, v] of Object.entries(blizzStatsToKeys(it.stats))) mine[k] = (mine[k] || 0) + v;
  const bis = {};
  const set = state.bis.sets[+$("#set").value || 0];
  for (const r of set.rows) for (const [k, v] of Object.entries(ent("item", r.row?.entity?.id ?? r.entity.id).stats || {})) bis[k] = (bis[k] || 0) + v;
  const sum = (obj, keys) => keys.reduce((a, k) => a + (obj[k] || 0), 0);

  // totale dal pannello del personaggio (con talenti e bonus), per statistica
  const panel = (k) => {
    const pct = (v) => (v === null || v === undefined ? null : `${(+v).toFixed(1)}%`);
    switch (k) {
      case "spi": return st.spi; case "int": return st.int; case "sta": return st.sta; case "str": return st.str; case "agi": return st.agi;
      case "heal": return st.heal !== null && st.heal !== undefined ? `+${st.heal}` : null;
      case "sp": return st.sp !== null && st.sp !== undefined ? `+${st.sp}` : null;
      case "crit": return pct(caster ? st.spellCrit : st.meleeCrit);
      case "haste": return pct(caster ? st.spellHaste : st.meleeHaste);
      case "hit": return pct(caster ? st.spellHit : st.meleeHit);
      case "mp5": return st.mp5Combat !== null && st.mp5Combat !== undefined ? `${st.mp5Combat} in combattimento (${st.mp5} fuori)` : null;
      case "ap": return st.ap; case "armor": return st.armor; case "def": return st.defense; case "exp": return st.expertise;
      case "dodge": return pct(st.dodge); case "parry": return pct(st.parry); case "block": return pct(st.block);
      default: return null;
    }
  };
  const fmt = (n) => (+n).toLocaleString("it-IT", { maximumFractionDigits: 2 });

  const rows = list.items.map((it, i) => {
    const keys = it.stat ? (it.stats?.length ? it.stats : [it.stat]).flatMap((k) => PRIO_TO_ITEM[k] || [k]) : [];
    const m = sum(mine, keys), b = sum(bis, keys);
    let goal = "", pct = null, big = false;
    if (it.cap) {
      // obiettivo = cap della guida, confrontato con il valore del personaggio
      const cur = capCurrent(it, caster);
      const unit = it.cap.unit === "%" ? "%" : "";
      if (cur === null || cur === undefined) {
        goal = `<div class="goal"><span class="g-target">Cap <b>${fmt(it.cap.value)}${unit}</b></span><span class="muted">il tuo valore non è disponibile dall'armory</span></div>`;
      } else if (it.after) {
        goal = `<div class="goal"><span class="g-target">Oltre il cap di ${fmt(it.cap.value)}${unit}</span><span>hai <b>${fmt(cur)}${unit}</b>${cur >= it.cap.value ? " · vale ora" : " · conta dopo aver raggiunto il cap"}</span></div>`;
      } else {
        const ok = cur >= it.cap.value;
        pct = Math.min(100, Math.round((cur / it.cap.value) * 100));
        goal = `<div class="goal ${ok ? "reached" : ""}">
          <span class="g-now">Hai <b>${fmt(cur)}${unit}</b></span><span class="g-arrow">→</span>
          <span class="g-target">Cap <b>${fmt(it.cap.value)}${unit}</b></span>
          <span class="g-left">${ok ? "✓ raggiunto" : `mancano <b>${fmt(it.cap.value - cur)}${unit}</b>`}</span></div>
          <div class="rbar${ok ? " done" : ""}"><i style="width:${pct}%"></i></div>`;
        pct = null; // i cap non entrano nell'avviso "dove sei indietro"
      }
    } else if (keys.length && b > 0) {
      // obiettivo = quanto ne avresti con il set BiS (somma dei pezzi)
      pct = Math.min(100, Math.round((m / b) * 100));
      big = b >= 20;
      const ok = m >= b;
      goal = `<div class="goal ${ok ? "reached" : ""}">
        <span class="g-now">Hai <b>${fmt(m)}</b></span><span class="g-arrow">→</span>
        <span class="g-target">Obiettivo <b>${fmt(b)}</b></span>
        <span class="g-left">${ok ? "✓ già oltre" : `mancano <b>${fmt(b - m)}</b>`}</span></div>
        <div class="rbar${pct >= 90 ? " done" : ""}"><i style="width:${pct}%"></i></div>
        <div class="g-note">dai pezzi indossati · obiettivo = pezzi del set BiS</div>`;
    }
    const tot = it.stat ? panel(it.stat) : null;
    const totHtml = tot !== null && tot !== undefined && tot !== "" ? `<div class="g-note">Nel personaggio (con talenti e bonus): <b>${esc(String(typeof tot === "number" ? fmt(tot) : tot))}</b></div>` : "";
    return { i, it, pct, big, html: `<li class="prio">
      <span class="num">${i + 1}</span>
      <div class="prio-main"><div class="prio-title"><b>${esc(it.text)}</b>${it.stat && STAT_IT[it.stat] && STAT_IT[it.stat].toLowerCase() !== it.text.toLowerCase() ? `<span class="muted small">${esc(STAT_IT[it.stat])}</span>` : ""}</div>
      ${goal}${totHtml}</div></li>` };
  });
  const weak = rows.slice(0, 6).filter((r) => r.pct !== null && r.pct < 75 && r.big).sort((a, b) => a.pct - b.pct).slice(0, 2);
  const weakHtml = weak.length
    ? `<p class="weak">⚠️ Dove sei più indietro: ${weak.map((r) => `<b>${esc(r.it.text)}</b> (${r.pct}% dell'obiettivo)`).join(", ")}.</p>` : "";
  const chips = sp.lists.length > 1 ? `<div class="builds">${sp.lists.map((l, i) => `<button type="button" class="build${l === list ? " on" : ""}" data-prio="${i}"><b>${esc(l.name)}</b><span>${l.items.length} voci</span></button>`).join("")}</div>` : "";
  const hasCaps = list.items.some((x) => x.cap);
  el.innerHTML = `<section class="card"><h2>Statistiche</h2>
      <p class="muted small">In ordine di importanza secondo Wowhead. Per ogni statistica: quanto ne hai e l'obiettivo da raggiungere
      ${hasCaps ? "(il <b>cap</b> indicato dalla guida, oppure quanto ne avresti con il set BiS)" : "(quanto ne avresti con il set BiS: questa specializzazione non ha cap nella guida)"}.</p>
      ${chips}${weakHtml}
      <p class="meta">Fonte: <a href="${esc(sp.url)}" target="_blank" rel="noopener">${esc(unesc(sp.title) || "guida Wowhead")}</a> · set BiS: ${esc(set.name)}</p></section>
    <section class="card"><ol class="prio-list">${rows.map((r) => r.html).join("")}</ol>
      <p class="meta">Il "+X%" sui pezzi nella scheda Equipaggiamento è una stima basata su quest'ordine.</p></section>`;
  el.querySelectorAll("[data-prio]").forEach((b) => b.addEventListener("click", () => { state.prioSel = +b.dataset.prio; render(); }));
}


// ---------------- gilda: istanze da fare insieme ----------------
async function loadGuild(force = false) {
  const el = $("#guildView");
  const c = state.char;
  if (!c || c.demo) { el.innerHTML = `<section class="card"><h2>Gilda</h2><p>Apri un personaggio vero per vedere la sua gilda.</p></section>`; return; }
  const key = `${c.region}:${c.slug}`;
  if (!force && state.guild?.key === key) { renderGuild(); return; }
  el.innerHTML = `<section class="card"><h2>Gilda</h2><p class="muted">Leggo dall'armory i personaggi di livello 60 della gilda e cosa manca a ognuno…</p></section>`;
  try {
    const g = await api({ action: "guild", region: c.region, slug: c.slug });
    state.guild = { key, data: g };
    renderGuild();
  } catch (e) {
    el.innerHTML = `<section class="card"><h2>Gilda</h2><p>${esc(e.message)}</p></section>`;
  }
}

function renderGuild() {
  const el = $("#guildView");
  const g = state.guild.data;
  const people = g.people || [];
  const color = (cls) => CLASS_COLOR[cls] || "var(--gold)";
  const nameChip = (p, extra = "") => `<span class="gm" style="--cc:${color(p.cls)}">${esc(p.name)}${extra}</span>`;
  const needers = (z) => z.needers ?? z.members.length;
  const shared = g.zones.filter((z) => needers(z) >= 2);
  const solo = g.zones.filter((z) => needers(z) < 2);
  const optTag = (m) => (m.need === 0 ? ' <span class="gz-opt">(Opzionale)</span>' : "");
  const itemHtml = (it) => `<span class="gz-item${it.optional ? " opt" : ""}">${it.icon ? `<img class="cur-ico" src="https://wow.zamimg.com/images/wow/icons/tiny/${esc(it.icon)}.gif" alt="" width="15" height="15">` : ""}${link("item", it.id, it.name, it.quality, true)}${it.boss ? ` <span class="muted small">· ${esc(it.boss)}</span>` : it.anyWing ? ` <span class="muted small">· drop casuale, in tutte le ali</span>` : ""}${it.optional ? ` <span class="gz-opt">💡 opzionale${it.instead ? `, più facile di ${esc(it.instead)}` : ""}</span>` : ""}</span>`;
  const zoneCard = (z, open) => `<details class="gz"${open ? " open" : ""}>
      <summary>
        <span class="gz-main"><b>${esc(z.name)}</b>
          <span class="muted small">${plural(needers(z), "persona", "persone")} · ${plural(z.pieces, "pezzo", "pezzi")}${z.optional ? ` · ${z.optional} opzional${z.optional === 1 ? "e" : "i"}` : ""}</span></span>
        <span class="gz-who">${z.members.map((m) => m.need === 0 ? `<span class="gm opt" style="--cc:${color(m.cls)}">${esc(m.name)} <i>(Opzionale)</i></span>` : nameChip(m, ` <b>${m.need ?? m.items.length}</b>`)).join("")}</span>
      </summary>
      <div class="gz-body">${z.members.map((m) => `<div class="gz-member"><div class="gz-mname" style="color:${color(m.cls)}">${esc(m.name)}${optTag(m)}</div>
        <div class="gz-items">${m.items.map(itemHtml).join("")}</div></div>`).join("")}
      </div></details>`;
  const when = new Date(g.at).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  el.innerHTML = `<section class="card"><div class="ov-head"><div><p class="kind">👥 Gilda</p><h2>${esc(g.guild.name)}</h2>
      <p class="muted small">${plural(people.length, "personaggio", "personaggi")} di livello ${g.level} su ${g.rosterSize} membri · letti alle ${when}${g.hidden ? ` · ${g.hidden} con profilo non visibile` : ""}</p></div>
      <button type="button" id="guildReload" class="ghost">Aggiorna</button></div>
      <div class="gpeople">${people.map((p) => `<button type="button" class="gp" data-slug="${esc(p.slug)}" style="--cc:${color(p.cls)}">
        <b>${esc(p.name)}</b><span>${esc(cap((p.spec || "").replace(/-/g, " ")))} ${esc(CLASS_IT[p.cls] || "")}</span>
        <span class="gp-bis">BiS ${p.have}/${p.total}${p.promotedFrom ? ` · ${esc(p.setName)}` : ""}</span></button>`).join("")}</div>
      <p class="meta">Tocca un nome per aprire il suo menù BiS. Liste: la Pre-Raid della specializzazione di ognuno (dedotta dai talenti); chi l'ha completata passa alla lista successiva (es. Phase 1).</p></section>
    <section class="card"><h2>Istanze da fare insieme</h2>
      <p class="muted small">Prima quelle dove servono pezzi a più persone. <b>(Opzionale)</b> = chi lì può prendere un'alternativa più facile a un suo pezzo difficile (reputazione alta, drop raro o casuale).</p>
      ${shared.length ? `<div class="gzones">${shared.map((z, i) => zoneCard(z, i === 0)).join("")}</div>` : `<p>Nessuna istanza serve a più di una persona in questo momento.</p>`}
      ${solo.length ? `<details class="catalog"><summary>Istanze che servono a una persona sola (${solo.length})</summary><div class="gzones">${solo.map((z) => zoneCard(z, false)).join("")}</div></details>` : ""}
    </section>`;
  $("#guildReload").addEventListener("click", () => loadGuild(true));
  el.querySelectorAll("[data-slug]").forEach((b) => b.addEventListener("click", () => {
    const p = people.find((x) => x.slug === b.dataset.slug);
    if (!p) return;
    $("#armory").value = `${p.name}${p.surname ? ` ${p.surname}` : ""}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
    lookup(state.char.region, p.slug, p.path || undefined);
  }));
  refreshTooltips();
}


// ---------------- pezzi difficili e alternative più facili ----------------
// Difficile = reputazione alta non ancora raggiunta, drop casuale/BoE, PvP, Black Market,
// oppure drop raro (< 5% secondo Wowhead). Le alternative vengono dalle classifiche per slot
// della guida e dagli altri set (es. "Low Effort"), valutate con la priorità delle statistiche.
function difficulty(row) {
  const srcs = row.sources || [];
  const first = srcs[0]?.kind;
  const toks = srcs.flatMap((s) => s.tokens);
  const text = toks.filter((t) => t.t === "text").map((t) => t.v).join(" ").toLowerCase();
  const f = toks.find((t) => t.t === "faction");
  if (first === "reputation" || (f && srcs.length === 1)) {
    const need = TIERS.findIndex((t) => text.includes(t));
    const name = f ? (ent("faction", f.id).name || "la fazione") : "la fazione";
    const r = f && (state.char?.reputations || []).find((x) => x.id === f.id);
    const tier = r ? (r.tier ?? TIERS.indexOf(String(r.standing || "").toLowerCase())) : 3;
    if (need >= 6 && tier < need) return { kind: "rep", reason: `serve ${TIER_IT[need]} con ${name} (${r ? `sei ${TIER_IT[tier]}` : "mai incontrata"})` };
    if (need < 0 && first === "reputation" && !r) return { kind: "rep", reason: `reputazione con ${name}` };
  }
  if (first === "pvp") return { kind: "pvp", reason: "grado PvP" };
  if (first === "blackmarket") return { kind: "bm", reason: "Black Market" };
  if (first === "zonedrop" || /world drop|world boe|\bboe\b/.test(text)) return { kind: "random", reason: "drop casuale, non da un boss preciso" };
  const it = row.entity?.t === "item" ? state.bis.items?.[row.entity.id] : null;
  if (first === "drop" && typeof it?.dropPct === "number" && it.dropPct < 5) {
    const who = it.droppedBy?.[0]?.name;
    return { kind: "rare", reason: `drop raro: ${String(it.dropPct).replace(".", ",")}%${who ? ` da ${who}` : ""}` };
  }
  return null;
}

const RANK_ORDER = (r) => (/^bis/i.test(r) ? 0 : /great/i.test(r) ? 1 : /good/i.test(r) ? 2 : 3);

function easyAlternative(row, key, setRows) {
  if (!key) return null;
  const w = statWeights(currentPrioList());
  const taken = new Set(setRows.filter((r) => slotKey(r.slot) === key && r.entity?.t === "item").map((r) => r.entity.id));
  const cand = new Map();
  for (const g of state.bis.rankings || []) {
    if (slotKey(g.group) !== key) continue;
    for (const x of g.items) if (x.entity.t === "item") cand.set(x.entity.id, { entity: x.entity, sources: x.sources, rank: x.rank });
  }
  for (const s of state.bis.sets) for (const r of s.rows) {
    if (slotKey(r.slot) === key && r.entity?.t === "item" && !cand.has(r.entity.id)) cand.set(r.entity.id, { entity: r.entity, sources: r.sources, rank: s.name });
  }
  for (const id of taken) cand.delete(id);
  const bisStats = ent("item", row.entity.id).stats;
  const bisScore = w && bisStats ? scoreStats(bisStats, w) : null;
  const EASY_KINDS = new Set(["drop", "quest", "craft", "vendor", "token", "reputation"]);
  const list = [...cand.values()]
    .filter((x) => EASY_KINDS.has(x.sources?.[0]?.kind) && !difficulty(x))
    .filter((x) => {
      const toks = x.sources.flatMap((s) => s.tokens);
      const inst = instanceOf(toks, { zone: (id) => ent("zone", id).name, npc: (id) => ent("npc", id).name });
      return !RAID_RE.test(inst?.name || "") && !RAID_RE.test(toks.filter((t) => t.t === "text").map((t) => t.v).join(" "));
    })
    .map((x) => {
      const st = ent("item", x.entity.id).stats;
      const sc = w && st ? scoreStats(st, w) : null;
      return { ...x, score: sc, pct: bisScore && sc !== null ? Math.round((sc / bisScore) * 100) : null };
    })
    // oltre il 100% del BiS di solito è roba di una fase successiva (raid, contenuti nuovi): non è "più facile"
    .filter((x) => x.pct === null || x.pct <= 100);
  list.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || RANK_ORDER(a.rank) - RANK_ORDER(b.rank));
  return list[0] || null;
}

// Set "effettivo": in modalità facile i pezzi difficili sono sostituiti dall'alternativa.
function effectiveSet(set) {
  const easy = !!state.easy;
  let replaced = 0;
  const rows = set.rows.map(resolveSources).map((row) => {
    const d = difficulty(row);
    if (!d) return row;
    const alt = easyAlternative(row, slotKey(row.slot), set.rows);
    const info = { ...row, hard: d, easyAlt: alt };
    if (!easy || !alt) return info;
    replaced++;
    return { slot: row.slot, entity: alt.entity, alts: [alt.entity.id], sources: alt.sources, easyFrom: { row, hard: d, pct: alt.pct, rank: alt.rank } };
  });
  return { ...set, rows, replaced };
}

function hardBlock(row) {
  if (row.easyFrom) {
    const f = row.easyFrom;
    return `<div class="easy"><b>💡 Alternativa più facile</b> al posto di ${entLink("item", f.row.entity.id, true)}
      <span class="muted">(${esc(f.hard.reason)})</span>${f.pct ? ` · vale circa il <b>${f.pct}%</b> del BiS` : ""}${f.rank ? ` · ${esc(f.rank)} su Wowhead` : ""}</div>`;
  }
  if (!row.hard) return "";
  const alt = row.easyAlt;
  const altHtml = alt ? `<div class="easy"><b>💡 Più facile:</b> ${icon(alt.entity.id) ? `<img class="cur-ico" src="https://wow.zamimg.com/images/wow/icons/tiny/${esc(ent("item", alt.entity.id).icon)}.gif" alt="" width="15" height="15">` : ""}${entLink("item", alt.entity.id, true)}
      ${alt.pct ? ` · circa il <b>${alt.pct}%</b> del valore` : ""}${alt.rank ? ` <span class="muted">(${esc(alt.rank)})</span>` : ""}
      <div class="muted small">${renderTokens(alt.sources?.[0]?.tokens || [])}</div></div>` : "";
  return `<div class="hard">⚠️ <b>Difficile:</b> ${esc(row.hard.reason)}</div>${altHtml}`;
}


// ---------------- fonti "Unknown" della guida ----------------
// Alcune liste (es. Phase 1) scrivono "Unknown": la fonte vera si legge dalla pagina
// Wowhead dell'oggetto (quest che lo dà, boss che lo droppa, venditore).
function addEnt(type, id, name) {
  if (!id || !name) return;
  const E = (state.bis.entities ||= {});
  const m = (E[type] ||= {});
  if (!m[id]?.name) m[id] = { ...(m[id] || {}), name };
}

function resolveSources(row) {
  const k = row.sources?.[0]?.kind;
  if (k && k !== "unknown" && k !== "other") return row;
  if (row.entity?.t !== "item") return row;
  const it = state.bis.items?.[row.entity.id];
  if (!it) return row;
  addEnt("item", row.entity.id, it.name);
  const sources = [];
  if (it.rewardFrom?.length) {
    const q = pickSide(it.rewardFrom);
    addEnt("quest", q.id, q.name);
    sources.push({ kind: "quest", tokens: [{ t: "quest", id: q.id }] });
  }
  const craft = (it.crafted || [])[0];
  const sp = craft && state.bis.spells?.[craft.spell];
  if (!sources.length && craft) {
    addEnt("spell", craft.spell, craft.name || sp?.name);
    const SKILL = { 164: "Blacksmithing", 165: "Leatherworking", 171: "Alchemy", 197: "Tailoring", 202: "Engineering", 333: "Enchanting", 755: "Jewelcrafting" };
    if (craft.skill) addEnt("skill", craft.skill, SKILL[craft.skill]);
    const toks = [{ t: "spell", id: craft.spell }];
    if (craft.skill) toks.push({ t: "text", v: "(" }, { t: "skill", id: craft.skill }, { t: "text", v: ")" });
    if (sp?.reagents?.length) {
      toks.push({ t: "text", v: ":" });
      sp.reagents.forEach((r, i) => { addEnt("item", r.id, r.name); if (i) toks.push({ t: "text", v: "," }); toks.push({ t: "item", id: r.id, qty: r.qty > 1 ? r.qty : undefined }); });
    }
    sources.push({ kind: "craft", tokens: toks });
  }
  const boss = (it.droppedBy || []).find((d) => d.boss) || (it.droppedBy || [])[0];
  if (!sources.length && boss) {
    addEnt("npc", boss.id, boss.name);
    const zn = boss.zone && state.bis.zoneNames?.[boss.zone];
    if (zn) addEnt("zone", boss.zone, zn);
    const toks = [{ t: "npc", id: boss.id }];
    if (zn) toks.push({ t: "text", v: "(" }, { t: "zone", id: boss.zone }, { t: "text", v: ")" });
    if (boss.pct) toks.push({ t: "text", v: `· ${String(boss.pct).replace(".", ",")}%` });
    sources.push({ kind: "drop", tokens: toks });
  }
  if (!sources.length && it.soldBy?.length) {
    const v = it.soldBy[0];
    addEnt("npc", v.id, v.name);
    sources.push({ kind: "vendor", tokens: [{ t: "npc", id: v.id }] });
  }
  // dentro un pacchetto: la fonte è quella del pacchetto (quest o venditore)
  if (!sources.length && it.containedIn?.length) {
    const b = it.containedIn[0];
    addEnt("item", b.id, b.name);
    const box = state.bis.items?.[b.id];
    if (box?.rewardFrom?.length) {
      const q = pickSide(box.rewardFrom);
      addEnt("quest", q.id, q.name);
      sources.push({ kind: "quest", tokens: [{ t: "quest", id: q.id }, { t: "text", v: "· nel pacchetto" }, { t: "item", id: b.id }] });
    } else if (box?.soldBy?.length) {
      addEnt("npc", box.soldBy[0].id, box.soldBy[0].name);
      sources.push({ kind: "vendor", tokens: [{ t: "npc", id: box.soldBy[0].id }, { t: "text", v: "· nel pacchetto" }, { t: "item", id: b.id }] });
    } else {
      sources.push({ kind: "other", tokens: [{ t: "text", v: "Dentro" }, { t: "item", id: b.id }] });
    }
  }
  return sources.length ? { ...row, sources, resolved: true } : row;
}

// Oggetti da portare per una quest (es. il token del tier) e da chi si prendono.
function questRequires(q) {
  if (!q?.requires?.length) return "";
  const lines = q.requires.map((r) => {
    const s = (q.reqSources || []).find((x) => x.item === r.name);
    const it = state.bis.items?.[r.id];
    const d = (it?.droppedBy || []).find((x) => x.boss) || it?.droppedBy?.[0];
    const zn = d?.zone && state.bis.zoneNames?.[d.zone];
    const from = s ? `da ${link("npc", s.npcId, s.npc)}${s.zone ? ` (${esc(s.zone)})` : ""}`
      : d ? `drop da ${link("npc", d.id, d.name)}${zn ? ` (${esc(zn)})` : ""}${d.pct ? ` · ${String(d.pct).replace(".", ",")}%` : ""}`
      : it?.soldBy?.length ? `venduto da ${link("npc", it.soldBy[0].id, it.soldBy[0].name)}` : "";
    return `<li>${link("item", r.id, r.name)}${r.qty > 1 ? ` ×${r.qty}` : ""}${from ? ` <span class="muted small">— ${from}</span>` : ""}</li>`;
  });
  return `<div class="sub"><p class="sub-title">Da portare per completarla</p><ul class="reqs">${lines.join("")}</ul></div>`;
}
