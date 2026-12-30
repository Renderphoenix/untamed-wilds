// Untamed Wilds -> Bedrock add-on generator.
// Reads the extracted mod (source/jar), its disassembly (source/javap, source/pseudo) and writes
// bedrock/UW_BP + bedrock/UW_RP. Hand-written files (scripts, manifests, items/blocks added later)
// live in tools/static/{BP,RP} and are copied over the generated ones.
"use strict";
const fs = require("fs");
const path = require("path");
const { convertModel, snake } = require("./convert_models.js");
const MOBS = require("./mobs.js");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "source");
const JAR = path.join(SRC, "jar");
const JAVAP = path.join(SRC, "javap");
const PSEUDO = path.join(SRC, "pseudo");
const BP = path.join(ROOT, "bedrock", "UW_BP");
const RP = path.join(ROOT, "bedrock", "UW_RP");
const NS = "uw";
const DATA = path.join(JAR, "data", "untamedwilds");
const ASSETS = path.join(JAR, "assets", "untamedwilds");

const write = (p, obj) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof obj === "string" ? obj : JSON.stringify(obj, null, 2).replace(/"__F(-?[0-9.]+)"/g, "$1")); };
const copy = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(a, b); };
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
const r3 = (n) => Math.round(n * 1000) / 1000;
const lang = []; // en_US lines
const javaLang = readJSON(path.join(ASSETS, "lang", "en_us.json"));
const warnings = [];

// ------------------------------------------------------------- Java item id -> Bedrock
function mapItem(id) {
  if (!id) return null;
  if (id === "untamedwilds:aardvark_cucumber") return `${NS}:food_aardvark_cucumber`; // typo in the Java species data
  if (id.startsWith("untamedwilds:")) return `${NS}:${id.slice(13)}`;
  const vanilla = { "minecraft:grass": "minecraft:short_grass", "minecraft:sea_grass": "minecraft:seagrass", "minecraft:cod": "minecraft:cod", "minecraft:salmon": "minecraft:salmon", "minecraft:kelp": "minecraft:kelp", "minecraft:seagrass": "minecraft:seagrass" };
  return vanilla[id] || id;
}
// Java sound event -> Bedrock sound id
function mapSound(s) {
  if (!s) return null;
  s = s.replace(/^minecraft:/, "");
  if (s.startsWith("untamedwilds:")) return `${NS}.` + s.slice(13).replace(/^entity\./, "");
  const v = { "entity.cow.hurt": "mob.cow.hurt", "entity.cow.death": "mob.cow.hurt", "entity.cow.ambient": "mob.cow.say", "entity.turtle.ambient_land": "mob.turtle.ambient", "entity.turtle.hurt": "mob.turtle.hurt", "entity.turtle.death": "mob.turtle.death", "entity.spider.hurt": "mob.spider.say", "entity.spider.death": "mob.spider.death" };
  return v[s] || null;
}

// ------------------------------------------------------------- entity class info
function pseudoOf(cls) { const f = path.join(PSEUDO, `untamedwilds.entity.${cls}.java`); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; }
function entityInfo(clsFull) {
  const cls = clsFull ? clsFull.replace(/^untamedwilds\.entity\./, "") : null;
  const src = cls ? pseudoOf(cls) : "";
  const info = { animDurations: {}, animIds: {}, ticksToSit: 40, attrs: {}, goals: [], targets: [] };
  for (const m of src.matchAll(/\.([A-Z_]+) = Animation\.create\((\d+)\)/g)) info.animDurations[m[1]] = +m[2];
  Object.keys(info.animDurations).sort().forEach((k, i) => (info.animIds[k] = i + 1));
  const t = src.match(/this\.ticksToSit = (\d+)/); if (t) info.ticksToSit = +t[1];
  const attrNames = { f_22281_: "attack", f_22282_: "knockback", f_22279_: "speed", f_22277_: "follow", f_22276_: "health", f_22278_: "kb_resist", f_22284_: "armor", f_22280_: "flying_speed" };
  const reg = src.match(/== public static [\w.$]*AttributeSupplier\$Builder registerAttributes\(\);\n\s*\d+: return (.*);/);
  if (reg) for (const m of reg[1].matchAll(/Attributes\.(f_\d+_), (-?[\d.]+)\)/g)) info.attrs[attrNames[m[1]] || m[1]] = +m[2];
  // ownership (ComplexMob.mobInteract -> tame), command goals, hunger loss per 1000 ticks, state flags
  info.tameable = /this\.m_21828_\(v1\)/.test(src);
  const fo = src.match(/new SmartFollowOwnerGoal\(this, ([\d.]+), (\d+), (\d+)\)/); if (fo) info.follow = { speed: +fo[1], start: +fo[2], stop: +fo[3] };
  const hg = src.match(/% (\d+)\)[^\n]*goto \d+;\n(?:[^\n]*\n){0,2}?\s*\d+: this\.addHunger\(-(\d+)\)/); if (hg) info.hunger = Math.round((+hg[2] * 1000) / +hg[1]);
  if (/ProtectChildrenTarget/.test(src)) info.protects = /private static boolean lambda\$registerGoals\$1/.test(src) ? "all" : "stronger";
  info.rodeo = /\$RodeoGoal|\$GoHogWildGoal/.test(src);
  const goalsSec = src.match(/== (?:public|protected) void m_8099_\(\);\n([\s\S]*?)\n\n/);
  if (goalsSec) {
    for (const line of goalsSec[1].split("\n")) {
      let m = line.match(/this\.(f_21345_|f_21346_)\.m_25352_\((\d+), new ([\w$]+)\((.*)\)\)/);
      if (!m) { const m2 = line.match(/new ([\w$]+)\(new [\w$]+, (.*)\);/); if (m2) info.targets.push({ prio: 3, name: m2[1], args: m2[2] }); continue; }
      const g = { prio: +m[2], name: m[3].replace(/^.*\$/, (x) => x), args: m[4] };
      (m[1] === "f_21345_" ? info.goals : info.targets).push(g);
    }
  }
  return info;
}
const argNums = (s) => (s.match(/(?<![\w.])-?\d+(?:\.\d+)?(?![\w.])/g) || []).map(Number);

// ------------------------------------------------------------- textures per species
function speciesTextures(mobId, species) {
  const dir = path.join(ASSETS, "textures", "entity", mobId);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".png")) : [];
  const out = { common: [], rare: [], gendered: false, male: [], female: [] };
  const name = species.name;
  const skins = species.skins;
  const re = new RegExp(`^${name}(?:_(\\d+))?(r)?(?:_(male|female))?\\.png$`);
  const found = files.map((f) => ({ f, m: f.match(re) })).filter((x) => x.m);
  if (!found.length) return null;
  const sortKey = (x) => (+x.m[1] || 0);
  const gendered = found.some((x) => x.m[3]);
  if (gendered) {
    out.gendered = true;
    out.male = found.filter((x) => x.m[3] === "male" && !x.m[2]).sort((a, b) => sortKey(a) - sortKey(b)).map((x) => x.f);
    out.female = found.filter((x) => x.m[3] === "female" && !x.m[2]).sort((a, b) => sortKey(a) - sortKey(b)).map((x) => x.f);
    const neutral = found.filter((x) => !x.m[3] && !x.m[2]).map((x) => x.f);
    if (!out.male.length) out.male = neutral.length ? neutral : out.female;
    if (!out.female.length) out.female = neutral.length ? neutral : out.male;
  } else {
    out.common = found.filter((x) => !x.m[2]).sort((a, b) => sortKey(a) - sortKey(b)).map((x) => x.f);
    out.rare = found.filter((x) => x.m[2]).sort((a, b) => sortKey(a) - sortKey(b)).map((x) => x.f);
    // Java: skins NM -> N-1 common numbered textures (or the bare name), M-1 rare
    if (skins) { const nC = Math.floor(skins / 10) - 1, nR = (skins % 10) - 1; if (nC >= 1) out.common = out.common.filter((f) => /_\d+\.png$/.test(f)).slice(0, nC + 1); out.rare = out.rare.slice(0, Math.max(0, nR + 1)); }
    else { const bare = found.find((x) => !x.m[1] && !x.m[2] && !x.m[3]); if (bare) out.common = [bare.f]; }
    if (!out.common.length) out.common = found.filter((x) => !x.m[2]).map((x) => x.f);
  }
  return out;
}

// ------------------------------------------------------------- biomes
// Java Forge biome categories / dictionary -> Bedrock biome tags (for spawn rules) and biome ids (for the script)
const CATEGORY_TAGS = {
  forest: ["forest", "birch", "roofed"], taiga: ["taiga"], jungle: ["jungle"], swamp: ["swamp"], savanna: ["savanna"],
  desert: ["desert"], mesa: ["mesa"], plains: ["plains"], extreme_hills: ["extreme_hills", "mountains"], icy: ["frozen", "ice_plains"],
  ocean: ["ocean"], river: ["river"], underground: ["caves", "lush_caves", "dripstone_caves", "deep_dark"], beach: ["beach"],
};
// Java biome id -> Bedrock biome filter (tag string, or a filter object for ids that need two tags)
const OCEAN_TEMPS = ["warm", "lukewarm", "cold", "frozen"];
function resourceFilter(id) {
  const m = /^(?:deep_)?(warm|lukewarm|cold|frozen)?_?ocean$/.exec(id);
  if (m) return m[1] ? { all_of: [{ test: "has_biome_tag", value: "ocean" }, { test: "has_biome_tag", value: m[1] }] }
    : { all_of: [{ test: "has_biome_tag", value: "ocean" }], none_of: OCEAN_TEMPS.map((t) => ({ test: "has_biome_tag", value: t })) };
  if (/bamboo_jungle/.test(id)) return "bamboo";
  if (/beach/.test(id)) return "beach";
  return id; // mangrove_swamp, meadow, lush_caves: Bedrock tags of the same name
}
function biomeTagsOf(tests) {
  // tests: [[ "category|forest", "!resource|..."], ...] (outer = OR, inner = AND)
  const out = [];
  for (const group of tests || []) {
    const pos = group.filter((t) => !t.startsWith("!"));
    const neg = group.filter((t) => t.startsWith("!"));
    const any = [];
    for (const t of pos) {
      const [kind, val] = t.split("|");
      if (kind === "category") (CATEGORY_TAGS[val] || [val]).forEach((x) => any.push(x));
      else if (kind === "resource") any.push(resourceFilter(val.replace(/^.*:/, "")));
      else if (kind === "dictionary") { if (val === "wasteland") any.push("desert", "mesa"); }
    }
    out.push({ any: [...new Set(any)], none: neg.map((t) => t.split("|")[1].replace(/^minecraft:/, "")) });
  }
  return out;
}

// ------------------------------------------------------------- eco level (EntityUtils/ComplexMob.getEcoLevel)
const ecoOf = (health, attack) => Math.max(1, Math.floor(Math.sqrt(health * (attack > 0 ? attack : 4)) / 2.5));
const VANILLA_PREY = [
  // [id, health, attack]  (ecoLevel from the same formula; vanilla mobs without attack count as 4)
  ["minecraft:chicken", 4, 0], ["minecraft:rabbit", 3, 0], ["minecraft:pig", 10, 0], ["minecraft:sheep", 8, 0], ["minecraft:cow", 10, 0],
  ["minecraft:goat", 10, 2], ["minecraft:llama", 22, 1], ["minecraft:horse", 22, 0], ["minecraft:donkey", 22, 0], ["minecraft:fox", 10, 2],
  ["minecraft:cod", 3, 0], ["minecraft:salmon", 3, 0], ["minecraft:tropicalfish", 3, 0], ["minecraft:squid", 10, 0], ["minecraft:turtle", 30, 0], ["minecraft:villager_v2", 20, 0],
];

// ------------------------------------------------------------- per-mob generation
const scriptData = { mobs: {} };
const spawnEggs = [];
const tameList = [];

function buildMob(id) {
  const cfg = MOBS[id];
  const species = readJSON(path.join(DATA, "entities", `${id}.json`));
  const info = entityInfo(`untamedwilds.entity.${cfg.cls}`);
  const flagMap = { hasShortSnout: "hasShortSnout", hasHump: "hasHump", isPanda: "isPanda", hasShortFins: "shortFins", hasLongFins: "hasLongFins", hasFluffyTail: "fluffyTail", isRattler: "rattler", isWarthog: "isWarthog" };
  const flags = {};
  for (const [jm, key] of Object.entries(flagMap)) flags[jm] = species.species.filter((s) => s.flags && s.flags[key]).map((s) => s.variant);

  // ---- models
  const models = {};
  const conv = (name) => convertModel(path.join(JAVAP, `untamedwilds.client.model.${name}.txt`), JAVAP, { entityInfo: () => info, flags });
  models.default = conv(cfg.model);
  if (cfg.baby) models.baby = conv(cfg.baby);
  if (cfg.alt) models.alt = conv(cfg.alt.model);
  for (const [k, m] of Object.entries(models)) {
    if (m.warnings.length) warnings.push(`${id}/${k}: ${m.warnings.join("; ")}`);
    write(path.join(RP, "models", "entity", `${snake(m.short)}.geo.json`), m.geometry);
    write(path.join(RP, "animations", `${snake(m.short)}.animation.json`), m.animations);
  }
  const uses = new Set([...Object.values(models).flatMap((m) => m.uses)]);

  // ---- textures
  const variants = [];
  const texList = []; const texIndex = new Map();
  const addTex = (f) => { const key = `textures/entity/${NS}/${id}/${f.replace(/\.png$/, "")}`; if (!texIndex.has(key)) { texIndex.set(key, texList.length); texList.push(key); copy(path.join(ASSETS, "textures", "entity", id, f), path.join(RP, key + ".png")); } return texIndex.get(key); };
  for (const sp of species.species) {
    const tx = speciesTextures(id, sp);
    if (!tx) { warnings.push(`${id}: no texture for species ${sp.name}`); continue; }
    const v = { variant: sp.variant, name: sp.name, sp, gendered: tx.gendered };
    if (tx.gendered) { v.male = tx.male.map(addTex); v.female = tx.female.map(addTex); v.common = v.male; v.rare = []; }
    else { v.common = tx.common.map(addTex); v.rare = tx.rare.map(addTex); }
    variants.push(v);
  }
  // texture index molang: variant -> skin (common index, or 100+rare index) -> gender
  const texExpr = (() => {
    const perVar = variants.map((v) => {
      let e;
      if (v.gendered) {
        const pick = (arr) => arr.length <= 1 ? String(arr[0]) : arr.map((ix, i) => [i, ix]).reduceRight((acc, [i, ix]) => acc === null ? String(ix) : `(v.skin == ${i} ? ${ix} : ${acc})`, null);
        e = `(v.gender == 1 ? ${pick(v.female)} : ${pick(v.male)})`;
      } else {
        const opts = v.common.map((ix, i) => [i, ix]).concat(v.rare.map((ix, i) => [100 + i, ix]));
        e = opts.length === 1 ? String(opts[0][1]) : opts.reduceRight((acc, [i, ix]) => acc === null ? String(ix) : `(v.skin == ${i} ? ${ix} : ${acc})`, null);
      }
      return [v.variant, e];
    });
    return perVar.reduceRight((acc, [vn, e]) => acc === null ? e : `(q.variant == ${vn} ? ${e} : ${acc})`, null) || "0";
  })();

  // ---- animations / controller
  const anims = {}; const animList = [];
  const addAnimSet = (m, key) => {
    anims[`setup_${key}`] = `${m.animPrefix}.setup`;
    for (const an of Object.keys(m.keyframeAnims)) {
      const short = `${an.toLowerCase()}_${key}`; anims[short] = `${m.animPrefix}.${an.toLowerCase()}`;
      animList.push({ an, short, key });
    }
  };
  addAnimSet(models.default, "default"); if (models.baby) addAnimSet(models.baby, "baby"); if (models.alt) addAnimSet(models.alt, "alt");
  const geoCond = { default: models.baby ? (models.alt ? `!q.is_baby && !(${altCond(flags, cfg)})` : "!q.is_baby") : (models.alt ? `!(${altCond(flags, cfg)})` : "1"), baby: "q.is_baby", alt: models.alt ? `!q.is_baby && (${altCond(flags, cfg)})` : "0" };
  const ctrlName = `controller.animation.${NS}.${id}.keyframes`;
  const animIds = info.animIds;
  if (animList.length) {
    const states = { default: { transitions: [] } };
    const byAn = {};
    for (const a of animList) (byAn[a.an] = byAn[a.an] || []).push(a);
    for (const [an, list] of Object.entries(byAn)) {
      const st = `s_${an.toLowerCase()}`;
      states.default.transitions.push({ [st]: `v.anim == ${animIds[an]}` });
      states[st] = { animations: list.map((a) => ({ [a.short]: geoCond[a.key] })), transitions: [{ default: `v.anim != ${animIds[an]}` }], blend_transition: 0.15 };
    }
    write(path.join(RP, "animation_controllers", `${id}.animation_controllers.json`), { format_version: "1.10.0", animation_controllers: { [ctrlName]: { initial_state: "default", states } } });
    anims.keyframes = ctrlName;
  }

  // ---- client entity
  const progress = [];
  const P = (v, max, cond) => progress.push(`v.${v} = math.clamp(v.${v} + (${cond} ? 1 : -1) * q.delta_time * 20, 0, ${max});`);
  if (uses.has("v.sit_progress")) P("sit_progress", info.ticksToSit, "v.sitting");
  if (uses.has("v.sleep_progress")) P("sleep_progress", 40, "v.sleeping");
  if (uses.has("v.aggro_progress")) P("aggro_progress", 40, "v.angry");
  if (uses.has("v.swim_progress")) P("swim_progress", 20, id === "newt" ? "!q.is_on_ground" : "q.is_in_water && v.speed > 0.001");
  if (uses.has("v.gulp_progress")) P("gulp_progress", 50, "v.feeding");
  if (uses.has("v.neck_progress")) P("neck_progress", 100, "v.neck");
  if (uses.has("v.close_progress")) P("close_progress", 200, "!v.open");
  if (uses.has("v.climb_progress")) P("climb_progress", 20, "v.climbing");
  if (uses.has("v.bask_progress")) P("bask_progress", 100, "v.basking");
  const props = baseProperties(id, uses, info);
  const pre = [];
  for (const p of Object.keys(props)) { const short = p.split(":")[1]; if (["skin", "gender", "size", "init"].includes(short) || !props[p].client_sync) continue; pre.push(`v.${short} = q.has_property('${p}') ? q.property('${p}') : 0;`); }
  pre.push(`v.skin = q.has_property('${NS}:skin') ? q.property('${NS}:skin') : 0;`); pre.push(`v.gender = q.has_property('${NS}:gender') ? q.property('${NS}:gender') : 0;`);
  if (id === "tarantula") pre.push("v.climbing = q.is_wall_climbing;");
  if (id === "butterfly") pre.push("v.resting = q.is_on_ground;");
  // Java limbSwing (LivingEntity.animationPosition) grows by animationSpeed = min(4 * dist, 1) every tick.
  // q.modified_move_speed is that animationSpeed; q.modified_distance_moved is plain metres (4x slower legs).
  pre.push("v.limb_swing = v.limb_swing + q.modified_move_speed * math.min(q.delta_time * 20, 5);");
  pre.push("v.speed = q.ground_speed / 20;");
  pre.push("v.tick_scale = math.max(q.delta_time * 20, 0.0001);");
  pre.push("v.yaw_delta = math.mod(q.body_y_rotation - v.last_yaw + 540, 360) - 180; v.last_yaw = q.body_y_rotation;");
  pre.push("v.yaw_rate = math.lerp(v.yaw_rate, v.yaw_delta / v.tick_scale, math.min(0.2 * v.tick_scale, 1));");
  if (uses.has("v.offset")) pre.push("v.offset = math.lerp(v.offset, v.yaw_delta / v.tick_scale, math.min(0.05 * v.tick_scale, 1));");
  pre.push("v.eyes_open = math.mod(q.life_time * 20, 60) <= 53 && q.is_alive;");
  if (uses.has("v.dx") || uses.has("v.dy")) pre.push("v.dx = q.position_delta(0) / v.tick_scale; v.dy = q.position_delta(1) / v.tick_scale; v.dz = q.position_delta(2) / v.tick_scale;");
  if (uses.has("v.anim_tick") || animList.length) pre.push("v.anim != v.last_anim ? { v.anim_start = q.life_time; v.last_anim = v.anim; }; v.anim_tick = (q.life_time - v.anim_start) * 20;");
  for (const pv of ["whisker_offset", "head_movement"]) if (uses.has(`v.${pv}_a`)) {
    const [ra, rb] = pv === "whisker_offset" ? [0.8, 0.8] : [0.8, 0.4];
    pre.push(`v.${pv}_t = v.${pv}_t - q.delta_time; v.${pv}_t <= 0 ? { v.${pv}_ta = math.random(-${ra}, ${ra}); v.${pv}_tb = math.random(-${rb}, ${rb}); v.${pv}_t = math.random(1, 4); };`);
    pre.push(`v.${pv}_a = math.lerp(v.${pv}_a, v.${pv}_ta, math.min(0.1 * v.tick_scale, 1)); v.${pv}_b = math.lerp(v.${pv}_b, v.${pv}_tb, math.min(0.1 * v.tick_scale, 1));`);
  }
  pre.push(...progress);
  pre.push(`v.tex = ${texExpr};`);
  const init = ["v.limb_swing = 0;", "v.last_yaw = q.body_y_rotation;", "v.yaw_rate = 0;", "v.yaw_delta = 0;", "v.anim = 0;", "v.last_anim = 0;", "v.anim_start = 0;", "v.anim_tick = 0;"];
  for (const u of uses) if (/^v\.\w+_progress$/.test(u)) init.push(`${u} = 0;`);
  if (uses.has("v.offset")) init.push("v.offset = 0;");
  for (const pv of ["whisker_offset", "head_movement"]) if (uses.has(`v.${pv}_a`)) init.push(`v.${pv}_a = 0; v.${pv}_b = 0; v.${pv}_ta = 0; v.${pv}_tb = 0; v.${pv}_t = 0;`);
  const animate = [];
  animate.push({ setup_default: geoCond.default });
  if (models.baby) animate.push({ setup_baby: geoCond.baby });
  if (models.alt) animate.push({ setup_alt: geoCond.alt });
  if (anims.keyframes) animate.push("keyframes");
  const geometry = { default: models.default.geoId }; if (models.baby) geometry.baby = models.baby.geoId; if (models.alt) geometry.alt = models.alt.geoId;
  const babyScale = cfg.babyScale !== undefined ? cfg.babyScale : 0.5;
  const scaleExpr = `${cfg.renderMul} * (q.has_property('${NS}:size') ? q.property('${NS}:size') : 1) * (q.is_baby ? ${babyScale} : 1)`;
  const textures = {}; texList.forEach((t, i) => (textures[`t${i}`] = t));
  const rcName = `controller.render.${NS}.${id}`;
  const clientEntity = {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: `${NS}:${id}`,
        materials: { default: "entity_alphatest" },
        textures, geometry,
        animations: anims,
        scripts: { initialize: init, pre_animation: pre, scale: scaleExpr, ...(cfg.renderMulZ ? { scalez: String(cfg.renderMulZ / cfg.renderMul) } : {}), animate },
        render_controllers: [rcName],
        spawn_egg: { base_color: hex(cfg.egg[0]), overlay_color: hex(cfg.egg[1]) },
        enable_attachables: false,
      },
    },
  };
  write(path.join(RP, "entity", `${id}.entity.json`), clientEntity);
  // render controller
  const vis = {}; for (const [k, m] of Object.entries(models)) Object.assign(vis, m.visibility);
  const rc = {
    geometry: models.baby || models.alt ? `q.is_baby && Geometry.baby ? Geometry.baby : (${models.alt ? `(${altCond(flags, cfg)}) ? Geometry.alt : ` : ""}Geometry.default)` : "Geometry.default",
    materials: [{ "*": "Material.default" }],
    textures: ["Array.skins[v.tex]"],
    arrays: { textures: { "Array.skins": texList.map((_, i) => `Texture.t${i}`) } },
  };
  if (models.baby && !models.alt) rc.geometry = "q.is_baby ? Geometry.baby : Geometry.default";
  if (models.baby && models.alt) rc.geometry = `q.is_baby ? Geometry.baby : ((${altCond(flags, cfg)}) ? Geometry.alt : Geometry.default)`;
  if (!models.baby && models.alt) rc.geometry = `(${altCond(flags, cfg)}) ? Geometry.alt : Geometry.default`;
  if (Object.keys(vis).length) rc.part_visibility = [{ "*": true }, ...Object.entries(vis).map(([b, e]) => ({ [b]: e }))];
  write(path.join(RP, "render_controllers", `${id}.render_controllers.json`), { format_version: "1.8.0", render_controllers: { [rcName]: rc } });

  // ---- lang
  const javaName = javaLang[`entity.untamedwilds.${id}`] || title(id);
  lang.push(`entity.${NS}:${id}.name=${javaName}`);
  lang.push(`item.spawn_egg.entity.${NS}:${id}.name=${javaName} Spawn Egg`);
  for (const v of variants) {
    const k = `entity.untamedwilds.${id}_${v.name}`;
    lang.push(`${NS}.species.${id}.${v.name}=${javaLang[k] || title(v.name)}`);
  }

  // ---- behavior pack entity
  const bpEntity = buildBP(id, cfg, species, variants, info, props, models);
  write(path.join(BP, "entities", `${id}.json`), bpEntity);

  // ---- script data
  const animsByCat = { attack: [], idle: [], eat: [], threat: [], ranged: [] };
  for (const an of Object.keys(info.animDurations)) {
    if (!animList.some((a) => a.an === an)) continue;
    let cat = "idle";
    if (/THREATEN|ROAR|BACK_OFF|THREAT/.test(an)) cat = "threat";
    else if (/SPIT/.test(an)) cat = "ranged";
    else if (/^ATTACK/.test(an)) cat = "attack";
    else if (/EAT|GRAZE|DIG/.test(an)) cat = "eat";
    animsByCat[cat].push({ name: an, id: animIds[an], ticks: info.animDurations[an] });
  }
  scriptData.mobs[id] = {
    kind: cfg.kind,
    activity: species.activityType || null,
    knockback: info.attrs.knockback || 0,
    sounds: Object.fromEntries(Object.entries(species.sounds || {}).map(([k, s]) => [k, mapSound(s)]).filter(([, s]) => s)),
    anims: animsByCat,
    talk: !!info.animDurations.IDLE_TALK || !!info.animDurations.TALK,
    findItems: info.goals.some((g) => g.name === "FindItemsGoal"),
    sleeps: info.goals.some((g) => g.name === "GotoSleepGoal"),
    dig: !!info.animDurations.WORK_DIG,
    tame: info.tameable, sits: uses.has("v.sit_progress") && cfg.kind === "land", rodeo: info.rodeo, hunger: info.hunger || 0,
    // ProtectChildrenTarget: predators attack anyone near their young, herbivores only bigger threats
    protects: info.protects && !!bpEntity["minecraft:entity"].components["minecraft:behavior.melee_attack"] ? info.protects : false, guard: (info.attrs.follow || 16) / 2,
    hunts: `${NS}:can_hunt` in props, hurtHunt: info.targets.some((t) => t.name === "HuntWeakerTarget"),
    // natural breeding (ComplexMob.wantsToBreed): land and amphibious mobs; fish still breed only when fed
    mates: info.goals.some((g) => g.name === "SmartMateGoal") && /land|amphibious/.test(cfg.kind),
    eggs: info.goals.some((g) => g.name === "LayEggsOnNestGoal"), dimorphic: variants.some((v) => v.gendered),
    species: variants.map((v) => ({
      v: v.variant, name: v.name, rarity: v.sp.rarity || 1, scale: v.sp.scale || 1, common: v.common.length, rare: v.rare.length,
      gendered: v.gendered, activity: v.sp.activityType || species.activityType || null,
      food: mapItem(v.sp.favourite_food || species.favourite_food), biomes: v.sp.spawnBiomes || [],
      group: (v.sp.flags && v.sp.flags.groupCount) || null, label: javaLang[`entity.untamedwilds.${id}_${v.name}`] || title(v.name),
      eco: Math.floor(Math.sqrt((v.sp.health || info.attrs.health || 10) * Math.max(v.sp.attack !== undefined ? v.sp.attack : info.attrs.attack || 0, 4)) / 2.5),
      grow: v.sp.growing_time || species.growing_time || 4, young: v.sp.offspring || species.offspring || 1,
      ...(v.sp.flags && v.sp.flags.venom ? { venom: v.sp.flags.venom } : {}), ...(v.sp.flags && v.sp.flags.eggLayer ? { eggs: true } : {}), ...(v.sp.flags && v.sp.flags.isPanda ? { panda: true } : {}),
    })),
  };
  if (info.tameable) tameList.push(id);
  spawnEggs.push(id);
  return { id, variants, info, models };
}

function altCond(flags, cfg) { const vs = flags[cfg.alt.flag === "isWarthog" ? "isWarthog" : cfg.alt.flag] || []; return vs.length ? vs.map((v) => `q.variant == ${v}`).join(" || ") : "0"; }
const hex = (n) => "#" + n.toString(16).padStart(6, "0");
const title = (s) => s.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

const HUNT_GOALS = new Set(["HuntMobTarget", "HuntPackMobTarget", "HuntWeakerTarget", "EntityTerrorBird$2"]);
// entity properties (synced to the client): states the Java entity syncs with SynchedEntityData
function baseProperties(id, uses, info) {
  const p = {
    [`${NS}:init`]: { type: "bool", default: false },
    [`${NS}:skin`]: { type: "int", range: [0, 120], default: 0, client_sync: true },
    [`${NS}:gender`]: { type: "int", range: [0, 1], default: 0, client_sync: true },
    [`${NS}:size`]: { type: "float", range: ["__F0.1", "__F4.0"], default: "__F1.0", client_sync: true },
    [`${NS}:sleeping`]: { type: "bool", default: false, client_sync: true },
    [`${NS}:sitting`]: { type: "bool", default: false, client_sync: true },
    [`${NS}:angry`]: { type: "bool", default: false, client_sync: true },
    [`${NS}:anim`]: { type: "int", range: [0, 32], default: 0, client_sync: true },
  };
  const extra = { "v.playing_dead": "playing_dead", "v.feeding": "feeding", "v.eating": "eating", "v.burrowing": "burrowing", "v.joeys": "joeys", "v.attached_male": "attached_male", "v.neck": "neck", "v.open": "open", "v.basking": "basking" };
  for (const [u, n] of Object.entries(extra)) if (uses.has(u)) p[`${NS}:${n}`] = n === "joeys" ? { type: "int", range: [0, 3], default: 0, client_sync: true } : { type: "bool", default: n === "open", client_sync: true };
  if (uses.has("v.neck_progress")) p[`${NS}:neck`] = { type: "bool", default: false, client_sync: true };
  if (uses.has("v.close_progress")) p[`${NS}:open`] = { type: "bool", default: true, client_sync: true };
  if (uses.has("v.bask_progress")) p[`${NS}:basking`] = { type: "bool", default: false, client_sync: true };
  if (id === "opossum") p[`${NS}:playing_dead`] = { type: "bool", default: false, client_sync: true };
  if (info.tameable) p[`${NS}:command`] = { type: "int", range: [0, 2], default: 0 };              // 0 wander, 1 follow, 2 sit
  if (info.targets.some((t) => HUNT_GOALS.has(t.name))) {
    p[`${NS}:can_hunt`] = { type: "bool", default: true };        // huntingCooldown == 0
    p[`${NS}:hunts_players`] = { type: "bool", default: false };  // threat level (with the pack) above the player's
  }
  if (info.rodeo || info.targets.some((t) => t.name === "ProtectChildrenTarget")) p[`${NS}:provoked`] = { type: "bool", default: false };
  return p;
}

// ------------------------------------------------------------- BP entity
function buildBP(id, cfg, species, variants, info, props, models) {
  const A = info.attrs;
  const baseHealth = A.health || 10, baseAttack = A.attack || 0;
  const javaSpeed = A.speed || 0.2;
  const comps = {};
  const groups = {};
  const events = {};
  const fam = [NS, `${NS}_${id}`, "mob", cfg.kind === "water" ? "fish" : "animal"];
  const ecoLevels = {};
  // ---- core
  comps["minecraft:type_family"] = { family: fam };
  comps["minecraft:health"] = { value: baseHealth, max: baseHealth };
  if (baseAttack > 0) comps["minecraft:attack"] = { damage: baseAttack };
  comps["minecraft:collision_box"] = { width: cfg.size[0], height: cfg.size[1] };
  comps["minecraft:physics"] = {};
  comps["minecraft:pushable"] = { is_pushable: true, is_pushable_by_piston: true };
  comps["minecraft:nameable"] = {};
  comps["minecraft:leashable"] = {};
  comps["minecraft:conditional_bandwidth_optimization"] = {};
  comps["minecraft:follow_range"] = { value: A.follow || 16, max: A.follow || 16 };
  if (A.kb_resist) comps["minecraft:knockback_resistance"] = { value: Math.min(1, A.kb_resist) };
  comps["minecraft:loot"] = { table: `loot_tables/entities/${NS}/${id}.json` };
  comps["minecraft:experience_reward"] = { on_bred: "Math.Random(1,7)", on_death: "query.last_hit_by_player ? Math.Random(1,3) : 0" };
  comps["minecraft:hurt_on_condition"] = { damage_conditions: [{ filters: { test: "in_lava", subject: "self" }, cause: "lava", damage_per_tick: 4 }] };
  comps["minecraft:despawn"] = { despawn_from_distance: { min_distance: 54, max_distance: 128 }, filters: { all_of: [{ test: "is_persistent", value: false }, { test: "is_baby", value: false }, { test: "has_component", operator: "!=", value: "minecraft:is_tamed" }] } };
  if (info.tameable) delete comps["minecraft:leashable"]; // ComplexMob.canBeLeashed: only tamed ones (uw:tamed group)
  if (cfg.kind === "water") comps["minecraft:despawn"].despawn_from_distance = { min_distance: 32, max_distance: 64 };

  // ---- locomotion archetypes
  const g = (n) => info.goals.find((x) => x.name === n);
  if (cfg.kind === "land") {
    comps["minecraft:movement"] = { value: javaSpeed };
    comps["minecraft:movement.basic"] = {};
    comps["minecraft:jump.static"] = {};
    comps["minecraft:navigation.walk"] = { can_path_over_water: false, avoid_water: true, avoid_damage_blocks: true, can_open_doors: false };
    comps["minecraft:breathable"] = { total_supply: 15, suffocate_time: 0 };
    comps["minecraft:behavior.float"] = { priority: 0 };
    if (cfg.climber) { comps["minecraft:navigation.climb"] = { can_path_over_water: false, avoid_water: true }; comps["minecraft:can_climb"] = {}; delete comps["minecraft:navigation.walk"]; }
  } else if (cfg.kind === "amphibious") {
    const land = Math.max(0.1, Math.min(0.25, javaSpeed * 0.3));
    comps["minecraft:movement"] = { value: land };
    comps["minecraft:underwater_movement"] = { value: r3(Math.max(0.06, javaSpeed * 0.2)) };
    comps["minecraft:movement.amphibious"] = { max_turn: 10 };
    comps["minecraft:jump.static"] = {};
    comps["minecraft:navigation.generic"] = { is_amphibious: true, can_path_over_water: true, can_swim: true, can_walk: true, can_sink: false, can_breach: false, avoid_damage_blocks: true };
    comps["minecraft:breathable"] = { total_supply: 300, suffocate_time: 0, breathes_air: true, breathes_water: true };
    comps["minecraft:behavior.move_to_water"] = { priority: 6, search_range: 16, search_height: 5, goal_radius: 1.5 };
    comps["minecraft:behavior.random_swim"] = { priority: 5, speed_multiplier: 1, xz_dist: 10, y_dist: 3, interval: 120 };
    comps["minecraft:behavior.random_stroll"] = { priority: 5, speed_multiplier: 1, interval: 120 };
  } else if (cfg.kind === "water") {
    comps["minecraft:movement"] = { value: 0.1 };
    comps["minecraft:underwater_movement"] = { value: r3(Math.max(0.05, javaSpeed * 0.25)) };
    comps["minecraft:movement.sway"] = { sway_amplitude: 0 };
    comps["minecraft:navigation.generic"] = { is_amphibious: false, can_path_over_water: false, can_swim: true, can_walk: false, can_breach: true, can_sink: false };
    if (cfg.breathesAir) { comps["minecraft:breathable"] = { total_supply: 240, suffocate_time: 0, breathes_air: true, breathes_water: false, generates_bubbles: false }; comps["minecraft:behavior.swim_up_for_breath"] = { priority: 1, material_type: "water", search_radius: 16, search_height: 16 }; }
    else { comps["minecraft:breathable"] = { total_supply: 15, suffocate_time: 0, breathes_air: false, breathes_water: true, generates_bubbles: false }; }
    comps["minecraft:behavior.swim_idle"] = { priority: 5, idle_time: 5, success_rate: 0.1 };
    comps["minecraft:behavior.random_swim"] = { priority: 3, speed_multiplier: 1, interval: cfg.bottom ? 40 : 0, xz_dist: cfg.bottom ? 8 : 16, y_dist: cfg.bottom ? 1 : 4 };
    comps["minecraft:behavior.swim_wander"] = { priority: 4, interval: 0.0166, look_ahead: 5, speed_multiplier: 0.014, wander_time: 5 };
    if (cfg.school) comps["minecraft:flocking"] = { in_water: true, match_variants: true, use_center_of_mass: true, low_flock_limit: 4, high_flock_limit: 8, goal_weight: 2, loner_chance: 0.1, influence_radius: 3, breach_influence: 7, separation_weight: 1.75, separation_threshold: 0.95, cohesion_weight: 2, cohesion_threshold: 1.95, innner_cohesion_threshold: 1.25, min_height: 1.5, max_height: 6, block_distance: 1, block_weight: 0.75 };
    if (g("FishBreachGoal") || g("WhaleBreachGoal")) comps["minecraft:behavior.random_breach"] = { priority: 6, interval: 50, xz_dist: 6, cooldown_time: 2 };
  } else if (cfg.kind === "flying") {
    comps["minecraft:movement"] = { value: javaSpeed };
    comps["minecraft:flying_speed"] = { value: 0.12 };
    comps["minecraft:navigation.hover"] = { can_path_over_water: true, can_sink: false, can_pass_doors: false, can_path_from_air: true, avoid_water: true, avoid_damage_blocks: true, avoid_sun: false };
    comps["minecraft:movement.hover"] = {};
    comps["minecraft:can_fly"] = {};
    comps["minecraft:jump.static"] = {};
    comps["minecraft:breathable"] = { total_supply: 15, suffocate_time: 0 };
    comps["minecraft:behavior.random_hover"] = { priority: 3, xz_dist: 8, y_dist: 8, y_offset: -1, interval: 1, hover_height: [1, 4] };
    comps["minecraft:behavior.float"] = { priority: 0 };
  } else if (cfg.kind === "sessile") {
    comps["minecraft:movement"] = { value: 0 };
    comps["minecraft:knockback_resistance"] = { value: 1 };
    comps["minecraft:breathable"] = { total_supply: 15, suffocate_time: 0, breathes_air: false, breathes_water: true };
    comps["minecraft:navigation.generic"] = { can_swim: true, can_walk: false };
    comps["minecraft:movement.basic"] = {};
    delete comps["minecraft:leashable"];
    comps["minecraft:pushable"] = { is_pushable: false, is_pushable_by_piston: true };
    if (A.armor) comps["minecraft:damage_sensor"] = { triggers: [{ on_damage: { filters: { test: "bool_property", subject: "self", domain: `${NS}:open`, value: false } }, deals_damage: "no" }] };
  }

  // ---- goals (Java registerGoals -> Bedrock behaviors)
  const ecoSelf = ecoOf(baseHealth, baseAttack);
  fam.push(`${NS}_eco_${Math.min(ecoSelf, 12)}`);
  const lowerEco = []; for (let k = 1; k < Math.min(ecoSelf, 13); k++) lowerEco.push(k);
  const higherEco = []; for (let k = ecoSelf + 2; k <= 12; k++) higherEco.push(k);
  const fam1 = (value, subject = "other") => ({ test: "is_family", subject, value });
  const selfFlag = (name, value = true) => ({ test: "bool_property", subject: "self", domain: `${NS}:${name}`, value });
  const NOTHING = { filters: fam1(`${NS}_nothing`), max_dist: 1 }; // matches no entity: switches a targeting goal off
  const vanillaPrey = VANILLA_PREY.filter(([, h, a]) => ecoOf(h, a) < ecoSelf).filter(([vid]) => (cfg.kind === "water") === /cod|salmon|tropical|squid/.test(vid) || cfg.kind === "amphibious").map(([vid]) => fam1(vid.split(":")[1].replace("_v2", "").replace("tropicalfish", "fish")));
  // HuntMobTarget: adults that are not on their hunting cooldown, on anything with a lower threat level (players too)
  const preyFilter = () => ({ all_of: [selfFlag("can_hunt"), { test: "is_baby", subject: "self", value: false }, { any_of: [...lowerEco.map((k) => fam1(`${NS}_eco_${k}`)), ...vanillaPrey, { all_of: [selfFlag("hunts_players"), fam1("player")] }] }, { test: "is_family", subject: "other", operator: "!=", value: `${NS}_${id}` }] });
  for (const goal of info.goals) {
    const a = argNums(goal.args); const p = goal.prio;
    switch (goal.name) {
      case "SmartSwimGoal_Land": comps["minecraft:behavior.float"] = { priority: 0 }; break;
      case "MeleeAttackGoal": case "SmartMeleeAttackGoal": case "MeleeAttackCircle": case "MeleeAttackCharger": case "SpitterAttackGoal":
        comps["minecraft:behavior.melee_attack"] = { priority: p, speed_multiplier: Math.max(comps["minecraft:behavior.melee_attack"]?.speed_multiplier || 0, a[0] || 1.2), track_target: true, require_complete_path: false, reach_multiplier: Math.max(1.5, cfg.size[0] * 1.2) };
        if (!comps["minecraft:attack"]) comps["minecraft:attack"] = { damage: Math.max(1, baseAttack) };
        break;
      case "SmartMateGoal": comps["minecraft:behavior.breed"] = { priority: p, speed_multiplier: a[0] || 1 }; break;
      case "SmartAvoidGoal": case "OpossumBackOffGoal": {
        const dist = goal.args.includes("f_22277_") ? (A.follow || 16) : (a[0] || 16);
        comps["minecraft:behavior.avoid_mob_type"] = { priority: p, entity_types: [{ filters: { any_of: [...higherEco.map((k) => ({ test: "is_family", subject: "other", value: `${NS}_eco_${k}` })), ...(ecoSelf < 7 ? [{ test: "is_family", subject: "other", value: "player" }] : [])], none_of: [{ test: "is_family", subject: "other", value: `${NS}_${id}` }, ...(props[`${NS}:provoked`] ? [selfFlag("provoked")] : [])] }, max_dist: dist, walk_speed_multiplier: a[1] || 1.2, sprint_speed_multiplier: a[2] || 1.6 }] };
        break;
      }
      case "FollowParentGoal": comps["minecraft:behavior.follow_parent"] = { priority: p, speed_multiplier: a[0] || 1.25 }; break;
      case "SmartWanderGoal": case "RandomStrollGoal": case "WaterAvoidingRandomStrollGoal":
        comps["minecraft:behavior.random_stroll"] = { priority: p, speed_multiplier: a[0] || 1, interval: goal.name === "SmartWanderGoal" && a.length >= 2 && a[1] > 1 ? a[1] : (goal.name === "RandomStrollGoal" ? (a[1] || 120) : 120) };
        break;
      case "SmartLookAtGoal": comps["minecraft:behavior.look_at_entity"] = { priority: p, look_distance: a[0] || 10, filters: { test: "is_family", subject: "other", value: "mob" } }; comps["minecraft:behavior.look_at_player"] = { priority: p, look_distance: a[0] || 10, probability: 0.02 }; comps["minecraft:behavior.random_look_around"] = { priority: p + 1 }; break;
      case "RandomLookAroundGoal": comps["minecraft:behavior.random_look_around"] = { priority: p }; break;
      case "GrazeGoal": comps["minecraft:behavior.eat_block"] = { priority: p, success_chance: `query.is_baby ? 0.02 : 0.001`, time_until_eat: 1.8, eat_and_replace_block_pairs: [{ eat_block: "grass_block", replace_block: "dirt" }, { eat_block: "short_grass", replace_block: "air" }, { eat_block: "tall_grass", replace_block: "air" }], on_eat: { event: `${NS}:on_graze`, target: "self" } }; events[`${NS}:on_graze`] = {}; break;
      case "AmphibiousRandomSwimGoal": comps["minecraft:behavior.random_swim"] = { priority: p, speed_multiplier: a[0] || 1, interval: a[1] || 120, xz_dist: 10, y_dist: 3 }; break;
      case "AmphibiousTransition": comps["minecraft:behavior.move_to_land"] = { priority: p + 2, search_range: 16, search_height: 5, goal_radius: 1, search_count: 0 }; break;
      case "PanicGoal": case "SmartPanicGoal": comps["minecraft:behavior.panic"] = { priority: p, speed_multiplier: a[0] || 1.25 }; break;
      case "ComplexMobAquatic$SwimGoal": case "FishWanderAsSchoolGoal": case "SharkSwimmingGoal": case "WhaleSwimmingGoal": case "EntitySawfish$1": break;
      case "BreathAirGoal": break; // swim_up_for_breath (water kind)
      case "EntityAnaconda$1": comps["minecraft:behavior.random_stroll"] = { priority: p, speed_multiplier: a[0] || 0.7, interval: 120 }; break;
      case "ButterflyFlutterTowardsGoal": comps["minecraft:behavior.go_home"] = undefined; break;
      default: break; // custom goals handled by the script (see scripts/behaviors.js) or noted as deviations
    }
  }
  // targets
  for (const t of info.targets) {
    const a = argNums(t.args); const p = t.prio;
    switch (t.name) {
      case "HurtByTargetGoal": case "SmartHurtByTargetGoal": case "HurtPackByTargetGoal":
        comps["minecraft:behavior.hurt_by_target"] = { priority: p, alert_same_type: t.name === "HurtPackByTargetGoal" || t.args.includes("m_26044_") || info.targets.some((x) => x.name === "ProtectChildrenTarget"), hurt_owner: false };
        break;
      case "HuntMobTarget": case "HuntPackMobTarget": case "HuntWeakerTarget": case "EntityTerrorBird$2": {
        const old = comps["minecraft:behavior.nearest_attackable_target"];
        comps["minecraft:behavior.nearest_attackable_target"] = { priority: old ? Math.min(old.priority, p) : p, must_see: true, reselect_targets: true, within_radius: A.follow || 16, attack_interval: 30, must_see_forget_duration: 5, entity_types: [{ filters: preyFilter(), max_dist: A.follow || 16 }] };
        break;
      }
      case "DontThreadOnMeTarget": {
        const nat = comps["minecraft:behavior.nearest_attackable_target"] || { priority: p, must_see: true, reselect_targets: true, entity_types: [] };
        nat.entity_types = nat.entity_types || []; nat.entity_types.push({ filters: { any_of: [{ test: "is_family", subject: "other", value: "player" }, ...higherEco.map((k) => ({ test: "is_family", subject: "other", value: `${NS}_eco_${k}` }))] }, max_dist: 2 });
        comps["minecraft:behavior.nearest_attackable_target"] = nat;
        break;
      }
      case "HippoTerritoryTargetGoal": {
        const nat = comps["minecraft:behavior.nearest_attackable_target"] || { priority: p, must_see: true, reselect_targets: true, entity_types: [] };
        nat.entity_types.push({ filters: { all_of: [{ test: "in_water", subject: "self" }, { test: "in_water", subject: "other" }, { any_of: [{ test: "is_family", subject: "other", value: "player" }, { test: "is_family", subject: "other", value: "mob" }] }, { test: "is_family", subject: "other", operator: "!=", value: `${NS}_${id}` }] }, max_dist: 6 });
        comps["minecraft:behavior.nearest_attackable_target"] = nat; break;
      }
      case "BeAnAssTarget": {
        const nat = comps["minecraft:behavior.nearest_attackable_target"] || { priority: p, must_see: true, reselect_targets: true, entity_types: [] };
        nat.attack_interval = 60; nat.entity_types.push({ filters: { test: "is_family", subject: "other", value: "player" }, max_dist: 6 });
        comps["minecraft:behavior.nearest_attackable_target"] = nat; break;
      }
      case "SpitterTerritorialityGoal": case "BisonTerritorialityFight": break; // wild.js
      default: break;
    }
  }
  // ProtectChildrenTarget / a rider thrown off by RodeoGoal: wild.js sets uw:provoked for a while
  if (props[`${NS}:provoked`] && comps["minecraft:behavior.melee_attack"]) {
    const nat = comps["minecraft:behavior.nearest_attackable_target"] || { priority: 2, must_see: true, reselect_targets: true, entity_types: [] };
    nat.entity_types.push({ filters: { all_of: [selfFlag("provoked"), fam1("player")] }, max_dist: 16 });
    comps["minecraft:behavior.nearest_attackable_target"] = nat;
  }
  if (comps["minecraft:behavior.nearest_attackable_target"] && !comps["minecraft:behavior.melee_attack"]) { comps["minecraft:behavior.melee_attack"] = { priority: 2, speed_multiplier: 1.2, track_target: true }; if (!comps["minecraft:attack"]) comps["minecraft:attack"] = { damage: Math.max(1, baseAttack) }; }
  // ranged spit (Spitter attack goal / camel spit) uses llama spit
  if (info.goals.some((x) => x.name === "SpitterAttackGoal") || info.animDurations.ATTACK_SPIT) {
    comps["minecraft:shooter"] = { def: "minecraft:llama_spit" };
    comps["minecraft:behavior.ranged_attack"] = { priority: 3, attack_interval_min: 2, attack_interval_max: 4, attack_radius: 10, attack_radius_min: 4, speed_multiplier: 1 };
  }

  // the script needs to know when a mob has a target (Entity.target is not in the stable API)
  if (comps["minecraft:behavior.melee_attack"]) {
    comps["minecraft:on_target_acquired"] = { event: `${NS}:target_acquired`, target: "self" }; events[`${NS}:target_acquired`] = {};
    comps["minecraft:on_target_escape"] = { event: `${NS}:target_lost`, target: "self" }; events[`${NS}:target_lost`] = {};
  }
  // damage rules: a hidden tortoise takes 20 %, bears ignore berry bushes and camels ignore cacti (both "contact")
  if (id === "tortoise") comps["minecraft:damage_sensor"] = { triggers: [{ on_damage: { filters: selfFlag("sitting") }, deals_damage: "yes", damage_multiplier: 0.2 }] };
  if (id === "bear" || id === "camel") comps["minecraft:damage_sensor"] = { triggers: [{ cause: "contact", deals_damage: "no" }] };

  // ---- sleeping (GotoSleepGoal -> script sets uw:sleeping and fires these events)
  const sleeps = info.goals.some((x) => x.name === "GotoSleepGoal");
  groups[`${NS}:asleep`] = { "minecraft:movement": { value: 0 }, "minecraft:underwater_movement": { value: 0 }, "minecraft:behavior.random_stroll": { priority: 99, speed_multiplier: 0, interval: 100000 }, "minecraft:behavior.random_look_around": { priority: 99 }, "minecraft:behavior.look_at_player": { priority: 99, look_distance: 0, probability: 0 } };
  events[`${NS}:sleep`] = { add: { component_groups: [`${NS}:asleep`] }, set_property: { [`${NS}:sleeping`]: true } };
  events[`${NS}:wake`] = { remove: { component_groups: [`${NS}:asleep`] }, set_property: { [`${NS}:sleeping`]: false } };
  // sitting / hiding (tortoise shell, opossum playing dead)
  groups[`${NS}:sitting`] = { "minecraft:movement": { value: 0 }, "minecraft:underwater_movement": { value: 0 } };
  events[`${NS}:sit`] = { add: { component_groups: [`${NS}:sitting`] }, set_property: { [`${NS}:sitting`]: true } };
  events[`${NS}:stand`] = { remove: { component_groups: [`${NS}:sitting`] }, set_property: { [`${NS}:sitting`]: false } };
  if (props[`${NS}:playing_dead`]) {
    groups[`${NS}:playing_dead`] = { "minecraft:movement": { value: 0 }, "minecraft:behavior.random_stroll": { priority: 99, speed_multiplier: 0, interval: 100000 } };
    events[`${NS}:play_dead`] = { add: { component_groups: [`${NS}:playing_dead`] }, set_property: { [`${NS}:playing_dead`]: true } };
    events[`${NS}:stop_playing_dead`] = { remove: { component_groups: [`${NS}:playing_dead`] }, set_property: { [`${NS}:playing_dead`]: false } };
  }
  
  // ---- age / breeding
  const growing = species.growing_time || 4;
  const allFoods = [...new Set(variants.map((v) => mapItem(v.sp.favourite_food || species.favourite_food)).filter(Boolean))];
  groups[`${NS}:baby`] = {
    "minecraft:is_baby": {},
    "minecraft:ageable": { duration: Math.round(growing * 1200), ...(info.tameable ? {} : { feed_items: allFoods }), grow_up: { event: "minecraft:ageable_grow_up", target: "self" } },
    "minecraft:behavior.follow_parent": comps["minecraft:behavior.follow_parent"] || { priority: 5, speed_multiplier: 1.1 },
    "minecraft:collision_box": { width: r3(cfg.size[0] * 0.5), height: r3(cfg.size[1] * 0.5) },
  };
  groups[`${NS}:adult`] = { "minecraft:experience_reward": { on_bred: "Math.Random(1,7)", on_death: "query.last_hit_by_player ? Math.Random(1,3) : 0" } };
  events["minecraft:ageable_grow_up"] = { remove: { component_groups: [`${NS}:baby`] }, add: { component_groups: [`${NS}:adult`] } };
  events["minecraft:entity_born"] = { add: { component_groups: [`${NS}:baby`] } };
  const babyChance = info.tameable ? 15 : 5; // only young can be tamed, so they have to be findable
  events[`${NS}:make_baby`] = { remove: { component_groups: [`${NS}:adult`] }, add: { component_groups: [`${NS}:baby`] } };
  events["minecraft:entity_spawned"] = { randomize: [{ weight: 100 - babyChance, add: { component_groups: [`${NS}:adult`] } }, { weight: babyChance, add: { component_groups: [`${NS}:baby`] } }] };
  events["minecraft:entity_transformed"] = { add: { component_groups: [`${NS}:adult`] } };

  // ---- species (variant) groups: health/attack/collision/breeding food per species
  for (const v of variants) {
    const sp = v.sp; const sc = sp.scale || 1;
    const hp = sp.health || baseHealth; const atk = sp.attack !== undefined ? sp.attack : baseAttack;
    const grp = {
      "minecraft:variant": { value: v.variant },
      "minecraft:health": { value: hp, max: hp },
      "minecraft:collision_box": { width: r3(Math.min(cfg.size[0] * sc, 4)), height: r3(Math.min(cfg.size[1] * sc, 4)) },
    };
    if (atk > 0 && comps["minecraft:attack"]) grp["minecraft:attack"] = { damage: atk };
    const food = mapItem(sp.favourite_food || species.favourite_food);
    if (comps["minecraft:behavior.breed"] && food) grp["minecraft:breedable"] = { require_tame: false, love_filters: { test: "is_baby", subject: "self", value: false }, breeds_with: { mate_type: `${NS}:${id}`, baby_type: `${NS}:${id}`, breed_event: { event: "minecraft:entity_born", target: "baby" } }, breed_items: [food], mutation_factor: { variant: 0 } };
    groups[`${NS}:species_${v.variant}`] = grp;
    events[`${NS}:set_species_${v.variant}`] = { add: { component_groups: [`${NS}:species_${v.variant}`] } };
  }
  if (info.tameable) addTaming({ id, cfg, info, comps, groups, events, variants, species, growing, allFoods, NOTHING });
  if (info.rodeo) { // EntityBison$RodeoGoal / EntityBoar$GoHogWildGoal: wild adults can be mounted, but not for long
    groups[`${NS}:rodeo`] = { "minecraft:rideable": { seat_count: 1, family_types: ["player"], interact_text: "action.interact.ride.horse", crouching_skip_interact: true, seats: { position: [0, r3(cfg.size[1] * 0.85), 0] } } };
    groups[`${NS}:bucking`] = { "minecraft:behavior.random_stroll": { priority: 1, speed_multiplier: id === "bison" ? 1.8 : 2, interval: 1, xz_dist: 6, y_dist: 4 } };
    events[`${NS}:rodeo_on`] = { add: { component_groups: [`${NS}:rodeo`] } };
    events[`${NS}:rodeo_off`] = { remove: { component_groups: [`${NS}:rodeo`, `${NS}:bucking`] } };
    events[`${NS}:buck`] = { add: { component_groups: [`${NS}:bucking`] } };
    events[`${NS}:stop_bucking`] = { remove: { component_groups: [`${NS}:bucking`] } };
  }
  // generic breedable fallback (all foods) until the script applies the species group
  if (comps["minecraft:behavior.breed"]) {
    const foods = [...new Set(variants.map((v) => mapItem(v.sp.favourite_food || species.favourite_food)).filter(Boolean))];
    if (foods.length) comps["minecraft:behavior.tempt"] = { priority: 4, speed_multiplier: 1.1, items: foods, can_tempt_vertically: cfg.kind !== "land" };
    if (foods.length) comps["minecraft:breedable"] = { require_tame: false, breeds_with: { mate_type: `${NS}:${id}`, baby_type: `${NS}:${id}`, breed_event: { event: "minecraft:entity_born", target: "baby" } }, breed_items: foods, mutation_factor: { variant: 0 } };
  }
  comps["minecraft:interact"] = undefined;
  for (const k of Object.keys(comps)) if (comps[k] === undefined) delete comps[k];
  return {
    format_version: "1.21.90",
    "minecraft:entity": {
      description: { identifier: `${NS}:${id}`, is_spawnable: true, is_summonable: true, properties: props },
      component_groups: groups,
      components: comps,
      events,
    },
  };
}

// ------------------------------------------------------------- taming, commands, owner goals
// Java: ComplexMob.mobInteract (young + favourite food, 1 in 3), SmartFollowOwnerGoal, OwnerHurtByTargetGoal, SmartOwnerHurtTargetGoal.
// The script part (messages, owner data, deed, feeding) is static/BP/scripts/taming.js.
function addTaming({ id, cfg, info, comps, groups, events, variants, species, growing, allFoods, NOTHING }) {
  const g = (n) => `${NS}:${n}`;
  const isTamed = { test: "is_tamed", subject: "self", value: true };
  const onTame = { event: g("on_tame"), target: "self" };
  // wild young of each species accept their own favourite food (added by taming.js once the species is known)
  const wild = [];
  for (const v of variants) {
    const food = mapItem(v.sp.favourite_food || species.favourite_food); if (!food) continue;
    const n = g(`tameable_${v.variant}`); wild.push(n);
    groups[n] = { "minecraft:tameable": { probability: 0.33, tame_items: [food], tame_event: onTame } };
    events[g(`allow_taming_${v.variant}`)] = { add: { component_groups: [n] } };
  }
  // used by the script to hand a mob to a player (ownership deed, cage, young of tamed parents)
  groups[g("tame_transfer")] = { "minecraft:tameable": { probability: 1, tame_items: ["minecraft:barrier"], tame_event: onTame } }; wild.push(g("tame_transfer"));
  events[g("allow_transfer")] = { add: { component_groups: [g("tame_transfer")] } };

  const tamed = { "minecraft:is_tamed": {}, "minecraft:persistent": {}, "minecraft:leashable": {} };
  // tamed mobs neither hunt nor flee
  if (comps["minecraft:behavior.nearest_attackable_target"]) tamed["minecraft:behavior.nearest_attackable_target"] = { priority: 10, entity_types: [NOTHING] };
  if (comps["minecraft:behavior.avoid_mob_type"]) tamed["minecraft:behavior.avoid_mob_type"] = { priority: 10, entity_types: [{ ...NOTHING, walk_speed_multiplier: 1, sprint_speed_multiplier: 1 }] };
  // owner + empty hand: next command (also gives touch players a button)
  tamed["minecraft:interact"] = { interactions: [{ on_interact: { filters: { all_of: [{ test: "is_family", subject: "other", value: "player" }, { test: "is_owner", subject: "other", value: true }, { test: "all_slots_empty", subject: "other", value: "main_hand" }] }, event: g("next_command"), target: "self" }, use_item: false, interact_text: "action.interact.uw_command" }] };
  events[g("next_command")] = {};
  groups[g("tamed")] = tamed;
  groups[g("tamed_baby")] = { "minecraft:ageable": { duration: Math.round(growing * 1200), feed_items: allFoods, grow_up: { event: "minecraft:ageable_grow_up", target: "self" } } };

  const f = info.follow || { speed: 1.3, start: 12, stop: 3 }; // the wildebeest has no follow goal in Java
  const fights = !!comps["minecraft:behavior.melee_attack"];
  const noStroll = { priority: 99, speed_multiplier: 0, interval: 100000 };
  if (fights) groups[g("cmd_guard")] = {
    "minecraft:behavior.owner_hurt_by_target": { priority: 1 },
    "minecraft:behavior.owner_hurt_target": { priority: 2, entity_types: [{ filters: { all_of: [{ test: "is_family", subject: "other", operator: "!=", value: "creeper" }, { test: "is_family", subject: "other", operator: "!=", value: "ghast" }, { test: "is_tamed", subject: "other", value: false }] }, max_dist: 32 }] },
  };
  groups[g("cmd_follow")] = { "minecraft:behavior.follow_owner": { priority: 3, speed_multiplier: f.speed, start_distance: f.start, stop_distance: f.stop }, "minecraft:behavior.random_stroll": noStroll };
  groups[g("cmd_stay")] = { "minecraft:movement": { value: 0 }, "minecraft:underwater_movement": { value: 0 }, "minecraft:behavior.random_stroll": noStroll };
  const guard = fights ? [g("cmd_guard")] : [];
  const cmd = (value, add, remove) => ({ remove: { component_groups: [...remove, g("asleep"), g("sitting")] }, ...(add.length ? { add: { component_groups: add } } : {}), set_property: { [g("command")]: value, [g("sitting")]: value === 2, [g("sleeping")]: false } });
  events[g("cmd_0")] = cmd(0, guard, [g("cmd_follow"), g("cmd_stay")]);
  events[g("cmd_1")] = cmd(1, [...guard, g("cmd_follow")], [g("cmd_stay")]);
  events[g("cmd_2")] = cmd(2, [g("cmd_stay")], [...guard, g("cmd_follow")]);
  // a sitting mob that gets hurt stands up and defends itself; taming.js sends it back afterwards
  events[g("stay_break")] = { remove: { component_groups: [g("cmd_stay")] }, ...(guard.length ? { add: { component_groups: guard } } : {}), set_property: { [g("sitting")]: false } };

  const becomeTame = { remove: { component_groups: [...wild, ...(info.rodeo ? [g("rodeo"), g("bucking")] : [])] }, add: { component_groups: [g("tamed"), ...guard] } };
  const babyFood = { filters: { test: "is_baby", subject: "self", value: true }, add: { component_groups: [g("tamed_baby")] } };
  events[g("on_tame")] = { sequence: [becomeTame, babyFood] };
  // young of tamed parents are born tame (breedable.inherit_tamed)
  events["minecraft:entity_born"] = { sequence: [{ add: { component_groups: [g("baby")] } }, { filters: isTamed, add: { component_groups: [g("tamed"), g("tamed_baby"), ...guard] } }] };
  events["minecraft:ageable_grow_up"].remove.component_groups.push(g("tamed_baby"), ...wild);
}

// ------------------------------------------------------------- spawn rules (spawn_tables -> Bedrock)
// ------------------------------------------------------------- exact biome filters
// Vanilla Bedrock biome tags (tools/data/bedrock_biome_tags.json, from Mojang/bedrock-samples) + the runtime species
// matcher (static/BP/scripts/biome_match.js): a mob only spawns where at least one of its species fits.
const BIOME_TAGS = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "bedrock_biome_tags.json"), "utf8"));
const OVERWORLD_BIOMES = Object.keys(BIOME_TAGS).filter((b) => BIOME_TAGS[b].some((t) => t === "overworld" || t === "overworld_generation"));
const { speciesFits } = new Function(fs.readFileSync(path.join(__dirname, "static", "BP", "scripts", "biome_match.js"), "utf8").replace(/export /g, "") + "; return { speciesFits };")();
// gameplay-only tags (spawn rules, fishing, structures) are dropped first and never used to exclude
const SEMANTIC = new Set(["ocean", "deep", "warm", "lukewarm", "cold", "frozen", "legacy", "forest", "birch", "roofed", "oak_forest", "flower_forest", "dappled_forest", "pale_garden", "cherry_grove", "taiga", "mega", "jungle", "bamboo", "edge", "swamp", "mangrove_swamp", "savanna", "plateau", "desert", "mesa", "plains", "extreme_hills", "mountains", "mountain", "meadow", "grove", "snowy_slopes", "frozen_peaks", "jagged_peaks", "stone", "ice_plains", "ice", "river", "beach", "mutated", "hills", "mushroom_island", "shore"]);
const NOISY = (t) => !SEMANTIC.has(t);
const tagTest = (t) => ({ test: "has_biome_tag", value: t });
const SURFACE_BIOMES = OVERWORLD_BIOMES.filter((b) => !/caves|deep_dark/.test(b)); // underground rules cover cave biomes
const filterHits = (f) => OVERWORLD_BIOMES.filter((b) => f.all.every((t) => BIOME_TAGS[b].includes(t)) && !f.none.some((t) => BIOME_TAGS[b].includes(t)));
function biomeFilterFor(target) {
  // smallest tag filter that selects the target biome and nothing outside the target set
  const tgt = new Set(target), out = [];
  const covered = new Set();
  for (const b of target) {
    if (covered.has(b)) continue;
    const ok = (g) => { const h = filterHits(g); return h.includes(b) && h.every((x) => tgt.has(x)); };
    // exclusions for every non-target biome that has all tags in T; semanticOnly: exclude with semantic tags only
    const build = (T, semanticOnly) => {
      const f = { all: [...T], none: [] };
      for (const c of OVERWORLD_BIOMES) {
        if (tgt.has(c) || !T.every((t) => BIOME_TAGS[c].includes(t))) continue;
        const extra = BIOME_TAGS[c].filter((t) => !T.includes(t) && t !== "overworld" && t !== "overworld_generation");
        const d = extra.find((t) => !NOISY(t)) || (semanticOnly ? undefined : extra[0]);
        if (!d) return null;
        if (!f.none.includes(d)) f.none.push(d);
      }
      return ok(f) ? f : null;
    };
    const all = BIOME_TAGS[b].filter((t) => t !== "overworld" && t !== "overworld_generation");
    const sem = all.filter((t) => !NOISY(t));
    let f = (sem.length && build(sem, true)) || build(all, false);
    if (!f) { warnings.push(`biome ${b}: no exact tag filter`); continue; }
    for (const t of [...f.all].sort((x, y) => NOISY(y) - NOISY(x))) { const g = build(f.all.filter((x) => x !== t), !f.all.some(NOISY)); if (g && g.all.length && g.none.length <= f.none.length + 1) f = g; }
    for (const t of [...f.none]) { const g = { all: f.all, none: f.none.filter((x) => x !== t) }; if (ok(g)) f = g; }
    filterHits(f).forEach((x) => covered.add(x));
    out.push(f);
  }
  const uniq = [...new Map(out.map((f) => [JSON.stringify(f), f])).values()];
  return { any_of: uniq.map((f) => (f.none.length ? { all_of: f.all.map(tagTest), none_of: f.none.map(tagTest) } : f.all.length === 1 ? tagTest(f.all[0]) : { all_of: f.all.map(tagTest) })) };
}

function buildSpawnRules() {
  const tables = fs.readdirSync(path.join(DATA, "spawn_tables")).map((f) => readJSON(path.join(DATA, "spawn_tables", f)));
  const perMob = {};
  for (const t of tables) for (const e of t.entries) { const id = e.type.split(":")[1]; (perMob[id] = perMob[id] || []).push({ table: t.name, ...e }); }
  for (const [id, entries] of Object.entries(perMob)) {
    if (!MOBS[id]) continue;
    const sp = readJSON(path.join(DATA, "entities", `${id}.json`));
    const conditions = [];
    for (const e of entries) {
      // biomes: union of species biomes (the script then picks a species valid for the exact biome)
      const anyTags = new Set();
      for (const s of sp.species) for (const grp of biomeTagsOf(s.spawnBiomes)) grp.any.forEach((x) => anyTags.add(JSON.stringify(x)));
      const CAVE = new Set(CATEGORY_TAGS.underground.map((x) => JSON.stringify(x)));
      const tags = [...anyTags].filter((x) => !CAVE.has(x)).map((x) => JSON.parse(x));
      const groupMin = e.size_min, groupMax = e.size_max;
      const base = {
        "minecraft:weight": { default: Math.max(1, Math.round(e.weight * (e.table === "critter" ? 2 : 1))) },
        "minecraft:herd": { min_size: groupMin, max_size: groupMax },
        "minecraft:biome_filter": biomeFilterFor(SURFACE_BIOMES.filter((b) => scriptData.mobs[id].species.some((s) => speciesFits(s, b, false)))),
      };
      let cond;
      switch (e.table) {
        case "water_ocean": cond = { ...base, "minecraft:spawns_underwater": {}, "minecraft:distance_filter": { min: 24, max: 64 }, "minecraft:height_filter": { min: 30, max: 64 }, "minecraft:density_limit": { underwater: 3 } }; break;
        case "water_river": cond = { ...base, "minecraft:spawns_underwater": {}, "minecraft:distance_filter": { min: 24, max: 64 }, "minecraft:density_limit": { underwater: 3 } }; break;
        case "benthos": cond = { ...base, "minecraft:spawns_underwater": {}, "minecraft:distance_filter": { min: 24, max: 64 }, "minecraft:density_limit": { underwater: 1 } }; break;
        case "underground": base["minecraft:biome_filter"] = { test: "has_biome_tag", value: "overworld" }; cond = { ...base, "minecraft:spawns_on_surface": undefined, "minecraft:spawns_underground": {}, "minecraft:brightness_filter": { min: 0, max: 7, adjust_for_weather: false }, "minecraft:height_filter": { min: -60, max: 50 }, "minecraft:density_limit": { underground: 2 } }; delete cond["minecraft:spawns_on_surface"]; break;
        case "feeder": cond = { ...base, "minecraft:spawns_on_surface": {}, "minecraft:spawns_on_block_filter": ["minecraft:grass_block"], "minecraft:brightness_filter": { min: 7, max: 15, adjust_for_weather: false }, "minecraft:density_limit": { surface: 6 } }; break;
        default: cond = { ...base, "minecraft:spawns_on_surface": {}, "minecraft:spawns_on_block_filter": ["minecraft:grass_block", "minecraft:sand", "minecraft:red_sand", "minecraft:podzol", "minecraft:snow", "minecraft:dirt", "minecraft:coarse_dirt", "minecraft:mud", "minecraft:moss_block", "minecraft:mycelium", "minecraft:hardened_clay", "minecraft:stained_hardened_clay", "minecraft:gravel", "minecraft:stone", "minecraft:ice", "minecraft:packed_ice", "minecraft:snow_layer"], "minecraft:brightness_filter": { min: 7, max: 15, adjust_for_weather: false }, "minecraft:density_limit": { surface: e.table === "predators" ? 1 : 4 } };
      }
      conditions.push(cond);
    }
    const category = entries.some((e) => /water|benthos/.test(e.table)) ? "water_animal" : (entries.some((e) => e.table === "predators" || e.table === "underground") ? "monster" : "creature");
    write(path.join(BP, "spawn_rules", `${id}.json`), { format_version: "1.8.0", "minecraft:spawn_rules": { description: { identifier: `${NS}:${id}`, population_control: category === "monster" ? "animal" : category === "water_animal" ? "water_animal" : "animal" }, conditions } });
  }
}

// ------------------------------------------------------------- loot tables (Java -> Bedrock)
function convertLoot(j) {
  const pools = (j.pools || []).map((p) => {
    const pool = { rolls: typeof p.rolls === "object" ? { min: p.rolls.min, max: p.rolls.max } : p.rolls || 1, entries: [] };
    if (p.conditions) pool.conditions = convConds(p.conditions);
    for (const e of p.entries || []) {
      const type = (e.type || "minecraft:item").replace(/^minecraft:/, "");
      if (type === "empty") { pool.entries.push({ type: "empty", weight: e.weight || 1 }); continue; }
      if (type === "loot_table") { pool.entries.push({ type: "loot_table", name: `loot_tables/${String(e.name).replace(/^untamedwilds:/, NS + "/")}.json`, weight: e.weight || 1 }); continue; }
      const ent = { type: "item", name: mapItem(e.name), weight: e.weight || 1 };
      const fns = [];
      for (const f of e.functions || []) {
        const fn = f.function.replace(/^minecraft:/, "");
        if (fn === "set_count") fns.push({ function: "set_count", count: typeof f.count === "object" ? { min: f.count.min, max: f.count.max } : f.count });
        else if (fn === "looting_enchant") fns.push({ function: "looting_enchant", count: typeof f.count === "object" ? { min: f.count.min, max: f.count.max } : f.count });
        else if (fn === "furnace_smelt") fns.push({ function: "furnace_smelt", conditions: [{ condition: "entity_properties", entity: "this", properties: { on_fire: true } }] });
      }
      if (fns.length) ent.functions = fns;
      if (e.conditions) ent.conditions = convConds(e.conditions);
      pool.entries.push(ent);
    }
    return pool;
  });
  return { pools };
}
function convConds(cs) {
  const out = [];
  for (const c of cs) {
    const n = c.condition.replace(/^minecraft:/, "");
    if (n === "killed_by_player") out.push({ condition: "killed_by_player" });
    else if (n === "random_chance") out.push({ condition: "random_chance", chance: c.chance });
    else if (n === "random_chance_with_looting") out.push({ condition: "random_chance_with_looting", chance: c.chance, looting_multiplier: c.looting_multiplier });
  }
  return out;
}
function buildLoot() {
  const dir = path.join(DATA, "loot_tables");
  const walk = (d, rel) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p, path.join(rel, f)); else if (f.endsWith(".json")) { const r = path.join(rel, f); const cat = rel.split(path.sep)[0]; const outRel = cat === "entities" ? path.join("entities", NS, path.relative("entities", r)) : path.join(NS, r); write(path.join(BP, "loot_tables", outRel), convertLoot(readJSON(p))); } } };
  walk(dir, "");
  // mobs without a Java loot table drop nothing
  for (const id of Object.keys(MOBS)) { const p = path.join(BP, "loot_tables", "entities", NS, `${id}.json`); if (!fs.existsSync(p)) write(p, { pools: [] }); }
}

// ------------------------------------------------------------- sounds
function buildSounds() {
  const js = readJSON(path.join(ASSETS, "sounds.json"));
  const defs = {};
  for (const [ev, def] of Object.entries(js)) {
    const sounds = (def.sounds || []).map((s) => { const name = typeof s === "string" ? s : s.name; if (!name.startsWith("untamedwilds:")) return null; const rel = name.slice(13); return { name: `sounds/${NS}/${rel}`, volume: (s.volume || 1), pitch: s.pitch || 1 }; }).filter(Boolean);
    if (!sounds.length) continue;
    defs[`${NS}.${ev.replace(/^entity\./, "")}`] = { category: "neutral", sounds };
  }
  write(path.join(RP, "sounds", "sound_definitions.json"), { format_version: "1.14.0", sound_definitions: defs });
  const sdir = path.join(ASSETS, "sounds");
  const walk = (d, rel) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p, rel + f + "/"); else copy(p, path.join(RP, "sounds", NS, rel + f)); } };
  walk(sdir, "");
  // entity sound events (RP sounds.json)
  const entities = {};
  for (const id of Object.keys(MOBS)) {
    const sp = readJSON(path.join(DATA, "entities", `${id}.json`)).sounds || {};
    const ev = {};
    if (sp.hurt && mapSound(sp.hurt)) ev.hurt = mapSound(sp.hurt);
    if (sp.death && mapSound(sp.death)) ev.death = mapSound(sp.death);
    if (sp.ambient && mapSound(sp.ambient) && !scriptData.mobs[id].talk) ev.ambient = mapSound(sp.ambient);
    if (Object.keys(ev).length) entities[`${NS}:${id}`] = { volume: 1, pitch: [0.9, 1.1], events: ev };
  }
  write(path.join(RP, "sounds.json"), { entity_sounds: { entities } });
  return defs;
}

// ------------------------------------------------------------- main
function copyDir(src, dst) { for (const f of fs.readdirSync(src)) { const a = path.join(src, f), b = path.join(dst, f); if (fs.statSync(a).isDirectory()) copyDir(a, b); else copy(a, b); } }
function main() {
  for (const d of ["entities", "spawn_rules", "loot_tables", "items", "blocks", "recipes", "features", "feature_rules", "scripts"]) fs.rmSync(path.join(BP, d), { recursive: true, force: true });
  for (const d of ["entity", "models", "animations", "animation_controllers", "render_controllers", "textures", "sounds", "texts"]) fs.rmSync(path.join(RP, d), { recursive: true, force: true });
  copyDir(path.join(__dirname, "static", "BP"), BP);
  copyDir(path.join(__dirname, "static", "RP"), RP);
  const results = [];
  for (const id of Object.keys(MOBS)) { results.push(buildMob(id)); process.stdout.write(id + " "); }
  console.log(`\ntameable: ${tameList.join(", ")}`);
  buildSpawnRules();
  buildLoot();
  buildSounds();
  const ib = require("./build_items.js")({ write, copy, readJSON, NS, BP, RP, ASSETS, DATA, javaLang, lang, warnings, scriptData, ROOT });
  console.log(`items: ${ib.items}, blocks: ${ib.blocks}, cropped item frames: ${ib.cropped}`);
  const NL = String.fromCharCode(10);
  const book = require("./build_book.js")({ copy, readJSON, NS, RP, ASSETS, DATA, javaLang, warnings, title });
  write(path.join(BP, "scripts", "book_data.js"), "// generated by tools/build_book.js" + NL + "export const BOOK = " + JSON.stringify(book, null, 1) + ";" + NL);
  lang.push(...fs.readFileSync(path.join(__dirname, "data", "extra.lang"), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#")));
  write(path.join(BP, "scripts", "data.js"), "// generated by tools/build.js" + NL + "export const DATA = " + JSON.stringify(scriptData, null, 1) + ";" + NL);
  const header = ["## Untamed Wilds (Bedrock port) - generated by tools/build.js", "pack.name=Untamed Wilds", "pack.description=Port of the Untamed Wilds Java mod"];
  write(path.join(RP, "texts", "en_US.lang"), header.concat(lang).join(NL) + NL);
  write(path.join(RP, "texts", "languages.json"), ["en_US"]);
  write(path.join(ROOT, "tools", "out", "warnings.txt"), warnings.join(NL) + NL);
  console.log(`warnings: ${warnings.length} (tools/out/warnings.txt)`);
}
main();
