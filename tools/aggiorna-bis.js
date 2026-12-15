// BiStrot - aggiornamento dei BiS da Wowhead.
//
// Va eseguito in una scheda del browser aperta su https://www.wowhead.com/forever
// (Wowhead non accetta richieste dai server). Legge le guide BiS di tutte le
// classi e le pagine delle quest citate, e le invia alla Edge Function, che le
// analizza e le salva. Serve un gettone temporaneo (tabella bistrot.upload_tokens).
//
// Uso: incollare nella console, poi   await aggiornaBis("GETTONE")

async function aggiornaBis(token, opts = {}) {
  const API = opts.api || "https://gnrkfohmrcjuakqyihxx.supabase.co/functions/v1/bistrot";
  const WH = "https://www.wowhead.com/forever";
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = [];

  // 1. Elenco delle guide BiS dalla pagina delle classi.
  const idx = (await fetch(`${WH}/guides/classes`).then((r) => r.text())).replace(/\\\//g, "/");
  const paths = [...new Set([...idx.matchAll(/forever\/guide\/classes\/([a-z-]+)\/([a-z-]+)\/(bis-gear[a-z0-9-]*)/gi)]
    .map((m) => `${m[1]}/${m[2]}/${m[3]}`.toLowerCase()))].sort();
  const only = opts.only ? paths.filter((p) => opts.only.some((o) => p.includes(o))) : paths;

  // 2. Guide.
  const quests = new Set();
  for (const path of only) {
    const html = await fetch(`${WH}/guide/classes/${path}`).then((r) => r.text());
    const r = await fetch(`${API}?action=upload-guide&path=${encodeURIComponent(path)}`, {
      method: "POST", headers: { "x-upload-token": token, "content-type": "text/plain" }, body: html,
    }).then((r) => r.json());
    if (r.error) log.push(`ERRORE ${path}: ${r.error}`);
    else { log.push(`${path}: ${r.sets.join(", ")}`); r.quests.forEach((q) => quests.add(q)); }
    await pause(opts.delay ?? 600);
  }

  // 3. Quest (per ricostruire le catene).
  let ok = 0;
  for (const id of quests) {
    const html = await fetch(`${WH}/quest=${id}`).then((r) => r.text());
    const r = await fetch(`${API}?action=upload-quest&id=${id}`, {
      method: "POST", headers: { "x-upload-token": token, "content-type": "text/plain" }, body: html,
    }).then((r) => r.json());
    if (r.error) log.push(`ERRORE quest ${id}: ${r.error}`); else ok++;
    await pause(opts.delay ?? 600);
  }
  log.push(`Quest salvate: ${ok}/${quests.size}`);
  return log.join("\n");
}
