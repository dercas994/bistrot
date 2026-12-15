// BiStrot - aggiornamento dei BiS da Wowhead.
//
// Va eseguito in una scheda del browser aperta su https://www.wowhead.com/forever
// (Wowhead non accetta richieste dai server). Legge le guide BiS di tutte le
// classi e le pagine delle quest citate, e le invia alla Edge Function, che le
// analizza e le salva. Serve un gettone temporaneo (tabella bistrot.upload_tokens).
//
// Uso: incollare nella console, poi   await aggiornaBis("GETTONE")
// Oppure in background:  aggiornaBis("GETTONE");  e controllare  window.__bistrot
// ({ done, step, log }) finché done è true.

async function aggiornaBis(token, opts = {}) {
  try {
    return await aggiornaBisRun(token, opts);
  } catch (e) {
    window.__bistrot?.log.push(`ERRORE: ${e.message}`);
    return (window.__bistrot?.log || []).join("\n");
  } finally {
    if (window.__bistrot) { window.__bistrot.done = true; }
  }
}

async function aggiornaBisRun(token, opts) {
  const API = opts.api || "https://gnrkfohmrcjuakqyihxx.supabase.co/functions/v1/bistrot";
  const WH = "https://www.wowhead.com/forever";
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = [];
  const prog = (window.__bistrot = { done: false, step: "inizio", log });

  // 1. Elenco delle guide BiS dalla pagina delle classi.
  const idx = (await fetch(`${WH}/guides/classes`).then((r) => r.text())).replace(/\\\//g, "/");
  const paths = [...new Set([...idx.matchAll(/forever\/guide\/classes\/([a-z-]+)\/([a-z-]+)\/(bis-gear[a-z0-9-]*)/gi)]
    .map((m) => `${m[1]}/${m[2]}/${m[3]}`.toLowerCase()))].sort();
  const only = opts.only ? paths.filter((p) => opts.only.some((o) => p.includes(o))) : paths;

  // 2. Guide.
  const quests = new Set();
  const items = new Set();
  for (const path of only) {
    prog.step = `guida ${path}`;
    const html = await fetch(`${WH}/guide/classes/${path}`).then((r) => r.text());
    const r = await fetch(`${API}?action=upload-guide&path=${encodeURIComponent(path)}`, {
      method: "POST", headers: { "x-upload-token": token, "content-type": "text/plain" }, body: html,
    }).then((r) => r.json());
    if (r.error) log.push(`ERRORE ${path}: ${r.error}`);
    else { log.push(`${path}: ${r.sets.join(", ")}`); r.quests.forEach((q) => quests.add(q)); (r.items || []).forEach((it) => items.add(it)); }
    await pause(opts.delay ?? 900);
    const nav = html.replace(/\\\//g, "/").match(/nav-item=(guide\/classes\/[^\s\]"\\]*(?:consumable|enchant)[^\s\]"\\]*)/i);
    if (nav) {
      prog.step = `consumabili ${path}`;
      const ch = await fetch(`${WH}/${nav[1]}`).then((r) => r.text());
      const c = await fetch(`${API}?action=upload-consumables&path=${encodeURIComponent(path)}&src=${encodeURIComponent(nav[1])}`, {
        method: "POST", headers: { "x-upload-token": token, "content-type": "text/plain" }, body: ch,
      }).then((r) => r.json());
      if (c.error) log.push(`ERRORE consumabili ${path}: ${c.error}`);
      await pause(opts.delay ?? 900);
    }
  }

  const stale = async (kind, set) => set.size
    ? await fetch(`${API}?action=stale&kind=${kind}&ids=${[...set].join(",")}`).then((r) => r.json()).catch(() => [...set])
    : [];
  // Oggetti-fonte (casse, token): da quali quest arrivano (solo se mancanti o vecchi).
  for (const id of await stale("item", items)) {
    prog.step = `oggetto ${id}`;
    const html = await fetch(`${WH}/item=${id}`).then((r) => r.text());
    const r = await fetch(`${API}?action=upload-item&id=${id}`, {
      method: "POST", headers: { "x-upload-token": token, "content-type": "text/plain" }, body: html,
    }).then((r) => r.json());
    if (r.error) log.push(`ERRORE oggetto ${id}: ${r.error}`); else (r.quests || []).forEach((q) => quests.add(q));
    await pause(opts.delay ?? 900);
  }

  // 3. Quest (per ricostruire le catene).
  let ok = 0;
  for (const id of await stale("quest", quests)) {
    prog.step = `quest ${id}`;
    const html = await fetch(`${WH}/quest=${id}`).then((r) => r.text());
    const r = await fetch(`${API}?action=upload-quest&id=${id}`, {
      method: "POST", headers: { "x-upload-token": token, "content-type": "text/plain" }, body: html,
    }).then((r) => r.json());
    if (r.error && /verifica/.test(r.error)) throw new Error(r.error);
    if (r.error) log.push(`ERRORE quest ${id}: ${r.error}`); else ok++;
    await pause(opts.delay ?? 900);
  }
  log.push(`Quest salvate: ${ok}/${quests.size}`);
  prog.done = true;
  prog.step = "finito";
  return log.join("\n");
}

window.aggiornaBis = aggiornaBis;
