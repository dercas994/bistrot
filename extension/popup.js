const $ = (s) => document.querySelector(s);
const send = (msg) => chrome.runtime.sendMessage(msg);

function show(j) {
  const pct = j.total ? Math.round((j.current / j.total) * 100) : 0;
  $("#fill").style.width = `${j.done && !j.error ? 100 : pct}%`;
  const m = $("#msg");
  m.classList.toggle("err", !!j.error);
  if (j.error) m.textContent = j.error;
  else if (j.running) m.textContent = `${j.step} (${j.current}/${j.total || "?"})`;
  else if (j.done) m.textContent = `Aggiornamento completato${j.log?.length ? ` con ${j.log.length} avvisi` : ""}.`;
  else m.textContent = "";
  $("#go").disabled = !!j.running;
}

async function poll() {
  const j = await send({ type: "status" });
  show(j);
  if (j.running) setTimeout(poll, 1000);
}

(async () => {
  const p = await send({ type: "ping" });
  if (p.hasCode) $("#code").placeholder = "codice salvato ✓ (incollane un altro per cambiarlo)";
  poll();
})();

$("#save").addEventListener("click", async () => {
  const code = $("#code").value.trim();
  if (code.length < 20) { $("#msg").textContent = "Il codice sembra incompleto."; return; }
  await send({ type: "setCode", code });
  $("#code").value = "";
  $("#code").placeholder = "codice salvato ✓";
  $("#msg").textContent = "Codice salvato.";
});

$("#go").addEventListener("click", async () => {
  show(await send({ type: "update" }));
  poll();
});


(async () => {
  const a = await send({ type: "getAuto" });
  $("#auto").checked = a.auto;
  if (a.lastRun?.at) $("#last").textContent = `Ultimo aggiornamento: ${new Date(a.lastRun.at).toLocaleString("it-IT")}${a.lastRun.error ? " (interrotto)" : ""}`;
})();
$("#auto").addEventListener("change", (e) => send({ type: "setAuto", auto: e.target.checked }));
