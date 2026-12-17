import { instanceOf } from "./wings.js";

// Dati per l'addon in gioco: un file Lua (Data.lua) con, per ogni guida,
// le liste BiS, le classifiche per slot, i consumabili e i materiali dei pezzi da craftare.

const SLOT_RULES: [RegExp, string][] = [
  [/ranged|wand|idol|libram|totem|relic|\bbows?\b|\bguns?\b|crossbow|thrown/i, "RANGED"],
  [/off.?hand|offhand|shield|held in/i, "OFF_HAND"],
  [/main.?hand|weapon|two.?hand|^2h|^1h|staff|mace|sword|dagger|polearm|axe|fist/i, "MAIN_HAND"],
  [/head|helm/i, "HEAD"], [/neck|amulet/i, "NECK"], [/shoulder/i, "SHOULDER"], [/back|cloak|cape/i, "BACK"],
  [/chest|robe/i, "CHEST"], [/wrist|bracer/i, "WRIST"], [/hands?$|glove/i, "HANDS"], [/waist|belt/i, "WAIST"],
  [/legs?$|pants/i, "LEGS"], [/feet|boots?/i, "FEET"], [/ring|finger/i, "FINGER"], [/trinket/i, "TRINKET"],
];
const slotKey = (label: string) => { for (const [re, k] of SLOT_RULES) if (re.test(label || "")) return k; return null; };

const q = (s: unknown) => '"' + String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'") + '"';

function lua(v: any, ind = ""): string {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "nil";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return q(v);
  if (Array.isArray(v)) {
    if (!v.length) return "{}";
    const simple = v.every((x) => typeof x !== "object" || x === null);
    if (simple) return "{" + v.map((x) => lua(x)).join(",") + "}";
    return "{\n" + v.map((x) => ind + "  " + lua(x, ind + "  ")).join(",\n") + "\n" + ind + "}";
  }
  const keys = Object.keys(v).filter((k) => v[k] !== undefined && v[k] !== null);
  if (!keys.length) return "{}";
  return "{\n" + keys.map((k) => {
    const key = /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : /^\d+$/.test(k) ? `[${k}]` : `[${q(k)}]`;
    return `${ind}  ${key}=${lua(v[k], ind + "  ")}`;
  }).join(",\n") + "\n" + ind + "}";
}

const PRE = /pre.?(raid|bis)/i;
// pagine di verifica anti-bot finite nei dati per sbaglio
const BAD_NAME = /javascript is disabled|human verification|just a moment/i;
const CONS_FALLBACK: Record<string, string> = {
  "rogue/assassination/bis-gear": "rogue/combat/bis-gear", "rogue/subtlety/bis-gear": "rogue/combat/bis-gear",
  "priest/discipline/bis-gear": "druid/restoration/bis-gear", "priest/holy/bis-gear": "druid/restoration/bis-gear",
  "shaman/elemental/bis-gear": "druid/balance/bis-gear",
};

// Materiali di un pezzo da craftare: dai token della fonte, o dalla ricetta letta su Wowhead.
function reagentsOf(row: any, items: Map<number, any>, spells: Map<number, any>) {
  for (const s of row.sources || []) {
    if (s.kind !== "craft") continue;
    const toks = s.tokens || [];
    let at = toks.findIndex((t: any) => t.t === "skill");
    if (at < 0) at = toks.findIndex((t: any) => t.t === "spell");
    const mats = toks.slice(at + 1).filter((t: any) => t.t === "item").map((t: any) => [t.id, t.qty || 1]);
    if (mats.length) return mats;
  }
  const it = row.entity?.t === "item" ? items.get(row.entity.id) : null;
  const sp = it?.crafted?.[0] && spells.get(it.crafted[0].spell);
  return sp?.reagents?.length ? sp.reagents.map((r: any) => [r.id, r.qty || 1]) : null;
}

// Voci dei consumabili.
// Una lista è una vera checklist solo se ha voci brevi che iniziano con un oggetto; le note
// (frasi lunghe) e i sotto-elenchi dentro una cella di tabella ("Pick the cheapest: ...") no.
// Senza checklist si usa la tabella: una riga = una voce, con le alternative raggruppate.
const itemIdsOf = (toks: any[]) => [...new Set((toks || []).filter((t: any) => t.t === "item").map((t: any) => t.id))];
const textLen = (toks: any[]) => (toks || []).filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ").replace(/\[\/?(ul|li)\]|\//g, "").trim().length;
export function isChecklist(block: any, section: any) {
  const list = block.list || [];
  if (list.length < 3) return false;
  const good = list.filter((e: any[]) => itemIdsOf(e).length > 0 && textLen(e) < 60).length;
  if (good / list.length < 0.7) return false;
  const ids = new Set(list.flatMap((e: any[]) => itemIdsOf(e)));
  for (const b of section.blocks || []) {
    for (const r of b.table?.rows || []) {
      const rowIds = new Set(r.flatMap((c: any[]) => itemIdsOf(c)));
      if ([...ids].every((id) => rowIds.has(id))) return false; // è l'elenco dentro una cella
    }
  }
  return true;
}

const ALT_RE = /pick|cheapest|any of|one of|whichever|either/i;
// "Flasks[br](raid)" → "Flasks", "Elixirs / Juju" → "Elixirs"
const cleanGroup = (g: string) => String(g || "").replace(/\[br\][\s\S]*$/i, "").replace(/\[[^\]]*\]/g, "").split(/\s\/\s|\(/)[0].replace(/:$/, "").trim().slice(0, 28);
// gradi della stessa pozione/elisir (Minor, Lesser, ..., Major): una sola voce, il grado più alto per primo
const RANKS = ["supreme", "major", "superior", "greater", "mighty", "", "lesser", "minor"];
const rankOf = (n: string) => { const w = RANKS.findIndex((r) => r && new RegExp(`\\b${r}\\b`, "i").test(n)); return w < 0 ? RANKS.indexOf("") : w; };
const baseName = (n: string) => n.toLowerCase().replace(/\b(supreme|major|superior|greater|mighty|lesser|minor)\b/g, "").replace(/\s+/g, " ").trim();

function consumablesOf(c: any) {
  const out: any[] = [];
  const nameOf = (id: number) => c.entities?.item?.[id]?.name || "";
  const add = (ids: number[], group: string, eff?: string) => {
    if (!ids.length || out.some((x) => x.ids.includes(ids[0]))) return;
    group = cleanGroup(group);
    const base = baseName(nameOf(ids[0]));
    const same = base && out.find((x) => x.group === group && baseName(nameOf(x.ids[0])) === base);
    if (same) {
      same.ids = [...new Set([...same.ids, ...ids])].sort((a, b) => rankOf(nameOf(a)) - rankOf(nameOf(b)));
      same.name = nameOf(same.ids[0]);
      return;
    }
    out.push({ name: nameOf(ids[0]), ids, group, eff: eff || undefined });
  };
  for (const s of (c?.sections || []).filter((x: any) => x.kind === "consumables")) {
    const lists = (s.blocks || []).filter((b: any) => b.list && isChecklist(b, s));
    if (lists.length) {
      for (const b of lists) for (const e of b.list) add(itemIdsOf(e), b.heading || s.title || "");
      continue;
    }
    for (const b of (s.blocks || []).filter((x: any) => x.table)) {
      // colonna con gli oggetti: la prima che ne contiene; il tipo (Flask, Elixirs...) vale anche per le righe sotto
      let type = "";
      for (const r of b.table.rows) {
        const typeText = (r[0] || []).filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ").trim();
        const ci = r.findIndex((cell: any[]) => itemIdsOf(cell).length > 0);
        if (ci < 0) continue;
        if (ci > 0 && typeText) type = typeText;
        const eff = r.slice(ci + 1).map((cell: any[]) => (cell || []).filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ")).join(" ").trim();
        // alternative solo se la cella lo dice ("pick the cheapest", "one of") o separa con "/" / "or";
        // altrimenti (un elenco di cose da usare tutte) una voce per oggetto
        const cell = r[ci];
        const ids = itemIdsOf(cell);
        const txt = cell.filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ");
        const seps = cell.filter((t: any, i: number) => t.t === "text" && i > 0 && cell[i - 1]?.t === "item" && cell[i + 1]?.t === "item").map((t: any) => t.v.trim().toLowerCase());
        const alt = ids.length > 1 && (ALT_RE.test(txt) || (seps.length > 0 && seps.every((x: string) => x === "/" || x === "or" || x === ",")));
        if (alt || ids.length <= 1) add(ids, type || s.title || "", eff.slice(0, 80));
        else for (const id of ids) add([id], type || s.title || "", eff.slice(0, 80));
      }
    }
  }
  return out;
}

// Famiglie di alternative: oggetti che una guida mette nella stessa cella ("Pick the cheapest: A, B, C").
function familiesOf(all: any[]) {
  const fam: number[][] = [];
  for (const c of all) for (const sct of c?.sections || []) for (const b of sct.blocks || []) for (const r of b.table?.rows || []) for (const cell of r) {
    // solo le celle che dicono esplicitamente "uno a scelta" valgono per tutte le guide
    const txt = (cell || []).filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ");
    const ids = itemIdsOf(cell);
    if (ids.length >= 2 && /cheapest|whichever/i.test(txt)) fam.push(ids);
  }
  return fam;
}

// Ruolo della specializzazione: dalle alternative "uno a scelta" si tolgono le statistiche inutili
const CASTER = /^(mage|warlock|priest)\/|^druid\/(balance|restoration)|^shaman\/(elemental|restoration)|^paladin\/holy/;
const PHYSICAL = /^(rogue|warrior|hunter)\/|^druid\/feral/;
const PHYS_ONLY = /mongoose|giants|agility|strength|juju|r\.o\.i\.d\.s|firewater|scorpok|brute force|sharpening|weightstone|frenzy|rage potion|desert dumpling|bruscitti|sunscale|swiftstrike/i;
const SPELL_ONLY = /sages|\bowl\b|whale|arcane elixir|mageblood|cerebral|wizard oil|mana oil|spellblasting|nature power|shadow power|fire power|frost power|holy power|cleric|sagefish|lobster stew|nightfin/i;
function filterForRole(list: any[], path: string, nameOf: (id: number) => string) {
  const bad = CASTER.test(path) ? PHYS_ONLY : PHYSICAL.test(path) ? SPELL_ONLY : null;
  if (!bad) return list;
  return list.map((e) => {
    if (e.ids.length < 2) return e;
    const ids = e.ids.filter((id: number) => !bad.test(nameOf(id)));
    return ids.length ? { ...e, ids, name: nameOf(ids[0]) || e.name } : e;
  });
}

// Unisce le voci che sono alternative tra loro (stessa famiglia) e tutti i cibi in una voce sola.
function mergeAlternatives(list: any[], fam: number[][]) {
  const out: any[] = [];
  // una famiglia vale solo se contiene il primo oggetto di entrambe le voci (niente fusioni a catena)
  const sameFam = (a: number, b: number) => fam.some((f) => f.includes(a) && f.includes(b));
  for (const e of list) {
    const food = /^(food|drink|food buff)/i.test(e.group);
    const into = out.find((x) => sameFam(x.ids[0], e.ids[0]) || (food && x.group.toLowerCase() === e.group.toLowerCase()));
    if (into) into.ids = [...new Set([...into.ids, ...e.ids])];
    else out.push({ ...e, ids: [...e.ids] });
  }
  return out;
}

export async function buildAddonData(sql: any) {
  const guides = await sql`select path, class, spec, variant, data, updated_at from bistrot.guides order by class, spec, variant nulls first`;
  const cons = new Map<string, any>();
  for (const r of await sql`select path, data, updated_at from bistrot.consumables`) cons.set(r.path, r);
  const families = familiesOf([...cons.values()].map((r) => r.data));
  const items = new Map<number, any>();
  for (const r of await sql`select id, data from bistrot.items`) items.set(r.id, r.data);
  const quests = new Map<number, any>();
  for (const r of await sql`select id, data from bistrot.quests`) quests.set(r.id, r.data);
  const talents = new Map<string, any>();
  for (const r of await sql`select path, data from bistrot.talent_builds`) talents.set(r.path, r.data);
  const questNames: Record<string, string> = {};
  const npcNames: Record<string, string> = {};
  const spells = new Map<number, any>();
  for (const r of await sql`select id, data from bistrot.spells`) spells.set(r.id, r.data);

  // nomi di zone, PNG e fazioni da tutte le guide (le pagine degli oggetti danno solo gli ID)
  const zoneAll: Record<string, string> = {}, npcAll: Record<string, string> = {}, facAll: Record<string, string> = {};
  for (const g of guides) {
    for (const [k, v] of Object.entries(g.data.entities?.zone || {})) if ((v as any).name) zoneAll[k] = (v as any).name;
    for (const [k, v] of Object.entries(g.data.entities?.npc || {})) if ((v as any).name) npcAll[k] = (v as any).name;
    for (const [k, v] of Object.entries(g.data.entities?.faction || {})) if ((v as any).name) facAll[k] = (v as any).name;
  }
  const SKILL: Record<number, string> = { 164: "Blacksmithing", 165: "Leatherworking", 171: "Alchemy", 197: "Tailoring", 202: "Engineering", 333: "Enchanting", 755: "Jewelcrafting", 186: "Mining", 185: "Cooking" };
  const PROF_RE = /blacksmithing|leatherworking|alchemy|tailoring|engineering|enchanting|jewelcrafting/i;

  // Da dove si prende un pezzo (come il "percorso" del sito):
  // k = zone (istanza, ala, boss) · quest · craft · vendor · rep · drop · other
  const srcOf = (row: any, gd: any) => {
    const names = { zone: (id: number) => gd.entities?.zone?.[id]?.name || zoneAll[id], npc: (id: number) => gd.entities?.npc?.[id]?.name || npcAll[id] };
    const srcs = row.sources || [];
    const kinds = srcs.map((x: any) => x.kind);
    const toks = srcs.flatMap((x: any) => x.tokens || []);
    const text = toks.filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ");
    const first = kinds.includes("craft") ? "craft" : (srcs[0]?.kind || "unknown");
    const npc = toks.find((t: any) => t.t === "npc");
    const npcName = npc ? names.npc(npc.id) : undefined;
    const questSrc = (qid: number) => {
      const qd = quests.get(qid);
      const ok = qd?.name && !BAD_NAME.test(qd.name);
      return { k: "quest", n: (ok && qd.name) || gd.entities?.quest?.[qid]?.name || "Quest", s: ok ? qd?.start?.name : undefined, q: qid };
    };
    // cassa / token ricompensa di una quest
    const box = toks.find((t: any) => t.t === "item");
    const boxQ = box && first !== "craft" ? items.get(box.id)?.rewardFrom?.[0] : null;
    if (boxQ) return questSrc(boxQ.id);
    if (first === "drop" || first === "zonedrop") {
      const inst = instanceOf(toks, names);
      if (inst) return { k: "zone", n: inst.name, b: first === "drop" ? npcName : undefined, base: inst.base, wing: inst.wing || undefined };
      return { k: "drop", n: npcName || "Drop", b: npcName };
    }
    if (kinds.includes("quest")) {
      const q = toks.find((t: any) => t.t === "quest");
      if (q) return questSrc(q.id);
      return { k: "quest", n: "Catene di quest" };
    }
    if (first === "craft") {
      const sk = toks.find((t: any) => t.t === "skill");
      const prof = (sk && (SKILL[sk.id] || gd.entities?.skill?.[sk.id]?.name)) || (text.match(PROF_RE) || [])[0] || "Craft";
      return { k: "craft", n: prof };
    }
    if (first === "reputation") {
      const f = toks.find((t: any) => t.t === "faction");
      const tier = (text.match(/exalted|revered|honored|friendly/i) || [])[0];
      return { k: "rep", n: f ? (gd.entities?.faction?.[f.id]?.name || facAll[f.id] || "Reputazione") : "Reputazione", t: tier };
    }
    if (first === "vendor" || first === "token") {
      if (npcName) return { k: "vendor", n: npcName };
      if (box) return { k: "vendor", n: gd.entities?.item?.[box.id]?.name || "Acquisto" };
      return { k: "vendor", n: "Da comprare" };
    }
    if (first === "pvp") return { k: "other", n: "PvP" };
    // fonte sconosciuta nella guida: la si legge dalla pagina dell'oggetto
    const it = row.entity?.t === "item" ? items.get(row.entity.id) : null;
    if (it?.rewardFrom?.length) return questSrc(it.rewardFrom[0].id);
    if (it?.crafted?.length) return { k: "craft", n: SKILL[it.crafted[0].skill] || "Craft" };
    const boss = (it?.droppedBy || []).find((d: any) => d.boss) || it?.droppedBy?.[0];
    if (boss) {
      const zn = boss.zone ? zoneAll[boss.zone] : undefined;
      const inst = instanceOf([{ t: "npc", id: boss.id }, ...(zn ? [{ t: "text", v: zn }] : [])], { zone: () => undefined, npc: () => boss.name });
      if (inst) return { k: "zone", n: inst.name, b: boss.name, base: inst.base, wing: inst.wing || undefined };
      return { k: "drop", n: zn || boss.name, b: boss.name };
    }
    if (it?.soldBy?.length) return { k: "vendor", n: it.soldBy[0].name };
    const bx = it?.containedIn?.[0];
    if (bx) {
      const box = items.get(bx.id);
      if (box?.rewardFrom?.length) return questSrc(box.rewardFrom[0].id);
      if (box?.soldBy?.length) return { k: "vendor", n: box.soldBy[0].name };
      return { k: "other", n: bx.name || "Pacchetto" };
    }
    return { k: "other", n: "Da verificare" };
  };

  let newest = 0;
  const names: Record<string, string> = {};
  const nameOf = (gd: any, id: number) => { const n = gd?.entities?.item?.[id]?.name || items.get(id)?.name; if (n && !names[id]) names[id] = n; };
  const specs: any[] = [];
  for (const g of guides) {
    newest = Math.max(newest, new Date(g.updated_at).getTime());
    const gd = g.data;
    const sets = (gd.sets || []).map((s: any) => ({
      name: s.name,
      pre: PRE.test(s.name) || undefined,
      rows: s.rows.filter((r: any) => r.entity?.t === "item" && slotKey(r.slot)).map((r: any) => {
        nameOf(gd, r.entity.id);
        const mats = reagentsOf(r, items, spells);
        if (mats) for (const [id] of mats) nameOf(gd, id);
        return { slot: slotKey(r.slot), id: r.entity.id, alts: (r.alts || []).filter((x: number) => x !== r.entity.id), craft: mats || undefined, ench: r.enchant || undefined, src: srcOf(r, gd) };
      }),
    }));
    // PNG che vendono un BiS o danno la quest che lo ricompensa (per evidenziarli in gioco)
    const npcs: Record<string, any[]> = {};
    const addNpc = (npc: number, item: number, k: string, quest?: number) => {
      if (!npc) return;
      const l = (npcs[npc] ||= []);
      if (!l.some((x) => x.i === item)) l.push({ i: item, k, q: quest });
    };
    const questStart = (qid: number) => {
      const qd = quests.get(qid);
      if (!qd || BAD_NAME.test(qd.name || "")) return 0;
      if (qd?.name) questNames[qid] = qd.name;
      if (qd?.start?.t === "npc") { npcNames[qd.start.id] = qd.start.name; return qd.start.id; }
      return 0;
    };
    for (const st of gd.sets || []) for (const r of st.rows) {
      if (r.entity?.t !== "item") continue;
      const id = r.entity.id;
      for (const src of r.sources || []) {
        const toks = src.tokens || [];
        if (src.kind === "vendor") for (const t of toks) if (t.t === "npc") { addNpc(t.id, id, "v"); npcNames[t.id] = gd.entities?.npc?.[t.id]?.name || npcNames[t.id]; }
        if (src.kind === "quest") for (const t of toks) if (t.t === "quest") addNpc(questStart(t.id), id, "q", t.id);
      }
      const it = items.get(id);
      for (const v of it?.soldBy || []) { addNpc(v.id, id, "v"); npcNames[v.id] = v.name; }
      for (const qq of it?.rewardFrom || []) addNpc(questStart(qq.id), id, "q", qq.id);
      // token/cassa che arriva da una quest
      const box = (r.sources || []).flatMap((x: any) => x.tokens || []).find((t: any) => t.t === "item");
      for (const qq of (box && items.get(box.id)?.rewardFrom) || []) addNpc(questStart(qq.id), id, "q", qq.id);
    }
    // build dei talenti: cifre per albero, talenti in ordine di riga e colonna
    const tb = talents.get(g.path);
    const builds = (tb?.builds || []).filter((b: any) => b.cls === g.class).map((b: any) => ({
      name: b.name,
      trees: b.code.replace(/_t\d+.*$/, "").replace(/\/.*$/, "").replace(/^[a-z]+/, "").split("-"),
    }));
    const rank: Record<string, string> = {};
    for (const grp of gd.rankings || []) for (const x of grp.items) {
      if (x.entity?.t !== "item" || rank[x.entity.id]) continue;
      rank[x.entity.id] = String(x.rank || "").slice(0, 24);
    }
    const c = cons.get(g.path);
    if (c) newest = Math.max(newest, new Date(c.updated_at).getTime());
    let consumables = c ? mergeAlternatives(consumablesOf(c.data), families) : [];
    const consNames = (id: number) => names[id] || c?.data?.entities?.item?.[id]?.name || cons.get(CONS_FALLBACK[g.path] || "")?.data?.entities?.item?.[id]?.name || "";
    // guide Wowhead con soli incantamenti: lista della specializzazione più simile
    let consFrom: string | undefined;
    if (!consumables.length && CONS_FALLBACK[g.path]) {
      const f = cons.get(CONS_FALLBACK[g.path]);
      if (f) { consumables = mergeAlternatives(consumablesOf(f.data), families); consFrom = CONS_FALLBACK[g.path].replace(/\/bis-gear.*$/, ""); }
    }
    // nomi di tutte le alternative (servono anche al filtro per ruolo)
    for (const src of [c?.data, cons.get(CONS_FALLBACK[g.path] || "")?.data]) for (const [k, v] of Object.entries(src?.entities?.item || {})) if ((v as any).name && !names[k]) names[k] = (v as any).name;
    consumables = filterForRole(consumables, g.path, consNames);
    for (const x of consumables) if (x.name && !names[x.ids[0]]) names[x.ids[0]] = x.name;
    specs.push({ path: g.path, class: g.class, spec: g.spec, variant: g.variant || undefined, sets, rank, consumables, consFrom, npcs });
  }
  // pezzi delle liste superiori per classe e slot (varianti del tier comprese)
  const upgrades: Record<string, Record<string, number[]>> = {};
  for (const sp of specs) for (const st of sp.sets) {
    if (st.pre || /budget|low|effort|realistic|approachable|cheap/i.test(st.name)) continue;
    for (const r of st.rows) {
      const m = ((upgrades[sp.class] ||= {})[r.slot] ||= []);
      for (const id of [r.id, ...(r.alts || [])]) if (!m.includes(id)) m.push(id);
    }
  }
  const d = new Date(newest || Date.now());
  const pad = (n: number) => String(n).padStart(2, "0");
  const version = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  const text = `-- BiStrot: dati generati automaticamente da https://dercas994.github.io/bistrot/ (non modificare a mano)\n` +
    `BiStrotData = ${lua({ version: +version, generated: d.toISOString(), specs, names, quests: questNames, npcNames, upgrades })}\n`;
  return { version: +version, text };
}
