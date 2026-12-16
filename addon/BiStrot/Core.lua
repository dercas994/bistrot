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
    out[#out + 1] = { row = row, status = status, current = current }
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

local function queueScan()
  scan.queue = {}
  local seen = {}
  for _, row in ipairs(craftRows()) do
    if not seen[row.id] then seen[row.id] = true; table.insert(scan.queue, row.id) end
    for _, m in ipairs(row.craft) do
      if not seen[m[1]] then seen[m[1]] = true; table.insert(scan.queue, m[1]) end
    end
  end
  return #scan.queue
end

local refresh -- definita più sotto (finestra)
local setLines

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
local frame, body, tabs, curTab = nil, nil, {}, "cons"

local function line(t, s) t[#t + 1] = s end

local function textCons(spec)
  local t = {}
  if #(spec.consumables or {}) == 0 then
    line(t, GREY .. "La guida Wowhead di questa specializzazione non ha una lista di consumabili.|r")
    return table.concat(t, "\n"), 0
  end
  local group, missing = nil, 0
  for _, c in ipairs(spec.consumables) do
    if c.group ~= group then group = c.group; line(t, " "); line(t, GOLD .. (group ~= "" and group or "Consumabili") .. "|r") end
    local n = 0
    for _, id in ipairs(c.ids) do n = n + itemCount(id) end
    local name = itemLink(c.ids[1])
    if n > 0 then
      line(t, GREEN .. "  " .. OK .. " " .. name .. "|r  x" .. n)
    else
      missing = missing + 1
      line(t, RED .. "  " .. NO .. " " .. name .. "|r")
    end
  end
  line(t, " ")
  line(t, GREY .. "Conta borse e banca (la banca dopo averla aperta almeno una volta).|r")
  return table.concat(t, "\n"), missing
end

local function textBis(spec)
  local t = {}
  local set = currentSet(spec)
  if not set then return GREY .. "Nessuna lista BiS per questa specializzazione.|r" end
  local rows = analyse(spec, set)
  local ok, total = 0, 0
  for _, r in ipairs(rows) do if r.status ~= "skip" then total = total + 1; if r.status == "ok" then ok = ok + 1 end end end
  line(t, GOLD .. "Lista: " .. set.name .. "|r   " .. ok .. "/" .. total .. " pezzi BiS")
  if promotedFrom then line(t, GREEN .. "Hai completato " .. promotedFrom .. ": ti mostro la lista successiva.|r") end
  line(t, " ")
  for _, r in ipairs(rows) do
    local slot = SLOT_IT[r.row.slot] or r.row.slot
    if r.status == "ok" then
      line(t, OK .. " " .. GREEN .. slot .. ":|r " .. itemLink(r.row.id))
    elseif r.status == "skip" then
      line(t, GREY .. "- " .. slot .. ": arma a due mani|r")
    elseif r.status == "close" then
      line(t, MID .. " " .. YELLOW .. slot .. ":|r " .. itemLink(r.row.id) .. GREY .. "  (hai|r " .. itemLink(r.current) .. GREY .. ", " .. spec.rank[r.current] .. ")|r")
    else
      line(t, NO .. " " .. RED .. slot .. ":|r " .. itemLink(r.row.id) .. (r.row.craft and GREY .. "  (da craftare)|r" or ""))
    end
  end
  -- incantamenti consigliati dalla guida (pianificatore Wowhead) sui pezzi che indossi
  local ench = {}
  for _, r in ipairs(rows) do
    if r.row.ench and r.current then
      for _, inv in ipairs(SLOT_INV[r.row.slot] or {}) do
        if GetInventoryItemID("player", inv) == r.current then
          local link = GetInventoryItemLink("player", inv)
          local e = link and link:match("item:%d+:(%d*)")
          local has = e and e ~= "" and e ~= "0"
          local name = (C_Spell and C_Spell.GetSpellName and C_Spell.GetSpellName(r.row.ench))
            or (GetSpellInfo and GetSpellInfo(r.row.ench)) or GetItemInfo(r.row.ench) or ("incantamento " .. r.row.ench)
          ench[#ench + 1] = { slot = SLOT_IT[r.row.slot] or r.row.slot, has = has, name = name }
          break
        end
      end
    end
  end
  if #ench > 0 then
    line(t, " ")
    line(t, GOLD .. "Incantamenti|r")
    for _, e in ipairs(ench) do
      if e.has then line(t, OK .. " " .. GREEN .. e.slot .. ":|r incantato" .. GREY .. "  (la guida usa " .. e.name .. ")|r")
      else line(t, NO .. " " .. RED .. e.slot .. ": manca|r - consigliato " .. e.name) end
    end
  end
  line(t, " ")
  line(t, GREY .. "Dove prenderli, quest e dungeon: " .. SITE .. "|r")
  return table.concat(t, "\n")
end

-- ---------------------------------------------------------------- talenti
local function myTalents()
  if not GetNumTalents or not GetTalentInfo then return nil end
  local trees = {}
  for tab = 1, 3 do
    local list = {}
    local ok, n = pcall(GetNumTalents, tab)
    if not ok or not n then return nil end
    for i = 1, n do
      local name, _, tier, col, rank, maxRank = GetTalentInfo(tab, i)
      if name then list[#list + 1] = { name = name, tier = tier or 0, col = col or 0, rank = rank or 0, max = maxRank or 0 } end
    end
    table.sort(list, function(a, b) if a.tier ~= b.tier then return a.tier < b.tier end return a.col < b.col end)
    trees[tab] = list
  end
  return trees
end

local function textTalents(spec)
  local t = {}
  if not spec.builds or #spec.builds == 0 then
    line(t, GREY .. "Le build di questa specializzazione non sono ancora nei dati: premi \"Aggiorna i BiS\" sul sito e riscarica l'addon.|r")
    return table.concat(t, "\n")
  end
  local mine = myTalents()
  if not mine then
    line(t, GREY .. "Non riesco a leggere i tuoi talenti da qui. Build della guida:|r")
    for _, b in ipairs(spec.builds) do line(t, "  - " .. b.name) end
    return table.concat(t, "\n")
  end
  -- build più vicina ai tuoi talenti
  local best, bestDiff
  for _, b in ipairs(spec.builds) do
    local diff = 0
    for tab = 1, 3 do
      local code = b.trees[tab] or ""
      for i, tl in ipairs(mine[tab]) do
        local want = tonumber(code:sub(i, i)) or 0
        diff = diff + math.abs(want - tl.rank)
      end
    end
    if not bestDiff or diff < bestDiff then best, bestDiff = b, diff end
  end
  line(t, GOLD .. "Build più vicina: " .. best.name .. "|r")
  if bestDiff == 0 then line(t, GREEN .. "Hai esattamente questa build.|r") end
  local add, rem = {}, {}
  for tab = 1, 3 do
    local code = best.trees[tab] or ""
    for i, tl in ipairs(mine[tab]) do
      local want = tonumber(code:sub(i, i)) or 0
      if tl.rank < want then add[#add + 1] = tl.name .. " " .. tl.rank .. "->" .. want end
      if tl.rank > want then rem[#rem + 1] = tl.name .. " " .. tl.rank .. "->" .. want end
    end
  end
  if #add > 0 then line(t, " "); line(t, GREEN .. "Da aggiungere|r"); for _, x in ipairs(add) do line(t, "  + " .. x) end end
  if #rem > 0 then line(t, " "); line(t, RED .. "Da togliere|r"); for _, x in ipairs(rem) do line(t, "  - " .. x) end end
  if #spec.builds > 1 then
    line(t, " ")
    line(t, GREY .. "Altre build della guida:|r")
    for _, b in ipairs(spec.builds) do if b ~= best then line(t, GREY .. "  - " .. b.name .. "|r") end end
  end
  return table.concat(t, "\n")
end

local function textCraft(spec)
  local t = {}
  local rows = craftRows()
  if #rows == 0 then
    line(t, GREY .. "Nessun pezzo da craftare che ti manca in questa lista.|r")
    return table.concat(t, "\n")
  end
  if not scan.open then line(t, GREY .. "Apri la casa d'aste e premi \"Aggiorna prezzi\" per leggere i prezzi.|r") end
  if Auctionator then line(t, GREY .. "Prezzi da Auctionator quando li ha.|r") end
  for _, row in ipairs(rows) do
    line(t, " ")
    line(t, itemLink(row.id) .. "  " .. GREY .. "(" .. (SLOT_IT[row.slot] or row.slot) .. ")|r")
    local total, known = 0, true
    for _, m in ipairs(row.craft) do
      local id, qty = m[1], m[2]
      local have = itemCount(id)
      local p = ahPrice(id)
      local need = math.max(0, qty - have)
      if need > 0 then
        if p then total = total + p * need else known = false end
      end
      local col = have >= qty and GREEN or RED
      line(t, "   " .. col .. have .. "/" .. qty .. "|r  " .. itemLink(id) .. (p and GREY .. "  " .. money(p) .. " cad.|r" or ""))
    end
    local finished = ahPrice(row.id)
    local cost = total > 0 and money(total) or (known and "0" or "?")
    line(t, "   Materiali da comprare: " .. cost .. (known and "" or GREY .. " (alcuni prezzi mancano)|r"))
    if finished then
      line(t, "   Pezzo finito in asta: " .. money(finished))
      if known then
        line(t, "   " .. (total < finished and GREEN .. "-> conviene craftarlo|r" or YELLOW .. "-> conviene comprarlo finito|r"))
      end
    end
  end
  return table.concat(t, "\n")
end

local function lineButton(i)
  local b = frame.lines[i]
  if b then return b end
  b = CreateFrame("Button", nil, frame.child)
  b:SetFrameLevel((frame.child:GetFrameLevel() or 1) + 1)
  b.fs = b:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
  b.fs:SetPoint("TOPLEFT")
  b.fs:SetWidth(450)
  b.fs:SetJustifyH("LEFT")
  if b.fs.SetWordWrap then b.fs:SetWordWrap(true) end
  b:SetScript("OnEnter", function(self)
    if not self.link then return end
    GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
    pcall(GameTooltip.SetHyperlink, GameTooltip, self.link)
    GameTooltip:Show()
  end)
  b:SetScript("OnLeave", function() GameTooltip:Hide() end)
  b:SetScript("OnClick", function(self)
    if self.full and IsModifiedClick and IsModifiedClick("CHATLINK") and ChatEdit_InsertLink then ChatEdit_InsertLink(self.full) end
  end)
  frame.lines[i] = b
  return b
end

setLines = function(text)
  local y, i = 0, 0
  for l in (text .. "\n"):gmatch("(.-)\n") do
    i = i + 1
    local b = lineButton(i)
    b.fs:SetText(l ~= "" and l or " ")
    b.full = l:match("(|c%x+|Hitem:.-|h.-|h|r)")
    b.link = l:match("|H(item:[^|]+)|h")
    local h = math.max(14, (b.fs:GetStringHeight() or 14) + 3)
    b:SetSize(450, h)
    b:ClearAllPoints()
    b:SetPoint("TOPLEFT", frame.child, "TOPLEFT", 0, -y)
    b:Show()
    y = y + h
  end
  for k = i + 1, #frame.lines do frame.lines[k]:Hide() end
  frame.child:SetHeight(math.max(10, y))
  frame.scroll:SetVerticalScroll(0)
end

local function doRefresh()
  local spec, list = currentSpec()
  if not spec then
    frame.head:SetText("Nessuna lista per la tua classe nei dati di BiStrot.")
    setLines("")
    return
  end
  local set = currentSet(spec)
  frame.head:SetText(GOLD .. (CLASS_IT[spec.class] or spec.class) .. " " .. title(spec.spec) .. (spec.variant and (" (" .. spec.variant .. ")") or "") ..
    "|r · " .. (set and set.name or "-"))
  local text
  if curTab == "cons" then text = textCons(spec)
  elseif curTab == "bis" then text = textBis(spec)
  elseif curTab == "tal" then text = textTalents(spec)
  else text = textCraft(spec) end
  setLines(text)
  frame.scanBtn:SetShown(curTab == "craft")
  frame.scanBtn:SetEnabled(scan.open and C_AuctionHouse ~= nil and not scan.busy)
  for k, b in pairs(tabs) do b:SetAlpha(k == curTab and 1 or 0.6) end
end

refresh = function()
  if not frame or not frame:IsShown() then return end
  local ok, err = pcall(doRefresh)
  if not ok then
    frame.head:SetText(RED .. "Errore|r - mandalo a chi ha fatto l'addon:")
    pcall(setLines, tostring(err))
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

local function cycleSet(dir)
  local spec = currentSpec()
  if not spec or #spec.sets < 2 then return end
  local _, i = currentSet(spec)
  i = (i - 1 + dir) % #spec.sets + 1
  local db = charDB()
  db.set, db.setPath = spec.sets[i].name, spec.path
  refresh()
end

local function button(parent, text, w, onClick)
  local b = CreateFrame("Button", nil, parent, "UIPanelButtonTemplate")
  b:SetSize(w, 22)
  b:SetText(text)
  b:SetScript("OnClick", onClick)
  return b
end

local function buildFrame()
  frame = CreateFrame("Frame", "BiStrotFrame", UIParent, "BasicFrameTemplateWithInset")
  frame:SetSize(500, 540)
  frame:SetPoint("CENTER")
  frame:SetMovable(true)
  frame:EnableMouse(true)
  frame:RegisterForDrag("LeftButton")
  frame:SetScript("OnDragStart", frame.StartMoving)
  frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
  frame:SetClampedToScreen(true)
  table.insert(UISpecialFrames, "BiStrotFrame")
  frame.title = frame:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
  frame.title:SetPoint("TOP", 0, -6)
  frame.title:SetText("BiStrot")

  frame.head = frame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
  frame.head:SetPoint("TOPLEFT", 14, -32)
  frame.head:SetPoint("RIGHT", -14, 0)
  frame.head:SetJustifyH("LEFT")

  local x = 12
  for _, def in ipairs({ { "cons", "Consumabili", 92 }, { "bis", "BiS", 44 }, { "tal", "Talenti", 64 }, { "craft", "Craft/asta", 78 } }) do
    local k = def[1]
    local b = button(frame, def[2], def[3], function() curTab = k; refresh() end)
    b:SetPoint("TOPLEFT", x, -52)
    tabs[k] = b
    x = x + def[3] + 4
  end
  local sp = button(frame, "Spec >", 66, function() cycleSpec(1) end)
  sp:SetPoint("TOPRIGHT", -12, -52)
  local ls = button(frame, "Lista >", 66, function() cycleSet(1) end)
  ls:SetPoint("RIGHT", sp, "LEFT", -4, 0)

  -- testo: una riga = un pulsante (tooltip dell'oggetto col mouse, shift-clic per linkarlo in chat)
  local scroll = CreateFrame("ScrollFrame", nil, frame)
  scroll:SetPoint("TOPLEFT", 14, -84)
  scroll:SetPoint("BOTTOMRIGHT", -14, 40)
  scroll:EnableMouseWheel(true)
  frame.child = CreateFrame("Frame", nil, scroll)
  frame.child:SetSize(460, 10)
  scroll:SetScrollChild(frame.child)
  scroll:SetScript("OnMouseWheel", function(self, d)
    local max = math.max(0, frame.child:GetHeight() - self:GetHeight())
    self:SetVerticalScroll(math.min(max, math.max(0, self:GetVerticalScroll() - d * 40)))
  end)
  frame.scroll = scroll
  frame.lines = {}
  -- sopra lo sfondo del riquadro interno (Inset) del template, che altrimenti copre il testo
  local inset = type(frame.Inset) == "table" and frame.Inset or nil
  local base = (inset and inset:GetFrameLevel()) or frame:GetFrameLevel() or 1
  scroll:SetFrameLevel(base + 5)
  frame.child:SetFrameLevel(base + 6)

  frame.scanBtn = button(frame, "Aggiorna prezzi", 130, function()
    if not scan.open then msg("apri prima la casa d'aste."); return end
    if Auctionator then msg("uso anche i prezzi di Auctionator.") end
    local n = queueScan()
    if n == 0 then msg("niente da cercare."); return end
    msg("cerco " .. n .. " prezzi in asta...")
    scanNext()
    refresh()
  end)
  frame.scanBtn:SetPoint("BOTTOMLEFT", 12, 10)
  frame.ver = frame:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
  frame.ver:SetPoint("BOTTOMRIGHT", -14, 14)
  frame.ver:SetText("dati " .. tostring(DATA.version))
  frame:SetScript("OnShow", refresh)
  frame:Hide()
end

local function toggle()
  local ok, err = pcall(function()
    if not frame then buildFrame() end
    if frame:IsShown() then frame:Hide() else frame:Show() end
  end)
  if not ok then msg("|cffe06060errore nell'aprire la finestra:|r " .. tostring(err)) end
end

-- usata anche dal menu addon della minimappa (AddonCompartment nel .toc)
function BiStrot_Toggle() toggle() end
function BiStrot_OnEnter(_, btn)
  GameTooltip:SetOwner(btn or UIParent, "ANCHOR_LEFT")
  GameTooltip:AddLine("BiStrot")
  GameTooltip:AddLine("Clic: apri/chiudi · trascina: sposta l'icona", 1, 1, 1)
  GameTooltip:Show()
end
function BiStrot_OnLeave() GameTooltip:Hide() end

-- ---------------------------------------------------------------- icona sulla minimappa
local function minimapButton()
  if not Minimap or BiStrotDB.hideIcon then return end
  local b = CreateFrame("Button", "BiStrotMinimapButton", Minimap)
  b:SetSize(32, 32)
  b:SetFrameStrata("MEDIUM")
  b:SetFrameLevel(8)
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
  local function place()
    local a = math.rad(BiStrotDB.iconAngle or 200)
    local r = (Minimap:GetWidth() / 2) + 6
    b:ClearAllPoints()
    b:SetPoint("CENTER", Minimap, "CENTER", math.cos(a) * r, math.sin(a) * r)
  end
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
    for _, b in ipairs(frame.lines or {}) do if b:IsShown() then n = n + 1; first = first or b.fs:GetText() end end
    msg(("debug: righe %d, prima riga: %s, livelli finestra %d / testo %d / inset %s, area %dx%d"):format(n, tostring(first), frame:GetFrameLevel() or 0,
      frame.scroll:GetFrameLevel() or 0, type(frame.Inset) == "table" and frame.Inset:GetFrameLevel() or "-", frame.scroll:GetWidth() or 0, frame.scroll:GetHeight() or 0))
    return
  end
  if arg == "icona" then
    BiStrotDB.hideIcon = not BiStrotDB.hideIcon
    if BiStrotMinimapButton then BiStrotMinimapButton:SetShown(not BiStrotDB.hideIcon) elseif not BiStrotDB.hideIcon then minimapButton() end
    msg(BiStrotDB.hideIcon and "icona della minimappa nascosta (/bis icona per rimetterla)." or "icona della minimappa visibile.")
    return
  end
  toggle()
  if arg == "talenti" then arg = "tal" end
  if arg == "bis" or arg == "craft" or arg == "cons" or arg == "tal" then curTab = arg; refresh() end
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

-- Segno sopra la testa (stella) la prima volta che ci passi sopra col mouse, se sei da solo o capogruppo
local marked = {}
local function markMouseover()
  local guid = UnitGUID("mouseover")
  local id = npcIdOf(guid)
  if not id or marked[guid] or not npcNeeds(id) then return end
  if IsInGroup() and not (UnitIsGroupLeader("player") or UnitIsGroupAssistant("player")) then return end
  if GetRaidTargetIndex("mouseover") then return end
  marked[guid] = true
  SetRaidTarget("mouseover", 1)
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
pcall(ev.RegisterEvent, ev, "UPDATE_MOUSEOVER_UNIT")
pcall(ev.RegisterEvent, ev, "QUEST_DETAIL")
pcall(ev.RegisterEvent, ev, "GOSSIP_SHOW")
pcall(ev.RegisterEvent, ev, "COMMODITY_SEARCH_RESULTS_UPDATED")
pcall(ev.RegisterEvent, ev, "ITEM_SEARCH_RESULTS_UPDATED")

ev:SetScript("OnEvent", function(_, event, a1, a2, a3, a4)
  if event == "PLAYER_LOGIN" then
    local okIcon, errIcon = pcall(minimapButton)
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
        local _, missing = textCons(spec)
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
  elseif event == "UPDATE_MOUSEOVER_UNIT" then
    if not (InCombatLockdown and InCombatLockdown()) then pcall(markMouseover) end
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
