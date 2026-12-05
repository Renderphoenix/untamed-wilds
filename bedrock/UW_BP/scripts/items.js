// Untamed Wilds (Bedrock port) - item and block behaviour.
// Java sources: MobBucketedItem / MobBottledItem / MobSpawnItem / MobEggItem, EntityUtils.turnEntityIntoItem /
// mutateEntityIntoItem (mob capture in each entity's mobInteract), ChumItem, food effects (ModItems),
// CageBlock + CageBlockEntity, FeederBlock, ReedBlock / UndergrowthPoisonousBlock (columns), TallPlantBlock (aloe),
// TallGrassBlock (pampas), TitanArumBlock, AnemoneBlock, NestReptileBlock, StrangeEggBlock, CritterBurrowBlock.
import { world, system, ItemStack, BlockPermutation } from "@minecraft/server";
import { DATA } from "./data.js";

const NS = "uw";
const IT = DATA.items;
const warn = (m, e) => console.warn(`[UW] ${m}${e ? ": " + e : ""}`);
const safe = (fn, what) => { try { return fn(); } catch (e) { warn(what, e); } };
const rnd = (n) => Math.floor(Math.random() * n);
const isCreative = (p) => String(safe(() => p.getGameMode(), "gamemode")).toLowerCase() === "creative";
const FACE = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] };
const posKey = (dim, l) => `${dim.id}:${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)}`;

// ---------------------------------------------------------------- mob <-> item tables
const ITEM2MOB = {}; // item id -> {mob, kind, v}
const CAPTURE = {};  // mob -> {kind, variants}
for (const e of Object.values(IT.mobItems)) {
  CAPTURE[e.mob] = e;
  for (const [v, id] of Object.entries(e.variants)) ITEM2MOB[id] = { mob: e.mob, kind: e.kind, v: +v };
}

// Saves what makes this individual unique (ComplexMob NBT that EntityUtils writes into the item)
function snapshot(entity) {
  const d = { v: safe(() => entity.getComponent("minecraft:variant")?.value, "variant") ?? 0, baby: !!safe(() => entity.getComponent("minecraft:is_baby"), "baby"), name: entity.nameTag || undefined };
  for (const p of ["skin", "gender", "size"]) { const x = safe(() => entity.getProperty(`${NS}:${p}`), p); if (x !== undefined) d[p] = x; }
  const h = safe(() => entity.getComponent("minecraft:health"), "health"); if (h) d.health = h.currentValue;
  return d;
}
// Spawns a mob; main.js initMob() reads uw:force and restores species/skin/size/gender/baby
export function spawnMob(dim, typeId, loc, data) {
  return safe(() => {
    const e = dim.spawnEntity(typeId, loc);
    if (data && typeId.startsWith(NS + ":")) e.setDynamicProperty(`${NS}:force`, JSON.stringify(data));
    if (data && data.name) e.nameTag = data.name;
    return e;
  }, "spawn " + typeId);
}

function giveOrDrop(player, stack) {
  const inv = player.getComponent("minecraft:inventory")?.container; if (!inv) return;
  const left = inv.addItem(stack); if (left) player.dimension.spawnItem(left, player.location);
}
// Replaces one item of the selected stack with `result` (bucket/bottle filling)
function exchangeHeld(player, result) {
  const inv = player.getComponent("minecraft:inventory")?.container; if (!inv) return;
  const slot = player.selectedSlotIndex; const held = inv.getItem(slot);
  if (isCreative(player)) { giveOrDrop(player, result); return; }
  if (!held || held.amount <= 1) inv.setItem(slot, result);
  else { held.amount -= 1; inv.setItem(slot, held); giveOrDrop(player, result); }
}
function consumeHeld(player, n = 1, leftover) {
  if (isCreative(player)) return;
  const inv = player.getComponent("minecraft:inventory")?.container; if (!inv) return;
  const slot = player.selectedSlotIndex; const held = inv.getItem(slot); if (!held) return;
  if (held.amount <= n) inv.setItem(slot, leftover); else { held.amount -= n; inv.setItem(slot, held); if (leftover) giveOrDrop(player, leftover); }
}

// ---------------------------------------------------------------- capture (water bucket / glass bottle / empty hand / shovel)
world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
  const { player, target, itemStack } = ev;
  if (!target || !target.typeId.startsWith(NS + ":")) return;
  const mob = target.typeId.slice(3); const c = CAPTURE[mob]; if (!c) return;
  const held = itemStack ? itemStack.typeId : undefined;
  let ok;
  if (c.kind === "bucket") ok = held === "minecraft:water_bucket";
  else if (c.kind === "bottle") ok = held === "minecraft:glass_bottle";
  else if (mob === "giant_clam") ok = !!held && held.endsWith("_shovel"); // EntityGiantClam: ShovelItem, 1 in 4
  else ok = !held; // snake, tortoise, softshell turtle: empty main hand
  if (!ok) return;
  ev.cancel = true;
  system.run(() => safe(() => {
    if (!target.isValid) return;
    if (mob === "giant_clam" && rnd(4) !== 0) { player.dimension.playSound("dig.gravel", target.location, { pitch: 0.8 }); return; }
    const data = snapshot(target);
    const id = c.variants[data.v] || Object.values(c.variants)[0];
    const stack = new ItemStack(id, 1);
    stack.setDynamicProperty(`${NS}:data`, JSON.stringify(data));
    if (c.kind === "spawn") giveOrDrop(player, stack); else exchangeHeld(player, stack);
    player.dimension.playSound(c.kind === "bucket" ? "bucket.fill_fish" : c.kind === "bottle" ? "bottle.fill" : "random.pop", target.location);
    target.remove();
  }, "capture"));
});

// ---------------------------------------------------------------- release (use on a block face) + mob eggs
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const { player, block, blockFace, itemStack, isFirstEvent } = ev;
  if (!itemStack) return;
  const info = ITEM2MOB[itemStack.typeId]; const eggMob = IT.eggs[itemStack.typeId];
  if (!info && !eggMob) return;
  ev.cancel = true;
  if (isFirstEvent === false) return;
  const stored = safe(() => itemStack.getDynamicProperty(`${NS}:data`), "data");
  system.run(() => safe(() => {
    const o = FACE[blockFace] || [0, 1, 0];
    const p = { x: block.location.x + o[0], y: block.location.y + o[1], z: block.location.z + o[2] };
    const dim = player.dimension; const target = dim.getBlock(p); if (!target) return;
    const loc = { x: p.x + 0.5, y: p.y, z: p.z + 0.5 };
    if (eggMob) { // MobEggItem: hatch a baby of the mob (species chosen by biome)
      spawnMob(dim, `${NS}:${eggMob}`, loc, { baby: true });
      consumeHeld(player);
      return;
    }
    let data = { v: info.v };
    if (typeof stored === "string") { try { data = Object.assign(JSON.parse(stored), { v: info.v }); } catch { /* keep variant only */ } }
    if (info.kind === "bucket") { // BucketItem: empties the water, then spawns the mob
      if (target.isAir || target.typeId === "minecraft:water") safe(() => target.setType("minecraft:water"), "water");
      dim.playSound("bucket.empty_fish", loc);
      spawnMob(dim, `${NS}:${info.mob}`, loc, data);
      if (!isCreative(player)) consumeHeld(player, 1, new ItemStack("minecraft:bucket", 1));
    } else {
      spawnMob(dim, `${NS}:${info.mob}`, loc, data);
      if (info.kind === "bottle") { consumeHeld(player, 1); if (!isCreative(player)) giveOrDrop(player, new ItemStack("minecraft:glass_bottle", 1)); }
      else consumeHeld(player);
    }
  }, "release"));
});

// ---------------------------------------------------------------- water hyacinth (WaterLilyBlockItem) and chum (ChumItem)
world.beforeEvents.itemUse.subscribe((ev) => {
  const { source: player, itemStack } = ev;
  if (!itemStack) return;
  if (itemStack.typeId === `${NS}:flora_water_hyacinth_item`) {
    system.run(() => safe(() => {
      const hit = player.getBlockFromViewDirection({ includeLiquidBlocks: true, includePassableBlocks: true, maxDistance: 6 });
      const b = hit && hit.block; if (!b || b.typeId !== "minecraft:water") return;
      const above = b.above(); if (!above || !above.isAir) return;
      above.setType(`${NS}:flora_water_hyacinth`);
      player.dimension.playSound("block.lily_pad.place", above.location);
      consumeHeld(player);
    }, "hyacinth"));
  } else if (itemStack.typeId === `${NS}:chum`) {
    // Using chum while looking at water throws it as bait (otherwise it is eaten)
    const hit = safe(() => player.getBlockFromViewDirection({ includeLiquidBlocks: true, maxDistance: 6 }), "ray");
    if (!hit || !hit.block || hit.block.typeId !== "minecraft:water") return;
    ev.cancel = true;
    system.run(() => safe(() => {
      const p = { x: hit.block.location.x + 0.5, y: hit.block.location.y + 0.9, z: hit.block.location.z + 0.5 };
      const dim = player.dimension;
      dim.playSound("bucket.empty_fish", p);
      for (let i = 0; i < 6; i++) safe(() => dim.spawnParticle("minecraft:water_splash_particle_manual", { x: p.x + (Math.random() - 0.5), y: p.y, z: p.z + (Math.random() - 0.5) }), "particle");
      consumeHeld(player);
      // aquatic mobs within range swim towards the bait
      for (const e of dim.getEntities({ location: p, maxDistance: 32, families: [NS] })) {
        if (!e.isInWater) continue;
        const dx = p.x - e.location.x, dy = p.y - e.location.y, dz = p.z - e.location.z; const d = Math.hypot(dx, dy, dz) || 1;
        safe(() => e.applyImpulse({ x: (dx / d) * 0.4, y: (dy / d) * 0.2, z: (dz / d) * 0.4 }), "bait");
      }
    }, "chum"));
  }
});

// food effects (FoodProperties.effect in ModItems)
world.afterEvents.itemCompleteUse.subscribe(({ source, itemStack }) => {
  if (!itemStack) return;
  if (itemStack.typeId === `${NS}:food_hemlock_stew`) safe(() => source.addEffect("poison", 1200, { amplifier: 3 }), "hemlock");
  else if (itemStack.typeId === `${NS}:chum`) safe(() => source.addEffect("nausea", 1200, { amplifier: 0 }), "chum");
});

// ---------------------------------------------------------------- block helpers
const perm = (type, states) => BlockPermutation.resolve(type, states);
const getState = (b, s) => safe(() => b.permutation.getState(s), "state");
function setState(b, s, v) { safe(() => b.setPermutation(b.permutation.withState(s, v)), "setState"); }
const LIVING_EXCLUDE = ["minecraft:item", "minecraft:xp_orb", "minecraft:arrow", "minecraft:snowball", "minecraft:egg", "minecraft:painting", "minecraft:armor_stand", "minecraft:minecart", "minecraft:boat", "minecraft:chest_boat"];
const entitiesIn = (dim, l, r = 0.8) => safe(() => dim.getEntities({ location: { x: l.x + 0.5, y: l.y + 0.5, z: l.z + 0.5 }, maxDistance: r, excludeTypes: LIVING_EXCLUDE }), "entities") || [];

// column plants: bottom = age 2, middle = 1, top = 0 (ReedBlock / hemlock)
function recomputeColumn(block) {
  if (!block) return;
  const t = block.typeId; let bottom = block, n = 0;
  while (n++ < 8) { const d = bottom.below(); if (!d || d.typeId !== t) break; bottom = d; }
  const col = [bottom]; n = 0;
  while (n++ < 8) { const u = col[col.length - 1].above(); if (!u || u.typeId !== t) break; col.push(u); }
  col.forEach((b, i) => setState(b, `${NS}:age`, col.length === 1 ? 0 : i === 0 ? 2 : i === col.length - 1 ? 0 : 1));
  return col;
}
function columnHeight(block) { let h = 1, b = block; while (h < 9) { b = b.below(); if (!b || b.typeId !== block.typeId) break; h++; } return h; }

function randomSpawnPos(dim, c, dx, dy) {
  for (let i = 0; i < 6; i++) {
    const p = { x: c.x + rnd(dx * 2 + 1) - dx, y: c.y + rnd(dy * 2 + 1) - dy, z: c.z + rnd(dx * 2 + 1) - dx };
    const b = safe(() => dim.getBlock(p), "b"); const a = b && b.above();
    if (b && b.isAir && a && a.isAir) return { x: p.x + 0.5, y: p.y, z: p.z + 0.5 };
  }
  return undefined;
}

// cage storage (CageBlockEntity NBT -> world dynamic property per position)
const cageGet = (dim, l) => { const s = world.getDynamicProperty(`${NS}:cage:${posKey(dim, l)}`); try { return typeof s === "string" ? JSON.parse(s) : undefined; } catch { return undefined; } };
const cageSet = (dim, l, v) => world.setDynamicProperty(`${NS}:cage:${posKey(dim, l)}`, v ? JSON.stringify(v) : undefined);
const CAGE_BLACKLIST = new Set(["minecraft:player", "minecraft:ender_dragon", "minecraft:wither", "minecraft:warden", "minecraft:elder_guardian", "minecraft:npc"]);
function releaseCaged(dim, l, data) {
  const loc = { x: Math.floor(l.x) + 0.5, y: Math.floor(l.y) + 0.2, z: Math.floor(l.z) + 0.5 };
  const e = spawnMob(dim, data.type, loc, data.type.startsWith(NS + ":") ? data : undefined);
  if (e && data.name) e.nameTag = data.name;
  dim.playSound("random.chestopen", loc, { volume: 0.3, pitch: 0.8 });
}

// ---------------------------------------------------------------- custom block components
system.beforeEvents.startup.subscribe(({ blockComponentRegistry: reg }) => {
  const register = (name, def) => safe(() => reg.registerCustomComponent(`${NS}:${name}`, def), "register " + name);

  // CageBlock: an empty cage traps the first mob that walks into it; interact to release it
  register("cage", {
    onTick({ block, dimension }) {
      if (getState(block, `${NS}:open`) || cageGet(dimension, block.location)) return;
      for (const e of entitiesIn(dimension, block.location, 0.9)) {
        if (CAGE_BLACKLIST.has(e.typeId) || !e.getComponent("minecraft:health")) continue;
        const data = e.typeId.startsWith(NS + ":") ? snapshot(e) : { name: e.nameTag || undefined };
        data.type = e.typeId;
        cageSet(dimension, block.location, data);
        e.remove();
        dimension.playSound("random.chestclosed", block.location, { volume: 0.3, pitch: 0.8 });
        break;
      }
    },
    onPlayerInteract({ block, dimension }) {
      if (getState(block, `${NS}:open`)) return;
      const data = cageGet(dimension, block.location);
      if (!data) { dimension.playSound("random.chestclosed", block.location, { volume: 0.3, pitch: 0.6 }); return; }
      cageSet(dimension, block.location, undefined);
      setState(block, `${NS}:open`, true);
      releaseCaged(dimension, block.location, data);
    },
    onPlayerBreak({ block, dimension }) { const d = cageGet(dimension, block.location); if (d) { cageSet(dimension, block.location, undefined); releaseCaged(dimension, block.location, d); } },
  });

  // FeederBlock: fill with a honey bottle (-> glass bottle, food 3); random ticks attract feeder mobs (butterflies)
  register("feeder", {
    onPlayerInteract({ block, player, dimension }) {
      const inv = player && player.getComponent("minecraft:inventory")?.container; if (!inv) return;
      const held = inv.getItem(player.selectedSlotIndex);
      if (!held || held.typeId !== "minecraft:honey_bottle") return;
      if (!isCreative(player)) { if (held.amount <= 1) inv.setItem(player.selectedSlotIndex, undefined); else { held.amount--; inv.setItem(player.selectedSlotIndex, held); } giveOrDrop(player, new ItemStack("minecraft:glass_bottle", 1)); }
      setState(block, `${NS}:food`, 3);
      dimension.playSound("bottle.empty", block.location);
    },
    onRandomTick({ block, dimension }) {
      const food = getState(block, `${NS}:food`); if (!food) return;
      const n = rnd(3) + 1;
      for (let i = 0; i < n; i++) {
        const p = randomSpawnPos(dimension, block.location, 8, 3); if (!p) continue;
        spawnMob(dimension, `${NS}:${IT.feeder[rnd(IT.feeder.length)]}`, p);
      }
      safe(() => dimension.spawnParticle("minecraft:villager_happy", { x: block.location.x + 0.5, y: block.location.y + 0.3, z: block.location.z + 0.5 }), "particle");
      setState(block, `${NS}:food`, food - 1);
    },
  });

  // ReedBlock / hemlock: up to `max` blocks tall, ages follow the column
  register("column", {
    beforeOnPlayerPlace(ev, { params }) {
      const below = ev.block.below(); const max = (params && params.max) || 4;
      if (below && below.typeId === ev.permutationToPlace.type.id && columnHeight(below) >= max) ev.cancel = true;
    },
    onPlace({ block }) { system.run(() => safe(() => block.isValid && recomputeColumn(block), "column")); },
    onPlayerBreak({ block }) { const a = block.above(), b = block.below(); system.run(() => safe(() => { if (b && b.isValid && b.typeId !== "minecraft:air") recomputeColumn(b); if (a && a.isValid && a.typeId !== "minecraft:air") recomputeColumn(a); }, "column break")); },
    onRandomTick({ block }, { params }) {
      if (getState(block, `${NS}:age`) !== 0 || Math.random() > 0.15) return;
      const max = (params && params.max) || 4; const up = block.above();
      if (up && up.isAir && columnHeight(block) < max) { up.setType(block.typeId); recomputeColumn(up); }
    },
  });
  register("undergrowth", {}); // UndergrowthBlock: walk-through bush (slowdown factor 0.95 is negligible)

  // UndergrowthPoisonousBlock (hemlock): poison II for 5 s on contact
  register("poison_plant", { onTick({ block, dimension }) { for (const e of entitiesIn(dimension, block.location)) safe(() => e.addEffect("poison", 100, { amplifier: 1 }), "poison"); } });
  // AnemoneBlock: stings everything except tropical fish (poison 4 s)
  register("anemone", { onTick({ block, dimension }) { for (const e of entitiesIn(dimension, block.location, 0.7)) if (e.typeId !== "minecraft:tropicalfish") safe(() => e.addEffect("poison", 80, { amplifier: 0 }), "sting"); } });
  // algae / anemones can only be placed in water
  register("needs_water", { beforeOnPlayerPlace(ev) { const t = ev.block.typeId; if (t !== "minecraft:water" && t !== "minecraft:flowing_water" && !ev.block.isWaterlogged) ev.cancel = true; } });

  // TallPlantBlock (Zimbabwe aloe): the sapling grows into trunk + stems + flower
  register("aloe", {
    onRandomTick({ block }) {
      if (getState(block, `${NS}:age`) !== 0 || getState(block, `${NS}:stage`) !== 0 || Math.random() > 0.15) return;
      const parts = [[1, 0], [3, 0], [4, 0], [5, 0], [0, 1]]; let b = block;
      for (let i = 1; i < parts.length; i++) { b = b.above(); if (!b || !b.isAir) return; }
      b = block;
      for (const [age, stage] of parts) { if (b !== block) b.setPermutation(perm(block.typeId, { [`${NS}:age`]: age, [`${NS}:stage`]: stage })); else setState(b, `${NS}:age`, age); b = b.above(); }
    },
  });

  // TallGrassBlock (pampas grass): two blocks tall
  register("tall_grass", {
    beforeOnPlayerPlace(ev) { const up = ev.block.above(); if (!up || !up.isAir) ev.cancel = true; },
    onPlace({ block }) {
      const below = block.below(); if (below && below.typeId === block.typeId) return;
      system.run(() => safe(() => {
        const up = block.above(); if (!up || !up.isAir) return;
        block.setPermutation(perm(block.typeId, { [`${NS}:age`]: 1, [`${NS}:stage`]: 1 }));
        up.setPermutation(perm(block.typeId, { [`${NS}:age`]: 3, [`${NS}:stage`]: 1 }));
      }, "pampas"));
    },
  });

  // TitanArumBlock: corm -> young plant -> blooms (nausea cloud) -> wilts back to a corm
  register("titan_arum", {
    onRandomTick({ block, dimension }) {
      const age = getState(block, `${NS}:age`), stage = getState(block, `${NS}:stage`);
      const t = block.typeId; const up = block.above(); const up2 = up && up.above();
      if (age === 0 && Math.random() < 1 / 8) {
        if (up && up.isAir && up2 && up2.isAir) { setState(block, `${NS}:age`, 1); up.setPermutation(perm(t, { [`${NS}:age`]: 2, [`${NS}:stage`]: 0 })); }
      } else if (age === 1 && stage === 0 && up && up.typeId === t && Math.random() < 1 / 3) {
        if (up2 && up2.isAir) {
          block.setPermutation(perm(t, { [`${NS}:age`]: 1, [`${NS}:stage`]: 1 }));
          up.setPermutation(perm(t, { [`${NS}:age`]: 2, [`${NS}:stage`]: 1 }));
          up2.setPermutation(perm(t, { [`${NS}:age`]: 3, [`${NS}:stage`]: 1 }));
        }
      } else if (age === 1 && stage === 1) {
        for (const p of dimension.getEntities({ location: block.location, maxDistance: 6, excludeTypes: LIVING_EXCLUDE })) safe(() => p.addEffect("nausea", 80, { amplifier: 0 }), "stench");
        if (Math.random() < 1 / 8) { // wilt
          let b = block.above(); let n = 0;
          while (b && b.typeId === t && n++ < 6) { const nx = b.above(); b.setType("minecraft:air"); b = nx; }
          block.setPermutation(perm(t, { [`${NS}:age`]: 0, [`${NS}:stage`]: 0 }));
        }
      }
    },
  });

  // NestReptileBlock: eggs hatch into 1-3 babies (soft-shell turtles unless a mob laid them)
  register("nest", {
    onRandomTick({ block, dimension }) {
      if (Math.random() > 1 / 3) return;
      const key = `${NS}:nest:${posKey(dimension, block.location)}`;
      const type = world.getDynamicProperty(key) || "softshell_turtle";
      const n = rnd(3) + 1;
      for (let i = 0; i < n; i++) spawnMob(dimension, `${NS}:${type}`, { x: block.location.x + 0.2 + Math.random() * 0.6, y: block.location.y + 0.1, z: block.location.z + 0.2 + Math.random() * 0.6 }, { baby: true });
      dimension.playSound("block.turtle_egg.crack", block.location, { volume: 0.7 });
      world.setDynamicProperty(key, undefined);
      block.setType("minecraft:air");
    },
  });
  // StrangeEggBlock (Glimmering Egg): hatches a Spitter larva once
  register("strange_egg", {
    onRandomTick({ block, dimension }) {
      if (getState(block, `${NS}:hatched`) || Math.random() > 1 / 4) return;
      spawnMob(dimension, `${NS}:spitter`, { x: block.location.x + 0.5, y: block.location.y + 0.1, z: block.location.z + 0.5 }, { baby: true });
      dimension.playSound("block.turtle_egg.crack", block.location, { volume: 0.7 });
      setState(block, `${NS}:hatched`, true);
    },
  });
  // CritterBurrowBlock: releases its inhabitants (critter spawn table) over time
  register("burrow", {
    onRandomTick({ block, dimension }) {
      const key = `${NS}:burrow:${posKey(dimension, block.location)}`;
      let left = world.getDynamicProperty(key); if (left === undefined) left = 4 + rnd(5);
      if (left <= 0) return;
      const near = dimension.getEntities({ location: block.location, maxDistance: 16, families: [NS] }).length;
      if (near >= 4) return;
      const p = randomSpawnPos(dimension, { x: block.location.x, y: block.location.y, z: block.location.z }, 1, 1) || { x: block.location.x + 0.5, y: block.location.y + 0.1, z: block.location.z + 0.5 };
      spawnMob(dimension, `${NS}:${IT.critters[rnd(IT.critters.length)]}`, p);
      world.setDynamicProperty(key, left - 1);
    },
  });
});
