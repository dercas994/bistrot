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

// Voci dei consumabili: la checklist della guida se c'è, altrimenti le righe delle tabelle.
function consumablesOf(c: any) {
  const out: any[] = [];
  for (const s of (c?.sections || []).filter((x: any) => x.kind === "consumables")) {
    const lists = (s.blocks || []).filter((b: any) => b.list && b.list.length >= 3);
    const entries: any[][] = lists.length
      ? lists.flatMap((b: any) => b.list)
      : (s.blocks || []).filter((b: any) => b.table).flatMap((b: any) => b.table.rows.map((r: any) => r[0] || []));
    for (const toks of entries) {
      const ids = [...new Set((toks || []).filter((t: any) => t.t === "item").map((t: any) => t.id))];
      if (!ids.length) continue;
      const name = c.entities?.item?.[ids[0]]?.name || "";
      if (!out.some((x) => x.ids[0] === ids[0])) out.push({ name, ids, group: s.title || "" });
    }
  }
  return out;
}

export async function buildAddonData(sql: any) {
  const guides = await sql`select path, class, spec, variant, data, updated_at from bistrot.guides order by class, spec, variant nulls first`;
  const cons = new Map<string, any>();
  for (const r of await sql`select path, data, updated_at from bistrot.consumables`) cons.set(r.path, r);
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
        return { slot: slotKey(r.slot), id: r.entity.id, alts: (r.alts || []).filter((x: number) => x !== r.entity.id), craft: mats || undefined, ench: r.enchant || undefined };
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
    const consumables = c ? consumablesOf(c.data) : [];
    for (const x of consumables) if (x.name && !names[x.ids[0]]) names[x.ids[0]] = x.name;
    specs.push({ path: g.path, class: g.class, spec: g.spec, variant: g.variant || undefined, sets, rank, consumables, npcs, builds });
  }
  const d = new Date(newest || Date.now());
  const pad = (n: number) => String(n).padStart(2, "0");
  const version = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  const text = `-- BiStrot: dati generati automaticamente da https://dercas994.github.io/bistrot/ (non modificare a mano)\n` +
    `BiStrotData = ${lua({ version: +version, generated: d.toISOString(), specs, names, quests: questNames, npcNames })}\n`;
  return { version: +version, text };
}
