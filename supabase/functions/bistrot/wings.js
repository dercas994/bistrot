// In quale istanza (e in quale ala) si prende un pezzo.
// Usato sia dal sito (app.js) sia dalla funzione Supabase (index.ts).
// Stratholme Live/Undead, Dire Maul East/West/North e Lower/Upper Blackrock Spire
// sono istanze separate: le teniamo distinte.

const STRAT_LIVE = /timmy|malor|willey|galford|balnazzar|dathrohan|forresten|unforgiven|skul\b|crimson hammersmith|fras siabi|malown|courier/i;
const STRAT_UNDEAD = /rivendare|ramstein|maleki|nerub'?enkan|anastari|barthilas|black guard swordsmith|stonespine/i;

// Istanze riconoscibili dal testo quando manca il link alla zona.
const BY_TEXT = [
  [/upper blackrock spire|\bubrs\b/i, "Upper Blackrock Spire"],
  [/lower blackrock spire|\blbrs\b/i, "Lower Blackrock Spire"],
  [/blackrock depths|\bbrd\b/i, "Blackrock Depths"],
  [/blackrock spire/i, "Blackrock Spire"],
  [/stratholme|\bstrat\b/i, "Stratholme"],
  [/scholomance|\bscholo\b/i, "Scholomance"],
  [/dire maul|\bdm\b/i, "Dire Maul"],
  [/blackmaw hold/i, "Blackmaw Hold"],
  [/atal'?hakkar|sunken temple/i, "The Temple of Atal'Hakkar"],
  [/maraudon/i, "Maraudon"],
  [/zul'?farrak/i, "Zul'Farrak"],
];

function wingOf(base, text, npcName) {
  if (/stratholme/i.test(base)) {
    if (/\blive\b|\bliving\b/i.test(text) || STRAT_LIVE.test(npcName)) return "Live";
    if (/\bundead\b|\bdead side\b/i.test(text) || STRAT_UNDEAD.test(npcName)) return "Undead";
  }
  if (/dire maul/i.test(base)) {
    const m = text.match(/\b(east|west|north)\b/i);
    if (m) return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  }
  if (/^blackrock spire$/i.test(base)) {
    if (/\bupper\b|\bubrs\b/i.test(text)) return "Upper";
    if (/\blower\b|\blbrs\b/i.test(text)) return "Lower";
  }
  return null;
}

// tokens: token della fonte; names: { zone: id => nome, npc: id => nome }
// → { key, name, zoneId } oppure null se non è un'istanza riconoscibile.
export function instanceOf(tokens, names) {
  const text = tokens.filter((t) => t.t === "text").map((t) => t.v).join(" ");
  const zone = tokens.find((t) => t.t === "zone");
  const npc = tokens.find((t) => t.t === "npc");
  const npcName = npc ? names.npc(npc.id) || "" : "";
  let base = zone ? names.zone(zone.id) || "" : "";
  if (!base) for (const [re, n] of BY_TEXT) if (re.test(text)) { base = n; break; }
  if (!base && (STRAT_LIVE.test(npcName) || STRAT_UNDEAD.test(npcName))) base = "Stratholme";
  if (!base) return zone ? { key: `z${zone.id}`, name: "Istanza", zoneId: zone.id } : null;
  let wing = wingOf(base, text, npcName);
  let name = base;
  if (wing && /^blackrock spire$/i.test(base)) { name = `${wing} Blackrock Spire`; wing = null; }
  else if (wing) name = `${base} ${wing}`;
  // chiave = nome: così "(Stratholme - Live)" senza link e [zone=2017] Live finiscono nella stessa tappa
  return { key: name.toLowerCase(), name, base, wing: name !== base, zoneId: zone?.id ?? null };
}

// Raid: non sono un'alternativa "più facile" a un pezzo da dungeon.
export const RAID_RE = /onyxia|molten core|blackwing|zul'?gurub|ahn'?qiraj|naxxramas|\braid\b/i;

// Drop "di tutta l'istanza" (trash, drop casuali) che cadono in ogni ala: vanno accorpati
// all'ala dove c'è già qualcosa da fare, invece di diventare una tappa a parte.
// groups: Map chiave → { base, wing, ... }; score(g) = quanto conta (per scegliere l'ala).
// Restituisce [[chiave generica, chiave dell'ala che la assorbe], ...]
export function wingMerges(groups, score) {
  const out = [];
  for (const [k, g] of groups) {
    if (g.wing || !g.base) continue;
    const wings = [...groups.entries()].filter(([, x]) => x.wing && x.base === g.base);
    if (!wings.length) continue;
    wings.sort((a, b) => score(b[1]) - score(a[1]));
    out.push([k, wings[0][0]]);
  }
  return out;
}
