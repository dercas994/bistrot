# BiStrot 🍽️

*Il menù BiS del tuo personaggio di WoW Forever.*

Incolli il link dell'armory di un personaggio di **World of Warcraft: Forever** e BiStrot:

- legge cosa indossa (API Battle.net);
- lo confronta con le liste BiS delle guide di [Wowhead · Forever](https://www.wowhead.com/forever/guides/classes) (di default la lista *Pre-Raid*);
- ti propone un **percorso**: prima le istanze che ti danno più pezzi, poi quest (con **tutta la catena**), craft (con la **lista della spesa** dei materiali), reputazioni e acquisti.

Tutti i link puntano a `wowhead.com/forever/...`, con i tooltip di Wowhead.

Sito: https://dercas994.github.io/bistrot/ · prova senza armory: https://dercas994.github.io/bistrot/?r=eu&c=demo

## Come è fatto

| Parte | Dove | Cosa fa |
| --- | --- | --- |
| Sito (PWA) | `index.html`, `app.js`, `style.css` | GitHub Pages, nessun login |
| Edge Function `bistrot` | `supabase/functions/bistrot` | personaggio da Battle.net, dati BiS dal database |
| Parser Wowhead | `supabase/functions/bistrot/parser.js` | legge set, fonti, classifiche per slot e catene di quest |
| Estensione BiStrot Helper | `extension/` → `bistrot-helper.zip` | aggiorna i BiS dal pulsante "Aggiorna i BiS" del sito |
| Aggiornamento manuale | `tools/aggiorna-bis.js` | stessa cosa, da incollare nella console su wowhead.com |

Wowhead non accetta richieste dai server, quindi le pagine delle guide le legge un browser vero:
l'estensione **BiStrot Helper** apre Wowhead in una scheda in background, legge guide e quest e le
invia alla Edge Function con il *codice BiStrot* (tabella `bistrot.upload_tokens`).
Dopo una modifica a `extension/`, rigenerare lo zip con `tools/build-extension.sh`. La funzione
le analizza e le salva nello schema `bistrot` del database Supabase.

### Segreti della Edge Function

- `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`: client creato su https://develop.battle.net

### API

- `GET ?action=guides` – guide disponibili
- `GET ?action=bis&path=druid/restoration/bis-gear` – set BiS, classifiche, catene quest
- `GET ?action=character&region=eu&slug=nome-cognome` – personaggio Forever (namespace `profile-forever-{region}`)

Progetto personale, non affiliato a Blizzard Entertainment né a Wowhead.

### Pubblicare una modifica del sito
Aumentare il numero `?v=` di `app.js` e `style.css` in `index.html` e la costante `CACHE` in `sw.js`:
così telefoni e browser prendono subito la versione nuova.
