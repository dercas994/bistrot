-- BiStrot: consumabili per il raid, liste BiS e prezzi d'asta dei pezzi da craftare.
-- I dati (Data.lua) arrivano da https://dercas994.github.io/bistrot/ : riscarica l'addon dal sito per aggiornarli.

local ADDON = ...
local DATA = BiStrotData or { version = 0, specs = {}, names = {} }
local PREFIX = "BiStrot"
local SITE = "dercas994.github.io/bistrot"

BiStrotDB = BiStrotDB or {}

local function msg(text) print("|cffe0b25bBiStrot|r: " .. text) end

-- funzioni che nelle versioni moderne sono passate dentro C_Item / C_Spell
-- comando registrato subito: se qualcosa più sotto va storto, /bistrot lo dice invece di tacere
local loadError
SLASH_BISTROT1 = "/bistrot"
SLASH_BISTROT2 = "/bis"
SlashCmdList.BISTROT = function(arg)
  if BiStrot_Slash then return BiStrot_Slash(arg) end
  msg("|cffe06060l'addon non si è caricato del tutto|r" .. (loadError and (": " .. loadError) or ".") .. " Mandami questo messaggio (o l'errore di BugSack).")
end

local GetItemInfo = (C_Item and C_Item.GetItemInfo) or GetItemInfo or function() return nil end
local GetSpellInfo = GetSpellInfo or (C_Spell and C_Spell.GetSpellName) or function() return nil end
local GetMerchantItemID = GetMerchantItemID or (C_MerchantFrame and C_MerchantFrame.GetItemInfo and function(i) local t = C_MerchantFrame.GetItemInfo(i); return t and t.itemID end)

-- ---------------------------------------------------------------- dati di base
local TREES = {
  druid = { "balance", "feral", "restoration" }, hunter = { "beast-mastery", "marksmanship", "survival" },
  mage = { "arcane", "fire", "frost" }, paladin = { "holy", "protection", "retribution" },
  priest = { "discipline", "holy", "shadow" }, rogue = { "assassination", "combat", "subtlety" },
  shaman = { "elemental", "enhancement", "restoration" }, warlock = { "affliction", "demonology", "destruction" },
  warrior = { "arms", "fury", "protection" },
}
local SLOT_INV = { HEAD = { 1 }, NECK = { 2 }, SHOULDER = { 3 }, CHEST = { 5 }, WAIST = { 6 }, LEGS = { 7 }, FEET = { 8 },
  WRIST = { 9 }, HANDS = { 10 }, FINGER = { 11, 12 }, TRINKET = { 13, 14 }, BACK = { 15 }, MAIN_HAND = { 16 }, OFF_HAND = { 17 }, RANGED = { 18 } }
local SLOT_IT = { HEAD = "Testa", NECK = "Collo", SHOULDER = "Spalle", BACK = "Mantello", CHEST = "Torso", WRIST = "Polsi",
  HANDS = "Mani", WAIST = "Cintura", LEGS = "Gambe", FEET = "Piedi", FINGER = "Anello", TRINKET = "Monile",
  MAIN_HAND = "Mano principale", OFF_HAND = "Mano secondaria", RANGED = "A distanza" }
local CLASS_IT = { druid = "Druido", hunter = "Cacciatore", mage = "Mago", paladin = "Paladino", priest = "Sacerdote",
  rogue = "Ladro", shaman = "Sciamano", warlock = "Stregone", warrior = "Guerriero" }

local GREEN, YELLOW, RED, GREY, GOLD = "|cff6fd36f", "|cffe8a33d", "|cffe06060", "|cff9d9d9d", "|cffe0b25b"
-- il font di WoW non ha simboli come ✓ ✗: si usano le icone del gioco
local OK = "|TInterface\\RaidFrame\\ReadyCheck-Ready:14|t"
local NO = "|TInterface\\RaidFrame\\ReadyCheck-NotReady:14|t"
local MID = "|TInterface\\RaidFrame\\ReadyCheck-Waiting:14|t"

local function charKey() return (UnitName("player") or "?") .. "-" .. (GetRealmName() or "?") end
local function charDB()
  BiStrotDB.chars = BiStrotDB.chars or {}
  local k = charKey()
  BiStrotDB.chars[k] = BiStrotDB.chars[k] or {}
  return BiStrotDB.chars[k]
end

local function itemName(id)
  local n = GetItemInfo and GetItemInfo(id)
  return n or (DATA.names and DATA.names[id]) or ("oggetto " .. id)
end

-- link vero dell'oggetto (tooltip al passaggio del mouse, shift-click per linkarlo in chat)
local QCOL = { [0] = "ff9d9d9d", [1] = "ffffffff", [2] = "ff1eff00", [3] = "ff0070dd", [4] = "ffa335ee", [5] = "ffff8000" }
local function itemLink(id)
  if not id then return "?" end
  local name, link, quality = GetItemInfo(id)
  if link then return link end
  if C_Item and C_Item.RequestLoadItemDataByID then pcall(C_Item.RequestLoadItemDataByID, id) end
  local n = name or (DATA.names and DATA.names[id]) or ("oggetto " .. id)
  return "|c" .. (QCOL[quality or 1] or "ffffffff") .. "|Hitem:" .. id .. "::::::::::::|h[" .. n .. "]|h|r"
end

local function itemCount(id)
  if C_Item and C_Item.GetItemCount then
    local ok, n = pcall(C_Item.GetItemCount, id, true)
    if ok and n then return n end
  end
  if GetItemCount then return GetItemCount(id, true) or 0 end
  return 0
end

local function money(c)
  if not c then return GREY .. "?|r" end
  if GetMoneyString then return GetMoneyString(c, true) end
  return string.format("%dg %ds %dc", c / 10000, (c / 100) % 100, c % 100)
end

local function title(s) return (s:gsub("%-", " "):gsub("^%l", string.upper)) end

-- ---------------------------------------------------------------- specializzazione e lista
local function playerClass()
  local _, file = UnitClass("player")
  return file and file:lower() or nil
end

local function specsOfClass(cls)
  local out = {}
  for _, s in ipairs(DATA.specs or {}) do if s.class == cls then out[#out + 1] = s end end
  return out
end

-- punti nei tre alberi (API classica GetTalentTabInfo, nelle sue varie forme)
local function treePoints(i)
  if not GetTalentTabInfo then return 0 end
  local r = { pcall(GetTalentTabInfo, i) }
  if not r[1] then return 0 end
  if type(r[2]) == "number" then return tonumber(r[6]) or 0 end
  return tonumber(r[4]) or 0
end

local function guessTree(cls)
  local trees = TREES[cls]
  if not trees then return nil end
  local best, bestPts = nil, 0
  for i = 1, 3 do
    local p = treePoints(i)
    if p > bestPts then best, bestPts = trees[i], p end
  end
  if not best and GetSpecialization then
    local ok, idx = pcall(GetSpecialization)
    if ok and idx and trees[idx] then best = trees[idx] end
  end
  return best
end

local function currentSpec()
  local cls = playerClass()
  local list = specsOfClass(cls)
  if #list == 0 then return nil, list end
  local db = charDB()
  if db.path then for _, s in ipairs(list) do if s.path == db.path then return s, list end end end
  local tree = guessTree(cls)
  for _, s in ipairs(list) do if s.spec == tree and s.variant ~= "tank" then return s, list end end
  for _, s in ipairs(list) do if s.spec == tree then return s, list end end
  return list[1], list
end

local function wornBySlot()
  local out = {}
  for slot, invs in pairs(SLOT_INV) do
    out[slot] = {}
    for _, inv in ipairs(invs) do
      local id = GetInventoryItemID("player", inv)
      if id then table.insert(out[slot], id) end
    end
  end
  return out
end

local function hasTwoHand()
  local id = GetInventoryItemID("player", 16)
  if not id then return false end
  local equipLoc = select(9, GetItemInfo(id))
  return equipLoc == "INVTYPE_2HWEAPON"
end

local function isLowSet(name)
  local n = (name or ""):lower()
  for _, w in ipairs({ "pre", "budget", "low", "effort", "realistic", "approachable", "cheap" }) do
    if n:find(w, 1, true) then return true end
  end
  return false
end

-- stato di ogni riga: ok (BiS), close (alternativa delle classifiche), missing
local function analyse(spec, set)
  local worn = wornBySlot()
  local used, out = {}, {}
  local twoHand = hasTwoHand()
  for _, row in ipairs(set.rows) do
    local ids = { [row.id] = true }
    for _, a in ipairs(row.alts or {}) do ids[a] = true end
    local status, current = "missing", nil
    for _, w in ipairs(worn[row.slot] or {}) do
      if ids[w] and not used[row.slot .. w] then status, current = "ok", w; used[row.slot .. w] = true; break end
    end
    if status ~= "ok" then
      for _, w in ipairs(worn[row.slot] or {}) do
        if not used[row.slot .. w] then
          current = w
          if spec.rank[w] then status = "close" end
          break
        end
      end
    end
    if row.slot == "OFF_HAND" and twoHand and status ~= "ok" then status = "skip" end
    -- hai di meglio: il pezzo che indossi è nella stessa posizione di una lista superiore (Phase 1, Raid BiS...)
    local better
    if (status == "missing" or status == "close") and current and isLowSet(set.name) then
      for _, s2 in ipairs(spec.sets) do
        if s2 ~= set and not isLowSet(s2.name) then
          for _, r2 in ipairs(s2.rows) do
            if r2.slot == row.slot then
              local hit = r2.id == current
              for _, a in ipairs(r2.alts or {}) do if a == current then hit = true end end
              if hit then better = s2.name; break end
            end
          end
        end
        if better then break end
      end
    end
    -- varianti del tier e liste superiori delle altre specializzazioni della classe
    if (status == "missing" or status == "close") and current and isLowSet(set.name) and not better then
      local up = DATA.upgrades and DATA.upgrades[spec.class] and DATA.upgrades[spec.class][row.slot]
      if up then for _, id in ipairs(up) do if id == current then better = "lista superiore" end end end
      -- livello dell'oggetto: quello che indossi è più alto del pezzo pre-raid
      if not better then
        local cur = select(4, GetItemInfo(current))
        local want = select(4, GetItemInfo(row.id))
        if cur and want and cur > want then better = "livello " .. cur .. " contro " .. want end
      end
    end
    if better and (status == "missing" or status == "close") then status = "ok" end
    out[#out + 1] = { row = row, status = status, current = current, better = better }
  end
  return out
end

local LOW = { "pre", "budget", "low", "effort", "realistic", "approachable", "cheap" }
local function isLow(name)
  local n = name:lower()
  for _, w in ipairs(LOW) do if n:find(w, 1, true) then return true end end
  return false
end

local function defaultSetIndex(spec)
  for i, s in ipairs(spec.sets) do
    local n = s.name:lower()
    if s.pre and not (n:find("budget") or n:find("low") or n:find("effort")) then return i end
  end
  for i, s in ipairs(spec.sets) do if s.pre then return i end end
  return 1
end

-- pre-raid completata -> lista successiva (Phase 1, Raid BiS...)
local promotedFrom
local function currentSet(spec)
  promotedFrom = nil
  local db = charDB()
  if db.set and db.setPath == spec.path then
    for i, s in ipairs(spec.sets) do if s.name == db.set then return s, i end end
  end
  local d = defaultSetIndex(spec)
  local set = spec.sets[d]
  if set and set.pre then
    local done = true
    for _, r in ipairs(analyse(spec, set)) do if r.status == "missing" then done = false; break end end
    if done then
      for i, s in ipairs(spec.sets) do
        if i ~= d and not isLow(s.name) then promotedFrom = set.name; return s, i end
      end
    end
  end
  return set, d
end


-- ---------------------------------------------------------------- stato di un oggetto per me
local function wornAnywhere(id)
  for inv = 1, 19 do if GetInventoryItemID("player", inv) == id then return true end end
  return false
end

-- "BiS" (nella lista attuale), "BiS (altra lista)", il rango delle classifiche, oppure nil
local function myStatus(id)
  local spec = currentSpec()
  if not spec or not id then return nil end
  local set = currentSet(spec)
  local function inSet(s)
    for _, r in ipairs(s.rows) do
      if r.id == id then return r end
      for _, a in ipairs(r.alts or {}) do if a == id then return r end end
    end
  end
  if set and inSet(set) then return "BiS", true end
  for _, s in ipairs(spec.sets) do if s ~= set and inSet(s) then return "BiS (" .. s.name .. ")", false end end
  if spec.rank[id] then return spec.rank[id], false end
  return nil
end

-- serve ancora? (nella lista attuale, non indossato, non in borsa/banca)
local function stillNeeded(id)
  local st, current = myStatus(id)
  if not st then return nil end
  if wornAnywhere(id) or itemCount(id) > 0 then return nil end
  return st, current
end

local function npcIdOf(guid)
  if not guid then return nil end
  local kind, _, _, _, _, id = strsplit("-", guid)
  if kind ~= "Creature" and kind ~= "Vehicle" then return nil end
  return tonumber(id)
end

-- cosa ti serve da questo PNG: lista di { item, kind ("v" vende, "q" quest), quest }
local function npcNeeds(npcId)
  local spec = currentSpec()
  if not spec or not spec.npcs or not npcId then return nil end
  local list = spec.npcs[npcId]
  if not list then return nil end
  local out = {}
  for _, e in ipairs(list) do
    local st = stillNeeded(e.i)
    if st then out[#out + 1] = { item = e.i, kind = e.k, quest = e.q, status = st } end
  end
  return #out > 0 and out or nil
end

-- ---------------------------------------------------------------- prezzi d'asta
BiStrotDB.prices = BiStrotDB.prices or {}

local function ahPrice(id)
  local api = Auctionator and Auctionator.API and Auctionator.API.v1
  if api and api.GetAuctionPriceByItemID then
    local ok, p = pcall(api.GetAuctionPriceByItemID, ADDON, id)
    if ok and p and p > 0 then return p, "Auctionator" end
  end
  local e = BiStrotDB.prices[id]
  if e and e.p then return e.p, e.t end
  return nil
end

local scan = { queue = {}, busy = nil, open = false }

local function craftRows()
  local spec = currentSpec()
  if not spec then return {} end
  local set = currentSet(spec)
  local out = {}
  if not set then return out end
  for _, r in ipairs(analyse(spec, set)) do
    if r.row.craft and r.status ~= "ok" then out[#out + 1] = r.row end
  end
  return out
end

local function queueScan(what)
  scan.queue = {}
  local seen = {}
  if what == "cons" then
    local spec = currentSpec()
    for _, c in ipairs(spec and spec.consumables or {}) do
      local n = 0
      for _, id in ipairs(c.ids) do n = n + itemCount(id) end
      if n < needFor(c) then for _, id in ipairs(c.ids) do if not seen[id] then seen[id] = true; table.insert(scan.queue, id) end end end
    end
    return #scan.queue
  end
  for _, row in ipairs(craftRows()) do
    if not seen[row.id] then seen[row.id] = true; table.insert(scan.queue, row.id) end
    for _, m in ipairs(row.craft) do
      if not seen[m[1]] then seen[m[1]] = true; table.insert(scan.queue, m[1]) end
    end
  end
  return #scan.queue
end

local refresh -- definita più sotto (finestra)

local function scanNext()
  if not scan.open or not C_AuctionHouse then scan.busy = nil; return end
  local id = table.remove(scan.queue, 1)
  if not id then scan.busy = nil; msg("prezzi d'asta aggiornati."); if refresh then refresh() end; return end
  scan.busy = id
  local ok = pcall(function()
    local key = C_AuctionHouse.MakeItemKey(id)
    C_AuctionHouse.SendSearchQuery(key, { { sortOrder = Enum.AuctionHouseSortOrder.Price, reverseSort = false } }, false)
  end)
  -- se non arriva risposta in 4 secondi si passa al successivo
  C_Timer.After(ok and 4 or 0.2, function() if scan.busy == id then BiStrotDB.prices[id] = { p = false, t = time() }; scanNext() end end)
end

local function savePrice(id, p)
  BiStrotDB.prices[id] = { p = p or false, t = time() }
  if scan.busy == id then scan.busy = nil; C_Timer.After(1.2, scanNext) end
end

-- ---------------------------------------------------------------- finestra
-- Stile "compagno di gioco": intestazione con logo, schede dorate in alto,
-- elenco a sinistra e dettaglio a destra in riquadri con bordo oro.
local frame, curTab = nil, "path"
local sel = { path = 1, craft = 1 }
local WHITE = "Interface\\Buttons\\WHITE8x8"
local FONT = STANDARD_TEXT_FONT or "Fonts\\FRIZQT__.TTF"
local COL = {
  bg = { 0.07, 0.055, 0.04, 0.97 }, panel = { 0.10, 0.08, 0.055, 1 }, side = { 0.085, 0.065, 0.045, 1 },
  gold = { 0.95, 0.76, 0.33 }, goldDim = { 0.55, 0.42, 0.2 }, line = { 0.36, 0.27, 0.13 }, cream = { 0.95, 0.9, 0.8 },
  muted = { 0.62, 0.57, 0.49 }, selBg = { 0.24, 0.17, 0.08, 1 }, btn = { 0.11, 0.12, 0.17, 1 },
  ok = { 0.44, 0.75, 0.45 }, mid = { 0.9, 0.64, 0.24 }, no = { 0.86, 0.36, 0.33 },
}
local KIND = {
  zone = { "ISTANZA", "Interface\\Icons\\INV_Misc_Bone_HumanSkull_01" },
  quest = { "QUEST", "Interface\\Icons\\INV_Misc_Note_02" },
  craft = { "DA CRAFTARE", "Interface\\Icons\\Trade_BlackSmithing" },
  vendor = { "DA COMPRARE", "Interface\\Icons\\INV_Misc_Coin_01" },
  rep = { "REPUTAZIONE", "Interface\\Icons\\INV_Misc_Note_06" },
  drop = { "DROP", "Interface\\Icons\\INV_Misc_Bag_10" },
  other = { "DA VERIFICARE", "Interface\\Icons\\INV_Misc_QuestionMark" },
}
local PROF_ICON = { Leatherworking = "Trade_LeatherWorking", Tailoring = "Trade_Tailoring", Blacksmithing = "Trade_BlackSmithing",
  Enchanting = "Trade_Engraving", Alchemy = "Trade_Alchemy", Engineering = "Trade_Engineering", Jewelcrafting = "INV_Misc_Gem_01" }

local function tex(parent, layer, c)
  local t = parent:CreateTexture(nil, layer or "BACKGROUND")
  t:SetTexture(WHITE)
  if c then t:SetVertexColor(c[1], c[2], c[3], c[4] or 1) end
  return t
end

-- bordo di 1 pixel (4 strisce)
local function border(f, c, a)
  local col = { c[1], c[2], c[3], a or 1 }
  local t = tex(f, "BORDER", col); t:SetPoint("TOPLEFT"); t:SetPoint("TOPRIGHT"); t:SetHeight(1)
  local b = tex(f, "BORDER", col); b:SetPoint("BOTTOMLEFT"); b:SetPoint("BOTTOMRIGHT"); b:SetHeight(1)
  local l = tex(f, "BORDER", col); l:SetPoint("TOPLEFT"); l:SetPoint("BOTTOMLEFT"); l:SetWidth(1)
  local r = tex(f, "BORDER", col); r:SetPoint("TOPRIGHT"); r:SetPoint("BOTTOMRIGHT"); r:SetWidth(1)
  f.edges = { t, b, l, r }
end
local function setBorder(f, c, a) for _, e in ipairs(f.edges or {}) do e:SetVertexColor(c[1], c[2], c[3], a or 1) end end

local function text(parent, size, c, layer)
  local f = parent:CreateFontString(nil, layer or "OVERLAY")
  f:SetFont(FONT, size or 12, "")
  f:SetShadowOffset(1, -1)
  f:SetShadowColor(0, 0, 0, 0.8)
  f:SetJustifyH("LEFT")
  if c then f:SetTextColor(c[1], c[2], c[3]) end
  return f
end

local function gradient(t, dir, a, b)
  if CreateColor and t.SetGradient then
    pcall(t.SetGradient, t, dir, CreateColor(a[1], a[2], a[3], a[4] or 1), CreateColor(b[1], b[2], b[3], b[4] or 1))
  else t:SetVertexColor(a[1], a[2], a[3], a[4] or 1) end
end

local function goldLine(parent)
  local t = tex(parent, "ARTWORK")
  gradient(t, "HORIZONTAL", { COL.gold[1], COL.gold[2], COL.gold[3], 0.6 }, { COL.gold[1], COL.gold[2], COL.gold[3], 0 })
  t:SetHeight(1)
  return t
end

-- pulsante con bordo oro (selected = fondo marrone)
local function gbutton(parent, label, w, h, onClick)
  local b = CreateFrame("Button", nil, parent)
  b:SetSize(w, h)
  b.bg = tex(b, "BACKGROUND", COL.btn)
  b.bg:SetAllPoints()
  border(b, COL.goldDim)
  b.label = text(b, 12, COL.cream)
  b.label:SetPoint("CENTER")
  b.label:SetJustifyH("CENTER")
  b.label:SetText(label)
  b:RegisterForClicks("LeftButtonUp", "RightButtonUp")
  b:SetScript("OnClick", onClick)
  b:SetScript("OnEnter", function(self) setBorder(self, COL.gold) end)
  b:SetScript("OnLeave", function(self) setBorder(self, self.selected and COL.gold or COL.goldDim) end)
  b.setSelected = function(self, on)
    self.selected = on
    local c = on and COL.selBg or COL.btn
    self.bg:SetVertexColor(c[1], c[2], c[3], 1)
    setBorder(self, on and COL.gold or COL.goldDim)
    self.label:SetTextColor(on and COL.gold[1] or COL.cream[1], on and COL.gold[2] or COL.cream[2], on and COL.gold[3] or COL.cream[3])
  end
  return b
end

-- chiede al gioco i dati degli oggetti non ancora in memoria (icona e nome arrivano poco dopo)
local requested = {}
local function requestItem(id)
  if not id or requested[id] then return end
  requested[id] = true
  if C_Item and C_Item.RequestLoadItemDataByID then pcall(C_Item.RequestLoadItemDataByID, id) end
end

local function itemIcon(id)
  requestItem(id)
  if C_Item and C_Item.GetItemIconByID then local ok, i = pcall(C_Item.GetItemIconByID, id); if ok and i and i ~= 134400 then return i end end
  if GetItemIcon then return GetItemIcon(id) end
  return select(10, GetItemInfo(id)) or 134400
end
local function qualityColor(id)
  local q = select(3, GetItemInfo(id))
  local c = q and ITEM_QUALITY_COLORS and ITEM_QUALITY_COLORS[q]
  if c then return c.r, c.g, c.b end
  return COL.cream[1], COL.cream[2], COL.cream[3]
end
local function nameOf(id)
  local n = GetItemInfo(id)
  if not n then requestItem(id) end
  return n or (DATA.names and DATA.names[id]) or ("oggetto " .. id)
end

-- ---------------------------------------------------------------- dati delle schede
local KIND_ORDER = { zone = 1, quest = 2, craft = 3, vendor = 4, rep = 5, drop = 6, other = 7 }

-- Percorso: pezzi mancanti raggruppati per tappa (istanza, quest, craft...)
local function buildPath(spec, set)
  local groups, order = {}, {}
  for _, r in ipairs(analyse(spec, set)) do
    if r.status == "missing" or r.status == "close" then
      local s = r.row.src or { k = "other", n = "Da verificare" }
      local key = s.k .. ":" .. (s.n or "")
      if not groups[key] then
        groups[key] = { k = s.k, n = s.n or "", base = s.base, wing = s.wing, start = s.s, tier = s.t, pieces = {} }
        order[#order + 1] = key
      end
      table.insert(groups[key].pieces, { r = r, boss = s.b })
    end
  end
  -- drop di tutta l'istanza (Stratholme, Dire Maul...): dentro l'ala che si fa comunque
  for _, key in ipairs(order) do
    local g = groups[key]
    if g and g.k == "zone" and not g.wing and g.base then
      local best
      for _, k2 in ipairs(order) do
        local g2 = groups[k2]
        if g2 and g2 ~= g and g2.k == "zone" and g2.wing and g2.base == g.base and (not best or #g2.pieces > #best.pieces) then best = g2 end
      end
      if best then
        for _, p in ipairs(g.pieces) do p.anyWing = true; table.insert(best.pieces, p) end
        groups[key] = nil
      end
    end
  end
  local list = {}
  for _, key in ipairs(order) do if groups[key] then list[#list + 1] = groups[key] end end
  table.sort(list, function(a, b)
    if #a.pieces ~= #b.pieces then return #a.pieces > #b.pieces end
    return (KIND_ORDER[a.k] or 9) < (KIND_ORDER[b.k] or 9)
  end)
  return list
end

local function kindIcon(g)
  if g.k == "craft" and PROF_ICON[g.n] then return "Interface\\Icons\\" .. PROF_ICON[g.n] end
  return (KIND[g.k] or KIND.other)[2]
end

-- ---------------------------------------------------------------- righe (elenchi con scorrimento)
local function makeList(parent)
  local scroll = CreateFrame("ScrollFrame", nil, parent)
  scroll:EnableMouseWheel(true)
  local child = CreateFrame("Frame", nil, scroll)
  child:SetSize(10, 10)
  scroll:SetScrollChild(child)
  scroll:SetScript("OnMouseWheel", function(self, d)
    local max = math.max(0, child:GetHeight() - self:GetHeight())
    self:SetVerticalScroll(math.min(max, math.max(0, self:GetVerticalScroll() - d * 50)))
  end)
  scroll:SetScript("OnSizeChanged", function(self, w) child:SetWidth(w) end)
  scroll.child = child
  scroll.pool = {}
  return scroll
end

-- riga generica: icona, titolo, sottotitolo, testo a destra, barretta di stato a sinistra
local function poolRow(list, i)
  local r = list.pool[i]
  if r then return r end
  r = CreateFrame("Button", nil, list.child)
  r.bg = tex(r, "BACKGROUND", { 0, 0, 0, 0 }); r.bg:SetAllPoints()
  r.hl = tex(r, "HIGHLIGHT", { 1, 0.85, 0.5, 0.06 }); r.hl:SetAllPoints()
  r.sep = tex(r, "BORDER", { COL.line[1], COL.line[2], COL.line[3], 0.5 }); r.sep:SetPoint("BOTTOMLEFT", 8, 0); r.sep:SetPoint("BOTTOMRIGHT", -8, 0); r.sep:SetHeight(1)
  r.mark = tex(r, "ARTWORK"); r.mark:SetPoint("TOPLEFT", 0, -3); r.mark:SetPoint("BOTTOMLEFT", 0, 3); r.mark:SetWidth(3)
  r.iconBorder = tex(r, "ARTWORK", COL.goldDim)
  r.icon = r:CreateTexture(nil, "OVERLAY"); r.icon:SetTexCoord(0.07, 0.93, 0.07, 0.93)
  r.num = text(r, 13, COL.gold)
  r.title = text(r, 13, COL.cream)
  r.sub = text(r, 11, COL.muted)
  r.right = text(r, 12, COL.muted); r.right:SetJustifyH("RIGHT")
  r:RegisterForClicks("LeftButtonUp")
  r:SetScript("OnEnter", function(self)
    if not self.itemId then return end
    GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
    pcall(GameTooltip.SetItemByID, GameTooltip, self.itemId)
    GameTooltip:Show()
  end)
  r:SetScript("OnLeave", function() GameTooltip:Hide() end)
  r:SetScript("OnClick", function(self)
    if self.itemId and IsModifiedClick and IsModifiedClick("CHATLINK") and ChatEdit_InsertLink then
      local link = select(2, GetItemInfo(self.itemId)); if link then ChatEdit_InsertLink(link) end
      return
    end
    if self.onClick then self.onClick() end
  end)
  list.pool[i] = r
  return r
end

-- d: { h, icon (texture o id oggetto), item, num, title, titleColor, sub, right, rightColor, mark, selected, onClick, small, head }
local function drawList(list, rows)
  local y, w = 0, list:GetWidth()
  if not w or w < 10 then w = 300 end
  list.child:SetWidth(w)
  for i, d in ipairs(rows) do
    local r = poolRow(list, i)
    local h = d.h or 46
    r:ClearAllPoints(); r:SetPoint("TOPLEFT", list.child, "TOPLEFT", 0, -y); r:SetSize(w, h)
    r.itemId = d.item
    r.onClick = d.onClick
    r.bg:SetVertexColor(d.selected and COL.selBg[1] or 0, d.selected and COL.selBg[2] or 0, d.selected and COL.selBg[3] or 0, d.selected and 1 or 0)
    r.hl:SetShown(d.item ~= nil or d.onClick ~= nil)
    r.sep:SetShown(not d.head and not d.noSep)
    if d.mark then r.mark:SetVertexColor(d.mark[1], d.mark[2], d.mark[3], 1); r.mark:Show() else r.mark:Hide() end
    if d.selected then r.mark:SetVertexColor(COL.gold[1], COL.gold[2], COL.gold[3], 1); r.mark:Show() end
    local x = 12
    r.num:SetText("")
    if d.num then r.num:ClearAllPoints(); r.num:SetPoint("LEFT", x, 0); r.num:SetText(d.num .. "."); x = x + 22 end
    local isz = d.small and 22 or (d.icon and (d.iconSize or 32)) or 0
    if d.icon then
      r.icon:SetSize(isz, isz)
      r.icon:ClearAllPoints(); r.icon:SetPoint("LEFT", x, 0)
      r.icon:SetTexture(type(d.icon) == "number" and itemIcon(d.icon) or d.icon)
      r.iconBorder:ClearAllPoints(); r.iconBorder:SetPoint("TOPLEFT", r.icon, -1, 1); r.iconBorder:SetPoint("BOTTOMRIGHT", r.icon, 1, -1)
      r.icon:Show(); r.iconBorder:Show()
      x = x + isz + 10
    else r.icon:Hide(); r.iconBorder:Hide() end
    r.title:SetFont(FONT, d.head and 15 or (d.small and 12 or 13), "")
    r.title:ClearAllPoints(); r.sub:ClearAllPoints()
    r.title:SetWidth(math.max(50, w - x - (d.right and 110 or 12)))
    r.sub:SetWidth(math.max(50, w - x - (d.right and 110 or 12)))
    r.title:SetText(d.title or "")
    local tc = d.titleColor or (d.item and { qualityColor(d.item) }) or (d.selected and COL.gold) or (d.head and COL.gold) or COL.cream
    r.title:SetTextColor(tc[1], tc[2], tc[3])
    if d.sub and d.sub ~= "" then
      r.title:SetPoint("TOPLEFT", x, -(h / 2 - (d.small and 13 or 15)))
      r.sub:SetPoint("TOPLEFT", r.title, "BOTTOMLEFT", 0, -3)
      r.sub:SetText(d.sub)
    else
      r.title:SetPoint("LEFT", x, 0)
      r.sub:SetText("")
    end
    r.right:ClearAllPoints(); r.right:SetPoint("RIGHT", -12, 0)
    r.right:SetText(d.right or "")
    local rc = d.rightColor or COL.muted
    r.right:SetTextColor(rc[1], rc[2], rc[3])
    r:Show()
    y = y + h
  end
  for k = #rows + 1, #list.pool do list.pool[k]:Hide() end
  list.child:SetHeight(math.max(10, y))
  if list:GetVerticalScroll() > math.max(0, y - list:GetHeight()) then list:SetVerticalScroll(0) end
end

local STATE_COL = { ok = COL.ok, mid = COL.mid, no = COL.no, close = COL.mid, missing = COL.no }

-- ---------------------------------------------------------------- contenuto delle schede
local function pieceRow(p, extra)
  local r = p.r
  local slot = SLOT_IT[r.row.slot] or r.row.slot
  local sub = slot
  if p.boss then sub = sub .. "  ·  Boss: " .. p.boss end
  if p.anyWing then sub = sub .. "  ·  drop casuale, in tutte le ali" end
  if r.status == "close" and r.current then sub = sub .. "  ·  hai " .. nameOf(r.current) .. " (" .. (currentSpec().rank[r.current] or "") .. ")" end
  if extra then sub = sub .. "  ·  " .. extra end
  return { item = r.row.id, icon = r.row.id, title = nameOf(r.row.id), sub = sub,
    right = r.status == "close" and "quasi" or "manca", rightColor = STATE_COL[r.status], mark = STATE_COL[r.status] }
end

local function fillPath(spec, set)
  local steps = buildPath(spec, set)
  frame.sideTitle:SetText("Percorso")
  frame.sideSub:SetText((set and set.name or "") .. "  ·  " .. (#steps == 0 and "niente da fare" or (#steps .. (#steps == 1 and " tappa" or " tappe"))))
  frame.sideIcon:SetTexture("Interface\\Icons\\INV_Misc_Map_01")
  local side = {}
  if sel.path > #steps then sel.path = 1 end
  for i, g in ipairs(steps) do
    side[#side + 1] = { h = 46, num = i, title = g.n, sub = (KIND[g.k] or KIND.other)[1] .. "  ·  " .. #g.pieces .. (#g.pieces == 1 and " pezzo" or " pezzi"),
      selected = i == sel.path, onClick = function() sel.path = i; refresh() end }
  end
  drawList(frame.side, side)
  local g = steps[sel.path]
  if not g then
    frame.detTitle:SetText("Hai tutto il set!")
    frame.detInfo:SetText("Nessun pezzo mancante in " .. (set and set.name or "questa lista") .. ".")
    frame.detIcon:SetTexture("Interface\\Icons\\INV_Misc_Food_15")
    drawList(frame.main, {})
    return
  end
  frame.detIcon:SetTexture(kindIcon(g))
  frame.detTitle:SetText(g.n)
  local info = { (KIND[g.k] or KIND.other)[1], #g.pieces .. (#g.pieces == 1 and " pezzo" or " pezzi") }
  if g.k == "zone" and g.base and g.base ~= g.n then info[#info + 1] = g.base end
  if g.k == "quest" and g.start then info[#info + 1] = "Inizia da " .. g.start end
  if g.k == "rep" and g.tier then info[#info + 1] = "serve " .. g.tier end
  frame.detInfo:SetText(table.concat(info, "   |   "))
  local rows = {}
  for _, p in ipairs(g.pieces) do rows[#rows + 1] = pieceRow(p) end
  -- lista della spesa per i pezzi da craftare
  if g.k == "craft" then
    local mats, ord = {}, {}
    for _, p in ipairs(g.pieces) do
      for _, m in ipairs(p.r.row.craft or {}) do
        if not mats[m[1]] then mats[m[1]] = 0; ord[#ord + 1] = m[1] end
        mats[m[1]] = mats[m[1]] + m[2]
      end
    end
    if #ord > 0 then
      rows[#rows + 1] = { h = 40, head = true, title = "Lista della spesa" }
      for _, id in ipairs(ord) do
        local have = itemCount(id)
        rows[#rows + 1] = { h = 32, small = true, item = id, icon = id, title = nameOf(id), right = have .. " / " .. mats[id],
          rightColor = have >= mats[id] and COL.ok or COL.no }
      end
    end
  end
  drawList(frame.main, rows)
end

local function fillGear(spec, set)
  frame.sideTitle:SetText("Liste BiS")
  frame.sideIcon:SetTexture("Interface\\Icons\\INV_Chest_Chain_05")
  local side = {}
  local _, cur = currentSet(spec)
  for i, s in ipairs(spec.sets) do
    local ok, tot = 0, 0
    for _, r in ipairs(analyse(spec, s)) do if r.status ~= "skip" then tot = tot + 1; if r.status == "ok" then ok = ok + 1 end end end
    side[#side + 1] = { h = 46, title = s.name, sub = ok .. " / " .. tot .. " pezzi BiS", selected = i == cur,
      onClick = function() local db = charDB(); db.set, db.setPath = s.name, spec.path; refresh() end }
  end
  frame.sideSub:SetText(promotedFrom and ("completata " .. promotedFrom .. "!") or "clicca per cambiare lista")
  drawList(frame.side, side)
  local list = analyse(spec, set)
  local ok, tot = 0, 0
  for _, r in ipairs(list) do if r.status ~= "skip" then tot = tot + 1; if r.status == "ok" then ok = ok + 1 end end end
  frame.detIcon:SetTexture("Interface\\Icons\\INV_Chest_Chain_05")
  frame.detTitle:SetText(set.name)
  frame.detInfo:SetText(ok .. " / " .. tot .. " pezzi BiS   |   " .. (CLASS_IT[spec.class] or spec.class) .. " " .. title(spec.spec))
  local rows = {}
  for _, r in ipairs(list) do
    local slot = SLOT_IT[r.row.slot] or r.row.slot
    if r.status == "skip" then
      rows[#rows + 1] = { h = 34, title = slot .. ": non serve, usi un'arma a due mani", titleColor = COL.muted }
    elseif r.status == "ok" and r.better then
      rows[#rows + 1] = { item = r.current, icon = r.current, title = nameOf(r.current), sub = slot .. "  ·  hai di meglio (" .. r.better .. ")",
        right = "di meglio", rightColor = COL.ok, mark = COL.ok }
    elseif r.status == "ok" then
      rows[#rows + 1] = { item = r.row.id, icon = r.row.id, title = nameOf(r.row.id), sub = slot, right = "BiS", rightColor = COL.ok, mark = COL.ok }
    else
      local src = r.row.src
      rows[#rows + 1] = pieceRow({ r = r, boss = src and src.b }, src and src.n or nil)
    end
  end
  -- incantamenti
  local ench = {}
  for _, r in ipairs(list) do
    if r.row.ench and r.current then
      for _, inv in ipairs(SLOT_INV[r.row.slot] or {}) do
        if GetInventoryItemID("player", inv) == r.current then
          local link = GetInventoryItemLink("player", inv)
          local e = link and link:match("item:%d+:(%d*)")
          local has = e and e ~= "" and e ~= "0"
          local name = (C_Spell and C_Spell.GetSpellName and C_Spell.GetSpellName(r.row.ench)) or GetSpellInfo(r.row.ench) or GetItemInfo(r.row.ench) or ("incantamento " .. r.row.ench)
          ench[#ench + 1] = { h = 40, item = r.current, icon = r.current, small = true, title = SLOT_IT[r.row.slot] or r.row.slot,
            titleColor = COL.cream, sub = has and "incantato" or ("consigliato: " .. name), right = has and "ok" or "manca",
            rightColor = has and COL.ok or COL.no, mark = has and COL.ok or COL.no }
          break
        end
      end
    end
  end
  if #ench > 0 then
    rows[#rows + 1] = { h = 40, head = true, title = "Incantamenti" }
    for _, e in ipairs(ench) do rows[#rows + 1] = e end
  end
  drawList(frame.main, rows)
end

-- Stima delle quantità per il raid: durata e boss tipici, più i wipe previsti.
-- Flask 2 ore (resta da morto), elisir 1 ora (si perde morendo), pozioni/rune una per tentativo,
-- olii e pietre 30 minuti, cibo prima di ogni tentativo.
local RAIDS = {
  -- raid di WoW Forever (fase 1): boss dalle guide, durate indicative
  { name = "Hyjal Summit", bosses = 13, hours = 3 },
  { name = "Barrow Deeps", bosses = 8, hours = 1.5 },
  { name = "Onyxia's Lair", bosses = 1, hours = 0.5 },
  { name = "Tutti e tre (settimana)", bosses = 22, hours = 5 },
}
local function raidPlan()
  BiStrotDB.raidPlan = BiStrotDB.raidPlan or { raid = 1, wipes = 3 }
  local p = BiStrotDB.raidPlan
  if not RAIDS[p.raid] then p.raid = 1 end
  return RAIDS[p.raid], p.wipes or 0
end
local function needFor(c)
  local raid, wipes = raidPlan()
  local h, tries = raid.hours, raid.bosses + wipes
  local s = ((c.group or "") .. " " .. (c.name or "")):lower()
  if s:find("flask") then return math.max(1, math.ceil(h / 2)) end
  if s:find("scroll") then return math.ceil(h * 2) + wipes end
  if s:find("oil") or s:find("stone") or s:find("poison") then return math.ceil(h * 2) end
  if s:find("elixir") or s:find("juju") or s:find("assay") or s:find("firewater") or s:find("r%.o%.i%.d") or s:find("cocktail") then return math.ceil(h) + wipes end
  if s:find("food") or s:find("stew") or s:find("steak") or s:find("fish") or s:find("salmon") or s:find("soup") or s:find("chili") or s:find("dumpling") then return tries end
  if s:find("drink") or s:find("water") or s:find("biscuit") or s:find("tea") and s:find("sage") then return math.ceil(h * 4) end
  if s:find("explosive") or s:find("bomb") or s:find("dynamite") or s:find("charge") then return tries * 2 end
  if s:find("protection") or s:find("slaying") or s:find("invulnerab") or s:find("free action") or s:find("swiftness") or s:find("dummy") then return math.max(1, math.ceil(raid.bosses / 3)) end
  return tries -- pozioni, rune, gemme, pietre della salute...
end

local function fillCons(spec)
  frame.sideTitle:SetText("Consumabili")
  frame.sideIcon:SetTexture("Interface\\Icons\\INV_Potion_41")
  local raid, wipes = raidPlan()
  local cons = spec.consumables or {}
  local have, items = 0, {}
  local total, priced, unknown = 0, 0, 0
  for _, c in ipairs(cons) do
    local n, best = 0, nil
    for _, id in ipairs(c.ids) do
      n = n + itemCount(id)
      local p = ahPrice(id)
      if p and (not best or p < best) then best = p end
    end
    local need = needFor(c)
    local buy = math.max(0, need - n)
    if buy == 0 then have = have + 1
    elseif best then total = total + best * buy; priced = priced + 1
    else unknown = unknown + 1 end
    items[#items + 1] = { c = c, n = n, need = need, buy = buy, price = best, group = c.group ~= "" and c.group or "Consumabili" }
  end
  frame.sideSub:SetText("scegli il raid: " .. have .. "/" .. #cons .. " già coperti")
  local side = {}
  for i, r in ipairs(RAIDS) do
    side[#side + 1] = { h = 40, title = r.name, sub = r.bosses .. (r.bosses == 1 and " boss" or " boss") .. "  ·  circa " .. (r.hours == math.floor(r.hours) and r.hours or string.format("%.1f", r.hours)) .. " ore",
      selected = i == BiStrotDB.raidPlan.raid, onClick = function() BiStrotDB.raidPlan.raid = i; refresh() end }
  end
  drawList(frame.side, side)
  frame.detIcon:SetTexture("Interface\\Icons\\INV_Potion_41")
  frame.detTitle:SetText(raid.name .. " - " .. wipes .. " wipe previst" .. (wipes == 1 and "o" or "i"))
  local info = {}
  if #cons == 0 then info[1] = "La guida di questa specializzazione non ha una lista di consumabili."
  else
    if spec.consFrom then info[#info + 1] = "la guida non li elenca: uso la lista " .. title(spec.consFrom:gsub("/", " ")) end
    info[#info + 1] = (#cons - have) .. " da procurare"
    if priced > 0 then info[#info + 1] = "da comprare circa " .. money(total) .. (unknown > 0 and (" (+" .. unknown .. " senza prezzo)") or "") end
    if priced == 0 and #cons > have then info[#info + 1] = scan.open and "premi \"Aggiorna prezzi\"" or "apri la casa d'aste per i prezzi" end
  end
  frame.detInfo:SetText(table.concat(info, "   |   "))
  local rows, group = {}, nil
  for _, x in ipairs(items) do
    if x.group ~= group then group = x.group; rows[#rows + 1] = { h = 36, head = true, title = group } end
    local sub = {}
    if #x.c.ids > 1 then sub[#sub + 1] = "uno a scelta tra " .. #x.c.ids end
    if x.c.eff and x.c.eff ~= "" then sub[#sub + 1] = x.c.eff end
    if x.buy > 0 and x.price then sub[#sub + 1] = "da comprare " .. x.buy .. " x " .. money(x.price) end
    local shown = x.c.ids[1]
    if x.n > 0 then for _, id in ipairs(x.c.ids) do if itemCount(id) > 0 then shown = id; break end end end
    local col = x.buy == 0 and COL.ok or (x.n > 0 and COL.mid or COL.no)
    rows[#rows + 1] = { item = shown, icon = shown, title = nameOf(shown), sub = table.concat(sub, "  ·  "),
      right = x.n .. " / " .. x.need, rightColor = col, mark = col }
  end
  drawList(frame.main, rows)
end

local function fillCraft(spec)
  frame.sideTitle:SetText("Craft e asta")
  frame.sideIcon:SetTexture("Interface\\Icons\\INV_Misc_Coin_01")
  local list = craftRows()
  frame.sideSub:SetText(#list .. (#list == 1 and " pezzo da craftare" or " pezzi da craftare"))
  if sel.craft > #list then sel.craft = 1 end
  local side = {}
  for i, row in ipairs(list) do
    side[#side + 1] = { h = 46, icon = row.id, iconSize = 28, title = nameOf(row.id), sub = SLOT_IT[row.slot] or row.slot, selected = i == sel.craft,
      onClick = function() sel.craft = i; refresh() end }
  end
  drawList(frame.side, side)
  local row = list[sel.craft]
  if not row then
    frame.detIcon:SetTexture("Interface\\Icons\\INV_Misc_Coin_01")
    frame.detTitle:SetText("Niente da craftare")
    frame.detInfo:SetText("Nessun pezzo da craftare che ti manca in questa lista.")
    drawList(frame.main, {})
    return
  end
  frame.detIcon:SetTexture(itemIcon(row.id))
  frame.detTitle:SetText(nameOf(row.id))
  local total, known = 0, true
  local rows = {}
  for _, m in ipairs(row.craft) do
    local id, qty = m[1], m[2]
    local have = itemCount(id)
    local p = ahPrice(id)
    local need = math.max(0, qty - have)
    if need > 0 then if p then total = total + p * need else known = false end end
    rows[#rows + 1] = { h = 40, small = true, item = id, icon = id, title = nameOf(id), sub = p and (money(p) .. " cad.") or "prezzo sconosciuto",
      right = have .. " / " .. qty, rightColor = have >= qty and COL.ok or COL.no, mark = have >= qty and COL.ok or COL.no }
  end
  local finished = ahPrice(row.id)
  local info = { "materiali da comprare: " .. (total > 0 and money(total) or (known and "nessuno" or "?")) }
  if finished then info[#info + 1] = "in asta: " .. money(finished) end
  if finished and known then info[#info + 1] = total < finished and "conviene craftarlo" or "conviene comprarlo" end
  if not scan.open then info[#info + 1] = "apri la casa d'aste per i prezzi" end
  frame.detInfo:SetText(table.concat(info, "   |   "))
  drawList(frame.main, rows)
end

local function doRefresh()
  local spec = currentSpec()
  for k, b in pairs(frame.tabs) do b:setSelected(k == curTab) end
  frame.scanBtn:SetShown(curTab == "craft" or curTab == "cons")
  frame.wipePlus:SetShown(curTab == "cons"); frame.wipeMinus:SetShown(curTab == "cons"); frame.wipeLabel:SetShown(curTab == "cons")
  if not spec then
    frame.who:SetText("Nessuna lista per la tua classe nei dati di BiStrot")
    drawList(frame.side, {}); drawList(frame.main, {})
    return
  end
  local set = currentSet(spec)
  frame.who:SetText((UnitName("player") or "") .. "  ·  " .. (CLASS_IT[spec.class] or spec.class) .. " " .. title(spec.spec) .. (spec.variant and (" (" .. spec.variant .. ")") or ""))
  frame.specBtn.label:SetText("Spec: " .. title(spec.spec) .. (spec.variant and (" " .. spec.variant) or ""))
  local setName = set and set.name or "-"
  if #setName > 28 then setName = setName:sub(1, 26) .. ".." end
  frame.setBtn.label:SetText("Lista: " .. setName)
  if curTab == "path" then fillPath(spec, set)
  elseif curTab == "gear" then fillGear(spec, set)
  elseif curTab == "cons" then fillCons(spec)
  else fillCraft(spec) end
end

refresh = function()
  if not frame or not frame:IsShown() then return end
  local ok, err = pcall(doRefresh)
  if not ok then
    frame.detTitle:SetText("Errore")
    frame.detInfo:SetText(tostring(err))
    msg("|cffe06060errore:|r " .. tostring(err))
  end
end

local function cycleSpec(dir)
  local spec, list = currentSpec()
  if not spec or #list < 2 then return end
  local i = 1
  for k, s in ipairs(list) do if s == spec then i = k end end
  i = (i - 1 + dir) % #list + 1
  charDB().path = list[i].path
  refresh()
end

local function buildFrame()
  BiStrotDB.win = BiStrotDB.win or { w = 920, h = 620 }
  frame = CreateFrame("Frame", "BiStrotFrame", UIParent)
  frame:SetSize(BiStrotDB.win.w, BiStrotDB.win.h)
  frame:SetPoint("CENTER")
  frame:SetFrameStrata("HIGH")
  frame:SetMovable(true); frame:SetResizable(true); frame:EnableMouse(true); frame:SetClampedToScreen(true)
  if frame.SetResizeBounds then frame:SetResizeBounds(760, 500, 1600, 1100) elseif frame.SetMinResize then frame:SetMinResize(760, 500) end
  table.insert(UISpecialFrames, "BiStrotFrame")
  local bg = tex(frame, "BACKGROUND", COL.bg); bg:SetAllPoints()
  border(frame, COL.goldDim)

  -- intestazione (trascinabile)
  local head = CreateFrame("Frame", nil, frame)
  head:SetPoint("TOPLEFT", 1, -1); head:SetPoint("TOPRIGHT", -1, -1); head:SetHeight(86)
  local hbg = tex(head, "BACKGROUND"); hbg:SetAllPoints()
  gradient(hbg, "HORIZONTAL", { 0.06, 0.045, 0.03, 1 }, { 0.42, 0.22, 0.08, 1 })
  local glow = tex(head, "BORDER"); glow:SetPoint("TOPRIGHT"); glow:SetPoint("BOTTOMRIGHT"); glow:SetWidth(420)
  gradient(glow, "HORIZONTAL", { 0.9, 0.55, 0.2, 0 }, { 0.95, 0.65, 0.25, 0.25 })
  local hline = tex(head, "ARTWORK", COL.goldDim); hline:SetPoint("BOTTOMLEFT"); hline:SetPoint("BOTTOMRIGHT"); hline:SetHeight(1)
  head:EnableMouse(true); head:RegisterForDrag("LeftButton")
  head:SetScript("OnDragStart", function() frame:StartMoving() end)
  head:SetScript("OnDragStop", function() frame:StopMovingOrSizing() end)
  local ring = tex(head, "ARTWORK", COL.gold); ring:SetSize(60, 60); ring:SetPoint("LEFT", 18, 0)
  local logo = head:CreateTexture(nil, "OVERLAY"); logo:SetSize(56, 56); logo:SetPoint("CENTER", ring)
  logo:SetTexture("Interface\\Icons\\INV_Misc_Food_15"); logo:SetTexCoord(0.07, 0.93, 0.07, 0.93)
  local name = text(head, 30, COL.cream); name:SetPoint("TOPLEFT", ring, "TOPRIGHT", 16, 0); name:SetText("BiStrot")
  local tag = text(head, 12, COL.gold); tag:SetPoint("TOPLEFT", name, "BOTTOMLEFT", 2, -4); tag:SetText("IL MENÙ BIS DEL TUO PERSONAGGIO")
  local close = gbutton(head, "X", 30, 30, function() frame:Hide() end); close:SetPoint("TOPRIGHT", -14, -14)
  frame.specBtn = gbutton(head, "Spec", 170, 30, function(_, b) cycleSpec(b == "RightButton" and -1 or 1) end)
  frame.specBtn:SetPoint("RIGHT", close, "LEFT", -8, 0)

  -- menu a tendina delle liste BiS (vale per Percorso, Equipaggiamento e Craft)
  frame.setBtn = gbutton(head, "Lista", 260, 30, function() frame.toggleSetMenu() end)
  frame.setBtn:SetPoint("RIGHT", frame.specBtn, "LEFT", -8, 0)
  local arrow = text(frame.setBtn, 12, COL.gold); arrow:SetPoint("RIGHT", -10, 0); arrow:SetText("v")
  local menu = CreateFrame("Frame", nil, frame)
  menu:SetFrameStrata("DIALOG")
  menu:SetPoint("TOPRIGHT", frame.setBtn, "BOTTOMRIGHT", 0, -2)
  menu:SetWidth(300)
  local mbg = tex(menu, "BACKGROUND", { 0.08, 0.06, 0.045, 0.98 }); mbg:SetAllPoints()
  border(menu, COL.gold)
  menu:EnableMouse(true)
  menu.items = {}
  menu:Hide()
  frame.setMenu = menu
  frame.toggleSetMenu = function()
    if menu:IsShown() then menu:Hide(); return end
    local spec = currentSpec()
    if not spec then return end
    local _, cur = currentSet(spec)
    for _, it in ipairs(menu.items) do it:Hide() end
    for i, set in ipairs(spec.sets) do
      local it = menu.items[i]
      if not it then
        it = CreateFrame("Button", nil, menu)
        it:SetHeight(30)
        it.bg = tex(it, "BACKGROUND", { 0, 0, 0, 0 }); it.bg:SetAllPoints()
        it.hl = tex(it, "HIGHLIGHT", { 1, 0.85, 0.5, 0.1 }); it.hl:SetAllPoints()
        it.label = text(it, 13, COL.cream); it.label:SetPoint("LEFT", 12, 0)
        it.count = text(it, 11, COL.muted); it.count:SetPoint("RIGHT", -12, 0); it.count:SetJustifyH("RIGHT")
        menu.items[i] = it
      end
      it:ClearAllPoints()
      it:SetPoint("TOPLEFT", 1, -1 - (i - 1) * 30); it:SetPoint("TOPRIGHT", -1, -1 - (i - 1) * 30)
      local ok, tot = 0, 0
      for _, r in ipairs(analyse(spec, set)) do if r.status ~= "skip" then tot = tot + 1; if r.status == "ok" then ok = ok + 1 end end end
      it.label:SetText(set.name)
      it.count:SetText(ok .. "/" .. tot)
      local on = i == cur
      it.bg:SetVertexColor(COL.selBg[1], COL.selBg[2], COL.selBg[3], on and 1 or 0)
      it.label:SetTextColor(on and COL.gold[1] or COL.cream[1], on and COL.gold[2] or COL.cream[2], on and COL.gold[3] or COL.cream[3])
      it:SetScript("OnClick", function()
        local db = charDB(); db.set, db.setPath = set.name, spec.path
        sel.path, sel.craft = 1, 1
        menu:Hide()
        refresh()
      end)
      it:Show()
    end
    menu:SetHeight(#spec.sets * 30 + 2)
    menu:Show()
  end
  frame:HookScript("OnHide", function() menu:Hide() end)
  frame.who = text(head, 13, COL.cream); frame.who:SetPoint("BOTTOMRIGHT", -16, 12); frame.who:SetJustifyH("RIGHT")

  -- schede in alto
  frame.tabs = {}
  local x = 24
  for _, def in ipairs({ { "path", "Percorso" }, { "gear", "Equipaggiamento" }, { "cons", "Consumabili" }, { "craft", "Craft e asta" } }) do
    local k = def[1]
    local b = gbutton(frame, def[2], 10, 34, function() curTab = k; refresh() end)
    b.label:SetFont(FONT, 14, "")
    b:SetWidth((b.label:GetStringWidth() or 90) + 40)
    b:SetPoint("TOPLEFT", x, -98)
    frame.tabs[k] = b
    x = x + b:GetWidth() + 6
  end
  local tline = tex(frame, "ARTWORK", COL.line); tline:SetPoint("TOPLEFT", 16, -136); tline:SetPoint("TOPRIGHT", -16, -136); tline:SetHeight(1)

  -- colonna sinistra
  local sideW = 280
  local sidePanel = CreateFrame("Frame", nil, frame)
  sidePanel:SetPoint("TOPLEFT", 16, -148); sidePanel:SetPoint("BOTTOMLEFT", 16, 34); sidePanel:SetWidth(sideW)
  frame.sideIcon = sidePanel:CreateTexture(nil, "ARTWORK"); frame.sideIcon:SetSize(36, 36); frame.sideIcon:SetPoint("TOPLEFT", 6, -4)
  frame.sideIcon:SetTexCoord(0.07, 0.93, 0.07, 0.93)
  frame.sideTitle = text(sidePanel, 20, COL.gold); frame.sideTitle:SetPoint("TOPLEFT", frame.sideIcon, "TOPRIGHT", 10, -1)
  frame.sideSub = text(sidePanel, 11, COL.muted); frame.sideSub:SetPoint("TOPLEFT", frame.sideTitle, "BOTTOMLEFT", 0, -3)
  local sl = goldLine(sidePanel); sl:SetPoint("TOPLEFT", 0, -50); sl:SetPoint("TOPRIGHT", 0, -50)
  frame.side = makeList(sidePanel)
  frame.side:SetPoint("TOPLEFT", 0, -58); frame.side:SetPoint("BOTTOMRIGHT", 0, 0)
  local vline = tex(frame, "ARTWORK", COL.line); vline:SetPoint("TOPLEFT", sidePanel, "TOPRIGHT", 12, 0); vline:SetPoint("BOTTOMLEFT", sidePanel, "BOTTOMRIGHT", 12, 0); vline:SetWidth(1)

  -- dettaglio a destra
  local det = CreateFrame("Frame", nil, frame)
  det:SetPoint("TOPLEFT", sidePanel, "TOPRIGHT", 26, 0); det:SetPoint("BOTTOMRIGHT", -16, 34)
  local box = CreateFrame("Frame", nil, det)
  box:SetPoint("TOPLEFT"); box:SetPoint("TOPRIGHT"); box:SetHeight(72)
  local boxBg = tex(box, "BACKGROUND"); boxBg:SetAllPoints()
  gradient(boxBg, "HORIZONTAL", { 0.16, 0.11, 0.06, 1 }, { 0.07, 0.055, 0.04, 1 })
  border(box, COL.goldDim)
  local dib = tex(box, "ARTWORK", COL.goldDim); dib:SetSize(50, 50); dib:SetPoint("LEFT", 12, 0)
  frame.detIcon = box:CreateTexture(nil, "OVERLAY"); frame.detIcon:SetSize(48, 48); frame.detIcon:SetPoint("CENTER", dib)
  frame.detIcon:SetTexCoord(0.07, 0.93, 0.07, 0.93)
  frame.detTitle = text(box, 22, COL.gold); frame.detTitle:SetPoint("TOPLEFT", dib, "TOPRIGHT", 14, -2); frame.detTitle:SetPoint("RIGHT", -12, 0)
  frame.detInfo = text(box, 12, COL.cream); frame.detInfo:SetPoint("TOPLEFT", frame.detTitle, "BOTTOMLEFT", 0, -6); frame.detInfo:SetPoint("RIGHT", -12, 0)
  frame.wipePlus = gbutton(box, "+", 26, 24, function() local p = BiStrotDB.raidPlan; p.wipes = math.min(20, (p.wipes or 0) + 1); refresh() end)
  frame.wipePlus:SetPoint("TOPRIGHT", -10, -10)
  frame.wipeMinus = gbutton(box, "-", 26, 24, function() local p = BiStrotDB.raidPlan; p.wipes = math.max(0, (p.wipes or 0) - 1); refresh() end)
  frame.wipeMinus:SetPoint("RIGHT", frame.wipePlus, "LEFT", -4, 0)
  frame.wipeLabel = text(box, 11, COL.muted); frame.wipeLabel:SetPoint("RIGHT", frame.wipeMinus, "LEFT", -6, 0); frame.wipeLabel:SetText("wipe")
  frame.main = makeList(det)
  frame.main:SetPoint("TOPLEFT", box, "BOTTOMLEFT", 0, -8); frame.main:SetPoint("BOTTOMRIGHT", 0, 0)

  -- piè di pagina
  local foot = text(frame, 11, COL.muted); foot:SetPoint("BOTTOMLEFT", 18, 12); foot:SetText("dati " .. tostring(DATA.version) .. "  ·  " .. SITE)
  frame.scanBtn = gbutton(frame, "Aggiorna prezzi", 150, 24, function()
    if not scan.open then msg("apri prima la casa d'aste."); return end
    local n = queueScan(curTab)
    if n == 0 then msg("niente da cercare."); return end
    msg("cerco " .. n .. " prezzi in asta...")
    scanNext(); refresh()
  end)
  frame.scanBtn:SetPoint("BOTTOMRIGHT", -40, 6)
  local grip = CreateFrame("Button", nil, frame)
  grip:SetSize(16, 16); grip:SetPoint("BOTTOMRIGHT", -3, 3)
  grip:SetNormalTexture("Interface\\ChatFrame\\UI-ChatIM-SizeGrabber-Up")
  grip:SetHighlightTexture("Interface\\ChatFrame\\UI-ChatIM-SizeGrabber-Highlight")
  grip:SetPushedTexture("Interface\\ChatFrame\\UI-ChatIM-SizeGrabber-Down")
  grip:SetScript("OnMouseDown", function() frame:StartSizing("BOTTOMRIGHT") end)
  grip:SetScript("OnMouseUp", function()
    frame:StopMovingOrSizing()
    BiStrotDB.win.w, BiStrotDB.win.h = frame:GetWidth(), frame:GetHeight()
    refresh()
  end)
  frame:SetScript("OnShow", function() C_Timer.After(0, refresh) end)
  frame:Hide()
end

local function toggle()
  local ok, err = pcall(function()
    if not frame then buildFrame() end
    if frame:IsShown() then frame:Hide() else frame:Show() end
  end)
  if not ok then msg("|cffe06060errore nell'aprire la finestra:|r " .. tostring(err)) end
end

-- usata anche dal menu addon della minimappa (AddonCompartment nel .toc) e dalla scorciatoia da tastiera
function BiStrot_Toggle() toggle() end
BINDING_HEADER_BISTROT = "BiStrot"
BINDING_NAME_BISTROT_TOGGLE = "Apri/chiudi BiStrot"
function BiStrot_OnEnter(_, btn)
  GameTooltip:SetOwner(btn or UIParent, "ANCHOR_LEFT")
  GameTooltip:AddLine("BiStrot")
  GameTooltip:AddLine("Clic: apri/chiudi · trascina: sposta l'icona", 1, 1, 1)
  GameTooltip:Show()
end
function BiStrot_OnLeave() GameTooltip:Hide() end

-- ---------------------------------------------------------------- icona sulla minimappa
-- Se c'è LibDBIcon (EllesmereUI, ElvUI e quasi tutte le interfacce la caricano) si usa quella:
-- l'icona finisce dove l'interfaccia raccoglie le icone degli addon. Altrimenti icona propria.
local function registerLDB()
  local LS = _G.LibStub
  if not LS then return false end
  local LDB = LS("LibDataBroker-1.1", true)
  local DBI = LS("LibDBIcon-1.0", true)
  if not LDB then return false end
  local obj = LDB:NewDataObject("BiStrot", {
    type = "launcher", label = "BiStrot", icon = "Interface\\Icons\\INV_Misc_Food_15",
    OnClick = function() toggle() end,
    OnTooltipShow = function(tt)
      tt:AddLine("BiStrot")
      tt:AddLine("Clic: apri/chiudi la finestra", 1, 1, 1)
    end,
  })
  if not DBI then return true end -- c'è un pannello LDB (Titan, ChocolateBar...), basta così
  BiStrotDB.ldbIcon = BiStrotDB.ldbIcon or { hide = BiStrotDB.hideIcon or false }
  DBI:Register("BiStrot", obj, BiStrotDB.ldbIcon)
  return true, DBI
end

local function minimapButton()
  if not Minimap or BiStrotDB.hideIcon then return end
  -- figlia di UIParent (non della minimappa): le interfacce che rifanno la minimappa non la nascondono
  local b = CreateFrame("Button", "BiStrotMinimapButton", UIParent)
  b:SetSize(32, 32)
  b:SetFrameStrata("MEDIUM")
  b:SetFrameLevel((Minimap:GetFrameLevel() or 1) + 10)
  b:SetClampedToScreen(true)
  b:RegisterForClicks("AnyUp")
  b:RegisterForDrag("LeftButton")
  local icon = b:CreateTexture(nil, "BACKGROUND")
  icon:SetTexture("Interface\\Icons\\INV_Misc_Food_15")
  icon:SetSize(20, 20)
  icon:SetPoint("CENTER", 0, 1)
  local border = b:CreateTexture(nil, "OVERLAY")
  border:SetTexture("Interface\\Minimap\\MiniMap-TrackingBorder")
  border:SetSize(54, 54)
  border:SetPoint("TOPLEFT")
  b:SetHighlightTexture("Interface\\Minimap\\UI-Minimap-ZoomButton-Highlight")
  -- minimappa quadrata (EllesmereUI, ElvUI...) o rotonda: l'icona segue il bordo
  local function isSquare()
    if GetMinimapShape and GetMinimapShape() == "SQUARE" then return true end
    return math.abs((Minimap:GetWidth() or 0) - (Minimap:GetHeight() or 0)) > 2
  end
  local function place()
    local a = math.rad(BiStrotDB.iconAngle or 200)
    local w, h = (Minimap:GetWidth() or 140) / 2, (Minimap:GetHeight() or 140) / 2
    local x, y = math.cos(a), math.sin(a)
    if isSquare() then
      -- proietta la direzione sul bordo del rettangolo, un po' all'esterno
      local k = math.min(w / math.max(math.abs(x), 0.001), h / math.max(math.abs(y), 0.001))
      x, y = x * k + (x > 0 and 6 or -6) * math.abs(x), y * k + (y > 0 and 6 or -6) * math.abs(y)
    else
      x, y = x * (w + 6), y * (h + 6)
    end
    b:ClearAllPoints()
    if Minimap:IsVisible() and (Minimap:GetWidth() or 0) > 20 then
      b:SetPoint("CENTER", Minimap, "CENTER", x, y)
    else
      -- minimappa sostituita da un'altra interfaccia: angolo in alto a destra, dove di solito sta la mappa
      b:SetPoint("TOPRIGHT", UIParent, "TOPRIGHT", -230, -30)
    end
  end
  C_Timer.After(5, place)
  b:Show()
  Minimap:HookScript("OnSizeChanged", function() place() end)
  place()
  b:SetScript("OnClick", function() toggle() end)
  b:SetScript("OnEnter", function(self) BiStrot_OnEnter(nil, self) end)
  b:SetScript("OnLeave", BiStrot_OnLeave)
  b:SetScript("OnDragStart", function(self)
    self:SetScript("OnUpdate", function()
      local mx, my = Minimap:GetCenter()
      local cx, cy = GetCursorPosition()
      local sc = Minimap:GetEffectiveScale()
      BiStrotDB.iconAngle = math.deg(math.atan2(cy / sc - my, cx / sc - mx))
      place()
    end)
  end)
  b:SetScript("OnDragStop", function(self) self:SetScript("OnUpdate", nil) end)
end

function BiStrot_Slash(arg)
  arg = (arg or ""):lower()
  if arg == "versione" or arg == "version" then msg("versione dei dati " .. tostring(DATA.version)); return end
  if arg == "debug" then
    if not frame then buildFrame() end
    local n, first = 0, nil
    if not frame:IsShown() then frame:Show() end
    for _, b in ipairs(frame.main.pool or {}) do if b:IsShown() then n = n + 1; first = first or b.title:GetText() end end
    msg(("debug: righe %d, prima riga: %s, area %dx%d"):format(n, tostring(first), frame.main:GetWidth() or 0, frame.main:GetHeight() or 0))
    return
  end
  if arg == "icona?" then
    local LS = _G.LibStub
    local DBI = LS and LS("LibDBIcon-1.0", true)
    local btn = DBI and DBI.GetMinimapButton and DBI:GetMinimapButton("BiStrot")
    local own = _G.BiStrotMinimapButton
    local function where(f)
      if not f then return "no" end
      local x, y = f:GetCenter()
      return (f:IsVisible() and "visibile" or "nascosta") .. (x and (" @" .. math.floor(x) .. "," .. math.floor(y)) or "") .. " padre " .. tostring(f:GetParent() and f:GetParent():GetName())
    end
    msg("LibStub " .. tostring(LS ~= nil) .. ", LibDataBroker " .. tostring(LS and LS("LibDataBroker-1.1", true) ~= nil) .. ", LibDBIcon " .. tostring(DBI ~= nil))
    msg("icona LibDBIcon: " .. where(btn) .. " · icona propria: " .. where(own))
    msg("Minimap: " .. (Minimap and ((Minimap:IsVisible() and "visibile " or "nascosta ") .. math.floor(Minimap:GetWidth() or 0) .. "x" .. math.floor(Minimap:GetHeight() or 0) .. " forma " .. tostring(GetMinimapShape and GetMinimapShape())) or "assente") .. " · nascondi=" .. tostring(BiStrotDB.hideIcon))
    return
  end
  if arg == "icona" then
    BiStrotDB.hideIcon = not BiStrotDB.hideIcon
    local DBI = _G.LibStub and _G.LibStub("LibDBIcon-1.0", true)
    if DBI and BiStrotDB.ldbIcon then
      BiStrotDB.ldbIcon.hide = BiStrotDB.hideIcon
      if BiStrotDB.hideIcon then DBI:Hide("BiStrot") else DBI:Show("BiStrot") end
    end
    if BiStrotMinimapButton then BiStrotMinimapButton:SetShown(not BiStrotDB.hideIcon) elseif not BiStrotDB.hideIcon then minimapButton() end
    msg(BiStrotDB.hideIcon and "icona della minimappa nascosta (/bis icona per rimetterla)." or "icona della minimappa visibile.")
    return
  end
  toggle()
  local map = { bis = "gear", equip = "gear", percorso = "path", craft = "craft", cons = "cons", consumabili = "cons" }
  if map[arg] then curTab = map[arg]; refresh() end
end

-- ---------------------------------------------------------------- tooltip
local function tooltipLines(tt, id)
  if not id or (InCombatLockdown and InCombatLockdown()) then return end
  local spec = currentSpec()
  if not spec then return end
  local hits = {}
  for _, s in ipairs(spec.sets) do
    for _, r in ipairs(s.rows) do
      local match = r.id == id
      if not match then for _, a in ipairs(r.alts or {}) do if a == id then match = true end end end
      if match then hits[#hits + 1] = s.name; break end
    end
  end
  if #hits > 0 then
    tt:AddLine(GOLD .. "BiStrot:|r BiS in " .. table.concat(hits, ", "), 1, 1, 1, true)
  elseif spec.rank[id] then
    tt:AddLine(GOLD .. "BiStrot:|r " .. spec.rank[id] .. " per " .. title(spec.spec), 1, 1, 1, true)
  end
end

if TooltipDataProcessor and Enum and Enum.TooltipDataType then
  TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Item, function(tt, data)
    if tt ~= GameTooltip and tt ~= ItemRefTooltip then return end
    pcall(tooltipLines, tt, data and data.id)
  end)
elseif GameTooltip and GameTooltip.HookScript then
  local function hook(tt)
    local _, link = tt:GetItem()
    local id = link and tonumber(link:match("item:(%d+)"))
    pcall(tooltipLines, tt, id)
  end
  GameTooltip:HookScript("OnTooltipSetItem", hook)
  if ItemRefTooltip then ItemRefTooltip:HookScript("OnTooltipSetItem", hook) end
end

-- PNG utili: riga nel tooltip quando ci passi sopra col mouse
local function unitTooltip(tt, data)
  if (InCombatLockdown and InCombatLockdown()) or not data or not data.guid then return end
  local needs = npcNeeds(npcIdOf(data.guid))
  if not needs then return end
  for _, n in ipairs(needs) do
    if n.kind == "v" then
      tt:AddLine(GOLD .. "BiStrot:|r vende il tuo " .. n.status .. ": " .. itemLink(n.item), 1, 1, 1, true)
    else
      local qn = DATA.quests and DATA.quests[n.quest] or "una quest"
      tt:AddLine(GOLD .. "BiStrot:|r quest \"" .. qn .. "\" -> il tuo " .. n.status .. ": " .. itemLink(n.item), 1, 1, 1, true)
    end
  end
end
if TooltipDataProcessor and Enum and Enum.TooltipDataType and Enum.TooltipDataType.Unit then
  TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Unit, function(tt, data)
    if tt ~= GameTooltip then return end
    pcall(unitTooltip, tt, data)
  end)
end

-- Targhe dei PNG (bisogna avere le targhe dei PNG amichevoli attive): stella dorata sopra chi ti serve
local function markPlate(unit)
  if not C_NamePlate or not C_NamePlate.GetNamePlateForUnit then return end
  local plate = C_NamePlate.GetNamePlateForUnit(unit)
  if not plate then return end
  local needs = npcNeeds(npcIdOf(UnitGUID(unit)))
  if not plate.bistrot then
    plate.bistrot = plate:CreateTexture(nil, "OVERLAY")
    plate.bistrot:SetSize(26, 26)
    plate.bistrot:SetPoint("BOTTOM", plate, "TOP", 0, 2)
    plate.bistrot:SetTexture("Interface\\TargetingFrame\\UI-RaidTargetingIcon_1")
  end
  plate.bistrot:SetShown(needs ~= nil)
end

-- Venditore aperto: avviso in chat e riquadro dorato sugli oggetti BiS
local function merchantGlow()
  if not MerchantFrame or not MerchantFrame:IsShown() or not GetMerchantItemID then return end
  local per = MERCHANT_ITEMS_PER_PAGE or 10
  local page = MerchantFrame.page or 1
  for j = 1, per do
    local btn = _G["MerchantItem" .. j .. "ItemButton"]
    if btn then
      local id = GetMerchantItemID((page - 1) * per + j)
      local st = id and stillNeeded(id)
      if not btn.bistrot then
        btn.bistrot = btn:CreateTexture(nil, "OVERLAY")
        btn.bistrot:SetTexture("Interface\\Buttons\\UI-ActionButton-Border")
        btn.bistrot:SetBlendMode("ADD")
        btn.bistrot:SetVertexColor(1, 0.82, 0.2)
        btn.bistrot:SetPoint("CENTER")
        btn.bistrot:SetSize(btn:GetWidth() * 1.8, btn:GetHeight() * 1.8)
      end
      btn.bistrot:SetShown(st ~= nil and MerchantFrame.selectedTab ~= 2)
    end
  end
end
local function merchantScan()
  if not GetMerchantNumItems or not GetMerchantItemID then return end
  for i = 1, GetMerchantNumItems() do
    local id = GetMerchantItemID(i)
    local st = id and stillNeeded(id)
    if st then msg("questo venditore ha il tuo " .. st .. ": " .. itemLink(id)) end
  end
  merchantGlow()
end
if hooksecurefunc then pcall(hooksecurefunc, "MerchantFrame_UpdateMerchantInfo", function() pcall(merchantGlow) end) end

-- ---------------------------------------------------------------- drop: chi ne ha bisogno
local rolls = {}
local function groupChannel()
  if IsInGroup and IsInGroup(LE_PARTY_CATEGORY_INSTANCE or 2) then return "INSTANCE_CHAT" end
  if IsInRaid and IsInRaid() then return "RAID" end
  if IsInGroup and IsInGroup() then return "PARTY" end
  return nil
end
local function rollSummary(id)
  local r = rolls[id]
  if not r or r.done then return end
  r.done = true
  local parts = {}
  for who, st in pairs(r.who) do parts[#parts + 1] = who .. ": " .. st end
  if #parts > 0 then
    table.sort(parts)
    msg(itemLink(id) .. " - " .. table.concat(parts, ", "))
  end
  C_Timer.After(60, function() rolls[id] = nil end)
end
local function noteRoll(id, who, st)
  rolls[id] = rolls[id] or { who = {} }
  if st and st ~= "" then rolls[id].who[who] = st end
  if not rolls[id].timer then
    rolls[id].timer = true
    C_Timer.After(2.5, function() rollSummary(id) end)
  end
end
local function onLootRoll(rollID)
  local link = GetLootRollItemLink and GetLootRollItemLink(rollID)
  local id = link and tonumber(link:match("item:(%d+)"))
  if not id then return end
  local st = myStatus(id)
  local mine = st and (st == "BiS" and "BiS" or st:find("^BiS") and "BiS altra lista" or "alternativa (" .. st .. ")") or ""
  if wornAnywhere(id) then mine = "" end
  noteRoll(id, UnitName("player"), mine)
  local ch = groupChannel()
  if ch and C_ChatInfo and C_ChatInfo.SendAddonMessage then
    pcall(C_ChatInfo.SendAddonMessage, PREFIX, "L:" .. id .. ":" .. mine, ch)
  end
end

-- ---------------------------------------------------------------- versione via gilda
local warned, lastReply = false, 0
local function announce()
  if not (C_ChatInfo and C_ChatInfo.SendAddonMessage) or not IsInGuild() then return end
  if IsInInstance and IsInInstance() then return end
  pcall(C_ChatInfo.SendAddonMessage, PREFIX, "V:" .. tostring(DATA.version), "GUILD")
end

-- ---------------------------------------------------------------- eventi
local ev = CreateFrame("Frame")
pcall(ev.RegisterEvent, ev, "PLAYER_LOGIN")
pcall(ev.RegisterEvent, ev, "PLAYER_ENTERING_WORLD")
pcall(ev.RegisterEvent, ev, "CHAT_MSG_ADDON")
pcall(ev.RegisterEvent, ev, "AUCTION_HOUSE_SHOW")
pcall(ev.RegisterEvent, ev, "AUCTION_HOUSE_CLOSED")
pcall(ev.RegisterEvent, ev, "BAG_UPDATE_DELAYED")
pcall(ev.RegisterEvent, ev, "PLAYER_EQUIPMENT_CHANGED")
pcall(ev.RegisterEvent, ev, "GET_ITEM_INFO_RECEIVED")
pcall(ev.RegisterEvent, ev, "START_LOOT_ROLL")
pcall(ev.RegisterEvent, ev, "MERCHANT_SHOW")
pcall(ev.RegisterEvent, ev, "MERCHANT_UPDATE")
pcall(ev.RegisterEvent, ev, "NAME_PLATE_UNIT_ADDED")
pcall(ev.RegisterEvent, ev, "QUEST_DETAIL")
pcall(ev.RegisterEvent, ev, "GOSSIP_SHOW")
pcall(ev.RegisterEvent, ev, "COMMODITY_SEARCH_RESULTS_UPDATED")
pcall(ev.RegisterEvent, ev, "ITEM_SEARCH_RESULTS_UPDATED")

ev:SetScript("OnEvent", function(_, event, a1, a2, a3, a4)
  if event == "PLAYER_LOGIN" then
    local okLdb, hasLdb, dbi = pcall(registerLDB)
    local okIcon, errIcon = true, nil
    if not (okLdb and hasLdb) then okIcon, errIcon = pcall(minimapButton)
    else
      -- se l'interfaccia non mostra l'icona LibDBIcon, metto anche la mia
      C_Timer.After(3, function()
        local btn = dbi and dbi.GetMinimapButton and dbi:GetMinimapButton("BiStrot")
        if not BiStrotDB.hideIcon and not (btn and btn:IsVisible()) and not BiStrotMinimapButton then pcall(minimapButton) end
      end)
    end
    if not okIcon then msg("icona della minimappa non disponibile: " .. tostring(errIcon)) end
    msg("pronto (dati " .. tostring(DATA.version) .. "). Scrivi /bistrot oppure clicca l'icona sulla minimappa.")
    if not BiStrotData then msg("|cffe06060Data.lua non caricato|r: riscarica lo zip dal sito.") end
    if C_ChatInfo and C_ChatInfo.RegisterAddonMessagePrefix then C_ChatInfo.RegisterAddonMessagePrefix(PREFIX) end
    C_Timer.After(15, announce)
    if (DATA.version or 0) > 0 then
      local y, m, d = tostring(DATA.version):match("^(%d%d%d%d)(%d%d)(%d%d)")
      local age = y and (time() - time({ year = tonumber(y), month = tonumber(m), day = tonumber(d), hour = 12 })) / 86400 or 0
      if age > 14 then msg("i dati hanno più di due settimane: riscarica l'addon da " .. SITE) end
    end
  elseif event == "PLAYER_ENTERING_WORLD" then
    local inInst, kind = IsInInstance()
    if inInst and kind == "raid" then
      C_Timer.After(5, function()
        local spec = currentSpec()
        if not spec then return end
        local missing = 0
        for _, c in ipairs(spec.consumables or {}) do
          local n = 0
          for _, id in ipairs(c.ids) do n = n + itemCount(id) end
          if n == 0 then missing = missing + 1 end
        end
        if missing > 0 then msg("ti mancano " .. missing .. " consumabili consigliati. /bistrot per la lista.") end
      end)
    end
  elseif event == "START_LOOT_ROLL" then
    pcall(onLootRoll, a1)
  elseif event == "MERCHANT_SHOW" then
    C_Timer.After(0.3, function() pcall(merchantScan) end)
  elseif event == "MERCHANT_UPDATE" then
    pcall(merchantGlow)
  elseif event == "NAME_PLATE_UNIT_ADDED" then
    pcall(markPlate, a1)
  elseif event == "QUEST_DETAIL" or event == "GOSSIP_SHOW" then
    local needs = npcNeeds(npcIdOf(UnitGUID("npc")))
    if needs then
      for _, n in ipairs(needs) do
        if n.kind == "q" then msg("da qui parte \"" .. (DATA.quests and DATA.quests[n.quest] or "la quest") .. "\" per il tuo " .. n.status .. ": " .. itemLink(n.item)) end
      end
    end
  elseif event == "CHAT_MSG_ADDON" then
    if a1 ~= PREFIX then return end
    local lid, lst = (a2 or ""):match("^L:(%d+):(.*)$")
    if lid then
      local who = (a4 or ""):gsub("%-.*", "")
      if who ~= UnitName("player") then noteRoll(tonumber(lid), who, lst) end
      return
    end
    local v = tonumber((a2 or ""):match("^V:(%d+)"))
    if not v then return end
    local mine = DATA.version or 0
    if v > mine and not warned then
      warned = true
      local who = (a4 or ""):gsub("%-.*", "")
      msg("c'è una versione più nuova dei dati (" .. who .. " ce l'ha). Riscarica l'addon da " .. SITE)
    elseif v < mine and time() - lastReply > 600 then
      lastReply = time()
      C_Timer.After(math.random(2, 10), announce)
    end
  elseif event == "AUCTION_HOUSE_SHOW" then
    scan.open = true
    refresh()
  elseif event == "AUCTION_HOUSE_CLOSED" then
    scan.open = false
    scan.queue = {}
    scan.busy = nil
    refresh()
  elseif event == "COMMODITY_SEARCH_RESULTS_UPDATED" then
    local id = a1
    if not id or id ~= scan.busy then return end
    local p
    local ok, info = pcall(C_AuctionHouse.GetCommoditySearchResultInfo, id, 1)
    if ok and info then p = info.unitPrice end
    savePrice(id, p)
  elseif event == "ITEM_SEARCH_RESULTS_UPDATED" then
    local key = a1
    local id = key and key.itemID
    if not id or id ~= scan.busy then return end
    local p
    local ok, info = pcall(C_AuctionHouse.GetItemSearchResultInfo, key, 1)
    if ok and info then p = info.buyoutAmount or info.bidAmount end
    savePrice(id, p)
  elseif event == "BAG_UPDATE_DELAYED" or event == "PLAYER_EQUIPMENT_CHANGED" then
    refresh()
  elseif event == "GET_ITEM_INFO_RECEIVED" then
    -- nomi degli oggetti appena arrivati dal server: un solo aggiornamento ogni mezzo secondo
    if frame and frame:IsShown() and not ev.pending then
      ev.pending = true
      C_Timer.After(0.5, function() ev.pending = nil; refresh() end)
    end
  end
end)
