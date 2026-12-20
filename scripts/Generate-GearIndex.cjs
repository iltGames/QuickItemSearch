const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");

const { positionals: [itemSparsePath, ...cachePaths], values } = parseArgs({
    allowPositionals: true,
    options: { "ptr-only": { type: "boolean" } },
});
if (!itemSparsePath || cachePaths.length === 0) {
    throw new Error("Usage: node scripts/Generate-GearIndex.cjs <ItemSparse.db2|ItemSparse.csv> <DBCache.bin> [more caches] [--ptr-only]");
}

const BUILD = 71542;
const ITEM_SPARSE_HASH = 0x919be54e;
// ItemSparse layout 6FCC3191 in WoWDBDefs. Offsets are relative to the end
// of the five inline localized strings in both sparse records and hotfixes.
const STAT_TYPES = 116;
const ITEM_NAME_DESCRIPTION = 248;
const PTR_ONLY_DESCRIPTION = 14451;
const ITEM_LEVEL = 280;
const BONDING = 293;
const REQUIRED_LEVEL = 298;
const INVENTORY_TYPE = 299;
const QUALITY = 300;
const RECORD_BYTES = 302;
const SECTION = 204;
// Bit positions shared with GearSearch.lua. Multiple client IDs can represent
// the same searchable stat, such as a generic or school-specific hit rating.
const statBits = {
    3: 1, 4: 2, 5: 4, 6: 8, 7: 16,
    45: 32, 41: 64, 42: 128,
    16: 256, 17: 256, 18: 256, 31: 256,
    19: 512, 20: 512, 21: 512, 32: 512,
    28: 1024, 29: 1024, 30: 1024, 36: 1024,
    37: 2048, 12: 4096, 13: 8192, 14: 16384, 15: 32768,
    48: 65536, 38: 131072, 39: 262144, 43: 524288,
    47: 1048576, 44: 2097152, 35: 4194304, 50: 8388608,
    46: 16777216, 51: 33554432, 52: 67108864, 54: 134217728,
    55: 268435456, 56: 536870912, 53: 1073741824,
    71: 7, 72: 3, 73: 5, 74: 6,
};

const names = new Map();
const gear = new Map();
const ptrItems = new Set();
function indexItem(id, displayName, description, equipment) {
    const name = displayName.trim();
    if (name) names.set(id, name);
    else names.delete(id);

    if (description === PTR_ONLY_DESCRIPTION) ptrItems.add(id);
    else ptrItems.delete(id);

    const slot = equipment[0];
    if (slot > 0 && slot <= 28) gear.set(id, equipment);
    else gear.delete(id);
}

function readItem(buffer, id, start, end) {
    let fields = start;
    let displayStart;
    for (let i = 0; i < 5; i++) {
        displayStart = fields;
        const terminator = buffer.indexOf(0, fields);
        if (terminator < 0 || terminator >= end) throw new Error(`Invalid item strings for ${id}`);
        fields = terminator + 1;
    }
    if (end - fields < RECORD_BYTES) throw new Error(`Truncated item record for ${id}`);

    let stats = 0;
    for (let i = 0; i < 10; i++) {
        const stat = buffer.readInt32LE(fields + STAT_TYPES + i * 4);
        stats |= statBits[stat] || 0;
    }
    // The fifth string is Display_lang, the English item name.
    const name = buffer.toString("utf8", displayStart, fields - 1);
    indexItem(id, name, buffer.readUInt16LE(fields + ITEM_NAME_DESCRIPTION), [
        buffer.readInt8(fields + INVENTORY_TYPE),
        buffer.readInt8(fields + REQUIRED_LEVEL),
        stats,
        buffer.readUInt8(fields + QUALITY),
        buffer.readUInt8(fields + BONDING),
        buffer.readUInt16LE(fields + ITEM_LEVEL),
    ]);
}

function readClientTable(base) {
    if (base.toString("ascii", 0, 4) !== "WDC5" ||
        base.readUInt32LE(152) !== ITEM_SPARSE_HASH ||
        base.readUInt32LE(156) !== 0x6fcc3191) {
        throw new Error("Expected the Forever ItemSparse layout 6FCC3191.");
    }
    // The public sparse records are in the first section.
    const count = base.readUInt32LE(SECTION + 32);
    const copyCount = base.readUInt32LE(SECTION + 36);
    const copies = base.readUInt32LE(SECTION + 20) + base.readUInt32LE(SECTION + 24);
    const offsets = copies + copyCount * 8;
    const ids = offsets + count * 6;
    for (let i = 0; i < count; i++) {
        const offset = offsets + i * 6;
        const start = base.readUInt32LE(offset);
        const end = start + base.readUInt16LE(offset + 4);
        readItem(base, base.readUInt32LE(ids + i * 4), start, end);
    }
    for (let i = 0; i < copyCount; i++) {
        const offset = copies + i * 8;
        const id = base.readUInt32LE(offset);
        const originalID = base.readUInt32LE(offset + 4);
        const name = names.get(originalID);
        if (name) names.set(id, name);
        const original = gear.get(originalID);
        if (original) gear.set(id, original);
        if (ptrItems.has(originalID)) ptrItems.add(id);
    }
}

function* readCSVRows(csv) {
    // Keep commas, doubled quotes and line breaks inside quoted fields.
    const fieldPattern = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n|$)/gy;
    let row = [];
    while (fieldPattern.lastIndex < csv.length) {
        const offset = fieldPattern.lastIndex;
        const match = fieldPattern.exec(csv);
        if (!match) throw new Error(`Invalid ItemSparse CSV at character ${offset}.`);
        const [, field, separator] = match;
        row.push(field.startsWith('"') ? field.slice(1, -1).replace(/""/g, '"') : field);
        if (separator !== ",") {
            yield row;
            row = [];
        }
    }
    if (row.length) yield [...row, ""];
}

function readPublicTable(csv) {
    const rows = readCSVRows(csv);
    const header = rows.next().value;
    const column = name => {
        const index = header?.indexOf(name);
        if (!(index >= 0)) throw new Error(`Missing ItemSparse column ${name}.`);
        return index;
    };
    const id = column("ID");
    const display = column("Display_lang");
    const description = column("ItemNameDescriptionID");
    const slot = column("InventoryType");
    const requiredLevel = column("RequiredLevel");
    const quality = column("OverallQualityID");
    const bonding = column("Bonding");
    const itemLevel = column("ItemLevel");
    const statColumns = Array.from({ length: 10 }, (_, i) => column(`StatModifier_bonusStat_${i}`));
    for (const row of rows) {
        if (row.length !== header.length || !(Number(row[id]) > 0)) {
            throw new Error(`Invalid ItemSparse CSV row for item ${row[id]}.`);
        }
        const stats = statColumns.reduce((bits, index) => bits | (statBits[row[index]] || 0), 0);
        indexItem(Number(row[id]), row[display], Number(row[description]), [
            Number(row[slot]), Number(row[requiredLevel]), stats,
            Number(row[quality]), Number(row[bonding]), Number(row[itemLevel]),
        ]);
    }
}

if (path.extname(itemSparsePath).toLowerCase() === ".csv") {
    readPublicTable(fs.readFileSync(itemSparsePath, "utf8").replace(/^\uFEFF/, ""));
} else {
    readClientTable(fs.readFileSync(itemSparsePath));
}
console.log(`Read ${names.size} item names and ${gear.size} equipment entries from ItemSparse.`);

const hotfixes = new Map();
for (const cachePath of cachePaths) {
    const cache = fs.readFileSync(cachePath);
    if (cache.length < 44 || cache.toString("ascii", 0, 4) !== "XFTH" ||
        cache.readUInt32LE(4) !== 9 || cache.readUInt32LE(8) !== BUILD) {
        throw new Error(`Expected a Forever ${BUILD} hotfix cache at ${cachePath}.`);
    }
    for (let offset = 44; offset < cache.length;) {
        if (offset + 32 > cache.length || cache.toString("ascii", offset, offset + 4) !== "XFTH") {
            throw new Error(`Invalid hotfix record in ${cachePath}.`);
        }
        const start = offset + 32;
        const end = start + cache.readUInt32LE(offset + 24);
        if (end > cache.length) throw new Error(`Truncated hotfix record in ${cachePath}.`);
        if (cache.readUInt32LE(offset + 16) === ITEM_SPARSE_HASH) {
            const id = cache.readUInt32LE(offset + 20);
            const state = cache.readUInt32LE(offset + 28);
            const push = cache.readInt32LE(offset + 8);
            const previous = hotfixes.get(id);
            // Use the newest received revision. A pending or unavailable
            // record in one cache does not discard a payload from another.
            if ((state === 1 || state === 2) && (!previous || push >= previous.push)) {
                hotfixes.set(id, { cache, start, end, state, push });
            }
        }
        offset = end;
    }
}
for (const [id, { cache, start, end, state }] of hotfixes) {
    if (state === 1) {
        readItem(cache, id, start, end);
    } else {
        names.delete(id);
        gear.delete(id);
        ptrItems.delete(id);
    }
}

const root = path.join(__dirname, "..");
function writeIndex(file, field, description, lines) {
    const output = path.join(root, file);
    fs.writeFileSync(output, [
        `-- Generated by scripts/Generate-GearIndex.cjs from Forever ${BUILD} client data and hotfixes.`,
        `-- ${description}`,
        "local _, addon = ...",
        `addon.${field} = {`,
        ...lines,
        "}",
        "",
    ].join("\n"));
    console.log(`Wrote ${lines.length} entries to ${output}.`);
}

function quoteLua(name) {
    const escaped = name.replace(/["\\\x00-\x1f]/g, character => {
        if (character === '"' || character === "\\") return `\\${character}`;
        return `\\${String(character.charCodeAt(0)).padStart(3, "0")}`;
    });
    return `"${escaped}"`;
}

const ptrLines = [...ptrItems].sort((left, right) => left - right).map(id => `    [${id}] = true,`);
if (ptrLines.length === 0) throw new Error("No PTR Only descriptions found.");

if (!values["ptr-only"]) {
    const nameLines = [...names].sort(([left], [right]) => left - right)
        .map(([id, name]) => `    [${id}] = ${quoteLua(name)},`);
    const gearLines = [...gear].filter(([id]) => names.has(id)).sort(([left], [right]) => left - right)
        .map(([id, fields]) => `    [${id}] = { ${fields.join(", ")} },`);
    if (nameLines.length < 20000) throw new Error("Item index is unexpectedly small.");
    if (gearLines.length < 5000) throw new Error("Equipment index is unexpectedly small.");

    writeIndex("ItemIndex.lua", "index", "English item names.", nameLines);
    writeIndex("GearIndex.lua", "gear",
        "Fields are inventory type, required character level, stat flags, quality, bonding, and base item level.",
        gearLines);
}
writeIndex("PtrItemIndex.lua", "ptrOnly", "ItemNameDescription 14451 is the client tooltip label PTR Only.", ptrLines);
