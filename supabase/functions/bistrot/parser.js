// BiStrot - parser delle guide BiS di Wowhead (WoW: Forever).
// Puro JavaScript, senza DOM: gira in Deno (Edge Function), Node e browser.

const GATHERER_TYPES = {
  1: "npc", 2: "object", 3: "item", 4: "itemset", 5: "quest",
  6: "spell", 7: "zone", 8: "faction", 15: "skill",
};

// Legge una stringa JSON che inizia a `start` (sul carattere ").
function readJsonString(text, start) {
  let i = start + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") { i += 2; continue; }
    if (c === '"') break;
    i++;
  }
  return JSON.parse(text.slice(start, i + 1));
}

// Legge un oggetto JSON bilanciato che inizia a `start` (sul carattere {).
function readJsonObject(text, start) {
  let depth = 0, i = start, inStr = false;
  for (; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") { i++; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) break; }
  }
  return JSON.parse(text.slice(start, i + 1));
}

export function extractMarkup(html) {
  // Il corpo della guida è quello che contiene la sezione dei set BiS.
  const re = /WH\.markup\.printHtml\(\s*"/g;
  let m, best = "";
  while ((m = re.exec(html))) {
    const s = readJsonString(html, m.index + m[0].length - 1);
    if (s.length > best.length) best = s;
  }
  return best;
}

export function extractEntities(html) {
  const out = {};
  const re = /WH\.Gatherer\.addData\(\s*(\d+)\s*,\s*\d+\s*,\s*\{/g;
  let m;
  while ((m = re.exec(html))) {
    const type = GATHERER_TYPES[m[1]];
    if (!type) continue;
    let data;
    try { data = readJsonObject(html, m.index + m[0].length - 1); } catch { continue; }
    out[type] ||= {};
    for (const [id, v] of Object.entries(data)) {
      const e = { name: v.name_enus || v.name || "" };
      if (v.icon) e.icon = v.icon;
      if (v.quality !== undefined) e.quality = v.quality;
      if (v.jsonequip && v.jsonequip.slotbak) e.inv = v.jsonequip.slotbak;
      if (v.jsonequip && v.jsonequip.reqlevel) e.reqlevel = v.jsonequip.reqlevel;
      if (v.jsonequip && type === "item") {
        const st = itemStats(v.jsonequip);
        if (Object.keys(st).length) e.stats = st;
      }
      out[type][id] = { ...(out[type][id] || {}), ...e };
    }
  }
  return out;
}

// Trova i blocchi [tag ...]...[/tag] di primo livello, gestendo l'annidamento.
function findBlocks(text, tag) {
  const blocks = [];
  const open = new RegExp(`\\[${tag}(?=[\\s\\]=])([^\\]]*)\\]`, "gi");
  const anyTag = new RegExp(`\\[(\\/?)${tag}(?=[\\s\\]=])([^\\]]*)\\]`, "gi");
  let m;
  while ((m = open.exec(text))) {
    let depth = 0, j;
    anyTag.lastIndex = m.index;
    let t;
    while ((t = anyTag.exec(text))) {
      if (t[1] === "/") depth--; else depth++;
      if (depth === 0) { j = t.index; break; }
    }
    if (j === undefined) break;
    blocks.push({ attrs: m[1], inner: text.slice(m.index + m[0].length, j), start: m.index, end: anyTag.lastIndex });
    open.lastIndex = anyTag.lastIndex;
  }
  return blocks;
}

function attr(attrs, name) {
  const m = attrs.match(new RegExp(`${name}=(?:"([^"]*)"|([^\\s\\]]+))`, "i"));
  return m ? (m[1] ?? m[2]) : null;
}

function cleanText(s) {
  return s.replace(/\[\/?(b|i|u|small|color[^\]]*|span[^\]]*|url[^\]]*)\]/gi, "")
    .replace(/\[icon[^\]]*\]\[\/icon\]/gi, "")
    .replace(/\s+/g, " ").trim();
}

// Trasforma una cella "Source" in righe di token.
export function parseSource(cell) {
  const lines = cell.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.map(parseSourceLine);
}

const TOKEN_RE = /\[(item|npc|zone|quest|spell|skill|faction|object|itemset|currency)=(\d+)[^\]]*\](?:\s*x(\d+))?|\[money(?:\s+currency=(\d+),(\d+)|\s+items=(\d+),(\d+)|=(\d+))[^\]]*\]/gi;

function parseSourceLine(line) {
  const tokens = [];
  let last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(line))) {
    const txt = cleanText(line.slice(last, m.index));
    if (txt) tokens.push({ t: "text", v: txt });
    if (m[1]) {
      const tok = { t: m[1].toLowerCase(), id: +m[2] };
      if (m[3]) tok.qty = +m[3];
      tokens.push(tok);
    } else if (m[4]) {
      tokens.push({ t: "currency", id: +m[4], qty: +m[5] });
    } else if (m[6]) {
      tokens.push({ t: "itemcost", id: +m[6], qty: +m[7] });
    } else if (m[8]) {
      tokens.push({ t: "money", v: +m[8] });
    }
    last = TOKEN_RE.lastIndex;
  }
  const rest = cleanText(line.slice(last));
  if (rest) tokens.push({ t: "text", v: rest });
  return { kind: classify(tokens), tokens };
}

const PROF_RE = /tailoring|leatherworking|blacksmithing|engineering|enchanting|alchemy|jewelcrafting|crafted/;

function classify(tokens) {
  const has = (t) => tokens.some((x) => x.t === t);
  const text = tokens.filter((x) => x.t === "text").map((x) => x.v).join(" ").toLowerCase();
  if (has("skill") || PROF_RE.test(text)) return "craft";
  if (has("faction") || /exalted|revered|honored|friendly/.test(text)) return "reputation";
  if (has("quest") || /quest/.test(text)) return "quest";
  if (/pvp|rank \d+/.test(text)) return "pvp";
  if (/black market/.test(text)) return "blackmarket";
  if (/token/.test(text)) return "token";
  if (has("npc") && (has("money") || has("currency") || has("itemcost") || /vendor/.test(text))) return "vendor";
  if (has("npc") || has("object")) return "drop";
  if (/zone drop|world drop|world boe|\bboe\b/.test(text)) return "zonedrop";
  if (/vendor/.test(text) || has("money") || has("currency") || has("itemcost")) return "vendor";
  if (has("item")) return "token";
  if (has("zone") || /drop|boss/.test(text)) return "drop";
  if (/unknown|unkown|tbc|not confirmed/.test(text)) return "unknown";
  return "other";
}

function parseTableRows(tableInner) {
  const rows = [];
  for (const tr of findBlocks(tableInner, "tr")) {
    const cells = findBlocks(tr.inner, "td").map((c) => c.inner.trim());
    if (cells.length) rows.push(cells);
  }
  return rows;
}

function entityOf(cell) {
  const m = cell.match(/\[(item|spell)=(\d+)/i);
  return m ? { t: m[1].toLowerCase(), id: +m[2] } : null;
}

// Tutti gli oggetti citati in una cella (es. versione Horda / Alleanza).
function altsOf(cell) {
  return [...cell.matchAll(/\[item=(\d+)/gi)].map((m) => +m[1]);
}

// Nomi delle schede [tab name=...] aperte alla posizione `pos`.
function tabStackAt(md, pos) {
  const stack = [];
  const re = /\[(\/?)tab(?=[\s\]=])([^\]]*)\]/gi;
  let m;
  while ((m = re.exec(md)) && m.index < pos) {
    if (m[1] === "/") stack.pop();
    else stack.push(attr(m[2], "name") || "");
  }
  return stack;
}

function headingBefore(md, pos) {
  const hs = [...md.slice(0, pos).matchAll(/\[h[23]([^\]]*)\]([^\[]*)/g)];
  const h = hs[hs.length - 1];
  if (!h) return "";
  const toc = attr(h[1], "toc");
  const txt = toc && toc !== "false" ? toc : h[2];
  return cleanText(txt.replace(/\s+for\s+.*$/i, "").replace(/\s+in\s+phase\s+\d+.*$/i, "").replace(/\s*-?\s*WoW:? Forever/i, ""));
}

// Trova le tabelle "Slot / Oggetto / Fonte", ovunque siano nella guida.
export function parseSets(md) {
  const sets = [];
  for (const table of findBlocks(md, "table")) {
    const rows = parseTableRows(table.inner);
    if (rows.length < 5) continue;
    const head = rows[0].map((c) => cleanText(c).toLowerCase());
    if (!(head[0] === "slot" && head.length >= 3 && /source/.test(head[2]))) continue;
    const stack = tabStackAt(md, table.start);
    if (stack.some((n) => /enchant|gem|consumable/i.test(n))) continue;
    const named = stack.filter((n) => n && !/^gear$/i.test(n));
    const name = named[named.length - 1] || headingBefore(md, table.start) || "BiS";
    const out = rows.slice(1)
      .filter((c) => c.length >= 3)
      .map((c) => ({ slot: cleanText(c[0]), entity: entityOf(c[1]), alts: altsOf(c[1]), sources: parseSource(c[2]) }))
      .filter((r) => r.entity && r.slot);
    if (out.length < 5) continue;
    let unique = name, k = 2;
    while (sets.some((x) => x.name === unique)) unique = `${name} (${k++})`;
    sets.push({ name: unique, rows: out });
  }
  return sets;
}

// Se la guida ha solo le classifiche per slot, costruisce un set con i "BiS".
export function setFromRankings(rankings, name = "BiS per slot") {
  const rows = [];
  for (const g of rankings) {
    const bis = g.items.filter((x) => /^bis/i.test(x.rank));
    const pick = bis.length ? bis : g.items.slice(0, 1);
    const n = /ring|trinket/i.test(g.group) ? 2 : 1;
    pick.slice(0, n).forEach((x, i) => rows.push({
      slot: n > 1 ? `${g.group.replace(/s$/, "")} ${i + 1}` : g.group,
      entity: x.entity, alts: x.entity.t === "item" ? [x.entity.id] : [], sources: x.sources,
    }));
  }
  return rows.length >= 5 ? { name, rows, synthetic: true } : null;
}

const SLOT_WORD = /head|helm|neck|amulet|shoulder|back|cloak|chest|robe|wrist|bracer|hand|glove|waist|belt|leg|feet|boot|ring|finger|trinket|weapon|main.?hand|off.?hand|shield|held in|two.?hand|^1h|^2h|ranged|wand|relic|idol|libram|totem|staff|bow|gun|crossbow|thrown/i;

// Titolo (h3/h4, o il toc) più vicino prima della posizione.
function slotHeadingBefore(md, pos) {
  const hs = [...md.slice(0, pos).matchAll(/\[(h[2-4])([^\]]*)\]([\s\S]*?)\[\/\1\]/gi)];
  const h = hs[hs.length - 1];
  if (!h) return "";
  const toc = attr(h[2], "toc");
  return cleanText(toc && toc !== "false" ? toc : h[3]);
}

// Tabelle "Rank / Item / Source", una per slot, anche dentro schede diverse
// ("Phase 1 BiS", "pre-BiS"...): ogni classifica ricorda la sua scheda.
export function parseRankings(md) {
  const out = [];
  for (const table of findBlocks(md, "table")) {
    const rows = parseTableRows(table.inner);
    if (!rows.length) continue;
    const head = rows[0].map((c) => cleanText(c).toLowerCase());
    if (head[0] === "slot") continue; // è una tabella-set, non una classifica
    const stack = tabStackAt(md, table.start);
    if (stack.some((n) => /enchant|gem|consumable|rune/i.test(n))) continue;
    const group = slotHeadingBefore(md, table.start);
    if (!group || !SLOT_WORD.test(group)) continue;
    const tab = stack.filter((n) => n && !/^gear$/i.test(n)).pop() || "";
    const items = [];
    for (const c of rows) {
      if (c.length < 3) continue;
      const rank = cleanText(c[0]);
      if (/^rank$/i.test(rank)) continue;
      const entity = entityOf(c[1]);
      if (!entity) continue;
      items.push({ rank, entity, sources: parseSource(c[2]) });
    }
    if (!items.length) continue;
    const prev = out.find((g) => g.group === group && g.tab === tab);
    if (prev) prev.items.push(...items); else out.push({ group, tab, items });
  }
  return out;
}

// Un set "BiS" per ogni scheda che ha classifiche per slot.
export function setsFromRankings(rankings) {
  const tabs = [...new Set(rankings.map((g) => g.tab || ""))];
  const sets = [];
  for (const t of tabs) {
    const s = setFromRankings(rankings.filter((g) => (g.tab || "") === t), t || "BiS per slot");
    if (s) sets.push(s);
  }
  return sets;
}


// ---------- [gear-planner=classe/razza/CODICE] ----------
// Il codice è una sequenza di interi a lunghezza variabile in base64url (stile UTF-8:
// gli 1 iniziali del primo carattere dicono quanti caratteri seguono). Dopo l'intestazione
// (versione, livello, talenti...) c'è il numero di slot e, per ognuno:
// [quanti valori extra, slot, oggetto, ...extra (incantamento)].
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function plannerInts(code) {
  const v = [...code].map((ch) => B64.indexOf(ch));
  if (v.some((x) => x < 0)) return null;
  const out = [];
  let i = 0;
  while (i < v.length) {
    const x = v[i];
    let n = 0;
    while (n < 5 && x & (32 >> n)) n++;
    const len = n + 1;
    if (i + len > v.length) return null;
    let data = x & ((1 << (5 - n)) - 1);
    for (let k = 1; k < len; k++) data = data * 64 + v[i + k];
    let off = 0;
    for (let m = 0; m < n; m++) off += 2 ** (5 - m + 6 * m);
    out.push(off + data);
    i += len;
  }
  return out;
}

const PLANNER_SLOT = { 1: "Head", 2: "Neck", 3: "Shoulders", 5: "Chest", 6: "Waist", 7: "Legs", 8: "Feet", 9: "Wrist", 10: "Hands",
  11: "Ring 1", 12: "Ring 2", 13: "Trinket 1", 14: "Trinket 2", 15: "Back", 16: "Main Hand", 17: "Off Hand", 18: "Ranged" };

export function decodePlanner(code) {
  const a = plannerInts(code);
  if (!a) return null;
  // L'intestazione ha lunghezza variabile: cerca il punto da cui N slot consumano esattamente il resto.
  for (let i = 0; i < a.length; i++) {
    const n = a[i];
    if (n < 5 || n > 30) continue;
    let j = i + 1, ok = true;
    const slots = [];
    for (let k = 0; k < n; k++) {
      // il primo valore è una maschera di bit: ogni bit acceso = un valore extra (incantamento, gemma...)
      const flags = a[j], slot = a[j + 1], item = a[j + 2];
      if (flags === undefined || item === undefined || flags > 1023 || slot > 40 || item < 1) { ok = false; break; }
      let extra = 0;
      for (let b = flags; b; b >>= 1) extra += b & 1;
      slots.push({ slot, item, extra: a.slice(j + 3, j + 3 + extra), flags });
      j += 3 + extra;
    }
    // dopo gli slot può esserci una piccola coda (altre sezioni vuote)
    if (ok && j <= a.length && a.length - j <= 2) return slots;
  }
  return null;
}

// Set dalle schede con un pianificatore. Le fonti si prendono dalle classifiche della guida.
export function setsFromPlanners(md, rankings) {
  const src = new Map();
  for (const g of rankings) for (const x of g.items) if (x.entity?.t === "item" && !src.has(x.entity.id)) src.set(x.entity.id, x.sources);
  const sets = [];
  for (const m of md.matchAll(/\[gear-planner=([a-z-]+)\/([a-z-]+)\/([A-Za-z0-9_-]+)\]/gi)) {
    const slots = decodePlanner(m[3]);
    if (!slots) continue;
    const rows = slots.filter((x) => PLANNER_SLOT[x.slot]).sort((a, b) => a.slot - b.slot).map((x) => ({
      slot: PLANNER_SLOT[x.slot], entity: { t: "item", id: x.item }, alts: [x.item],
      sources: src.get(x.item) || [{ kind: "unknown", tokens: [{ t: "text", v: "Unknown" }] }],
      ...(x.extra.length ? { enchant: x.extra[0] } : {}),
    }));
    if (rows.length < 5) continue;
    const tab = tabStackAt(md, m.index).filter((n) => n && !/^gear$/i.test(n)).pop() || headingBefore(md, m.index) || "BiS";
    let name = tab, k = 2;
    while (sets.some((x) => x.name === name)) name = `${tab} (${k++})`;
    sets.push({ name, rows, planner: `${m[1]}/${m[2]}/${m[3]}` });
  }
  return sets;
}

export function parseGuide(html) {
  const md = extractMarkup(html);
  const entities = extractEntities(html);
  const title = (html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1]?.trim() || "";
  const updated = (html.match(/class="date-tip"[^>]*>\s*([\d/]+)/) || [])[1] || null;
  const rankings = parseRankings(md);
  const sets = parseSets(md);
  const planned = setsFromPlanners(md, rankings);
  for (const p of planned) if (!sets.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) sets.push(p);
  if (!sets.length) sets.push(...setsFromRankings(rankings));
  // Tiene solo le entità citate, per alleggerire la risposta.
  const used = {};
  const mark = (t, id) => { (used[t] ||= new Set()).add(String(id)); };
  const walk = (rows) => rows.forEach((r) => {
    if (r.entity) mark(r.entity.t, r.entity.id);
    (r.alts || []).forEach((id) => mark("item", id));
    r.sources.forEach((s) => s.tokens.forEach((k) => { if (k.id && k.t !== "currency") mark(k.t === "itemcost" ? "item" : k.t, k.id); }));
  });
  sets.forEach((s) => walk(s.rows));
  rankings.forEach((g) => walk(g.items));
  const ents = {};
  for (const [t, ids] of Object.entries(used)) {
    ents[t] = {};
    for (const id of ids) ents[t][id] = entities[t]?.[id] || { name: "" };
  }
  return { title, updated, sets, rankings, entities: ents };
}

// ---------- pagina di una quest: catena ("Series") e dati principali ----------
export function parseQuest(html, id) {
  const name = (html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1]?.trim() || "";
  const series = [];
  const sm = html.match(/<table class="series">([\s\S]*?)<\/table>/);
  if (sm) {
    for (const row of sm[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const a = row[1].match(/quest=(\d+)[^"]*">([^<]+)<\/a>/);
      const b = row[1].match(/<b>([^<]+)<\/b>/);
      if (a) series.push({ id: +a[1], name: decode(a[2]) });
      else if (b) series.push({ id, name: decode(b[1]), current: true });
    }
  }
  // Riquadro informazioni (markup con livello, inizio, fazione...).
  let info = "";
  const re = /WH\.markup\.printHtml\(\s*"/g;
  let m;
  while ((m = re.exec(html))) {
    const s = readJsonString(html, m.index + m[0].length - 1);
    if (/Start:|Level:|Requires level/.test(s) && s.length < 4000) { info = s; break; }
  }
  const pick = (r) => (info.match(r) || [])[1] || null;
  const start = info.match(/Start:\s*\[url=\/forever\/(npc|object|item)=(\d+)[^\]]*\]([^\[]+)\[\/url\]/);
  const end = info.match(/End:\s*\[url=\/forever\/(npc|object|item)=(\d+)[^\]]*\]([^\[]+)\[\/url\]/);
  const side = pick(/Side:\s*(?:\[span[^\]]*\])?([A-Za-z]+)/);
  // Oggetti richiesti (es. il token del tier o gli "occhi" da portare): link agli oggetti
  // tra il titolo e la mappa, con la quantità tra parentesi.
  const requires = [];
  const h1 = html.indexOf("<h1");
  const mapAt = html.indexOf("g_mapperData", h1);
  const descAt = html.indexOf('heading-size-3">Description', h1);
  const stop = [mapAt, descAt].filter((x) => x > h1).sort((a, b) => a - b)[0] ?? -1;
  if (h1 >= 0 && stop > h1) {
    const seg = html.slice(h1, stop);
    for (const m of seg.matchAll(/item=(\d+)[^"]*"[^>]*>([^<]+)<\/a>(?:<\/span>)?(?:<span[^>]*data-icon-list-quantity="(\d+)"|(?:\s|&nbsp;)*\(\s*(\d+)\s*\))/g)) {
      if (!requires.some((r) => r.id === +m[1])) requires.push({ id: +m[1], name: decode(m[2]), qty: +(m[3] || m[4]) });
    }
  }
  // Da chi si prendono gli oggetti richiesti (punti "sourcerequirement" della mappa, con la zona).
  const reqSources = [];
  const zoneAt = [...html.matchAll(/"zone":"([^"]+)"/g)].map((m) => ({ at: m.index, name: decode(m[1]) }));
  for (const m of html.matchAll(/\{"type":\d+,"point":"sourcerequirement","name":"([^"]+)"[^{}]*?"id":(\d+)[^{}]*?"item":"([^"]+)"\}/g)) {
    const zone = [...zoneAt].reverse().find((z) => z.at < m.index)?.name || null;
    const rec = { item: decode(m[3]), npc: decode(m[1]), npcId: +m[2], zone };
    if (!reqSources.some((r) => r.item === rec.item && r.npcId === rec.npcId)) reqSources.push(rec);
  }
  return {
    requires, reqSources,
    id, name: decode(name), series,
    level: pick(/Level:\s*(\d+)/) ? +pick(/Level:\s*(\d+)/) : null,
    reqLevel: pick(/Requires level\s*(\d+)/) ? +pick(/Requires level\s*(\d+)/) : null,
    type: pick(/Type:\s*([^\[]+)\[/)?.trim() || null,
    side,
    start: start ? { t: start[1], id: +start[2], name: decode(start[3]) } : null,
    end: end ? { t: end[1], id: +end[2], name: decode(end[3]) } : null,
  };
}

function decode(s) {
  return String(s).replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

// Tutti gli ID quest citati nei set di una guida.
export function questIdsOf(guide) {
  const ids = new Set();
  for (const s of guide.sets) for (const r of s.rows) for (const src of r.sources)
    for (const t of src.tokens) if (t.t === "quest") ids.add(t.id);
  return [...ids];
}

// ---------- guida "Enchants & Consumables" ----------
// Divide la guida in sezioni (Incantamenti / Consumabili) e, dentro, in blocchi
// con elenchi e tabelle. Le colonne di commento (note lunghe) restano su Wowhead.
export function parseConsumables(html) {
  const md = extractMarkup(html);
  const entities = extractEntities(html);
  const title = (html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1]?.trim() || "";
  const updated = (html.match(/class="date-tip"[^>]*>\s*([\d/]+)/) || [])[1] || null;
  const HEAD = /\[(h2|h3|minor-heading)([^\]]*)\]([\s\S]*?)\[\/\1\]/g;
  const heads = [...md.matchAll(HEAD)].map((m) => ({
    level: m[1] === "h2" ? 2 : 3, toc: attr(m[2], "toc"), text: cleanText(m[3]), start: m.index, end: m.index + m[0].length,
  }));
  const sections = [];
  let sec = null;
  heads.forEach((h, i) => {
    const body = md.slice(h.end, heads[i + 1]?.start ?? md.length);
    const label = cleanText((h.toc && h.toc !== "false" ? h.toc : h.text).replace(/\s+(in|for)\s+.*$/i, "").replace(/^best\s+/i, ""));
    if (h.level === 2) {
      const kind = /enchant/i.test(h.text) ? "enchants" : /consum/i.test(h.text) && !/level|stack/i.test(h.text) ? "consumables" : null;
      sec = kind ? { kind, title: label, blocks: [] } : null;
      if (sec) sections.push(sec);
      if (sec) addBlocks(sec, null, body);
    } else if (sec && !/level|stack/i.test(h.text)) {
      addBlocks(sec, label, body);
    }
  });
  const used = {};
  const mark = (t, id) => { (used[t] ||= new Set()).add(String(id)); };
  const walkTokens = (toks) => toks.forEach((k) => { if (k.id && k.t !== "currency") mark(k.t === "itemcost" ? "item" : k.t, k.id); });
  for (const s of sections) for (const b of s.blocks) {
    (b.list || []).forEach(walkTokens);
    (b.table?.rows || []).forEach((r) => r.forEach(walkTokens));
  }
  const ents = {};
  for (const [t, ids] of Object.entries(used)) {
    ents[t] = {};
    for (const id of ids) ents[t][id] = entities[t]?.[id] || { name: "" };
  }
  return { title, updated, sections: sections.filter((s) => s.blocks.length), entities: ents };
}

function cellTokens(cell) {
  return parseSourceLine(cell.replace(/\r?\n/g, " / ")).tokens;
}

function addBlocks(sec, heading, body) {
  const hasEntity = (toks) => toks.some((t) => t.id);
  // elenchi [ol]/[ul]
  for (const tag of ["ol", "ul"]) {
    for (const l of findBlocks(body, tag)) {
      const items = findBlocks(l.inner, "li").map((li) => cellTokens(li.inner)).filter(hasEntity);
      if (items.length) sec.blocks.push({ heading, ordered: tag === "ol", list: items });
    }
  }
  // tabelle
  for (const t of findBlocks(body, "table")) {
    const rows = parseTableRows(t.inner);
    if (rows.length < 2) continue;
    const head = rows[0].map((c) => cleanText(c));
    if (head.some((h) => /level \d+|leveling/i.test(h))) continue; // tabelle per il livellamento
    const data = rows.slice(1);
    // tiene le colonne brevi o con oggetti; scarta le note lunghe
    const keep = head.map((h, ci) => {
      if (/note|comment/i.test(h)) return false;
      const cells = data.map((r) => r[ci] || "");
      const ents = cells.filter((c) => /\[(item|spell|npc|quest|skill|faction)=/.test(c)).length;
      const avg = cells.reduce((a, c) => a + cleanText(c.replace(/\[[^\]]*\]/g, "")).length, 0) / (cells.length || 1);
      return ents > 0 || avg < 45;
    });
    const out = data.map((r) => r.map((c, ci) => (keep[ci] ? cellTokens(c) : null)).filter((c) => c !== null));
    const h2 = head.filter((_, ci) => keep[ci]);
    if (out.some((r) => r.some(hasEntity))) sec.blocks.push({ heading, table: { head: h2, rows: out } });
  }
}

// Link alla guida "Enchants & Consumables" dalla barra di navigazione della guida BiS.
export function consumablesPathOf(html) {
  const md = extractMarkup(html);
  const m = md.match(/\[nav-item=(guide\/classes\/[^\s\]]*(?:consumable|enchant)[^\s\]]*)/i);
  return m ? m[1] : null;
}

// ---------- oggetti usati come fonte (casse, token, pacchetti) ----------
// Oggetti che compaiono come fonte di un pezzo (non i materiali dei craft).
export function tokenItemsOf(guide) {
  const ids = new Set();
  for (const s of guide.sets) for (const r of s.rows) for (const src of r.sources) {
    if (src.kind === "craft") continue;
    const first = src.tokens.find((t) => t.t !== "text");
    if (first?.t === "item") ids.add(first.id);
  }
  return [...ids];
}

function readJsonArray(text, start) {
  let depth = 0, i = start, inStr = false;
  for (; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (c === "\\") { i++; continue; } if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") { depth--; if (depth === 0) break; }
  }
  return JSON.parse(text.slice(start, i + 1));
}

function listview(html, tab) {
  const i = html.indexOf(`id: '${tab}'`);
  if (i < 0) return [];
  const d = html.indexOf("data:", i);
  const next = html.indexOf("new Listview", i);
  if (d < 0 || (next > 0 && d > next)) return [];
  try { return readJsonArray(html, html.indexOf("[", d)); } catch { return []; }
}

// Pagina di un oggetto: da quali quest è ricompensa, chi lo vende, in cosa è contenuto.
export function parseItemPage(html, id) {
  const name = decode((html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1] || "");
  const rewardFrom = listview(html, "reward-from-q").map((q) => ({ id: q.id, name: q.name, side: q.side ?? 3, level: q.level ?? null, reqLevel: q.reqlevel ?? null }));
  const soldBy = listview(html, "sold-by").map((n) => ({ id: n.id, name: n.name, react: n.react ?? null }));
  const containedIn = listview(html, "contained-in-item").map((n) => ({ id: n.id, name: n.name }));
  const droppedBy = listview(html, "dropped-by")
    .map((n) => ({ id: n.id, name: n.name, boss: !!n.boss, zone: (n.location || [])[0] ?? null, count: n.count ?? null, outof: n.outof ?? null,
      pct: n.count && n.outof && n.outof >= 30 ? Math.round((n.count / n.outof) * 1000) / 10 : null }))
    .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1)).slice(0, 8);
  const dropPct = droppedBy.find((d) => d.pct !== null)?.pct ?? null;
  // "sourcemore" del JSON dell'oggetto: t=6 → creato con una ricetta (spell), s = professione
  const crafted = [];
  for (const m of html.matchAll(/"sourcemore":(\[[^\]]*\])/g)) {
    // la ricetta giusta ha lo stesso nome dell'oggetto (nella pagina ci sono anche oggetti simili)
    try {
      for (const x of JSON.parse(m[1])) {
        if (x.t === 6 && x.ti && x.n && decode(x.n) === name && !crafted.some((c) => c.spell === x.ti)) {
          crafted.push({ spell: x.ti, name: decode(x.n || ""), skill: x.s ?? null });
        }
      }
    } catch { /* formato inatteso */ }
    if (crafted.length) break;
  }
  let srcCodes = [];
  // "sourcemore" dell'oggetto stesso (nei dati Gatherer "ID":{...}): venditore (t=1), pacchetto (t=3), quest (t=5)
  const own = (() => {
    const at = html.indexOf(`"${id}":{`);
    if (at < 0) return [];
    let seg = html.slice(at, at + 6000);
    const next = seg.slice(10).search(/\},"\d+":\{/);
    if (next > 0) seg = seg.slice(0, next + 12);
    const m = seg.match(/"sourcemore":(\[[^\]]*\])/);
    const sc = seg.match(/"source":\[([\d,]*)\]/);
    srcCodes = sc ? sc[1].split(",").map(Number) : [];
    try { return m ? JSON.parse(m[1]) : []; } catch { return []; }
  })();
  // codici Wowhead: 2 = drop, 5 = venditore
  for (const x of own) {
    if (x.t === 1 && x.ti) {
      if (srcCodes.includes(2) && !srcCodes.includes(5)) {
        if (!droppedBy.some((d) => d.id === x.ti)) droppedBy.push({ id: x.ti, name: decode(x.n || ""), zone: x.z || null, boss: 1, pct: null });
      } else if (!soldBy.some((v) => v.id === x.ti)) soldBy.push({ id: x.ti, name: decode(x.n || ""), zone: x.z || null });
    }
    if (x.t === 3 && x.ti && !containedIn.some((v) => v.id === x.ti)) containedIn.push({ id: x.ti, name: decode(x.n || ""), quality: x.q ?? null });
    if (x.t === 5 && x.ti && !rewardFrom.some((v) => v.id === x.ti)) rewardFrom.push({ id: x.ti, name: decode(x.n || ""), side: x.c2 || 3 });
    if (x.t === 6 && x.ti && !crafted.some((c) => c.spell === x.ti)) crafted.push({ spell: x.ti, name: decode(x.n || ""), skill: x.s ?? null });
  }
  return { id, name, rewardFrom, soldBy, containedIn, droppedBy, dropPct, crafted };
}

// Pagina di verifica anti-bot al posto del contenuto vero.
export function isChallenge(html) {
  const title = (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || "";
  if (/just a moment|javascript is disabled|attention required|verify you are human/i.test(title)) return true;
  if (/<h1[^>]*>\s*JavaScript is disabled/i.test(html)) return true;
  return html.length < 15000 && !/WH\.(markup|Gatherer)/.test(html);
}

// ---------- guida "Talent Builds" ----------
// Le build sono codici [talent=classe/codice]: ogni cifra = punti di un talento,
// alberi separati da "-", talenti in ordine di riga e colonna. Il nome è l'etichetta
// (scheda o titolo) più vicina che precede il codice; la sezione è l'ultimo [h2].
export function parseTalentGuide(html) {
  const md = extractMarkup(html);
  const title = decode((html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1] || "");
  const updated = (html.match(/class="date-tip"[^>]*>\s*([\d/]+)/) || [])[1] || null;
  const labels = [];
  for (const m of md.matchAll(/\[tab\s+name=(?:"([^"]*)"|([^\]]+))[^\]]*\]/gi)) labels.push({ at: m.index, text: m[1] ?? m[2], kind: "tab" });
  for (const m of md.matchAll(/\[(h2|h3|minor-heading)([^\]]*)\]([\s\S]*?)\[\/\1\]/gi)) {
    const toc = attr(m[2], "toc");
    labels.push({ at: m.index, text: toc && toc !== "false" ? toc : cleanText(m[3]), kind: m[1].toLowerCase() });
  }
  labels.sort((a, b) => a.at - b.at);
  const builds = [];
  for (const m of md.matchAll(/\[talent=([a-z-]+)\/([^\]\s]+)[^\]]*\]/gi)) {
    const before = labels.filter((l) => l.at < m.index);
    const near = before[before.length - 1];
    const sec = [...before].reverse().find((l) => l.kind === "h2");
    const clean = (s) => cleanText(String(s || "").replace(/^best\s+/i, "").replace(/\s+(in|for)\s+(wow|forever).*$/i, ""));
    let name = clean(near?.text) || `Build ${builds.length + 1}`;
    let k = 2;
    while (builds.some((b) => b.name === name)) name = `${clean(near?.text)} (${k++})`;
    builds.push({ cls: m[1].toLowerCase(), code: m[2], name, section: clean(sec?.text) || null });
  }
  return { title, updated, builds };
}

export function talentGuidePathOf(html) {
  const md = extractMarkup(html);
  const m = md.match(/\[nav-item=(guide\/classes\/[^\s\]]*talent[^\s\]]*)/i);
  return m ? m[1] : null;
}

// ---------- differenze tra due versioni della stessa guida ----------
// Confronta i set per nome e gli slot per posizione/nome; restituisce i cambi
// con i nomi degli oggetti (presi dalle entità della versione giusta).
export function diffGuides(oldG, newG) {
  if (!oldG?.sets || !newG?.sets) return [];
  const label = (g, e) => e ? { t: e.t, id: e.id, name: g.entities?.[e.t]?.[e.id]?.name || "", icon: g.entities?.[e.t]?.[e.id]?.icon || null, quality: g.entities?.[e.t]?.[e.id]?.quality ?? null } : null;
  const out = [];
  const oldSets = new Map(oldG.sets.map((s) => [s.name, s]));
  const newSets = new Map(newG.sets.map((s) => [s.name, s]));
  for (const [name, ns] of newSets) {
    const os = oldSets.get(name);
    if (!os) { out.push({ set: name, kind: "set_added" }); continue; }
    const key = (rows) => {
      const m = new Map(); const seen = {};
      for (const r of rows) { const k = r.slot; seen[k] = (seen[k] || 0) + 1; m.set(seen[k] > 1 ? `${k}#${seen[k]}` : k, r); }
      return m;
    };
    const om = key(os.rows), nm = key(ns.rows);
    for (const [slot, nr] of nm) {
      const or = om.get(slot);
      if (!or) out.push({ set: name, slot: nr.slot, kind: "added", to: label(newG, nr.entity) });
      else if (or.entity?.id !== nr.entity?.id) out.push({ set: name, slot: nr.slot, kind: "changed", from: label(oldG, or.entity), to: label(newG, nr.entity) });
    }
    for (const [slot, or] of om) if (!nm.has(slot)) out.push({ set: name, slot: or.slot, kind: "removed", from: label(oldG, or.entity) });
  }
  for (const name of oldSets.keys()) if (!newSets.has(name)) out.push({ set: name, kind: "set_removed" });
  return out;
}


// ---------- statistiche ----------
// Chiavi comuni: str agi sta int spi sp heal spelldmg crit hit haste mp5 ap def dodge exp splpen
const WH_STAT = {
  str: "str", agi: "agi", sta: "sta", int: "int", spi: "spi",
  splpwr: "sp", splheal: "heal", spldmg: "spelldmg",
  critstrkrtng: "crit", hitrtng: "hit", hastertng: "haste", manargn: "mp5",
  atkpwr: "ap", rgdatkpwr: "ap", feratkpwr: "ap", armor: "armor", armorbonus: "armor", blockrtng: "block", block: "blockval", parryrtng: "parry", defrtng: "def", dodgertng: "dodge", exprtng: "exp", splpen: "splpen",
};
const PCT_TO_RATING = { mlecritstrkpct: ["crit", 14], rgdcritstrkpct: ["crit", 14], splcritstrkpct: ["crit", 14], mlehitpct: ["hit", 10], rgdhitpct: ["hit", 10], splhitpct: ["hit", 8] };

export function itemStats(je) {
  const out = {};
  const add = (k, v) => { if (v) out[k] = (out[k] || 0) + v; };
  for (const [k, v] of Object.entries(je || {})) {
    if (typeof v !== "number") continue;
    if (WH_STAT[k]) add(WH_STAT[k], v);
    else if (PCT_TO_RATING[k]) {
      const [key, mult] = PCT_TO_RATING[k];
      // per lo stesso effetto Wowhead mette sia mischia che distanza: conta una volta sola
      if (k === "rgdcritstrkpct" && je.mlecritstrkpct) continue;
      if (k === "rgdhitpct" && je.mlehitpct) continue;
      add(key, v * mult);
    }
  }
  return out;
}

// Guida "Stat Priority": elenchi numerati di statistiche, ognuno con nome (scheda/titolo
// che lo precede) e voci con l'eventuale cap ("Hit until 17%", "Defense until 440",
// "Hit (8%) — Melee Cap", "Defense after 440").
export function parseStatPriority(html) {
  const md = extractMarkup(html);
  const title = decode((html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1] || "");
  const updated = (html.match(/class="date-tip"[^>]*>\s*([\d/]+)/) || [])[1] || null;
  const labels = [];
  for (const m of md.matchAll(/\[tab\s+name=(?:"([^"]*)"|([^\]]+))[^\]]*\]/gi)) labels.push({ at: m.index, text: m[1] ?? m[2] });
  for (const m of md.matchAll(/\[(h2|h3|minor-heading|b)([^\]]*)\]([\s\S]*?)\[\/\1\]/gi)) {
    const toc = attr(m[2], "toc");
    labels.push({ at: m.index, text: toc && toc !== "false" ? toc : cleanText(m[3]) });
  }
  labels.sort((a, b) => a.at - b.at);
  const lists = [];
  for (const l of findBlocks(md, "ol")) {
    const raw = findBlocks(l.inner, "li").map((li) => cleanText(li.inner.replace(/\[(spell|item)=\d+[^\]]*\]/g, " ").replace(/\[[^\]]*\]/g, " ")));
    const items = raw.filter(Boolean).map(parsePriorityItem);
    if (items.length < 3 || items.length > 20) continue;
    if (items.filter((x) => x.stat).length < Math.ceil(items.length / 2)) continue; // non è una lista di statistiche
    const near = labels.filter((x) => x.at < l.start).pop();
    let name = (near?.text || "").replace(/\s+(in|for)\s+(wow|forever).*$/i, "").trim() || `Priorità ${lists.length + 1}`;
    if (lists.some((x) => x.name === name)) name = `${name} (${lists.length + 1})`;
    lists.push({ name, items });
  }
  // Piano B: voci [li] sotto il titolo "Stat Priority" anche se l'elenco non è aperto bene.
  if (!lists.length) {
    const h = md.search(/\[h2[^\]]*\][^\[]*priority/i);
    if (h >= 0) {
      const next = md.slice(h + 5).search(/\[h2/i);
      const sec = md.slice(h, next >= 0 ? h + 5 + next : md.length);
      const items = [...sec.matchAll(/\[li\]([\s\S]*?)\[\/li\]/gi)]
        .map((m) => cleanText(m[1].replace(/\[(spell|item)=\d+[^\]]*\]/g, " ").replace(/\[[^\]]*\]/g, " ")))
        .filter(Boolean).map(parsePriorityItem);
      if (items.length >= 3 && items.filter((x) => x.stat).length >= Math.ceil(items.length / 2)) lists.push({ name: "Stat Priority", items });
    }
  }
  return { title, updated, lists, order: lists[0]?.items.map((x) => x.text) || [] };
}

const STAT_WORDS = [
  [/weapon skill/i, "wskill"], [/expertise/i, "exp"], [/defen[cs]e/i, "def"], [/block value/i, "blockval"], [/block/i, "block"],
  [/parry/i, "parry"], [/dodge/i, "dodge"], [/avoidance/i, "avoid"], [/armor|armour/i, "armor"],
  [/healing|spell healing|bonus healing/i, "heal"], [/spell (power|damage)|damage \(|\bsp\b|spell dmg/i, "sp"],
  [/hit/i, "hit"], [/crit/i, "crit"], [/haste/i, "haste"], [/mp5|mana per 5|mana regen/i, "mp5"],
  [/penetration|piercing/i, "splpen"], [/attack power/i, "ap"],
  [/strength/i, "str"], [/agility/i, "agi"], [/stamina/i, "sta"], [/intellect/i, "int"], [/spirit/i, "spi"],
];

export function parsePriorityItem(text) {
  const parts = text.split(/\s*\/\s*|\s+and\s+/);
  const stats = [...new Set(parts.map((p) => (STAT_WORDS.find(([re]) => re.test(p)) || [])[1]).filter(Boolean))];
  const stat = stats[0] || null;
  const after = /\bafter\b|\bpast\b|\babove\b|>\s*\d/i.test(text);
  const num = text.match(/(\d+(?:[.,]\d+)?)\s*(%)?/);
  let cap = null;
  if (num && /until|cap|before|<|\(|after|past|above|>/i.test(text)) {
    cap = { value: parseFloat(num[1].replace(",", ".")), unit: num[2] ? "%" : "skill" };
  }
  return { text, stat, stats, cap, after };
}

export function statPriorityPathOf(html) {
  const md = extractMarkup(html);
  const m = md.match(/\[nav-item=(guide\/classes\/[^\s\]]*stat[^\s\]]*)/i);
  return m ? m[1] : null;
}


// Oggetti che arrivano da drop (set e classifiche): servono le probabilità di drop.
export function dropItemsOf(guide) {
  const ids = new Set();
  const walk = (rows) => rows.forEach((r) => {
    const k = r.sources?.[0]?.kind;
    if ((k === "drop" || k === "zonedrop") && r.entity?.t === "item") ids.add(r.entity.id);
  });
  for (const s of guide.sets || []) walk(s.rows);
  for (const g of guide.rankings || []) walk(g.items);
  return [...ids];
}

// Pezzi dei set con fonte sconosciuta ("Unknown", "Other"): la fonte si legge dalla pagina dell'oggetto.
export function unknownItemsOf(guide) {
  const ids = new Set();
  for (const st of guide.sets || []) for (const r of st.rows) {
    const k = r.sources?.[0]?.kind;
    if ((!k || k === "unknown" || k === "other") && r.entity?.t === "item") ids.add(r.entity.id);
  }
  return [...ids];
}

// ---------- pagina di una ricetta (spell): materiali e da dove si impara ----------
export function parseSpellPage(html, id) {
  const name = decode((html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1] || "");
  const h = html.replace(/\\\//g, "/").replace(/\\"/g, '"');
  const reagents = [];
  const r = h.match(/Reagents:<br \/>([\s\S]*?)<\/div>/);
  if (r) {
    for (const m of r[1].matchAll(/item=(\d+)[^"]*"[^>]*>([^<]+)<\/a>(?:&nbsp;\((\d+)\))?/g)) {
      if (!reagents.some((x) => x.id === +m[1])) reagents.push({ id: +m[1], name: decode(m[2]), qty: m[3] ? +m[3] : 1 });
    }
  }
  const taughtBy = listview(html, "taught-by-item").map((n) => ({ id: n.id, name: n.name }));
  return { id, name, reagents, taughtBy };
}
