// Cross-file consistency check for the generated packs.
const fs = require("fs"), path = require("path");
const BP = path.join(__dirname, "..", "bedrock", "UW_BP"), RP = path.join(__dirname, "..", "bedrock", "UW_RP");
const walk = (d) => fs.readdirSync(d).flatMap((f) => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : [p]; });
const J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const ids = new Set(), problems = [];
for (const f of walk(path.join(BP, "items"))) ids.add(J(f)["minecraft:item"].description.identifier);
for (const f of walk(path.join(BP, "blocks"))) ids.add(J(f)["minecraft:block"].description.identifier);
for (const f of walk(path.join(BP, "entities"))) ids.add(J(f)["minecraft:entity"].description.identifier);
for (const f of walk(path.join(BP, "features"))) ids.add(Object.values(J(f))[1].description.identifier);
const scan = (dir, ext) => { for (const f of walk(dir).filter((x) => x.endsWith(ext))) { const t = fs.readFileSync(f, "utf8"); for (const m of t.matchAll(/"(uw:[a-z0-9_]+)"/g)) if (!ids.has(m[1]) && !/^uw:(set_species|sleep|wake|sit|stand|play|stop|on_graze|make_baby|asleep|sitting|baby|adult|species|init|skin|gender|size|anim|angry|sleeping|open|food|age|stage|hatched|[a-z_]+_rule$)/.test(m[1])) problems.push(`${path.relative(BP, f)}: unknown ${m[1]}`); } };
scan(path.join(BP, "recipes"), ".json"); scan(path.join(BP, "loot_tables"), ".json"); scan(path.join(BP, "spawn_rules"), ".json"); scan(path.join(BP, "features"), ".json"); scan(path.join(BP, "scripts"), ".js");
// loot table paths
for (const f of walk(path.join(BP, "blocks"))) { const l = J(f)["minecraft:block"].components["minecraft:loot"]; if (l && !fs.existsSync(path.join(BP, l))) problems.push(`missing loot ${l}`); }
// textures / geometry
const items = J(path.join(RP, "textures", "item_texture.json")).texture_data, terr = J(path.join(RP, "textures", "terrain_texture.json")).texture_data;
const geos = new Set(walk(path.join(RP, "models")).flatMap((f) => (J(f)["minecraft:geometry"] || []).map((g) => g.description.identifier)));
for (const f of walk(path.join(BP, "items"))) { const ic = J(f)["minecraft:item"].components["minecraft:icon"]; if (!items[ic]) problems.push(`icon ${ic}`); }
for (const f of walk(path.join(BP, "blocks"))) { const b = J(f)["minecraft:block"]; for (const c of [b.components, ...(b.permutations || []).map((p) => p.components)]) { if (c["minecraft:geometry"] && !geos.has(c["minecraft:geometry"])) problems.push(`geo ${c["minecraft:geometry"]}`); for (const m of Object.values(c["minecraft:material_instances"] || {})) if (!terr[m.texture]) problems.push(`terrain ${m.texture}`); } }
for (const t of [...Object.values(items), ...Object.values(terr)]) if (!fs.existsSync(path.join(RP, t.textures + ".png"))) problems.push(`file ${t.textures}`);
// lang
const lang = fs.readFileSync(path.join(RP, "texts", "en_US.lang"), "utf8");
for (const f of walk(path.join(BP, "items"))) { const k = J(f)["minecraft:item"].components["minecraft:display_name"].value; if (!lang.includes(k + "=")) problems.push(`lang ${k}`); }
console.log(`ids ${ids.size}, problems ${problems.length}`); console.log([...new Set(problems)].slice(0, 40).join("\n"));
