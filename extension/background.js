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
  const p = (window.__bistrot = { done: false, step: "Leggo l'elenco delle guide", current: 0, total: 0, log: [], error: null, classes: new Set() });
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
      const prio = new Set(); // pezzi con fonte "Unknown": la fonte si legge dalla pagina dell'oggetto
      for (const path of paths) {
        p.step = `Guida ${path.replace(/\/bis-gear-?/, " ").replace("/", " ")}`;
        const html = await fetch(`${WH}/guide/classes/${path}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-guide&path=${encodeURIComponent(path)}`, html);
        if (j.error) p.log.push(`${path}: ${j.error}`);
        else { j.quests.forEach((q) => quests.add(q)); (j.items || []).forEach((it) => items.add(it)); (j.dropItems || []).forEach((it) => items.add(it)); (j.unknownItems || []).forEach((it) => prio.add(it)); }
        p.current++;
        await pause(900);
        // guida "Enchants & Consumables" della stessa specializzazione
        const nav = html.replace(/\\\//g, "/").match(/nav-item=(guide\/classes\/[^\s\]"\\]*(?:consumable|enchant)[^\s\]"\\]*)/i);
        // guida "Stat Priority" della stessa specializzazione
        const snav = html.replace(/\\\//g, "/").match(/nav-item=(guide\/classes\/[^\s\]"\\]*stat[^\s\]"\\]*)/i);
        if (snav) {
          p.total++;
          p.step = `Statistiche ${path.replace(/\/bis-gear-?/, " ").replace("/", " ")}`;
          const sh = await fetch(`${WH}/${snav[1]}`).then((r) => r.text());
          const sj = await send(`${api}?action=upload-stats&path=${encodeURIComponent(path)}&src=${encodeURIComponent(snav[1])}`, sh);
          if (sj.error) p.log.push(`statistiche ${path}: ${sj.error}`);
          p.current++;
          await pause(900);
        }
        // guida "Talent Builds" della stessa specializzazione
        const tnav = html.replace(/\\\//g, "/").match(/nav-item=(guide\/classes\/[^\s\]"\\]*talent[^\s\]"\\]*)/i);
        if (tnav) {
          p.total++;
          p.step = `Talenti ${path.replace(/\/bis-gear-?/, " ").replace("/", " ")}`;
          const th = await fetch(`${WH}/${tnav[1]}`).then((r) => r.text());
          const tj = await send(`${api}?action=upload-talents&path=${encodeURIComponent(path)}&src=${encodeURIComponent(tnav[1])}`, th);
          if (tj.error) p.log.push(`talenti ${path}: ${tj.error}`); else (tj.classes || []).forEach((c) => p.classes.add(c));
          p.current++;
          await pause(900);
        }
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
      // al massimo 40 oggetti per aggiornamento, per non far scattare la verifica anti-bot di Wowhead
      const spells = new Set();
      const reqItems = new Set(); // pacchetti e token: da dove si prendono
      const first = await stale("item", prio);
      const itemList = [...first, ...(await stale("item", items)).filter((id) => !first.includes(id))].slice(0, Math.max(40, Math.min(first.length, 60)));
      p.total += itemList.length;
      for (const id of itemList) {
        p.step = `Oggetto ${id} (fonte e probabilità di drop)`;
        const html = await fetch(`${WH}/item=${id}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-item&id=${id}`, html);
        if (j.error) p.log.push(`oggetto ${id}: ${j.error}`); else { (j.quests || []).forEach((q) => quests.add(q)); (j.spells || []).forEach((sp) => spells.add(sp)); (j.boxes || []).forEach((b) => reqItems.add(b)); }
        p.current++;
        await pause(900);
      }
      // ricette dei pezzi craftati (tier di Forever): materiali
      const spellList = (await stale("spell", spells)).slice(0, 40);
      p.total += spellList.length;
      for (const id of spellList) {
        p.step = `Ricetta ${id} (materiali)`;
        const html = await fetch(`${WH}/spell=${id}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-spell&id=${id}`, html);
        if (j.error) p.log.push(`ricetta ${id}: ${j.error}`);
        p.current++;
        await pause(900);
      }
      const questList = await stale("quest", quests);
      p.total += questList.length;
      for (const id of questList) {
        p.step = `Catena quest ${id}`;
        const html = await fetch(`${WH}/quest=${id}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-quest&id=${id}`, html);
        if (j.error) p.log.push(`quest ${id}: ${j.error}`); else (j.items || []).forEach((it) => reqItems.add(it));
        p.current++;
        await pause(900);
      }
      // oggetti richiesti dalle quest (token dei tier): da chi cadono
      const reqList = (await stale("item", reqItems)).slice(0, 30);
      p.total += reqList.length;
      for (const id of reqList) {
        p.step = `Token ${id} (chi lo droppa)`;
        const html = await fetch(`${WH}/item=${id}`).then((r) => r.text());
        const j = await send(`${api}?action=upload-item&id=${id}`, html);
        if (j.error) p.log.push(`oggetto ${id}: ${j.error}`);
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
  const p = window.__bistrot;
  return p ? { ...p, classes: [...(p.classes || [])] } : null;
}

// Nel calcolatore dei talenti di Wowhead: alberi, talenti, posizioni e ID (gli stessi di Blizzard).
function pageReadTrees() {
  const emb = document.querySelector(".ctc-main");
  if (!emb) return null;
  const trees = [...emb.querySelectorAll(".ctc-tree")].map((tr) => {
    const head = tr.querySelector(".ctc-tree-header");
    return {
      name: (head?.innerText || "").trim().split("\n")[0],
      icon: ((head?.querySelector("img")?.getAttribute("src") || "").match(/medium\/([^.]+)\./) || [])[1] || "",
      talents: [...tr.querySelectorAll(".ctc-tree-talent")].map((t) => {
        const href = t.querySelector('a[href*="spell="]')?.getAttribute("href") || "";
        const slug = (href.match(/spell=\d+\/([^?]+)/) || [])[1] || "";
        const bg = t.querySelector("ins")?.getAttribute("style") || "";
        return {
          id: +((href.match(/def=(\d+)/) || [])[1]) || null,
          spell: +((href.match(/spell=(\d+)/) || [])[1]) || null,
          name: slug.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "),
          icon: (bg.match(/medium\/([^.]+)\./) || [])[1] || "",
          row: +t.dataset.row, col: +t.dataset.col, max: +(t.dataset.maxPoints || 0) || null,
        };
      }).filter((x) => x.id),
    };
  });
  return trees.every((t) => t.talents.length) ? { trees } : null;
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
    if (p.done) {
      if (p.error) return finish(p.error);
      await updateTrees(code, p.classes || []);
      return finish(null);
    }
  }
}

async function updateTrees(code, classes) {
  if (!classes.length) return;
  const stale = await fetch(`${API}?action=stale-trees&classes=${classes.join(",")}`).then((r) => r.json()).catch(() => []);
  job.total += stale.length;
  for (const cls of stale) {
    job.step = `Alberi dei talenti: ${cls}`;
    await chrome.tabs.update(tabId, { url: `https://www.wowhead.com/forever/talent-calc/${cls}` });
    await waitLoaded(tabId);
    let data = null;
    for (let i = 0; i < 20 && !data; i++) {
      await new Promise((r) => setTimeout(r, 750));
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: pageReadTrees });
      data = res?.result || null;
    }
    if (!data) { job.log.push(`alberi ${cls}: calcolatore non trovato`); job.current++; continue; }
    const r = await fetch(`${API}?action=upload-talent-trees&class=${cls}`, {
      method: "POST", headers: { "x-upload-token": code, "content-type": "text/plain" }, body: JSON.stringify(data),
    }).then((x) => x.json()).catch((e) => ({ error: e.message }));
    if (r.error) job.log.push(`alberi ${cls}: ${r.error}`);
    job.current++;
    await new Promise((r2) => setTimeout(r2, 1200));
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
    case "getAuto": { const { auto = true, lastRun } = await chrome.storage.local.get(["auto", "lastRun"]); return { auto, lastRun }; }
    case "setAuto": await chrome.storage.local.set({ auto: !!msg.auto }); await ensureAlarm(); return { ok: true };
    default: return { error: "Messaggio sconosciuto" };
  }
}

chrome.runtime.onMessage.addListener((msg, _s, reply) => { handle(msg).then(reply); return true; });
chrome.runtime.onMessageExternal.addListener((msg, _s, reply) => {
  if (msg?.type === "setCode") { reply({ error: "Il codice si imposta solo dall'estensione" }); return false; }
  handle(msg).then(reply);
  return true;
});


// ---------------- aggiornamento automatico ----------------
// Una volta al giorno (se attivo nel popup) rifà "Aggiorna i BiS" in una scheda in background.
// Si ferma da solo se Wowhead chiede la verifica anti-bot, come il pulsante.
const DAY = 24 * 60;
async function ensureAlarm() {
  const { auto = true } = await chrome.storage.local.get("auto");
  await chrome.alarms.clear("bistrot-daily");
  if (auto) chrome.alarms.create("bistrot-daily", { delayInMinutes: 10, periodInMinutes: DAY });
}
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== "bistrot-daily") return;
  const { auto = true, lastRun } = await chrome.storage.local.get(["auto", "lastRun"]);
  if (!auto || job.running) return;
  // non più di una volta ogni 20 ore
  if (lastRun?.at && Date.now() - new Date(lastRun.at).getTime() < 20 * 3600e3) return;
  if (!(await getCode())) return;
  startUpdate();
});
