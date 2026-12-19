// BiStrot - Edge Function (Supabase, Deno).
//
// Lettura (pubblica, nessun login):
//   GET ?action=guides                                  elenco guide salvate
//   GET ?action=bis&path=druid/restoration/bis-gear     set BiS + catene quest
//   GET ?action=character&region=eu&slug=nome-cognome   personaggio dall'API Battle.net
//
// Aggiornamento dati Wowhead (solo con gettone temporaneo, vedi tools/aggiorna-bis.js):
//   POST ?action=upload-guide&path=...   corpo = HTML della guida Wowhead
//   POST ?action=upload-quest&id=...     corpo = HTML della pagina della quest
//   POST ?action=upload-item&id=...      corpo = HTML della pagina di un oggetto-fonte (cassa, token)
//   POST ?action=upload-talents&path=<guida BiS>&src=<guida talenti>  corpo = HTML
//   POST ?action=upload-talent-trees&class=druid   corpo = JSON alberi (dal calcolatore Wowhead)
//   POST ?action=upload-stats&path=<guida BiS>&src=<guida stat priority>  corpo = HTML
//   POST ?action=upload-consumables&path=<guida BiS>&src=<guida enchants>  corpo = HTML
//
// Wowhead non accetta richieste dai server: le pagine le legge un browser vero
// e le invia qui, dove vengono analizzate e salvate nello schema "bistrot".

import postgres from "npm:postgres@3.4.5";
import { instanceOf, RAID_RE, wingMerges } from "./wings.js";
import { buildAddonData } from "./addon.ts";
import { zipSync, strToU8 } from "npm:fflate@0.8.2";
import { diffGuides, dropItemsOf, isChallenge, parseConsumables, parseGuide, parseItemPage, parseQuest, parseSpellPage, parseStatPriority, parseTalentGuide, questIdsOf, tokenItemsOf, unknownItemsOf } from "./parser.js";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-upload-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "Content-Disposition",
};

function json(body: unknown, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}

class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

const PATH_RE = /^[a-z-]+\/[a-z-]+\/bis-gear[a-z0-9-]*$/;

function describe(path: string) {
  const [cls, spec, page] = path.split("/");
  const variant = page.replace(/^bis-gear-?/, "");
  return { path, class: cls, spec, variant: variant || null };
}

// ---------- lettura dati salvati ----------
async function listGuides() {
  const rows = await sql`
    select path, class, spec, variant, updated_at,
           data->>'title' as title, data->>'updated' as wowhead_updated,
           (select coalesce(jsonb_agg(s->>'name'), '[]'::jsonb) from jsonb_array_elements(data->'sets') s) as sets
    from bistrot.guides order by class, spec, variant nulls first`;
  return rows;
}

async function getBis(path: string) {
  const [g] = await sql`select data, updated_at from bistrot.guides where path = ${path}`;
  if (!g) throw new HttpError(404, "Guida non ancora scaricata");
  const items: Record<string, any> = {};
  const tok = [...new Set([...tokenItemsOf(g.data), ...dropItemsOf(g.data), ...unknownItemsOf(g.data)])];
  if (tok.length) {
    for (const it of await sql`select id, data from bistrot.items where id = any(${tok})`) items[it.id] = it.data;
  }
  const ids = [...new Set([...questIdsOf(g.data), ...Object.values(items).flatMap((it: any) => (it.rewardFrom || []).map((q: any) => q.id))])];
  const quests: Record<string, any> = {};
  if (ids.length) {
    for (const q of await sql`select id, data from bistrot.quests where id = any(${ids})`) quests[q.id] = q.data;
  }
  // pacchetti che contengono un pezzo (es. "Unstoppable Boots, Legs, and Shoulders Set"): da dove si prendono
  const boxIds = [...new Set(Object.values(items).flatMap((it: any) => (it.containedIn || []).map((b: any) => b.id)))].filter((id) => !items[id]);
  if (boxIds.length) {
    for (const it of await sql`select id, data from bistrot.items where id = any(${boxIds})`) items[it.id] = it.data;
    const bq = Object.values(items).flatMap((it: any) => (it.rewardFrom || []).map((q: any) => q.id)).filter((q) => !quests[q]);
    if (bq.length) for (const q of await sql`select id, data from bistrot.quests where id = any(${bq})`) quests[q.id] = q.data;
  }
  // oggetti richiesti dalle quest (es. il token del tier): da chi cadono
  const req = [...new Set(Object.values(quests).flatMap((q: any) => (q.requires || []).map((r: any) => r.id)))].filter((id) => !items[id]);
  if (req.length) {
    for (const it of await sql`select id, data from bistrot.items where id = any(${req})`) items[it.id] = it.data;
  }
  // ricette dei pezzi craftati (es. i tier di Forever): materiali
  const spellIds = [...new Set(Object.values(items).flatMap((it: any) => (it.crafted || []).map((c: any) => c.spell)))];
  const spells: Record<string, any> = {};
  if (spellIds.length) {
    for (const sp of await sql`select id, data from bistrot.spells where id = any(${spellIds})`) spells[sp.id] = sp.data;
  }
  // pezzi delle liste superiori (Phase 1, Raid BiS...) di tutte le specializzazioni della classe, per slot:
  // chi li indossa "ha di meglio" della lista pre-raid (anche con un'altra variante del tier)
  const upgrades: Record<string, number[]> = {};
  const cls = path.split("/")[0];
  for (const o of await sql`select data from bistrot.guides where class = ${cls}`) {
    for (const st of o.data.sets || []) {
      if (LOW_SET.test(st.name)) continue;
      for (const r of st.rows) {
        const k = slotKeyOf(r.slot);
        if (!k) continue;
        for (const id of (r.alts?.length ? r.alts : [r.entity?.id])) if (id && !(upgrades[k] ||= []).includes(id)) upgrades[k].push(id);
      }
    }
  }
  // nomi delle zone (per i drop letti dalle pagine degli oggetti, che danno solo l'ID della zona)
  const zids = [...new Set(Object.values(items).flatMap((it: any) => (it.droppedBy || []).map((d: any) => d.zone)).filter(Boolean).map(String))];
  const zoneNames: Record<string, string> = {};
  if (zids.length) {
    for (const z of await sql`select distinct on (e.key) e.key, e.value->>'name' as name from bistrot.guides, jsonb_each(data->'entities'->'zone') e where e.key = any(${zids})`) zoneNames[z.key] = z.name;
  }
  const [c] = await sql`select data, url, updated_at from bistrot.consumables where path = ${path}`;
  const consumables = c ? { ...c.data, url: c.url, savedAt: c.updated_at } : null;
  const [tb] = await sql`select data, url, updated_at from bistrot.talent_builds where path = ${path}`;
  const [tt] = await sql`select data, updated_at from bistrot.talent_trees where class = ${describe(path).class}`;
  const talentBuilds = tb ? { ...tb.data, url: tb.url, savedAt: tb.updated_at } : null;
  const talentTrees = tt ? tt.data : null;
  const [spri] = await sql`select data, url from bistrot.stat_priority where path = ${path}`;
  const statPriority = spri ? { ...spri.data, url: spri.url } : null;
  const changes = await sql`
    select id, set_name as set, slot, kind, from_item as "from", to_item as "to", at
    from bistrot.guide_changes where path = ${path} and at > now() - interval '30 days' order by at desc, id limit 60`;
  return { ...describe(path), ...g.data, savedAt: g.updated_at, quests, items, consumables, talentBuilds, talentTrees, changes, statPriority, zoneNames, spells, upgrades };
}

// ---------- caricamento dal browser ----------
async function checkToken(req: Request) {
  const t = req.headers.get("x-upload-token") || "";
  if (t.length < 20) throw new HttpError(401, "Gettone mancante");
  const [ok] = await sql`select 1 from bistrot.upload_tokens where token = ${t} and expires_at > now()`;
  if (!ok) throw new HttpError(401, "Gettone non valido o scaduto");
}

async function uploadGuide(path: string, html: string) {
  const g = parseGuide(html);
  if (!g.sets.length) throw new HttpError(422, "Nessun set BiS trovato in questa pagina");
  const d = describe(path);
  const data = { ...g, url: `https://www.wowhead.com/forever/guide/classes/${path}` };
  // Novità: confronto con la versione già salvata (la prima volta non c'è niente da confrontare).
  const [prev] = await sql`select data from bistrot.guides where path = ${path}`;
  const changes = prev ? diffGuides(prev.data, data) : [];
  if (changes.length && changes.length <= 80) {
    for (const c of changes) {
      await sql`insert into bistrot.guide_changes (path, set_name, slot, kind, from_item, to_item)
        values (${path}, ${c.set}, ${c.slot ?? null}, ${c.kind}, ${c.from ? sql.json(c.from) : null}, ${c.to ? sql.json(c.to) : null})`;
    }
  }
  await sql`
    insert into bistrot.guides (path, class, spec, variant, data, updated_at)
    values (${path}, ${d.class}, ${d.spec}, ${d.variant}, ${sql.json(data)}, now())
    on conflict (path) do update set data = excluded.data, updated_at = now()`;
  return { path, sets: g.sets.map((s: any) => `${s.name} (${s.rows.length})`), quests: questIdsOf(g), items: tokenItemsOf(g), dropItems: dropItemsOf(g), unknownItems: unknownItemsOf(g), changes: changes.length };
}

async function uploadConsumables(path: string, src: string, html: string) {
  const c = parseConsumables(html);
  if (!c.sections.length) throw new HttpError(422, "Nessun incantamento o consumabile trovato");
  const url = `https://www.wowhead.com/forever/${src}`;
  await sql`
    insert into bistrot.consumables (path, url, data, updated_at) values (${path}, ${url}, ${sql.json(c)}, now())
    on conflict (path) do update set url = excluded.url, data = excluded.data, updated_at = now()`;
  return { path, sections: c.sections.map((s: any) => `${s.kind} (${s.blocks.length})`) };
}

async function uploadItem(id: number, html: string) {
  const it = parseItemPage(html, id);
  if (!it.name) throw new HttpError(422, "Pagina oggetto non riconosciuta");
  await sql`
    insert into bistrot.items (id, data, updated_at) values (${id}, ${sql.json(it)}, now())
    on conflict (id) do update set data = excluded.data, updated_at = now()`;
  return { id, name: it.name, quests: it.rewardFrom.map((q: any) => q.id), spells: (it.crafted || []).map((c: any) => c.spell), boxes: (it.containedIn || []).map((b: any) => b.id) };
}

async function uploadSpell(id: number, html: string) {
  const sp = parseSpellPage(html, id);
  if (!sp.name) throw new HttpError(422, "Pagina ricetta non riconosciuta");
  await sql`
    insert into bistrot.spells (id, data, updated_at) values (${id}, ${sql.json(sp)}, now())
    on conflict (id) do update set data = excluded.data, updated_at = now()`;
  return { id, name: sp.name, reagents: sp.reagents.length };
}

async function uploadTalents(path: string, src: string, html: string) {
  const t = parseTalentGuide(html);
  if (!t.builds.length) throw new HttpError(422, "Nessuna build di talenti trovata");
  const url = `https://www.wowhead.com/forever/${src}`;
  await sql`
    insert into bistrot.talent_builds (path, url, data, updated_at) values (${path}, ${url}, ${sql.json(t)}, now())
    on conflict (path) do update set url = excluded.url, data = excluded.data, updated_at = now()`;
  return { path, builds: t.builds.length, classes: [...new Set(t.builds.map((b: any) => b.cls))] };
}

// Alberi dei talenti di una classe, letti dal calcolatore Wowhead (JSON preparato dall'estensione).
async function uploadTalentTrees(cls: string, body: string) {
  let data: any;
  try { data = JSON.parse(body); } catch { throw new HttpError(400, "JSON non valido"); }
  const trees = Array.isArray(data?.trees) ? data.trees.slice(0, 3) : [];
  const ok = trees.length === 3 && trees.every((t: any) => Array.isArray(t.talents) && t.talents.length >= 8 && t.talents.length <= 40 &&
    t.talents.every((x: any) => Number.isInteger(x.id) && Number.isInteger(x.row) && Number.isInteger(x.col)));
  if (!ok) throw new HttpError(422, "Alberi dei talenti non riconosciuti");
  const clean = {
    trees: trees.map((t: any) => ({
      name: String(t.name || "").slice(0, 40), icon: String(t.icon || "").slice(0, 80),
      talents: t.talents.map((x: any) => ({
        id: x.id, spell: Number.isInteger(x.spell) ? x.spell : null, name: String(x.name || "").slice(0, 60),
        icon: String(x.icon || "").slice(0, 80), row: x.row, col: x.col, max: Number.isInteger(x.max) ? x.max : null,
      })),
    })),
  };
  await sql`
    insert into bistrot.talent_trees (class, data, updated_at) values (${cls}, ${sql.json(clean)}, now())
    on conflict (class) do update set data = excluded.data, updated_at = now()`;
  return { class: cls, talents: clean.trees.map((t: any) => t.talents.length) };
}

async function uploadStats(path: string, src: string, html: string) {
  const sp = parseStatPriority(html);
  if (!sp.order.length) throw new HttpError(422, "Priorità delle statistiche non trovata");
  const url = `https://www.wowhead.com/forever/${src}`;
  await sql`
    insert into bistrot.stat_priority (path, url, data, updated_at) values (${path}, ${url}, ${sql.json(sp)}, now())
    on conflict (path) do update set url = excluded.url, data = excluded.data, updated_at = now()`;
  return { path, order: sp.order };
}

async function uploadQuest(id: number, html: string) {
  const q = parseQuest(html, id);
  if (!q.name) throw new HttpError(422, "Pagina quest non riconosciuta");
  await sql`
    insert into bistrot.quests (id, data, updated_at) values (${id}, ${sql.json(q)}, now())
    on conflict (id) do update set data = excluded.data, updated_at = now()`;
  // oggetti richiesti di cui non si sa già da chi si prendono (es. il token del tier)
  const items = (q.requires || []).filter((r: any) => !(q.reqSources || []).some((x: any) => x.item === r.name)).map((r: any) => r.id);
  return { id, name: q.name, steps: q.series.length, items };
}

// ---------- Battle.net ----------
let token: { value: string; exp: number } | null = null;
async function bnetToken() {
  if (token && Date.now() < token.exp) return token.value;
  // Credenziali: segreti della funzione oppure tabella protetta bistrot.config.
  let id = Deno.env.get("BLIZZARD_CLIENT_ID"), secret = Deno.env.get("BLIZZARD_CLIENT_SECRET");
  if (!id || !secret) {
    const rows = await sql`select key, value from bistrot.config where key like 'BLIZZARD_%'`;
    const cfg = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    id = cfg.BLIZZARD_CLIENT_ID;
    secret = cfg.BLIZZARD_CLIENT_SECRET;
  }
  if (!id || !secret) throw new HttpError(503, "Credenziali Battle.net non ancora configurate");
  const r = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${id}:${secret}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) throw new HttpError(502, `Battle.net non ha concesso il token (${r.status})`);
  const j = await r.json();
  token = { value: j.access_token, exp: Date.now() + (j.expires_in - 300) * 1000 };
  return token.value;
}

async function bnet(region: string, path: string, optional = false) {
  const t = await bnetToken();
  const url = `https://${region}.api.blizzard.com${path}?namespace=profile-forever-${region}&locale=en_US`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${t}` } });
  if (r.ok) return await r.json();
  if (optional) return null;
  if (r.status === 404) {
    throw new HttpError(404, "Personaggio non trovato. Controlla il link: il profilo deve essere visibile sull'armory.");
  }
  throw new HttpError(502, `Battle.net ha risposto ${r.status}`);
}

// Statistiche del personaggio (forma variabile tra versioni del gioco: prendo i numeri principali).
function summarizeStats(x: any) {
  const eff = (o: any) => (o && typeof o === "object" ? (o.effective ?? o.value ?? null) : typeof o === "number" ? o : null);
  return {
    health: x.health ?? null, power: x.power ?? null, powerType: x.power_type?.name ?? null,
    str: eff(x.strength), agi: eff(x.agility), int: eff(x.intellect), sta: eff(x.stamina), spi: eff(x.spirit),
    sp: x.spell_power ?? null, heal: x.spell_healing ?? null, ap: x.attack_power ?? null, rap: x.ranged_attack_power ?? null,
    spellCrit: eff(x.spell_crit), meleeCrit: eff(x.melee_crit), rangedCrit: eff(x.ranged_crit),
    spellHaste: eff(x.spell_haste), meleeHaste: eff(x.melee_haste),
    spellHit: eff(x.spell_hit), meleeHit: eff(x.melee_hit), rangedHit: eff(x.ranged_hit),
    expertise: x.expertise ?? null, splpen: x.spell_penetration ?? null,
    mp5: x.mana_regen ?? null, mp5Combat: x.mana_regen_combat ?? null,
    armor: eff(x.armor), defense: eff(x.defense), dodge: eff(x.dodge), parry: eff(x.parry), block: eff(x.block),
  };
}

const charCache = new Map<string, { at: number; data: unknown }>();

async function getCharacter(region: string, slug: string) {
  const key = `${region}:${slug}`;
  const hit = charCache.get(key);
  if (hit && Date.now() - hit.at < 2 * 60e3) return hit.data;
  const base = `/profile/wow/character/${encodeURIComponent(slug)}`;
  const [p, eq, sp, rep, stx] = await Promise.all([
    bnet(region, base),
    bnet(region, `${base}/equipment`),
    bnet(region, `${base}/specializations`, true),
    bnet(region, `${base}/reputations`, true),
    bnet(region, `${base}/statistics`, true),
  ]);
  const equipped = (eq?.equipped_items || []).map((it: any) => ({
    slot: it.slot?.type,
    inv: it.inventory_type?.type ?? null, // es. TWOHWEAPON
    id: it.item?.id,
    name: it.name,
    quality: it.quality?.type,
    ilvl: it.level?.value ?? null,
    enchants: (it.enchantments || []).map((e: any) => e.display_string).filter(Boolean),
    stats: {
      ...Object.fromEntries((it.stats || []).filter((x: any) => x.type?.type && typeof x.value === "number").map((x: any) => [x.type.type, x.value])),
      ...(it.armor?.value ? { ARMOR: it.armor.value } : {}),
    },
    enchantments: (it.enchantments || []).map((e: any) => ({
      id: e.enchantment_id ?? null,
      text: e.display_string ?? null,
      slot: e.enchantment_slot?.type ?? null,
      sourceItem: e.source_item?.id ?? null,
      sourceName: e.source_item?.name ?? null,
    })),
  }));
  const reputations = (rep?.reputations || []).map((r: any) => ({
    id: r.faction?.id, name: r.faction?.name,
    standing: r.standing?.name ?? null, tier: r.standing?.tier ?? null,
    value: r.standing?.value ?? null, max: r.standing?.max ?? null, raw: r.standing?.raw ?? null,
  }));
  // Talenti scelti (se Blizzard li fornisce), per albero.
  const talents: { id: number | null; tree: string; spellId: number | null; name: string; rank: number | null }[] = [];
  for (const g of sp?.specialization_groups || []) {
    if (g.is_active === false) continue;
    for (const s of g.specializations || []) {
      for (const t of s.talents || []) {
        talents.push({
          id: t.talent?.id ?? null,
          tree: s.specialization_name,
          spellId: t.spell_tooltip?.spell?.id ?? null,
          name: t.spell_tooltip?.spell?.name ?? t.talent?.name ?? "",
          rank: t.talent_rank ?? null,
        });
      }
    }
  }
  // Talenti stile Classic: punti spesi per albero, per indovinare la specializzazione.
  const trees: { name: string; points: number }[] = [];
  for (const g of sp?.specialization_groups || []) {
    if (g.is_active === false) continue;
    for (const s of g.specializations || []) trees.push({ name: s.specialization_name, points: s.spent_points ?? 0 });
  }
  const data = {
    region, slug,
    name: p.name, surname: p.surname ?? null, level: p.level,
    class: p.character_class?.name ?? null, race: p.race?.name ?? null,
    faction: p.faction?.type ?? null, activeSpec: p.active_spec?.name ?? null,
    trees, talents, reputations, equipped,
    statistics: stx ? summarizeStats(stx) : null,
  };
  charCache.set(key, { at: Date.now(), data });
  return data;
}

// ---------- gilda: istanze da fare insieme ----------
const CLASS_BY_ID: Record<number, string> = { 1: "warrior", 2: "paladin", 3: "hunter", 4: "rogue", 5: "priest", 7: "shaman", 8: "mage", 9: "warlock", 11: "druid" };
const guildCache = new Map<string, { at: number; data: unknown }>();

function defaultSetIndex(sets: any[]) {
  const i = sets.findIndex((s) => /pre.?(raid|bis)/i.test(s.name) && !/low|budget|effort/i.test(s.name));
  if (i >= 0) return i;
  const j = sets.findIndex((s) => /pre.?(raid|bis)/i.test(s.name));
  return j >= 0 ? j : 0;
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}


// ---------- pezzi difficili (per la gilda) ----------
const SLOT_RULES: [RegExp, string][] = [
  [/ranged|wand|idol|libram|totem|relic|\bbows?\b|\bguns?\b|crossbow|thrown/i, "RANGED"],
  [/off.?hand|offhand|shield|held in/i, "OFF_HAND"],
  [/main.?hand|weapon|two.?hand|^2h|^1h|staff|mace|sword|dagger|polearm|axe|fist/i, "MAIN_HAND"],
  [/head|helm/i, "HEAD"], [/neck|amulet/i, "NECK"], [/shoulder/i, "SHOULDER"], [/back|cloak|cape/i, "BACK"],
  [/chest|robe/i, "CHEST"], [/wrist|bracer/i, "WRIST"], [/hands?$|glove/i, "HANDS"], [/waist|belt/i, "WAIST"],
  [/legs?$|pants/i, "LEGS"], [/feet|boots?/i, "FEET"], [/ring|finger/i, "FINGER"], [/trinket/i, "TRINKET"],
];
const slotKeyOf = (label: string) => { for (const [re, k] of SLOT_RULES) if (re.test(label || "")) return k; return null; };
const LOW_SET = /pre.?(raid|bis)|budget|low|effort|realistic|approachable|cheap/i;
const rankOrder = (r: string) => (/^bis/i.test(r) ? 0 : /great/i.test(r) ? 1 : /good/i.test(r) ? 2 : 3);

// Senza le reputazioni di ognuno: difficili sono drop casuali, drop sotto il 5%, PvP, Black Market e reputazioni Revered/Exalted.
function isHardRow(r: any, dropPct: Map<number, number>) {
  const first = r.sources?.[0]?.kind;
  const text = (r.sources || []).flatMap((x: any) => x.tokens).filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ").toLowerCase();
  if (["pvp", "blackmarket", "zonedrop"].includes(first)) return true;
  if (first === "reputation" && /revered|exalted/.test(text)) return true;
  if (/world drop|world boe|\bboe\b/.test(text)) return true;
  const pct = r.entity?.t === "item" ? dropPct.get(r.entity.id) : undefined;
  return first === "drop" && typeof pct === "number" && pct < 5;
}

// Alternativa facile da dungeon: dalle classifiche per slot, la migliore che cade da un boss preciso.
function easyDropAlt(gd: any, r: any, taken: Set<number>, dropPct: Map<number, number>) {
  const key = slotKeyOf(r.slot);
  if (!key) return null;
  const cand: any[] = [];
  for (const g of gd.rankings || []) {
    if (slotKeyOf(g.group) !== key) continue;
    for (const x of g.items) {
      if (x.entity?.t !== "item" || taken.has(x.entity.id) || x.entity.id === r.entity?.id) continue;
      if (x.sources?.[0]?.kind !== "drop" || isHardRow(x, dropPct)) continue;
      const toks = x.sources.flatMap((s: any) => s.tokens);
      const inst = instanceOf(toks, { zone: (id: number) => gd.entities?.zone?.[id]?.name, npc: (id: number) => gd.entities?.npc?.[id]?.name });
      const txt = toks.filter((t: any) => t.t === "text").map((t: any) => t.v).join(" ");
      if (!inst || RAID_RE.test(inst.name) || RAID_RE.test(txt)) continue;
      cand.push(x);
    }
  }
  cand.sort((a, b) => rankOrder(a.rank) - rankOrder(b.rank));
  return cand[0] || null;
}

async function getGuildPlan(region: string, slug: string) {
  const p = await bnet(region, `/profile/wow/character/${encodeURIComponent(slug)}`);
  const g = p.guild;
  if (!g?.slug) throw new HttpError(404, "Questo personaggio non è in una gilda.");
  const key = `${region}:${g.slug}`;
  const hit = guildCache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60e3) return hit.data;

  const roster = await bnet(region, `/data/wow/guild/${encodeURIComponent(g.slug)}/roster`);
  const max = Math.max(...(roster.members || []).map((m: any) => m.character?.level || 0), 60);
  const members = (roster.members || []).map((m: any) => m.character).filter((c: any) => c?.slug && (c.level || 0) >= Math.min(60, max));
  const guides = await sql`select path, class, spec, variant from bistrot.guides`;

  const infos = await pool(members, 6, async (c: any) => {
    const base = `/profile/wow/character/${encodeURIComponent(c.slug)}`;
    const [eq, sp] = await Promise.all([bnet(region, `${base}/equipment`, true), bnet(region, `${base}/specializations`, true)]);
    if (!eq) return null; // profilo non visibile
    const cls = CLASS_BY_ID[c.playable_class?.id] || null;
    let spec: string | null = null;
    let best = -1;
    for (const grp of sp?.specialization_groups || []) {
      if (grp.is_active === false) continue;
      for (const t of grp.specializations || []) if ((t.spent_points || 0) > best) { best = t.spent_points || 0; spec = t.specialization_name; }
    }
    spec = spec ? spec.toLowerCase().replace(/ combat$/, "").replace(/\s+/g, "-") : null;
    const mine = guides.filter((x: any) => x.class === cls);
    const guide = mine.find((x: any) => x.spec === spec && x.variant !== "tank") || mine.find((x: any) => x.spec === spec) || mine[0];
    const items = (eq.equipped_items || []).map((it: any) => ({ id: it.item?.id, slot: it.slot?.type, inv: it.inventory_type?.type }));
    return { name: c.name, surname: c.surname ?? null, slug: c.slug, cls, spec, path: guide?.path || null, items };
  });

  const paths = [...new Set(infos.filter(Boolean).map((x: any) => x.path).filter(Boolean))];
  const data: Record<string, any> = {};
  if (paths.length) for (const r of await sql`select path, data from bistrot.guides where path = any(${paths})`) data[r.path] = r.data;

  const dropPct = new Map<number, number>();
  for (const r of await sql`select id, (data->>'dropPct')::float as p from bistrot.items where data ? 'dropPct'`) dropPct.set(r.id, r.p);
  // pezzi senza fonte nella guida: drop letti dalla pagina dell'oggetto su Wowhead
  const unk = [...new Set(Object.values(data).flatMap((gd: any) => unknownItemsOf(gd)))];
  const itemDrop = new Map<number, any>();
  const extraNpc: Record<string, string> = {}, extraZone: Record<string, string> = {};
  if (unk.length) {
    for (const it of await sql`select id, data->'droppedBy' as d from bistrot.items where id = any(${unk})`) {
      const b = (it.d || []).find((x: any) => x.boss && x.zone) || (it.d || []).find((x: any) => x.zone);
      if (b) { itemDrop.set(it.id, b); extraNpc[b.id] = b.name; }
    }
    const zids = [...new Set([...itemDrop.values()].map((b) => String(b.zone)))];
    if (zids.length) for (const z of await sql`select distinct on (e.key) e.key, e.value->>'name' as name from bistrot.guides, jsonb_each(data->'entities'->'zone') e where e.key = any(${zids})`) extraZone[z.key] = z.name;
  }
  const dropRowOf = (r: any) => {
    const k = r.sources?.[0]?.kind;
    if (k && k !== "unknown" && k !== "other") return null;
    const b = r.entity?.t === "item" ? itemDrop.get(r.entity.id) : null;
    if (!b || !extraZone[b.zone]) return null;
    return { ...r, sources: [{ kind: "drop", tokens: [{ t: "npc", id: b.id }, { t: "zone", id: b.zone }] }] };
  };
  const zones = new Map<string, any>();
  const people: any[] = [];
  const addToZone = (gd: any, m: any, row: any, extra: any) => {
    const toks = row.sources.flatMap((x: any) => x.tokens);
    const npcName = (id: number) => gd.entities?.npc?.[id]?.name || extraNpc[id];
    const inst = instanceOf(toks, { zone: (id: number) => gd.entities?.zone?.[id]?.name || extraZone[id], npc: npcName });
    if (!inst) return;
    const npc = toks.find((t: any) => t.t === "npc");
    const e = gd.entities?.item?.[row.entity.id] || {};
    if (!zones.has(inst.key)) zones.set(inst.key, { id: inst.zoneId, name: inst.name, base: inst.base, wing: inst.wing, pieces: 0, optional: 0, members: {} });
    const z = zones.get(inst.key);
    if (inst.zoneId && !z.id) z.id = inst.zoneId;
    if (extra.optional) z.optional++; else z.pieces++;
    (z.members[m.slug] ||= { name: m.name, cls: m.cls, items: [] }).items.push({
      id: row.entity.id, name: e.name || "", icon: e.icon || null, quality: e.quality ?? null, slot: row.slot,
      boss: npc ? (npcName(npc.id) || null) : null, bossId: npc?.id ?? null, anyWing: !inst.wing, ...extra,
    });
  };
  for (const m of infos) {
    if (!m) continue;
    const gd = m.path ? data[m.path] : null;
    if (!gd?.sets?.length) { people.push({ ...m, items: undefined, setName: null, have: 0, total: 0, missing: 0 }); continue; }
    const worn = new Set(m.items.map((x: any) => x.id));
    // Pre-raid completata (ogni slot BiS o un'alternativa delle classifiche)? Si passa alla lista superiore.
    let set = gd.sets[defaultSetIndex(gd.sets)];
    let promotedFrom: string | null = null;
    if (/pre.?(raid|bis)/i.test(set.name)) {
      const ranked = new Map<string, Set<number>>();
      for (const g of gd.rankings || []) {
        const k = slotKeyOf(g.group);
        if (!k) continue;
        if (!ranked.has(k)) ranked.set(k, new Set());
        for (const x of g.items) if (x.entity?.t === "item") ranked.get(k)!.add(x.entity.id);
      }
      const wornBySlot = (k: string) => m.items.filter((x: any) => (x.slot || "").replace(/_\d$/, "") === k).map((x: any) => x.id);
      const done = set.rows.every((r: any) => {
        const k = slotKeyOf(r.slot);
        const ids = r.alts?.length ? r.alts : (r.entity?.t === "item" ? [r.entity.id] : []);
        if (ids.some((id: number) => worn.has(id))) return true;
        if (k === "OFF_HAND" && m.items.some((x: any) => x.slot === "MAIN_HAND" && x.inv === "TWOHWEAPON")) return true;
        return !!k && wornBySlot(k).some((id: number) => ranked.get(k)?.has(id));
      });
      if (done) {
        const LOW = /pre.?(raid|bis)|budget|low|effort|realistic|approachable|cheap/i;
        const up = gd.sets.find((x: any) => x !== set && !LOW.test(x.name) && /phase|raid|tier|bis/i.test(x.name)) || gd.sets.find((x: any) => x !== set && !LOW.test(x.name));
        if (up) { promotedFrom = set.name; set = up; }
      }
    }
    const mainRow = set.rows.find((x: any) => slotKeyOf(x.slot) === "MAIN_HAND" && x.entity?.t === "item");
    const bis2h = !!mainRow && gd.entities?.item?.[mainRow.entity.id]?.inv === 17;
    const twoHand = bis2h || m.items.some((x: any) => x.slot === "MAIN_HAND" && x.inv === "TWOHWEAPON");
    let have = 0, missing = 0, total = 0;
    for (const r of set.rows) {
      if (twoHand && /off.?hand|offhand|shield|held in/i.test(r.slot)) continue;
      total++;
      const ids = r.alts?.length ? r.alts : (r.entity?.t === "item" ? [r.entity.id] : []);
      if (ids.some((id: number) => worn.has(id))) { have++; continue; }
      // hai di meglio: indossa il pezzo di una lista superiore nella stessa posizione
      if (LOW_SET.test(set.name)) {
        const k = slotKeyOf(r.slot);
        const better = gd.sets.some((s2: any) => s2 !== set && !LOW_SET.test(s2.name) && s2.rows.some((r2: any) =>
          slotKeyOf(r2.slot) === k && (r2.alts?.length ? r2.alts : [r2.entity?.id]).some((id: number) => worn.has(id))));
        if (better) { have++; continue; }
      }
      missing++;
      const src = r.sources?.[0];
      const dr = dropRowOf(r);
      if (dr) addToZone(gd, m, dr, {});
      else if (src && src.kind === "drop") addToZone(gd, m, r, {});
      // pezzo difficile: proponi un'alternativa da dungeon, segnata come opzionale
      if (r.entity?.t === "item" && isHardRow(r, dropPct)) {
        const taken = new Set<number>(set.rows.filter((x: any) => x.entity?.t === "item").map((x: any) => x.entity.id));
        const alt = easyDropAlt(gd, r, taken, dropPct);
        if (alt && !worn.has(alt.entity.id)) {
          const bisName = gd.entities?.item?.[r.entity.id]?.name || "";
          addToZone(gd, m, alt, { optional: true, instead: bisName, rank: alt.rank });
        }
      }
    }
    people.push({ name: m.name, surname: m.surname, slug: m.slug, cls: m.cls, spec: m.spec, path: m.path, setName: set.name, promotedFrom, have, total, missing });
  }
  // drop di tutta l'istanza (cadono in ogni ala): accorpati all'ala che serve a più persone
  for (const [from, to] of wingMerges(zones, (z: any) => Object.keys(z.members).length * 100 + z.pieces)) {
    const src = zones.get(from), dst = zones.get(to);
    dst.pieces += src.pieces; dst.optional += src.optional;
    for (const [slug, m] of Object.entries(src.members) as any) {
      if (dst.members[slug]) dst.members[slug].items.push(...m.items); else dst.members[slug] = m;
    }
    zones.delete(from);
  }
  const zoneList = [...zones.values()].map((z) => {
    const members = Object.entries(z.members).map(([slug, v]: any) => {
      const items = v.items.sort((a: any, b: any) => (a.optional ? 1 : 0) - (b.optional ? 1 : 0));
      return { slug, ...v, items, need: items.filter((i: any) => !i.optional).length };
    }).sort((a: any, b: any) => b.need - a.need || b.items.length - a.items.length);
    return { ...z, members, needers: members.filter((x: any) => x.need > 0).length };
  }).filter((z) => z.needers > 0 || z.optional > 0)
    .sort((a, b) => b.needers - a.needers || b.pieces - a.pieces || b.optional - a.optional);
  const out = {
    guild: { name: g.name, slug: g.slug, faction: g.faction?.type ?? null },
    level: Math.min(60, max), rosterSize: (roster.members || []).length,
    people: people.sort((a, b) => b.missing - a.missing), zones: zoneList, at: new Date().toISOString(),
    hidden: infos.filter((x) => !x).length,
  };
  guildCache.set(key, { at: Date.now(), data: out });
  return out;
}

let addonCache: { at: number; version: number; text: string } | null = null;

// Versione dell'addon = la più recente tra dati e codice (ultimo commit nella cartella addon/ del repo),
// così anche una correzione del codice fa scattare l'aggiornamento automatico.
async function addonBuild(sql: any) {
  const now = Date.now();
  if (addonCache && now - addonCache.at < 5 * 60e3) return addonCache;
  const data = await buildAddonData(sql);
  let codeVer = 0;
  try {
    const c = await fetch("https://api.github.com/repos/dercas994/bistrot/commits?path=addon&per_page=1", { headers: { "User-Agent": "bistrot" } }).then((r) => r.json());
    const d = new Date(c?.[0]?.commit?.committer?.date || 0);
    const p = (n: number) => String(n).padStart(2, "0");
    if (d.getTime() > 0) codeVer = +`${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
  } catch { /* GitHub non raggiungibile: solo la versione dei dati */ }
  const version = Math.max(data.version, codeVer);
  const text = data.text.replace(/version=\d+/, `version=${version}`);
  addonCache = { at: now, version, text };
  return addonCache;
}

// ---------- handler ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const u = new URL(req.url);
  const action = u.searchParams.get("action");
  try {
    if (req.method === "POST") {
      await checkToken(req);
      addonCache = null; // dati cambiati: l'addon va rigenerato
      if (action === "upload-talent-trees") {
        const cls = (u.searchParams.get("class") || "").toLowerCase();
        if (!/^[a-z-]{3,20}$/.test(cls)) throw new HttpError(400, "Classe non valida");
        return json(await uploadTalentTrees(cls, await req.text()));
      }
      const html = await req.text();
      if (html.length < 1000) throw new HttpError(400, "Pagina vuota");
      if (isChallenge(html)) {
        throw new HttpError(409, "Wowhead ha chiesto una verifica anti-bot: aggiornamento fermato. Apri wowhead.com, aspetta qualche minuto e riprova.");
      }
      if (action === "upload-guide") {
        const path = (u.searchParams.get("path") || "").toLowerCase();
        if (!PATH_RE.test(path)) throw new HttpError(400, "Percorso guida non valido");
        return json(await uploadGuide(path, html));
      }
      if (action === "upload-consumables") {
        const path = (u.searchParams.get("path") || "").toLowerCase();
        const src = u.searchParams.get("src") || "";
        if (!PATH_RE.test(path)) throw new HttpError(400, "Percorso guida non valido");
        if (!/^guide\/classes\/[A-Za-z-]+\/[A-Za-z-]+\/[A-Za-z0-9-]+$/.test(src)) throw new HttpError(400, "Guida consumabili non valida");
        return json(await uploadConsumables(path, src, html));
      }
      if (action === "upload-stats") {
        const path = (u.searchParams.get("path") || "").toLowerCase();
        const src = u.searchParams.get("src") || "";
        if (!PATH_RE.test(path)) throw new HttpError(400, "Percorso guida non valido");
        if (!/^guide\/classes\/[A-Za-z-]+\/[A-Za-z-]+\/[A-Za-z0-9-]+$/.test(src)) throw new HttpError(400, "Guida statistiche non valida");
        return json(await uploadStats(path, src, html));
      }
      if (action === "upload-talents") {
        const path = (u.searchParams.get("path") || "").toLowerCase();
        const src = u.searchParams.get("src") || "";
        if (!PATH_RE.test(path)) throw new HttpError(400, "Percorso guida non valido");
        if (!/^guide\/classes\/[A-Za-z-]+\/[A-Za-z-]+\/[A-Za-z0-9-]+$/.test(src)) throw new HttpError(400, "Guida talenti non valida");
        return json(await uploadTalents(path, src, html));
      }
      if (action === "upload-item") {
        const id = Number(u.searchParams.get("id"));
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "ID oggetto non valido");
        return json(await uploadItem(id, html));
      }
      if (action === "upload-spell") {
        const id = Number(u.searchParams.get("id"));
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "ID ricetta non valido");
        return json(await uploadSpell(id, html));
      }
      if (action === "upload-quest") {
        const id = Number(u.searchParams.get("id"));
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "ID quest non valido");
        return json(await uploadQuest(id, html));
      }
      throw new HttpError(400, "Azione non valida");
    }

    if (action === "guides") return json(await listGuides(), 200, 300);

    // Dati per l'addon in gioco (Data.lua) e la sola versione (per il sito)
    // Zip completo dell'addon (per l'aggiornamento automatico su Windows): codice dal repo + dati freschi
    if (action === "addon-zip") {
      await addonBuild(sql);
      const raw = "https://raw.githubusercontent.com/dercas994/bistrot/main/addon/BiStrot/";
      const [toc, core, bind] = await Promise.all([
        fetch(raw + "BiStrot.toc").then((r) => r.text()),
        fetch(raw + "Core.lua").then((r) => r.text()),
        fetch(raw + "Bindings.xml").then((r) => r.text()),
      ]);
      const zip = zipSync({
        BiStrot: {
          "BiStrot.toc": strToU8(toc.replace("@VERSION@", String(addonCache.version))),
          "Core.lua": strToU8(core),
          "Bindings.xml": strToU8(bind),
          "Data.lua": strToU8(addonCache.text),
        },
      });
      return new Response(zip, { headers: { ...CORS, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="BiStrot-${addonCache.version}.zip"`, "Cache-Control": "no-store" } });
    }

    if (action === "addon-data" || action === "addon-version") {
      await addonBuild(sql);
      if (action === "addon-version") return json({ version: addonCache.version });
      return new Response(addonCache.text, { headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }

    // Classi i cui alberi dei talenti mancano o hanno più di 30 giorni.
    if (action === "stale-trees") {
      const classes = (u.searchParams.get("classes") || "").split(",").filter((c) => /^[a-z-]{3,20}$/.test(c)).slice(0, 20);
      const fresh = await sql`select class from bistrot.talent_trees where class = any(${classes}) and updated_at > now() - interval '30 days'`;
      const ok = new Set(fresh.map((r) => r.class));
      return json(classes.filter((c) => !ok.has(c)));
    }

    // Quali quest/oggetti vanno (ri)letti: mancanti, vecchi o rovinati.
    if (action === "stale") {
      const kind = u.searchParams.get("kind");
      const ids = (u.searchParams.get("ids") || "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
      if (!ids.length || !["quest", "item", "spell"].includes(kind || "")) return json([]);
      const fresh = kind === "spell"
        ? await sql`select id from bistrot.spells where id = any(${ids}) and updated_at > now() - interval '14 days'`
        : kind === "quest"
        ? await sql`select id from bistrot.quests where id = any(${ids}) and updated_at > now() - interval '14 days' and data->>'name' not ilike '%javascript is disabled%' and data->>'name' <> ''`
        : await sql`select id from bistrot.items where id = any(${ids}) and updated_at > now() - interval '14 days' and data->>'name' not ilike '%javascript is disabled%' and data ? 'crafted'`;
      const ok = new Set(fresh.map((r) => r.id));
      return json(ids.filter((i) => !ok.has(i)));
    }

    if (action === "bis") {
      const path = (u.searchParams.get("path") || "").toLowerCase();
      if (!PATH_RE.test(path)) throw new HttpError(400, "Percorso guida non valido");
      return json(await getBis(path), 200, 300);
    }

    // Roster grezzo di una gilda (solo lettura).
    if (action === "raw-guild") {
      const region = (u.searchParams.get("region") || "eu").toLowerCase();
      const g = (u.searchParams.get("guild") || "").toLowerCase();
      if (!["eu", "us", "kr", "tw"].includes(region)) throw new HttpError(400, "Regione non valida");
      if (!/^[\p{L}0-9'-]{2,60}$/u.test(g)) throw new HttpError(400, "Gilda non valida");
      return json(await bnet(region, `/data/wow/guild/${encodeURIComponent(g)}/roster`));
    }

    // Dati grezzi Battle.net (solo lettura, profili pubblici): utile per capire i formati.
    if (action === "raw") {
      const region = (u.searchParams.get("region") || "eu").toLowerCase();
      const slug = (u.searchParams.get("slug") || "").toLowerCase();
      const part = u.searchParams.get("part") || "";
      if (!["eu", "us", "kr", "tw"].includes(region)) throw new HttpError(400, "Regione non valida");
      if (!/^[\p{L}'-]{2,40}$/u.test(slug)) throw new HttpError(400, "Nome personaggio non valido");
      if (!["", "equipment", "specializations", "reputations", "professions", "statistics"].includes(part)) throw new HttpError(400, "Parte non valida");
      return json(await bnet(region, `/profile/wow/character/${encodeURIComponent(slug)}${part ? `/${part}` : ""}`));
    }

    if (action === "guild") {
      const region = (u.searchParams.get("region") || "eu").toLowerCase();
      const slug = (u.searchParams.get("slug") || "").toLowerCase();
      if (!["eu", "us", "kr", "tw"].includes(region)) throw new HttpError(400, "Regione non valida");
      if (!/^[\p{L}'-]{2,40}$/u.test(slug)) throw new HttpError(400, "Nome personaggio non valido");
      return json(await getGuildPlan(region, slug));
    }

    if (action === "character") {
      const region = (u.searchParams.get("region") || "eu").toLowerCase();
      const slug = (u.searchParams.get("slug") || "").toLowerCase();
      if (!["eu", "us", "kr", "tw"].includes(region)) throw new HttpError(400, "Regione non valida");
      if (!/^[\p{L}'-]{2,40}$/u.test(slug)) throw new HttpError(400, "Nome personaggio non valido");
      return json(await getCharacter(region, slug));
    }

    return json({ app: "BiStrot", actions: ["guides", "bis", "character"] });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    console.error(e);
    return json({ error: (e as Error).message }, status);
  }
});
