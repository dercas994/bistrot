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
      const spellish = (toks || []).some((t: any) => t.t === "spell");
      if (!out.some((x) => x.ids[0] === ids[0])) out.push({ name, ids, group: s.title || "", buff: spellish || undefined });
    }
  }
  return out;
}

export async function buildAddonData(sql: any) {
  const guides = await sql`select path, class, spec, variant, data, updated_at from bistrot.guides order by class, spec, variant nulls first`;
  const cons = new Map<string, any>();
  for (const r of await sql`select path, data, updated_at from bistrot.consumables`) cons.set(r.path, r);
  const items = new Map<number, any>();
  for (const r of await sql`select id, data from bistrot.items where data ? 'crafted' and jsonb_array_length(data->'crafted') > 0`) items.set(r.id, r.data);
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
        return { slot: slotKey(r.slot), id: r.entity.id, alts: (r.alts || []).filter((x: number) => x !== r.entity.id), craft: mats || undefined };
      }),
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
    specs.push({ path: g.path, class: g.class, spec: g.spec, variant: g.variant || undefined, sets, rank, consumables });
  }
  const d = new Date(newest || Date.now());
  const pad = (n: number) => String(n).padStart(2, "0");
  const version = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  const text = `-- BiStrot: dati generati automaticamente da https://dercas994.github.io/bistrot/ (non modificare a mano)\n` +
    `BiStrotData = ${lua({ version: +version, generated: d.toISOString(), specs, names })}\n`;
  return { version: +version, text };
}
