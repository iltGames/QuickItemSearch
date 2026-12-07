const fs = require("node:fs");
const path = require("node:path");

const [recipeDirectory] = process.argv.slice(2);
if (!recipeDirectory) {
    throw new Error("Usage: node scripts/Generate-RecipeIndex.cjs <CraftingPath/Data>");
}

const professions = {
    Alchemy: "Alchemy",
    Blacksmithing: "Blacksmithing",
    Cooking: "Cooking",
    Enchanting: "Enchanting",
    Engineering: "Engineering",
    FirstAid: "First Aid",
    Leatherworking: "Leatherworking",
    Tailoring: "Tailoring",
};
// Crafting Path marks these recipes as gone. Keep their client skill-up
// thresholds without inferring a learning requirement from the colors.
const firstAidWithUnconfirmedSources = new Set([
    10841, // Heavy Mageweave Bandage
    18629, // Runecloth Bandage
    18630, // Heavy Runecloth Bandage
]);
function formatReagents(reagents) {
    return reagents.map(([id, quantity]) => "{ " + id + ", " + quantity + " }").join(", ");
}

const rows = [];
for (const [file, profession] of Object.entries(professions)) {
    const data = fs.readFileSync(path.join(recipeDirectory, file + ".lua"), "utf8");
    for (const [, id, name, fields] of data.matchAll(/^\s*\[(\d+)\] = \{ name = ("(?:[^"\\]|\\.)*"),([^\r\n]*)/gm)) {
        const includeUnconfirmed = file === "FirstAid" && firstAidWithUnconfirmedSources.has(Number(id));
        if (!includeUnconfirmed && /\bgone = true\b/.test(fields)) continue;
        const skill = fields.match(/\btrain = (\d+)/)?.[1] ?? (/\bbasic = true\b/.test(fields) ? "1" : "false");
        const output = fields.match(/\bout = \{\s*(\d+),/)?.[1];
        const scroll = fields.match(/\bscroll = (\d+)/)?.[1];
        const reagents = fields.match(/\br = \{((?:\s*\{\s*\d+\s*,\s*\d+\s*\}\s*,?)*\s*)\}/)?.[1];
        if (fields.includes("r = {") && reagents === undefined) throw new Error(`Invalid reagents for recipe ${id}.`);
        const quantities = new Map();
        for (const [, itemID, count] of (reagents || "").matchAll(/\{\s*(\d+)\s*,\s*(\d+)\s*\}/g)) {
            const quantity = Number(count);
            if (Number(itemID) < 1 || quantity < 1) throw new Error("Invalid reagent quantity or item for recipe " + id + ".");
            quantities.set(itemID, (quantities.get(itemID) ?? 0) + quantity);
        }
        const colors = fields.match(/\bt = \{\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\s*\}/);
        if (!colors) throw new Error(`Missing skill thresholds for recipe ${id}.`);
        const [, orange, yellow, green, gray] = colors;
        const learn = !includeUnconfirmed && skill === "false" && orange !== "1" ? orange : skill;
        const orangeThreshold = includeUnconfirmed ? orange : learn;
        const trainingSource = includeUnconfirmed ? ", classicArtisanFirstAid = true"
            : scroll ? `, learningItemID = ${scroll}` : "";
        rows.push(`    { ${id}, ${name}, "${profession}", ${learn}, ${output || "false"}, { ${formatReagents([...quantities])} }, { ${orangeThreshold}, ${yellow}, ${green}, ${gray} }${trainingSource} },`);
    }
}

// Additional recipe spells in the Forever 70938 SkillLineAbility table. The
// starting skill comes from trainer/recipe requirements when available.
// https://www.stillsixty.com/professions/mining
// https://www.stillsixty.com/camping
// Reagents: https://wowforevercompass.com/professions/mining/recipes/
// https://zephras.com/forever/enUS/camping/
const additional = [
    [2657, "Smelt Copper", "Mining", 1, 2840, [[2770, 1]], 25, 70],
    [3304, "Smelt Tin", "Mining", 65, 3576, [[2771, 1]], 50, 75],
    [2659, "Smelt Bronze", "Mining", 65, 2841, [[2840, 1], [3576, 1]], 65, 115],
    [2658, "Smelt Silver", "Mining", 75, 2842, [[2775, 1]], 100, 125],
    [3307, "Smelt Iron", "Mining", 125, 3575, [[2772, 1]], 130, 140],
    [3308, "Smelt Gold", "Mining", 155, 3577, [[2776, 1]], 170, 185],
    [3569, "Smelt Steel", "Mining", 165, 3859, [[3575, 1], [3857, 1]], 165, 165],
    [10097, "Smelt Mithril", "Mining", 175, 3860, [[3858, 1]], 175, 175],
    [14891, "Smelt Dark Iron", "Mining", 215, 11371, [[11370, 8]], 230, 230],
    [10098, "Smelt Truesilver", "Mining", 230, 6037, [[7911, 1]], 230, 230],
    [16153, "Smelt Thorium", "Mining", 250, 12359, [[10620, 1]], 250, 250],
    [1249637, "Smelt Azerothium", "Mining", 275, 249726, [[249426, 2], [3857, 1]], 275, 275],
    [22967, "Smelt Elementium", "Mining", 295, 17771, [[18562, 1], [12360, 10], [17010, 1], [18567, 3]], 310, 320],
    [1306126, "Smelt Heavy Thorium", "Mining", 300, 251291, [[248815, 1]], 300, 315],
    [1213638, "Smelt Obsidian-Infused Thorium Bar", "Mining", false, 234003, [[12655, 2], [22203, 2]], 315, 330],
    [1230161, "Lodestone", "Mining", 20, 279960, [[2835, 1], [2840, 1]], 20, 20],
    [1262975, "Rock Garden", "Mining", 140, 279948, [[2838, 2], [2772, 1], [2842, 1]], 140, 140],
    [1263071, "Molten Foundry", "Mining", 300, 279952, [[12359, 5], [12365, 2], [6037, 1]], 300, 300],
    [1229705, "Incense Candle", "Herbalism", 20, 279962, [[2447, 1], [765, 1]], 20, 20],
    [1262980, "Greenhouse", "Herbalism", 140, 279964, [[4470, 2], [8836, 1], [8831, 1]], 140, 140],
    [1263070, "Seed Hybridizer", "Herbalism", 300, 279947, [[13465, 4], [8925, 1], [14047, 2]], 300, 300],
    [1229517, "Camp Chair", "Skinning", 20, 279979, [[2318, 3], [4470, 2]], 20, 20],
    [1262985, "Field Guide", "Skinning", 140, 279969, [[2319, 3], [5784, 2], [2321, 1]], 140, 140],
    [1262982, "Trapper's Workbench", "Skinning", 300, 279938, [[4470, 2], [4234, 4], [3575, 1]], 300, 300],
    [1229745, "Fish Bowl", "Fishing", 20, 279967, [[6291, 1], [3371, 1]], 20, 20],
    [1262990, "Fishing Rack", "Fishing", 140, 279965, [[4470, 2], [8925, 1], [8365, 2]], 140, 140],
    [1262998, "Fishing Hut", "Fishing", 300, 279966, [[4470, 5], [14048, 2], [273295, 1]], 300, 300],
];
for (const [id, name, profession, learn, output, reagents, yellow, gray] of additional) {
    const green = Math.floor((yellow + gray) / 2);
    rows.push(`    { ${id}, ${JSON.stringify(name)}, "${profession}", ${learn}, ${output}, { ${formatReagents(reagents)} }, { ${learn}, ${yellow}, ${green}, ${gray} } },`);
}
if (rows.length < 200) throw new Error("Recipe index is unexpectedly small.");

const output = path.join(__dirname, "..", "RecipeIndex.lua");
fs.writeFileSync(output, [
    "-- Generated by scripts/Generate-RecipeIndex.cjs from Crafting Path and Forever client data.",
    "-- Spell ID, name, profession, minimum skill, output item ID, {item ID, quantity} reagent pairs, skill-up thresholds, and optional learning source.",
    "local _, addon = ...",
    "addon.recipes = {",
    ...rows,
    "}",
    "",
].join("\n"));
console.log(`Wrote ${rows.length} recipes to ${output}.`);
