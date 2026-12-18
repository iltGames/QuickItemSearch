local addonName, addon = ...
local recipesByOutput, recipesByReagent, recipesBySpell

local allStatsEnchants = { [13626] = true, [13700] = true, [13941] = true, [20025] = true }
local primaryStats = {
    agil = true, agi = true, agility = true,
    str = true, strength = true, sta = true, stam = true, stamina = true,
    int = true, intellect = true, spi = true, spirit = true,
}

local function NameRank(name, target, words, grantsAllStats)
    if name == target then return 3 end
    if name:find(target, 1, true) then return 2 end
    for _, word in ipairs(words) do
        local found
        for token in name:gmatch("%w+") do
            if token:sub(1, #word) == word then
                found = true
                break
            end
        end
        if not found and not (grantsAllStats and primaryStats[word]) then return 0 end
    end
    return 1
end

local function RecipeResult(recipe, rank)
    local id, name, profession, skill = unpack(recipe)
    local label = skill and (profession .. " " .. skill) or (profession .. " (skill unknown)")
    local trainingNote = recipe.classicArtisanFirstAid and addon.GetClassicArtisanFirstAidNote()
    return {
        id = id, name = name, kind = "spell", key = name:lower(), rank = rank, matchLabel = label, skill = skill,
        profession = profession, skillThresholds = recipe[7], trainingNote = trainingNote,
        learningItemID = recipe.learningItemID, recipe = recipe,
    }
end

local function ReadReagent(reagent)
    if type(reagent) == "table" then return reagent[1], reagent[2] end
    return reagent
end

local function ReadSavedPrice(lookup, itemID)
    if type(lookup) ~= "function" then return end
    local ok, price = pcall(lookup, addonName, itemID)
    if ok and type(price) == "number" and price > 0 and price < math.huge then return price end
end

local function FormatPrice(price)
    return C_CurrencyInfo.GetCoinTextureString(math.ceil(price), 12)
end

local function CraftingCostText(reagents, api)
    if not reagents or #reagents == 0 then return "no reagent data" end
    local total = 0
    for _, reagent in ipairs(reagents) do
        local itemID, quantity = ReadReagent(reagent)
        if not quantity then return "missing quantities" end
        local auction = ReadSavedPrice(api.GetAuctionPriceByItemID, itemID)
        local vendor = ReadSavedPrice(api.GetVendorPriceByItemID, itemID)
        local price = auction and vendor and math.min(auction, vendor) or auction or vendor
        if not price then return "missing prices" end
        total = total + price * quantity
    end
    return FormatPrice(total)
end

function addon.GetRecipePriceText(recipe)
    if not recipe or not addon.IsAutomaticSectionEnabled("Crafting cost") then return end
    local api = Auctionator and Auctionator.API and Auctionator.API.v1
    if not api or type(api.GetAuctionPriceByItemID) ~= "function" then return end
    local outputID, reagents = recipe[5], recipe[6]
    if not outputID and (not reagents or #reagents == 0) then return end

    local cost = "Cost / craft: " .. CraftingCostText(reagents, api)
    if not outputID then return cost end
    local sale = ReadSavedPrice(api.GetAuctionPriceByItemID, outputID)
    return cost .. "  ·  Sale / item: " .. (sale and FormatPrice(sale) or "no saved price")
end

local function IndexRecipes()
    if recipesByOutput then return end
    recipesByOutput, recipesByReagent, recipesBySpell = {}, {}, {}
    for _, recipe in ipairs(addon.recipes) do
        recipesBySpell[recipe[1]] = recipesBySpell[recipe[1]] or recipe
        local output = recipe[5]
        if output then
            local rows = recipesByOutput[output] or {}
            rows[#rows + 1] = RecipeResult(recipe, 3)
            recipesByOutput[output] = rows
        end
        for _, reagent in ipairs(recipe[6] or {}) do
            local id = ReadReagent(reagent)
            local recipes = recipesByReagent[id] or {}
            recipes[recipe] = true
            recipesByReagent[id] = recipes
        end
    end
end

function addon.GetItemRecipes(itemID)
    IndexRecipes()
    return recipesByOutput[itemID]
end

function addon.HasRecipesUsingItem(itemID)
    IndexRecipes()
    return recipesByReagent[itemID] ~= nil
end

function addon.GetRecipe(spellID)
    IndexRecipes()
    return recipesBySpell[spellID]
end

local function SortRecipeResults(results)
    table.sort(results, function(left, right)
        if left.rank ~= right.rank then return left.rank > right.rank end
        if left.key ~= right.key then return left.key < right.key end
        if left.id ~= right.id then return left.id < right.id end
        return left.matchLabel < right.matchLabel
    end)
end

function addon.FindRecipesUsingItems(items)
    IndexRecipes()
    local results, seen = {}, {}
    for _, item in ipairs(items) do
        for recipe in pairs(recipesByReagent[item.id] or {}) do
            if not seen[recipe] then
                seen[recipe] = true
                results[#results + 1] = RecipeResult(recipe, 1)
            end
        end
    end
    SortRecipeResults(results)
    return results
end

function addon.SearchRecipeUses(target, findItems)
    if target == "" then
        local seen, reagents = {}, {}
        for _, recipe in ipairs(addon.recipes) do
            for _, reagent in ipairs(recipe[6] or {}) do
                local id = ReadReagent(reagent)
                local name = addon.index[id]
                if name and not seen[id] and not addon.IsPTRItem(id) then
                    seen[id] = true
                    reagents[#reagents + 1] = { id = id, name = name, key = name:lower() }
                end
            end
        end
        table.sort(reagents, function(left, right)
            if left.key == right.key then return left.id < right.id end
            return left.key < right.key
        end)
        return reagents
    end
    if #target < 2 then return {}, "Enter a reagent name or item ID." end
    local itemID = tonumber(target:match("^%d+$") or target:match("^item:(%d+)$"))
    local items
    if itemID then
        items = { { id = itemID } }
    else
        local exactCount
        items, exactCount = findItems(target)
        if exactCount > 0 then
            for i = #items, exactCount + 1, -1 do items[i] = nil end
        end
    end
    local results = addon.FindRecipesUsingItems(items)
    if #results == 0 then return results, "No indexed recipes use this reagent." end
    return results, "Recipes using " .. ((itemID and addon.index[itemID] or target):gsub("|", "||"))
end

function addon.SearchRecipeDetails(spellID)
    local recipe = addon.GetRecipe(spellID)
    if not recipe then return {}, "No indexed recipe for this spell." end
    local sections = {}
    local showQuantities = addon.IsAutomaticSectionEnabled("Reagent quantities")
    local function AddItems(title, items)
        local rows = {}
        for _, item in ipairs(items) do
            local id, quantity = ReadReagent(item)
            if not addon.IsPTRItem(id) then
                rows[#rows + 1] = { id = id, name = addon.index[id], reagentQuantity = showQuantities and quantity or nil }
            end
        end
        if #rows > 0 then sections[#sections + 1] = { title = title, rows = rows } end
    end
    local learningItemID = recipe.learningItemID
    if learningItemID and addon.IsAutomaticSectionEnabled("Recipe sources") and not addon.IsPTRItem(learningItemID) then
        AddItems("Learn from", { learningItemID })
        local sources, hint = addon.SearchItemSources(learningItemID)
        if #sources == 0 then sources[1] = { kind = "text", name = hint } end
        sections[#sections + 1] = { title = "Recipe sources", rows = sources }
    end
    AddItems("Reagents", recipe[6] or {})
    if recipe[5] then AddItems("Crafted item", { recipe[5] }) end
    local first = table.remove(sections, 1)
    if not first then return {}, "No indexed reagents or crafted item." end
    sections.title = first.title
    local summary = recipe[2]:gsub("|", "||")
    local prices = addon.GetRecipePriceText(recipe)
    if prices then summary = summary .. "  ·  " .. prices end
    return first.rows, summary, nil, nil, sections
end

function addon.SearchRecipes(target, action, automatic, requiredProfession)
    local enchantsOnly = action == "enchant"
    local spellID = tonumber(target:match("^%d+$"))
    if not spellID and #target == 1 then
        return {}, "Enter at least two characters of a recipe name or a recipe spell ID."
    end
    local words = {}
    for word in target:gmatch("%w+") do words[#words + 1] = word end
    if #words == 0 and target ~= "" then return {}, "Enter a recipe name or a recipe spell ID." end

    local function Rank(text)
        if not automatic then return NameRank(text, target, words) end
        if text == target then return 3 end
        return text:find(target, 1, true) and 2 or 0
    end
    local results = {}
    for _, recipe in ipairs(addon.recipes) do
        local id, name, profession, _, outputID = unpack(recipe)
        if (not enchantsOnly or profession == "Enchanting")
            and (not requiredProfession or profession == requiredProfession) then
            local key = name:lower()
            local rank = spellID and (id == spellID and 3 or 0) or Rank(key)
            if automatic and profession:lower() == target then rank = 3 end
            if enchantsOnly and not spellID and rank == 0 and allStatsEnchants[id] then
                rank = NameRank(key, target, words, true)
            end
            local outputName = outputID and addon.index[outputID]
            if not spellID and rank < 3 and outputName then rank = math.max(rank, Rank(outputName:lower())) end
            if rank > 0 then results[#results + 1] = RecipeResult(recipe, rank) end
        end
    end
    SortRecipeResults(results)

    if #results == 0 then return results, enchantsOnly and "No matching enchanting recipes." or "No matching recipes." end
    if target == "" then return results end
    if #results == 1 then
        local result = results[1]
        local answer = result.skill and ("Requires " .. result.matchLabel .. ".") or "No recorded skill requirement for this recipe."
        return results, nil, answer
    end
    return results, "Recipes"
end
