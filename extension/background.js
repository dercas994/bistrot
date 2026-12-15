// BiStrot Helper - aggiorna i BiS di BiStrot.
//
// Wowhead accetta solo un browser vero: l'estensione apre Wowhead in una scheda
// in background, ci esegue dentro lo script di aggiornamento (le stesse richieste
// che faresti tu navigando) e invia le pagine alla Edge Function di BiStrot.
// Il sito https://dercas994.github.io/bistrot/ comanda l'estensione via messaggi.

const API = "https://gnrkfohmrcjuakqyihxx.supabase.co/functions/v1/bistrot";
const START_URL = "https://www.wowhead.com/forever/guides/classes";

let job = { running: false, done: false, step: "", current: 0, total: 0, log: [], error: null, finishedAt: null };
let tabId = null;

async function getCode() {
  const { code } = await chrome.storage.local.get("code");
  return code || "";
}

// ---- eseguito DENTRO la pagina di Wowhead (deve essere autosufficiente) ----
function pageStart(token, api) {
  if (window.__bistrot && !window.__bistrot.done) return "già in corso";
  const WH = "https://www.wowhead.com/forever";
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const p = (window.__bistrot = { done: false, step: "Leggo l'elenco delle guide", current: 0, total: 0, log: [], error: null });
  const send = async (url, html) => {
    const r = await fetch(url, { method: "POST", headers: { "x-upload-token": token, "content-type": "text/plain" }, body: html });
    const j = await r.json().catch(() => ({ error: `Errore ${r.status}` }));
    if (r.status === 401) throw new Error("Codice BiStrot non valido o scaduto");
    if (r.status === 409) throw new Error(j.error);
    return j;
  };
  (async () => {
    try {
      const idx = (await fetch(`${WH}/guides/classes`).then((r) => r.text())).replace(/\\\//g, "/");
      const paths = [...new Set([...idx.matchAll(/forever\/guide\/classes\/([a-z-]+)\/([a-z-]+)\/(bis-gear[a-z0-9-]*)/gi)]
        .map((m) => `${m[1]}/${m[2]}/${m[3]}`.toLowerCase()))].sort();
      if (!paths.length) throw new Error("Non trovo le guide su Wowhead (pagina cambiata o verifica anti-bot)");
      p.total = paths.length;
      const quests = new Set();
      const items = new Set();
      for (const path of paths) {
        p.step = `Guida ${path.replace(/\/bis-gear-?/, " ").replace("/", " ")}`;
        const html = await fetch(`${WH}/guide/classes/${path}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-guide&path=${encodeURIComponent(path)}`, html);
        if (j.error) p.log.push(`${path}: ${j.error}`);
        else { j.quests.forEach((q) => quests.add(q)); (j.items || []).forEach((it) => items.add(it)); }
        p.current++;
        await pause(900);
        // guida "Enchants & Consumables" della stessa specializzazione
        const nav = html.replace(/\\\//g, "/").match(/nav-item=(guide\/classes\/[^\s\]"\\]*(?:consumable|enchant)[^\s\]"\\]*)/i);
        if (nav) {
          p.total++;
          p.step = `Consumabili ${path.replace(/\/bis-gear-?/, " ").replace("/", " ")}`;
          const ch = await fetch(`${WH}/${nav[1]}`).then((r) => r.text());
          const cj = await send(`${api}?action=upload-consumables&path=${encodeURIComponent(path)}&src=${encodeURIComponent(nav[1])}`, ch);
          if (cj.error) p.log.push(`consumabili ${path}: ${cj.error}`);
          p.current++;
          await pause(900);
        }
      }
      const stale = async (kind, set) => set.size
        ? await fetch(`${api}?action=stale&kind=${kind}&ids=${[...set].join(",")}`).then((r) => r.json()).catch(() => [...set])
        : [];
      // oggetti-fonte (casse, token): da quali quest arrivano (solo se mancanti o vecchi)
      const itemList = await stale("item", items);
      p.total += itemList.length;
      for (const id of itemList) {
        p.step = `Fonte oggetto ${id}`;
        const html = await fetch(`${WH}/item=${id}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-item&id=${id}`, html);
        if (j.error) p.log.push(`oggetto ${id}: ${j.error}`); else (j.quests || []).forEach((q) => quests.add(q));
        p.current++;
        await pause(900);
      }
      const questList = await stale("quest", quests);
      p.total += questList.length;
      for (const id of questList) {
        p.step = `Catena quest ${id}`;
        const html = await fetch(`${WH}/quest=${id}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-quest&id=${id}`, html);
        if (j.error) p.log.push(`quest ${id}: ${j.error}`);
        p.current++;
        await pause(900);
      }
      p.step = "Fatto";
    } catch (e) {
      p.error = e.message;
    } finally {
      p.done = true;
    }
  })();
  return "avviato";
}

function pageProgress() {
  return window.__bistrot || null;
}
// ---------------------------------------------------------------------------

function waitLoaded(id) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(l); reject(new Error("Wowhead non si è caricato")); }, 45000);
    const l = (tid, info) => {
      if (tid === id && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(l);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(l);
  });
}

async function startUpdate() {
  if (job.running) return job;
  const code = await getCode();
  if (!code) {
    job = { ...job, running: false, done: true, error: "Manca il codice BiStrot: aprilo dall'icona dell'estensione e incollalo.", log: [] };
    return job;
  }
  job = { running: true, done: false, step: "Apro Wowhead", current: 0, total: 0, log: [], error: null, finishedAt: null };
  run(code).catch((e) => finish(e.message));
  return job;
}

async function run(code) {
  const tab = await chrome.tabs.create({ url: START_URL, active: false });
  tabId = tab.id;
  await waitLoaded(tabId);
  await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: pageStart, args: [code, API] });
  // Controllo l'avanzamento finché lo script nella pagina non ha finito.
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: pageProgress });
    const p = res?.result;
    if (!p) throw new Error("La pagina di Wowhead si è chiusa");
    Object.assign(job, { step: p.step, current: p.current, total: p.total, log: p.log });
    if (p.done) return finish(p.error);
  }
}

async function finish(error) {
  job.running = false;
  job.done = true;
  job.error = error || null;
  job.finishedAt = new Date().toISOString();
  if (tabId !== null) { chrome.tabs.remove(tabId).catch(() => {}); tabId = null; }
  await chrome.storage.local.set({ lastRun: { at: job.finishedAt, error: job.error, log: job.log } });
}

chrome.tabs.onRemoved.addListener((id) => {
  if (id === tabId && job.running) { tabId = null; finish("La scheda di Wowhead è stata chiusa"); }
});

async function handle(msg) {
  switch (msg?.type) {
    case "ping": return { ok: true, version: chrome.runtime.getManifest().version, hasCode: !!(await getCode()) };
    case "update": return await startUpdate();
    case "status": return job;
    case "setCode": await chrome.storage.local.set({ code: String(msg.code || "").trim() }); return { ok: true };
    default: return { error: "Messaggio sconosciuto" };
  }
}

chrome.runtime.onMessage.addListener((msg, _s, reply) => { handle(msg).then(reply); return true; });
chrome.runtime.onMessageExternal.addListener((msg, _s, reply) => {
  if (msg?.type === "setCode") { reply({ error: "Il codice si imposta solo dall'estensione" }); return false; }
  handle(msg).then(reply);
  return true;
});
