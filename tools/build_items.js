// Items, blocks, recipes and flora world generation for the Untamed Wilds Bedrock port.
// Called from build.js with shared helpers (ctx). Sources: ModItems/ModBlock registries (tools/out/registry.txt),
// assets/untamedwilds/{models,blockstates,textures}, data/untamedwilds/{recipes,loot_tables}.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

module.exports = function buildItemsBlocks(ctx) {
  const { write, copy, readJSON, NS, BP, RP, ASSETS, DATA, javaLang, lang, warnings, scriptData, ROOT } = ctx;
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const title = (s) => s.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  const MODELS = path.join(ASSETS, "models");
  const TEX = path.join(ASSETS, "textures");
  const itemTextures = {}; // atlas key -> path
  const terrain = {};      // atlas key -> path
  const flipbooks = [];
  const blockSounds = {};
  const itemsOut = [];     // [id, json]
  const javaName = (kind, id) => javaLang[`${kind}.untamedwilds.${id}`];

  // ---------------------------------------------------------------- textures
  function texKeyOf(rel) { return `${NS}_` + rel.replace(/\//g, "_"); }
  const cropped = new Set();
  function addItemTexture(javaTex) { // "untamedwilds:item/spawn/x" -> atlas key
    const rel = javaTex.replace(/^untamedwilds:/, "").replace(/^item\//, "");
    const key = texKeyOf("item_" + rel);
    if (itemTextures[key]) return key;
    const src = path.join(TEX, "item", rel + ".png");
    const dst = path.join(RP, "textures", "items", NS, rel + ".png");
    if (!fs.existsSync(src)) { warnings.push(`missing item texture ${src}`); return key; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (fs.existsSync(src + ".mcmeta")) { execFileSync("python", [path.join(__dirname, "crop_frames.py"), "crop", src, dst]); cropped.add(rel); }
    else fs.copyFileSync(src, dst);
    itemTextures[key] = `textures/items/${NS}/${rel}`;
    return key;
  }
  function addBlockTexture(javaTex) { // "untamedwilds:block/flora/x" -> atlas key
    if (!javaTex.startsWith("untamedwilds:")) { // vanilla texture: Bedrock atlas keys differ, use a similar mod texture
      if (/jungle_log/.test(javaTex)) return addBlockTexture("untamedwilds:block/flora/cycad_trunk");
      const n = javaTex.replace(/^minecraft:/, "").replace(/^block\//, "");
      return n;
    }
    const rel = javaTex.replace(/^untamedwilds:/, "").replace(/^block\//, "");
    const key = texKeyOf(rel);
    if (terrain[key]) return key;
    const src = path.join(TEX, "block", rel + ".png");
    if (!fs.existsSync(src)) { warnings.push(`missing block texture ${src}`); return key; }
    copy(src, path.join(RP, "textures", "blocks", NS, rel + ".png"));
    terrain[key] = `textures/blocks/${NS}/${rel}`;
    if (fs.existsSync(src + ".mcmeta")) {
      const a = (readJSON(src + ".mcmeta").animation) || {};
      flipbooks.push({ flipbook_texture: `textures/blocks/${NS}/${rel}`, atlas_tile: key, ticks_per_frame: a.frametime || 1 });
    }
    return key;
  }

  // ---------------------------------------------------------------- Java block model -> Bedrock block geometry
  function loadModel(ref) {
    const name = ref.replace(/^minecraft:/, "");
    if (name.startsWith("untamedwilds:")) {
      const j = readJSON(path.join(MODELS, name.slice(13) + ".json"));
      const parent = j.parent ? loadModel(j.parent) : { textures: {}, elements: null };
      return { textures: Object.assign({}, parent.textures, j.textures || {}), elements: j.elements || parent.elements };
    }
    const cube = (t) => ({ from: [0, 0, 0], to: [16, 16, 16], faces: { down: { texture: t.down }, up: { texture: t.up }, north: { texture: t.side }, south: { texture: t.side }, west: { texture: t.side }, east: { texture: t.side } } });
    if (name === "block/cube_bottom_top") return { textures: {}, elements: [cube({ down: "#bottom", up: "#top", side: "#side" })] };
    if (name === "block/cube_all") return { textures: {}, elements: [cube({ down: "#all", up: "#all", side: "#all" })] };
    return { textures: {}, elements: null }; // block/block, block/thin_block, item/generated: display only
  }
  const geometries = {}; // model name -> {geoId, instances:{inst:texKey}}

  // Bedrock block geometry: every axis span <= 30 px and all boxes inside -14..30 px of the block corner
  // (x/z in geometry space: -22..22, y: -14..30). Rotated cubes count with both their rotated and unrotated corners.
  function cubeCorners(c) {
    const pts = [];
    for (const dx of [0, 1]) for (const dy of [0, 1]) for (const dz of [0, 1]) {
      let p = [c.origin[0] + dx * c.size[0], c.origin[1] + dy * c.size[1], c.origin[2] + dz * c.size[2]];
      if (c.rotation) {
        const ax = c.rotation.findIndex((v) => v !== 0), ang = (c.rotation[ax] * Math.PI) / 180, q = p.map((v, i) => v - c.pivot[i]);
        const [i, j] = ax === 0 ? [1, 2] : ax === 1 ? [2, 0] : [0, 1];
        const ci = q[i] * Math.cos(ang) - q[j] * Math.sin(ang), cj = q[i] * Math.sin(ang) + q[j] * Math.cos(ang);
        q[i] = ci; q[j] = cj; p = q.map((v, k) => v + c.pivot[k]);
      }
      pts.push(p);
      pts.push([c.origin[0] + dx * c.size[0], c.origin[1] + dy * c.size[1], c.origin[2] + dz * c.size[2]]); // the game also checks the unrotated box
    }
    return pts;
  }
  function fitBlockBounds(cubes, name) {
    if (!cubes.length) return;
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const c of cubes) for (const p of cubeCorners(c)) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    const span = Math.max(...hi.map((h, k) => h - lo[k]));
    const s = span > 29.9 ? 29.9 / span : 1;
    // scale about the bottom centre, then shift into range
    const L = lo.map((v, k) => v * s), H = hi.map((v) => v * s);
    const min = [-21.9, -13.9, -21.9], max = [21.9, 29.9, 21.9], off = [0, 0, 0];
    for (let k = 0; k < 3; k++) { if (L[k] < min[k]) off[k] = min[k] - L[k]; else if (H[k] > max[k]) off[k] = max[k] - H[k]; }
    if (s === 1 && off.every((v) => v === 0)) return;
    warnings.push(`block geometry ${name}: scaled ${r3(s)} shifted ${off.map(r3)} to fit Bedrock bounds`);
    for (const c of cubes) {
      c.origin = c.origin.map((v, k) => r3(v * s + off[k])); c.size = c.size.map((v) => r3(v * s));
      if (c.pivot) c.pivot = c.pivot.map((v, k) => r3(v * s + off[k]));
    }
  }
  function geometryOf(modelName) {
    if (geometries[modelName]) return geometries[modelName];
    const m = loadModel(`untamedwilds:block/${modelName}`);
    const resolve = (t) => { let n = 0; while (t && t.startsWith("#") && n++ < 10) t = m.textures[t.slice(1)]; return t; };
    const instances = {}; const instOf = {};
    const inst = (tex) => {
      if (instOf[tex]) return instOf[tex];
      const key = addBlockTexture(tex);
      const name = Object.keys(instances).length === 0 ? "*" : "t" + Object.keys(instances).length;
      instances[name] = key; instOf[tex] = name; return name;
    };
    const cubes = [];
    for (const e of m.elements || []) {
      const f = e.from, t = e.to;
      const c = { origin: [r3(8 - t[0]), r3(f[1]), r3(f[2] - 8)], size: [r3(t[0] - f[0]), r3(t[1] - f[1]), r3(t[2] - f[2])], uv: {} };
      if (e.rotation && e.rotation.angle) {
        const o = e.rotation.origin || [8, 8, 8], a = e.rotation.angle;
        c.pivot = [r3(8 - o[0]), r3(o[1]), r3(o[2] - 8)];
        c.rotation = e.rotation.axis === "x" ? [-a, 0, 0] : e.rotation.axis === "y" ? [0, -a, 0] : [0, 0, a];
      }
      for (const [face, fd] of Object.entries(e.faces || {})) {
        const tex = resolve(fd.texture); if (!tex) continue;
        const def = { up: [f[0], f[2], t[0], t[2]], down: [f[0], f[2], t[0], t[2]], north: [16 - t[0], 16 - t[1], 16 - f[0], 16 - f[1]], south: [f[0], 16 - t[1], t[0], 16 - f[1]], west: [f[2], 16 - t[1], t[2], 16 - f[1]], east: [16 - t[2], 16 - t[1], 16 - f[2], 16 - f[1]] }[face];
        const uv = fd.uv || def;
        const o = face === "up" || face === "down" ? { uv: [r3(uv[2]), r3(uv[3])], uv_size: [r3(uv[0] - uv[2]), r3(uv[1] - uv[3])] } : { uv: [r3(uv[0]), r3(uv[1])], uv_size: [r3(uv[2] - uv[0]), r3(uv[3] - uv[1])] };
        if (fd.rotation) o.uv_rotation = fd.rotation;
        o.material_instance = inst(tex);
        c.uv[face] = o;
      }
      cubes.push(c);
    }
    fitBlockBounds(cubes, modelName);
    const geoId = `geometry.${NS}.${modelName}`;
    write(path.join(RP, "models", "blocks", `${modelName}.geo.json`), {
      format_version: "1.21.0",
      "minecraft:geometry": [{ description: { identifier: geoId, texture_width: 16, texture_height: 16, visible_bounds_width: 3, visible_bounds_height: 3, visible_bounds_offset: [0, 0.75, 0] }, bones: [{ name: "root", pivot: [0, 0, 0], cubes }] }],
    });
    return (geometries[modelName] = { geoId, instances });
  }

  // ---------------------------------------------------------------- block table (ModBlock + block classes)
  // shape: Java Block.box(x1,y1,z1,x2,y2,z2) -> Bedrock box
  const box = (s) => ({ origin: [r3(s[0] - 8), r3(s[1]), r3(s[2] - 8)], size: [r3(s[3] - s[0]), r3(Math.min(16, s[4]) - s[1]), r3(s[5] - s[2])] });
  const GROUND = [{ tags: "q.any_tag('dirt','grass','sand','gravel')" }, "minecraft:clay", "minecraft:mycelium", "minecraft:podzol", "minecraft:farmland", "minecraft:moss_block", "minecraft:mud", "minecraft:muddy_mangrove_roots"];
  const ANY_TOP = [{ tags: "q.any_tag('dirt','grass','sand','gravel','stone')" }, "minecraft:clay", "minecraft:mycelium", "minecraft:podzol", "minecraft:moss_block", "minecraft:mud", "minecraft:red_sand", "minecraft:hardened_clay"];
  const B = {};
  const carpetColors = { straw: "grass", bear_ashen: "cloth", bear_black: "cloth", bear_brown: "cloth", bear_white: "cloth" };
  for (const c of ["straw", "bear_ashen", "bear_black", "bear_brown", "bear_white", "bigcat_jaguar", "bigcat_leopard", "bigcat_lion", "bigcat_panther", "bigcat_puma", "bigcat_snow_leopard", "bigcat_tiger"])
    B[`carpet_${c}`] = { model: `carpet_${c}`, hard: 0.1, sound: carpetColors[c] || "cloth", coll: [0, 0, 0, 16, 1, 16], sel: [0, 0, 0, 16, 1, 16], render: "alpha_test", place: { faces: ["up"] }, cat: "construction", flammable: true };
  Object.assign(B, {
    block_lard: { model: "animal_fat", hard: 0.1, sound: "slime", coll: [1, 0, 1, 15, 15, 15], render: "opaque", cat: "construction", fallDamage: 0.2 },
    block_pearl: { model: "block_pearl", hard: 5, sound: "stone", render: "opaque", cat: "construction", tool: "pickaxe" },
    trap_cage: { states: { "uw:open": [false, true] }, models: (s) => (s["uw:open"] ? "trap_cage_open" : "trap_cage"), coll: (s) => (s["uw:open"] ? [1, 0, 1, 15, 2, 15] : [1, 0, 1, 15, 15, 15]), hard: 3, sound: "wood", render: "alpha_test", comps: { "uw:cage": {} }, tick: [10, 10], cat: "items" },
    feeder: { states: { "uw:food": { min: 0, max: 3 } }, models: (s) => (s["uw:food"] ? "feeder_full" : "feeder_empty"), coll: [3, 3, 3, 13, 16, 13], sel: [3, 3, 3, 13, 16, 13], hard: 0.3, sound: "stone", render: "alpha_test", comps: { "uw:feeder": {} }, place: { faces: ["down"] }, cat: "items" },
    flora_common_reed: { states: { "uw:age": { min: 0, max: 2 } }, models: (s) => ["flora_reed_top", "flora_reed_middle", "flora_reed_bottom"][s["uw:age"]], plant: true, sel: [2, 0, 2, 14, 16, 14], hard: 0.1, comps: { "uw:column": { max: 4 } }, place: { faces: ["up"], filter: GROUND, self: true }, water: true },
    flora_bush_temperate: { model: "flora_bush", plant: true, sel: [1, 0, 1, 15, 16, 15], hard: 1, comps: { "uw:undergrowth": {} }, place: { faces: ["up"], filter: ANY_TOP } },
    flora_bush_creosote: { model: "flora_bush_creosote", plant: true, sel: [1, 0, 1, 15, 16, 15], hard: 1, comps: { "uw:undergrowth": {} }, place: { faces: ["up"], filter: ANY_TOP } },
    flora_elephant_ear: { model: "flora_elephant_ear", plant: true, sel: [1, 0, 1, 15, 16, 15], hard: 1, comps: { "uw:undergrowth": {} }, place: { faces: ["up"], filter: ANY_TOP }, offset: true },
    flora_hemlock: { states: { "uw:age": { min: 0, max: 2 } }, models: (s) => ["flora_hemlock_top", "flora_hemlock", "flora_hemlock_bottom"][s["uw:age"]], plant: true, sel: [2, 0, 2, 14, 16, 14], hard: 0.1, comps: { "uw:column": { max: 3 }, "uw:poison_plant": {} }, tick: [20, 20], place: { faces: ["up"], filter: GROUND, self: true }, offset: true },
    flora_yarrow: { model: "flora_yarrow", plant: true, sel: [2, 0, 2, 14, 13, 14], hard: 0, place: { faces: ["up"], filter: GROUND }, pottable: true, offset: true },
    flora_junegrass: { model: "flora_junegrass", plant: true, sel: [2, 0, 2, 14, 13, 14], hard: 0, place: { faces: ["up"], filter: GROUND }, pottable: true, offset: true },
    flora_canola: { model: "flora_canola", plant: true, sel: [2, 0, 2, 14, 13, 14], hard: 0, place: { faces: ["up"], filter: GROUND }, pottable: true, offset: true },
    flora_cycad: { model: "flora_cycad", plant: true, coll: [4, 0, 4, 12, 16, 12], sel: [4, 0, 4, 12, 16, 12], hard: 1, place: { faces: ["up"], filter: ANY_TOP } },
    flora_zimbabwe_aloe: { states: { "uw:age": { min: 0, max: 5 }, "uw:stage": { min: 0, max: 1 } }, models: (s) => (s["uw:stage"] ? "aloe_flower" : ["aloe_sapling", "aloe_trunk", "aloe_trunk", "aloe_stem_bottom", "aloe_stem_middle", "aloe_stem_top"][s["uw:age"]]), plant: true, coll: (s) => (s["uw:age"] === 0 || s["uw:stage"] ? null : [5, 0, 5, 11, 16, 11]), sel: [3, 0, 3, 13, 16, 13], hard: 1, sound: "wood", comps: { "uw:aloe": {} }, place: { faces: ["up"], filter: ["minecraft:dirt", "minecraft:grass_block", "minecraft:podzol", "minecraft:coarse_dirt", "minecraft:mycelium", { tags: "q.any_tag('dirt','grass')" }], self: true }, hidden: true, loot: "flora_zimbabwe_aloe" },
    flora_pampas_grass: { states: { "uw:age": { min: 0, max: 3 }, "uw:stage": { min: 0, max: 1 } }, models: (s) => ({ "0,0": "flora_pampas_grass_top", "1,0": "flora_pampas_grass_bottom", "2,0": "flora_pampas_grass_bottom", "3,0": "flora_pampas_grass_top", "0,1": "flora_pampas_grass_top", "1,1": "flora_pampas_grass_bottom", "2,1": "flora_pampas_grass_top", "3,1": "flora_pampas_grass_flower" })[`${s["uw:age"]},${s["uw:stage"]}`], plant: true, sel: [2, 0, 2, 14, 16, 14], hard: 1, comps: { "uw:tall_grass": {} }, place: { faces: ["up"], filter: GROUND, self: true } },
    flora_water_hyacinth: { model: "flora_water_hyacinth", plant: true, sel: [3, 0, 3, 13, 12, 13], hard: 0, sound: "lily_pad", place: { faces: ["up"], filter: ["minecraft:water", "minecraft:flowing_water"] }, hidden: true, offset: true },
    flora_amazon_sword: { model: "flora_amazon_sword", plant: true, sel: [2, 0, 2, 14, 12, 14], hard: 0, place: { faces: ["up"], filter: ANY_TOP }, water: true, needsWater: true, offset: true },
    flora_eelgrass: { model: "flora_eelgrass", plant: true, sel: [2, 0, 2, 14, 12, 14], hard: 0, place: { faces: ["up"], filter: ANY_TOP }, water: true, needsWater: true, offset: true },
    flora_titan_arum: { states: { "uw:age": { min: 0, max: 5 }, "uw:stage": { min: 0, max: 1 } }, models: (s) => (s["uw:stage"] ? ["flora_titan_arum_corm", "flora_titan_arum_bottom", "flora_titan_arum_middle", "flora_titan_arum_top", "flora_titan_arum_top", "flora_titan_arum_top"] : ["flora_titan_arum_corm", "flora_titan_arum_bottom_young", "flora_titan_arum_middle_young", "flora_titan_arum_middle_young", "flora_titan_arum_middle_young", "flora_titan_arum_middle_young"])[s["uw:age"]], plant: true, sel: (s) => (s["uw:age"] === 0 ? [2, 0, 2, 14, 1, 14] : s["uw:stage"] ? [5, 0, 5, 11, 16, 11] : [2, 0, 2, 14, 16, 14]), hard: 2, comps: { "uw:titan_arum": {} }, place: { faces: ["up"], filter: GROUND, self: true } },
    nest_reptile: { model: "nest_reptile", hard: 1, sound: "sand", sel: [0, 0, 0, 16, 1, 16], coll: null, render: "alpha_test", comps: { "uw:nest": {} }, place: { faces: ["up"] }, cat: "items" },
    egg_spitter: { states: { "uw:hatched": [false, true] }, models: () => "egg_spitter", hard: 1, sound: "slime", sel: [3, 0, 3, 13, 12, 13], coll: [3, 0, 3, 13, 12, 13], render: "alpha_test", comps: { "uw:strange_egg": {} }, place: { faces: ["up"] }, cat: "items" },
    block_burrow: { model: "burrow", hard: 1, sound: "gravel", sel: [0, 0, 0, 16, 1, 16], coll: null, render: "alpha_test", comps: { "uw:burrow": {} }, place: { faces: ["up"] }, cat: "items" },
  });
  for (const c of ["rose_bulb", "sand", "sebae"]) B[`anemone_${c}`] = { model: `anemone_${c}`, plant: true, sel: [6, 0, 6, 10, 6, 10], hard: 0.1, sound: "slime", comps: { "uw:anemone": {} }, tick: [20, 20], place: { faces: ["up"], filter: ANY_TOP }, water: true, needsWater: true };
  for (const c of ["magenta", "purple", "pink", "red"]) B[`flora_orchid_${c}`] = { model: `flora_orchid_${c}`, plant: true, facing: true, hard: 0, place: { faces: ["north", "south", "east", "west"], filter: [{ tags: "q.any_tag('log','wood')" }] }, sound: "grass" };

  // ---------------------------------------------------------------- block JSON
  const SECONDS = (h) => r3(Math.max(0, h * 1.5));
  const stateCombos = (states) => {
    let combos = [{}];
    for (const [k, v] of Object.entries(states || {})) {
      const vals = Array.isArray(v) ? v : Array.from({ length: v.max - v.min + 1 }, (_, i) => v.min + i);
      combos = combos.flatMap((c) => vals.map((x) => ({ ...c, [k]: x })));
    }
    return combos;
  };
  const condOf = (s) => Object.entries(s).map(([k, v]) => `q.block_state('${k}') == ${typeof v === "boolean" ? v : v}`).join(" && ");
  const val = (f, s) => (typeof f === "function" ? f(s) : f);
  const blockItems = {}; // block id -> icon (2D item model) if any
  const blockTextureList = [];
  const blockIds = [];
  function matInst(geo, render, plant) {
    const out = {};
    for (const [n, key] of Object.entries(geo.instances)) out[n] = { texture: key, render_method: render || (plant ? "alpha_test" : "alpha_test"), ambient_occlusion: !plant, face_dimming: !plant };
    if (!out["*"]) out["*"] = { texture: Object.values(geo.instances)[0] || "missing", render_method: "alpha_test" };
    return out;
  }
  const lootDir = path.join(DATA, "loot_tables", "blocks");
  for (const [id, b] of Object.entries(B)) {
    const full = `${NS}:${id}`;
    blockIds.push(id);
    const combos = stateCombos(b.states);
    const modelFor = (s) => (b.model ? b.model : b.models(s));
    const base = combos[0];
    const geo = geometryOf(modelFor(base));
    const comps = {
      "minecraft:geometry": geo.geoId,
      "minecraft:material_instances": matInst(geo, b.render, b.plant),
      "minecraft:destructible_by_mining": { seconds_to_destroy: SECONDS(b.hard) },
      "minecraft:destructible_by_explosion": { explosion_resistance: b.hard },
      "minecraft:light_dampening": b.render === "opaque" ? 15 : 0,
    };
    const coll = val(b.coll, base);
    if (b.plant && b.coll === undefined) comps["minecraft:collision_box"] = false;
    else if (coll === null) comps["minecraft:collision_box"] = false;
    else if (coll) comps["minecraft:collision_box"] = box(coll);
    const sel = val(b.sel, base) || coll;
    if (sel) comps["minecraft:selection_box"] = box(sel);
    if (b.place) {
      const cond = { allowed_faces: b.place.faces };
      if (b.place.filter) cond.block_filter = b.place.filter.concat(b.place.self ? [full] : []);
      comps["minecraft:placement_filter"] = { conditions: [cond] };
    }
    if (b.flammable || b.plant) comps["minecraft:flammable"] = { catch_chance_modifier: b.plant ? 60 : 30, destroy_chance_modifier: b.plant ? 100 : 60 };
    if (b.pottable) comps["minecraft:flower_pottable"] = {};
    if (b.water) comps["minecraft:liquid_detection"] = { detection_rules: [{ liquid_type: "water", can_contain_liquid: true, on_liquid_touches: "no_reaction" }] };
    if (b.tick) comps["minecraft:tick"] = { interval_range: b.tick, looping: true };
    if (b.needsWater) comps[`${NS}:needs_water`] = {};
    Object.assign(comps, b.comps || {});
    if (b.offset) comps["minecraft:random_offset"] = { x: { steps: 16, range: { min: -0.25, max: 0.25 } }, y: { steps: 0, range: { min: 0, max: 0 } }, z: { steps: 16, range: { min: -0.25, max: 0.25 } } };
    // loot: converted Java table (otherwise Bedrock drops the block's own item)
    const lootName = b.loot || id;
    if (fs.existsSync(path.join(lootDir, lootName + ".json"))) comps["minecraft:loot"] = `loot_tables/${NS}/blocks/${lootName}.json`;
    const desc = { identifier: full, menu_category: b.hidden ? { category: "none" } : { category: b.cat || "nature", ...(b.cat ? {} : { group: "minecraft:itemGroup.name.flower" }) } };
    if (b.states) desc.states = Object.fromEntries(Object.entries(b.states).map(([k, v]) => [k, Array.isArray(v) ? v : { values: { min: v.min, max: v.max } }]));
    const permutations = [];
    if (b.facing) {
      desc.traits = { "minecraft:placement_position": { enabled_states: ["minecraft:block_face"] } };
      // Java model faces south with the wall to the north; Bedrock rotation is counter-clockwise
      const rot = { south: 0, north: 180, east: 90, west: 270 };
      const shapes = { north: [1, 1, 15, 15, 15, 16], south: [1, 1, 0, 15, 15, 1], west: [15, 1, 1, 16, 15, 15], east: [0, 1, 1, 1, 15, 15] };
      for (const f of ["north", "south", "east", "west"]) permutations.push({ condition: `q.block_state('minecraft:block_face') == '${f}'`, components: { "minecraft:transformation": { rotation: [0, rot[f], 0] }, "minecraft:selection_box": box(shapes.south) } });
      delete comps["minecraft:selection_box"];
      comps["minecraft:selection_box"] = box(shapes.south);
      void shapes;
    }
    if (b.states) {
      for (const s of combos.slice(0)) {
        const g = geometryOf(modelFor(s));
        const pc = {};
        if (g.geoId !== geo.geoId || s !== base) { pc["minecraft:geometry"] = g.geoId; pc["minecraft:material_instances"] = matInst(g, b.render, b.plant); }
        if (typeof b.coll === "function") { const c = b.coll(s); pc["minecraft:collision_box"] = c ? box(c) : false; }
        if (typeof b.sel === "function") pc["minecraft:selection_box"] = box(b.sel(s));
        if (Object.keys(pc).length) permutations.push({ condition: condOf(s), components: pc });
      }
    }
    const json = { format_version: "1.21.90", "minecraft:block": { description: desc, components: comps } };
    json.format_version = "1.21.120"; // flower_pottable needs 1.21.120, random_offset 1.21.100
    if (permutations.length) json["minecraft:block"].permutations = permutations;
    write(path.join(BP, "blocks", `${id}.json`), json);
    blockSounds[full] = { sound: b.sound || (b.plant ? "grass" : "stone") };
    // block name
    lang.push(`tile.${full}.name=${javaName("block", id) || title(id)}`);
    // 2D inventory icon (item/generated model) -> replace the block item
    const im = path.join(MODELS, "item", id + ".json");
    if (fs.existsSync(im)) { const j = readJSON(im); if (j.parent === "item/generated" && j.textures && j.textures.layer0) blockItems[id] = j.textures.layer0; }
    void blockTextureList;
  }

  // ---------------------------------------------------------------- items
  const FOOD = { // ModItems FoodProperties: nutrition, saturationMod, meat, alwaysEat, bowl, stack
    material_fat: [1, 1], material_blubber: [1, 1], chum: [1, 0.1], food_bear_raw: [3, 0.6], food_bear_cooked: [7, 1], food_turtle_raw: [2, 0.3], food_turtle_cooked: [6, 0.6],
    food_pachyderm_raw: [3, 0.7], food_pachyderm_cooked: [7, 1.1], food_turtle_soup: [8, 0.6, { bowl: true }], food_pemmican: [6, 1], food_aardvark_cucumber: [3, 0.2], food_hemlock_stew: [6, 0.1, { bowl: true, always: true }],
  };
  const SIMPLE = ["logo", "ownership_deed", "material_pearl", "material_giant_pearl", "material_snake_skin", "hide_bear_ashen", "hide_bear_black", "hide_bear_brown", "hide_bear_white", "hide_bigcat_jaguar", "hide_bigcat_leopard", "hide_bigcat_lion", "hide_bigcat_panther", "hide_bigcat_puma", "hide_bigcat_snow_leopard", "hide_bigcat_tiger", "encyclopedia"];
  function itemIcon(id) {
    const f = path.join(MODELS, "item", id + ".json"); if (!fs.existsSync(f)) return null;
    const j = readJSON(f); return j.textures && j.textures.layer0 ? addItemTexture(j.textures.layer0) : null;
  }
  function makeItem(id, opts) {
    const full = `${NS}:${id}`;
    const comps = { "minecraft:icon": opts.icon, "minecraft:display_name": { value: `item.${NS}.${id}.name` } };
    if (opts.stack) comps["minecraft:max_stack_size"] = opts.stack;
    if (opts.food) {
      const [n, s, o = {}] = opts.food;
      comps["minecraft:food"] = { nutrition: n, saturation_modifier: s, can_always_eat: !!o.always, ...(o.bowl ? { using_converts_to: "minecraft:bowl" } : {}) };
      comps["minecraft:use_animation"] = "eat";
      comps["minecraft:use_modifiers"] = { use_duration: opts.useTicks ? opts.useTicks / 20 : 1.6, movement_modifier: 0.35 };
      if (o.bowl) comps["minecraft:max_stack_size"] = 1;
    }
    if (opts.placer) comps["minecraft:block_placer"] = { block: opts.placer, ...(opts.replace ? { replace_block_item: true } : {}) };
    if (opts.glint) comps["minecraft:glint"] = true;
    if (opts.rarity) comps["minecraft:rarity"] = opts.rarity;
    const json = { format_version: "1.21.90", "minecraft:item": { description: { identifier: full, menu_category: { category: opts.cat || "items", ...(opts.group ? { group: opts.group } : {}) } }, components: comps } };
    write(path.join(BP, "items", `${id}.json`), json);
    lang.push(`item.${NS}.${id}.name=${opts.name || javaName("item", id) || title(id)}`);
    itemsOut.push(full);
  }
  for (const id of SIMPLE) { const icon = itemIcon(id); if (icon) makeItem(id, { icon, stack: id === "logo" || id === "ownership_deed" || id === "encyclopedia" ? 1 : undefined, rarity: id === "logo" ? "epic" : id === "material_giant_pearl" ? "uncommon" : undefined }); }
  // a signed Ownership Deed is its own item (it glints and carries the mob + owner), see taming.js
  makeItem("ownership_deed_signed", { icon: itemIcon("ownership_deed"), stack: 1, glint: true, cat: "none", name: javaName("item", "ownership_deed") });
  // creative tools (untamedwilds.item.debug), used on a mob; see gear.js
  for (const id of ["debug_analyzer", "debug_eraser", "debug_growth_tonic", "debug_highlighter", "debug_ipecac", "debug_love_potion"]) makeItem(id, { icon: itemIcon(id), stack: 1, rarity: "epic" });
  scriptData.nutrition = Object.fromEntries(Object.entries(FOOD).map(([id, f]) => [`${NS}:${id}`, f[0]]));
  for (const [id, f] of Object.entries(FOOD)) { const icon = itemIcon(id); if (icon) makeItem(id, { icon, food: f, useTicks: id === "chum" || id === "material_fat" ? 40 : undefined, group: "minecraft:itemGroup.name.miscFood", cat: "equipment" }); }
  // block placer items (ItemNameBlockItem / WaterLilyBlockItem)
  makeItem("flora_titan_arum_corm", { icon: itemIcon("flora_titan_arum_corm"), placer: `${NS}:flora_titan_arum`, cat: "nature" });
  makeItem("flora_zimbabwe_aloe_sapling", { icon: itemIcon("flora_zimbabwe_aloe_sapling"), placer: `${NS}:flora_zimbabwe_aloe`, cat: "nature" });
  makeItem("flora_water_hyacinth_item", { icon: itemIcon("flora_water_hyacinth_item"), cat: "nature", water: true }); // placed on water by items.js
  // 2D icons for blocks that have an item/generated model in Java
  for (const [id, tex] of Object.entries(blockItems)) {
    if (B[id].hidden) continue;
    makeItem(id, { icon: addItemTexture(tex), placer: `${NS}:${id}`, replace: true, cat: "nature", name: javaName("block", id) || title(id) });
  }
  // mob items: one Bedrock item per species (Java uses CustomModelData overrides)
  const mobItems = {}; // base -> {mob, kind, variants:{v:itemId}}
  const MOB_ITEM_BASES = { bucket: "bucket", bottle: "bottle", spawn: "spawn" };
  for (const f of fs.readdirSync(path.join(MODELS, "item"))) {
    const base = f.replace(/\.json$/, "");
    const kind = base.split("_")[0];
    if (!MOB_ITEM_BASES[kind] || base.startsWith("spawn_egg")) continue;
    const mob = base.slice(kind.length + 1);
    const j = readJSON(path.join(MODELS, "item", f));
    const entry = (mobItems[base] = { mob, kind, variants: {} });
    const prefix = kind === "spawn" ? mob : base;
    const overrides = j.overrides || [];
    if (!overrides.length) overrides.push({ predicate: { custom_model_data: 0 }, model: "untamedwilds:item/" + base });
    for (const o of overrides) {
      const v = o.predicate.custom_model_data;
      const mname = o.model.replace(/^untamedwilds:item\//, "");
      const mj = readJSON(path.join(MODELS, "item", mname + ".json"));
      const suffix = mname.replace(/^entity\//, "").slice(prefix.length);
      const id = base + suffix;
      const vname = javaLang[`entity.untamedwilds.${mob}${suffix}`];
      const name = javaName("item", id) || (kind === "bucket" ? `Bucket of ${vname || title(mob)}` : kind === "bottle" ? `${vname || title(mob)} in a Bottle` : vname || title(mob + suffix));
      makeItem(id, { icon: addItemTexture(mj.textures.layer0), stack: 1, name, cat: "items" });
      entry.variants[v] = `${NS}:${id}`;
    }
  }
  // mob eggs (MobEggItem): hatch a baby on use
  const eggs = {};
  for (const f of fs.readdirSync(path.join(MODELS, "item"))) {
    const id = f.replace(/\.json$/, ""); if (!/^egg_/.test(id) || id === "egg_spitter") continue;
    const mob = id.slice(4); const icon = itemIcon(id); if (!icon) continue;
    makeItem(id, { icon, stack: 16, cat: "items" }); eggs[`${NS}:${id}`] = mob;
  }
  scriptData.items = { mobItems, eggs, critters: readJSON(path.join(DATA, "spawn_tables", "critter.json")).entries.map((e) => e.type.replace(/^untamedwilds:/, "")), feeder: readJSON(path.join(DATA, "spawn_tables", "feeder.json")).entries.map((e) => e.type.replace(/^untamedwilds:/, "")) };

  // ---------------------------------------------------------------- recipes
  const ING = { "forge:gems/pearl": [{ item: `${NS}:material_pearl` }], "forge:raw_fishes": [{ item: "minecraft:cod" }, { item: "minecraft:salmon" }], "forge:tallow": [{ item: `${NS}:material_fat` }], "forge:cooked_fish_and_meats": [{ item: "minecraft:cooked_beef" }, { item: "minecraft:cooked_porkchop" }, { item: "minecraft:cooked_cod" }], "forge:berries": [{ item: "minecraft:sweet_berries" }], "minecraft:planks": [{ tag: "minecraft:planks" }], "minecraft:trapdoors": [{ item: "minecraft:trapdoor" }],
    "forge:leather": ["minecraft:leather", ...readJSON(path.join(DATA, "..", "forge", "tags", "items", "leather.json")).values].map((item) => ({ item: item.replace(/^untamedwilds:/, NS + ":") })) };
  const ing = (k) => { if (k.item) return [{ item: k.item.replace(/^untamedwilds:/, NS + ":").replace("minecraft:flower_pot", "minecraft:flower_pot") }]; return ING[k.tag] || (warnings.push(`recipe tag ${k.tag}`), [{ tag: k.tag }]); };
  const res = (r) => { const o = typeof r === "string" ? { item: r } : r; return { item: o.item.replace(/^untamedwilds:/, NS + ":"), count: o.count || 1 }; };
  const unlockOf = (list) => { const it = list.find((x) => x && x.item); return [it ? { item: it.item } : { item: "minecraft:crafting_table" }]; };
  const recDir = path.join(DATA, "recipes");
  for (const sub of fs.readdirSync(recDir)) for (const f of fs.readdirSync(path.join(recDir, sub))) {
    const j = readJSON(path.join(recDir, sub, f)); const name = f.replace(/\.json$/, "");
    if (name === "cage_trap_void") continue; // only clears the captured mob NBT
    const type = j.type.replace(/^minecraft:/, "");
    const out = (rid, body) => write(path.join(BP, "recipes", `${rid}.json`), { format_version: "1.21.0", ...body });
    if (type === "crafting_shaped") {
      // ingredients with alternatives (forge tags) -> one recipe per alternative of the first such key
      const keys = Object.entries(j.key); const alts = keys.map(([k, v]) => [k, ing(v)]);
      const multi = alts.find(([, a]) => a.length > 1); const variants = multi ? multi[1].map((a, i) => ({ i, a })) : [{ i: 0 }];
      for (const vv of variants) {
        const key = Object.fromEntries(alts.map(([k, a]) => [k, multi && k === multi[0] ? vv.a : a[0]]));
        const rid = `${NS}_${name}${variants.length > 1 ? "_" + vv.i : ""}`;
        out(rid, { "minecraft:recipe_shaped": { description: { identifier: `${NS}:${name}${variants.length > 1 ? "_" + vv.i : ""}` }, tags: ["crafting_table"], pattern: j.pattern.map((p) => p.padEnd(Math.max(...j.pattern.map((x) => x.length)), " ")), key, unlock: unlockOf(Object.values(key)), result: res(j.result) } });
      }
    } else if (type === "crafting_shapeless") {
      const lists = j.ingredients.map(ing); const multiIdx = lists.findIndex((l) => l.length > 1);
      const n = multiIdx >= 0 ? lists[multiIdx].length : 1;
      for (let i = 0; i < n; i++) {
        const ingredients = lists.map((l) => (l.length > 1 ? l[i] : l[0]));
        const sfx = n > 1 ? "_" + i : "";
        out(`${NS}_${name}${sfx}`, { "minecraft:recipe_shapeless": { description: { identifier: `${NS}:${name}${sfx}` }, tags: ["crafting_table"], ingredients, unlock: unlockOf(ingredients), result: res(j.result) } });
      }
    } else if (["smelting", "smoking", "campfire_cooking"].includes(type)) {
      const tags = { smelting: ["furnace"], smoking: ["smoker"], campfire_cooking: ["campfire", "soul_campfire"] }[type];
      out(`${NS}_${name}`, { "minecraft:recipe_furnace": { description: { identifier: `${NS}:${name}` }, tags, input: ing(j.ingredient)[0], output: res(j.result).item } });
    } else warnings.push(`recipe type ${type} (${name}) not converted`);
  }

  // the encyclopedia's recipe sits in Patchouli's namespace (its result is the Patchouli guide book)
  const book = readJSON(path.join(DATA, "..", "patchouli", "recipes", "encyclopedia_of_life.json"));
  ing({ tag: "forge:leather" }).forEach((leather, i) => {
    const ingredients = book.ingredients.map((k) => (k.tag === "forge:leather" ? leather : ing(k)[0]));
    write(path.join(BP, "recipes", `${NS}_encyclopedia_${i}.json`), { format_version: "1.21.0", "minecraft:recipe_shapeless": { description: { identifier: `${NS}:encyclopedia_${i}` }, tags: ["crafting_table"], ingredients, unlock: unlockOf(ingredients), result: { item: `${NS}:encyclopedia`, count: 1 } } });
  });

  // ---------------------------------------------------------------- flora world generation (FeatureVegetation, FeatureUnderwaterAlgae, FeatureReedClusters, FeatureFloatingPlants, FeatureSeaAnemone, FeatureCritterBurrow)
  const BIOME_TAGS = { FOREST: ["forest"], SWAMP: ["swamp"], EXTREME_HILLS: ["extreme_hills"], MOUNTAIN: ["mountains", "extreme_hills"], TAIGA: ["taiga"], PLAINS: ["plains"], MESA: ["mesa"], DESERT: ["desert"], JUNGLE: ["jungle"], OCEAN: ["ocean"], RIVER: ["river"], SAVANNA: ["savanna"] };
  const FLORA = [ // block, patch size, biome categories (FloraTypes)
    ["flora_bush_temperate", 6, ["FOREST", "SWAMP", "EXTREME_HILLS", "TAIGA", "PLAINS"]], ["flora_bush_creosote", 2, ["MESA", "DESERT"]], ["flora_elephant_ear", 8, ["JUNGLE"]],
    ["flora_hemlock", 1, ["FOREST"]], ["flora_titan_arum", 6, ["JUNGLE"]], ["flora_zimbabwe_aloe", 4, ["MESA"]], ["flora_yarrow", 6, ["FOREST", "PLAINS", "MOUNTAIN"]],
    ["flora_junegrass", 8, ["PLAINS"]], ["flora_canola", 6, ["PLAINS"]], ["flora_cycad", 4, ["JUNGLE"]],
  ];
  const WATER = [["flora_amazon_sword", 4, ["SWAMP", "JUNGLE"], "under"], ["flora_eelgrass", 4, ["OCEAN"], "under"], ["anemone_rose_bulb", 4, ["OCEAN"], "under"], ["anemone_sand", 4, ["OCEAN"], "under"], ["anemone_sebae", 4, ["OCEAN"], "under"], ["flora_water_hyacinth", 6, ["SWAMP", "JUNGLE"], "surface"], ["flora_common_reed", 8, ["SWAMP", "RIVER"], "bank"], ["block_burrow", 1, ["FOREST", "PLAINS", "SAVANNA", "JUNGLE", "DESERT", "TAIGA"], "ground"]];
  const fdir = path.join(BP, "features"), rdir = path.join(BP, "feature_rules");
  for (const [blk, size, cats, where] of FLORA.map((x) => [...x, "ground"]).concat(WATER)) {
    const single = `${NS}:${blk}_single`, scatter = `${NS}:${blk}_patch`;
    const sb = { description: { identifier: single }, places_block: `${NS}:${blk}`, enforce_placement_rules: true, enforce_survivability_rules: true };
    if (where === "under") sb.may_replace = ["minecraft:water"];
    else if (where === "surface") sb.may_replace = ["minecraft:air"];
    else sb.may_replace = ["minecraft:air", "minecraft:short_grass", "minecraft:tall_grass"];
    write(path.join(fdir, `${blk}_single.json`), { format_version: "1.13.0", "minecraft:single_block_feature": sb });
    const y = where === "under" ? "q.above_top_solid(v.worldx, v.worldz)" : "q.heightmap(v.worldx, v.worldz)";
    write(path.join(fdir, `${blk}_patch.json`), { format_version: "1.13.0", "minecraft:scatter_feature": { description: { identifier: scatter }, places_feature: single, iterations: size * 2, x: { distribution: "gaussian", extent: [-4, 4] }, y, z: { distribution: "gaussian", extent: [-4, 4] } } });
    const tags = [...new Set(cats.flatMap((c) => BIOME_TAGS[c]))];
    const filter = [{ any_of: tags.map((t) => ({ test: "has_biome_tag", operator: "==", value: t })) }];
    if (where === "under" && blk.startsWith("anemone")) filter.push({ any_of: ["warm", "lukewarm"].map((t) => ({ test: "has_biome_tag", operator: "==", value: t })) });
    write(path.join(rdir, `${blk}_rule.json`), { format_version: "1.13.0", "minecraft:feature_rules": { description: { identifier: `${NS}:${blk}_rule`, places_feature: scatter }, conditions: { placement_pass: "surface_pass", "minecraft:biome_filter": filter }, distribution: { iterations: 1, scatter_chance: { numerator: 1, denominator: where === "ground" ? (blk === "block_burrow" ? 24 : 10) : 6 }, x: { distribution: "uniform", extent: [4, 12] }, y: 0, z: { distribution: "uniform", extent: [4, 12] } } } });
  }

  // ---------------------------------------------------------------- RP atlases & block sounds
  write(path.join(RP, "textures", "item_texture.json"), { resource_pack_name: "untamed_wilds", texture_name: "atlas.items", texture_data: Object.fromEntries(Object.entries(itemTextures).map(([k, p]) => [k, { textures: p }])) });
  write(path.join(RP, "textures", "terrain_texture.json"), { resource_pack_name: "untamed_wilds", texture_name: "atlas.terrain", padding: 8, num_mip_levels: 4, texture_data: Object.fromEntries(Object.entries(terrain).map(([k, p]) => [k, { textures: p }])) });
  if (flipbooks.length) write(path.join(RP, "textures", "flipbook_textures.json"), flipbooks);
  write(path.join(RP, "blocks.json"), { format_version: "1.21.40", ...blockSounds });
  return { items: itemsOut.length, blocks: blockIds.length, cropped: cropped.size };
};
