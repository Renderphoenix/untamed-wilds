// Untamed Wilds (Bedrock port) - runtime behaviour that Bedrock entity JSON cannot express.
// Mirrors ComplexMob / ComplexMobTerrestrial logic from the Java mod:
//   species-by-biome on spawn, skins (common/rare), gender, random size (scale + gaussian*0.1),
//   activity schedule + GotoSleepGoal, Citadel animations (attack / idle / eat / threat),
//   attack knockback attribute, eating dropped favourite food, digging, mob-specific states.
import { world, system } from "@minecraft/server";
import { DATA } from "./data.js";
import "./items.js";
import { speciesFits } from "./biome_match.js";

const NS = "uw";
const P = (n) => `${NS}:${n}`;
const RARE_SKIN_CHANCE = 0.05; // ConfigGamerules.rareSkinChance default
const animEnd = new Map(); // entity id -> tick when its Citadel animation ends
const angryUntil = new Map();
const stateUntil = new Map(); // generic timers: `${id}:${name}` -> tick

const warn = (m, e) => console.warn(`[UW] ${m}${e ? ": " + e : ""}`);
const mobOf = (e) => (e && e.typeId && e.typeId.startsWith(NS + ":") ? DATA.mobs[e.typeId.slice(3)] : undefined);
const rnd = (n) => Math.floor(Math.random() * n);
function gaussian() { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function safe(fn, what) { try { return fn(); } catch (e) { warn(what, e); } }
const getProp = (e, n) => { try { return e.getProperty(P(n)); } catch { return undefined; } };
const setProp = (e, n, v) => { try { if (e.getProperty(P(n)) !== undefined && e.getProperty(P(n)) !== v) e.setProperty(P(n), v); } catch { /* property not defined for this mob */ } };

// ---------------------------------------------------------------- species by biome (ISpecies.setSpeciesByBiome)
function biomeAt(entity) { try { return entity.dimension.getBiome(entity.location).id; } catch { return undefined; } }
function chooseSpecies(mob, entity) {
  let biomeId = "minecraft:plains", underground = false;
  biomeId = biomeAt(entity) || biomeId;
  safe(() => { const top = entity.dimension.getTopmostBlock({ x: entity.location.x, z: entity.location.z }); underground = !!top && top.location.y > entity.location.y + 8; }, "topmost");
  const valid = mob.species.filter((s) => speciesFits(s, biomeId, underground));
  const pool = valid.length ? valid : mob.species; // spawn egg / unknown biome: any species
  let total = pool.reduce((a, s) => a + s.rarity, 0), r = Math.random() * total;
  for (const s of pool) { r -= s.rarity; if (r <= 0) return s; }
  return pool[0];
}

function initMob(entity, cause) {
  const mob = mobOf(entity); if (!mob) return;
  if (getProp(entity, "init")) return;
  let sp;
  // released from a bucket / bottle / cage / egg (items.js): restore the stored individual
  let force; safe(() => { const s = entity.getDynamicProperty(`${NS}:force`); if (typeof s === "string") force = JSON.parse(s); }, "force");
  if (force) {
    sp = (force.v !== undefined && mob.species.find((s) => s.v === force.v)) || chooseSpecies(mob, entity);
    safe(() => entity.triggerEvent(`${NS}:set_species_${sp.v}`), "set species");
    if (force.baby) safe(() => entity.triggerEvent(`${NS}:make_baby`), "baby");
    setProp(entity, "skin", force.skin !== undefined ? force.skin : rnd(Math.max(1, sp.common)));
    setProp(entity, "gender", force.gender !== undefined ? force.gender : rnd(2));
    setProp(entity, "size", force.size !== undefined ? force.size : Math.max(0.2, Math.min(4, sp.scale + gaussian() * 0.1)));
    setProp(entity, "init", true);
    safe(() => entity.setDynamicProperty(`${NS}:force`, undefined), "clear force");
    system.runTimeout(() => safe(() => { if (!entity.isValid) return; const h = entity.getComponent("minecraft:health"); if (h) { h.resetToMaxValue(); if (force.health) h.setCurrentValue(Math.min(h.effectiveMax, force.health)); } }, "heal"), 2);
    return;
  }
  if (cause === "Born") { // offspring keeps the parents' species (breedable mutation_factor variant 0)
    // The newborn is a fresh entity (variant 0), so read the species from the closest adult parents instead.
    const parents = safe(() => entity.dimension.getEntities({ type: entity.typeId, location: entity.location, maxDistance: 12 })
      .filter((e) => e.id !== entity.id && !e.getComponent("minecraft:is_baby"))
      .sort((a, b) => Math.hypot(a.location.x - entity.location.x, a.location.z - entity.location.z) - Math.hypot(b.location.x - entity.location.x, b.location.z - entity.location.z))
      .slice(0, 2), "parents") || [];
    const par = parents.length ? parents[rnd(parents.length)] : undefined;
    const v = par ? safe(() => par.getComponent("minecraft:variant")?.value, "variant") : undefined;
    sp = (v !== undefined && mob.species.find((s) => s.v === v)) || chooseSpecies(mob, entity);
  } else {
    if (!biomeAt(entity)) return; // chunk not ticking yet: the 1 s loop retries
    sp = chooseSpecies(mob, entity);
  }
  safe(() => entity.triggerEvent(`${NS}:set_species_${sp.v}`), "set species");
  const rare = sp.rare > 0 && Math.random() < RARE_SKIN_CHANCE;
  setProp(entity, "skin", rare ? 100 + rnd(sp.rare) : rnd(Math.max(1, sp.common)));
  setProp(entity, "gender", rnd(2));
  setProp(entity, "size", Math.max(0.2, Math.min(4, sp.scale + gaussian() * 0.1)));
  setProp(entity, "init", true);
  // heal to the species health once the variant group applied
  system.runTimeout(() => safe(() => { if (!entity.isValid) return; const h = entity.getComponent("minecraft:health"); h && h.resetToMaxValue(); }, "heal"), 2);
}

world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  if (!mobOf(entity)) return;
  system.run(() => { if (entity.isValid) safe(() => initMob(entity, String(cause)), "init"); });
});

// ---------------------------------------------------------------- Citadel animations
function playAnim(entity, list) {
  if (!list || !list.length) return null;
  if ((animEnd.get(entity.id) || 0) > system.currentTick) return null;
  const a = list[rnd(list.length)];
  setProp(entity, "anim", a.id);
  const end = system.currentTick + a.ticks;
  animEnd.set(entity.id, end);
  // clear exactly when the Citadel animation ends (the 1 s loop alone held the last pose up to a second longer)
  system.runTimeout(() => safe(() => {
    if (entity.isValid && animEnd.get(entity.id) === end) { setProp(entity, "anim", 0); animEnd.delete(entity.id); }
  }, "anim end"), a.ticks);
  return a;
}
function sound(entity, key) {
  const mob = mobOf(entity); const s = mob && mob.sounds[key]; if (!s) return;
  safe(() => entity.dimension.playSound(s, entity.location, { volume: 1, pitch: 0.9 + Math.random() * 0.2 }), "sound");
}
function setAngry(entity, ticks) {
  angryUntil.set(entity.id, system.currentTick + ticks);
  if (!getProp(entity, "angry")) { setProp(entity, "angry", true); const mob = mobOf(entity); if (mob && mob.anims.threat.length && playAnim(entity, mob.anims.threat)) sound(entity, "threat"); }
}

world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
  const attacker = damageSource.damagingEntity;
  const am = mobOf(attacker);
  if (am && attacker.isValid) {
    safe(() => {
      if (!playAnim(attacker, am.anims.attack) && am.anims.ranged.length && damageSource.damagingProjectile) playAnim(attacker, am.anims.ranged);
      setAngry(attacker, 200);
      // Attributes.ATTACK_KNOCKBACK (Bedrock minecraft:attack has none)
      if (am.knockback > 0 && hurtEntity.isValid) {
        const dx = hurtEntity.location.x - attacker.location.x, dz = hurtEntity.location.z - attacker.location.z; const d = Math.hypot(dx, dz) || 1;
        hurtEntity.applyKnockback({ x: (dx / d) * am.knockback * 0.5, z: (dz / d) * am.knockback * 0.5 }, 0.1 + am.knockback * 0.1);
      }
    }, "attacker");
  }
  const hm = mobOf(hurtEntity);
  if (hm && hurtEntity.isValid) {
    safe(() => {
      if (getProp(hurtEntity, "sleeping")) hurtEntity.triggerEvent(`${NS}:wake`); // AngrySleeperTarget
      if (attacker && hm.anims.attack.length) setAngry(hurtEntity, 300);
      const id = hurtEntity.typeId.slice(3);
      if (id === "opossum") { // EntityOpossum: plays dead when hurt
        const h = hurtEntity.getComponent("minecraft:health");
        if (h && h.currentValue < h.effectiveMax * 0.5 && !getProp(hurtEntity, "playing_dead")) { hurtEntity.triggerEvent(`${NS}:play_dead`); stateUntil.set(hurtEntity.id + ":dead", system.currentTick + 200 + rnd(200)); }
      }
      if (id === "tortoise") { hurtEntity.triggerEvent(`${NS}:sit`); stateUntil.set(hurtEntity.id + ":hide", system.currentTick + 100); }
      if (id === "giant_clam") { setProp(hurtEntity, "open", false); stateUntil.set(hurtEntity.id + ":closed", system.currentTick + 200); }
    }, "hurt");
  }
});

world.afterEvents.dataDrivenEntityTrigger.subscribe(({ entity, eventId }) => {
  const mob = mobOf(entity); if (!mob) return;
  if (eventId === `${NS}:on_graze`) safe(() => playAnim(entity, mob.anims.eat), "graze");
});

// ---------------------------------------------------------------- activity schedule (ComplexMobTerrestrial.isActive)
const WINDOWS = { diurnal: [1000, 16000], nocturnal: [13000, 4000], crepuscular: [8000, 23000] };
function isActive(entity, activity) {
  if (!activity || activity === "insomniac") return true;
  if (activity === "cathemeral") return (Math.floor(system.currentTick + (entity.id.length * 977)) % 17000) >= 3000;
  const w = WINDOWS[activity]; if (!w) return true; const t = world.getTimeOfDay();
  return w[0] > w[1] ? (t > w[0] || t < w[1]) : (t > w[0] && t < w[1]);
}

// ---------------------------------------------------------------- per-second update
const FOOD_ANY_MEAT = ["minecraft:beef", "minecraft:porkchop", "minecraft:mutton", "minecraft:chicken", "minecraft:rabbit", "minecraft:cod", "minecraft:salmon", "uw:food_bear_raw", "uw:food_pachyderm_raw", "uw:food_turtle_raw"];
function tickMob(entity, mob) {
  const id = entity.typeId.slice(3); const now = system.currentTick;
  // end of Citadel animation
  const end = animEnd.get(entity.id);
  if (end !== undefined && end <= now) { setProp(entity, "anim", 0); animEnd.delete(entity.id); }
  // anger timeout
  const au = angryUntil.get(entity.id);
  if (au !== undefined && au <= now) { setProp(entity, "angry", false); angryUntil.delete(entity.id); }
  const sleeping = getProp(entity, "sleeping");
  // GotoSleepGoal: 1 in 10 chance per second (executionChance 200 ticks) to fall asleep outside the active window
  if (mob.sleeps) {
    const sp = mob.species.find((s) => s.v === safe(() => entity.getComponent("minecraft:variant")?.value, "v")) || {};
    const active = isActive(entity, sp.activity || mob.activity);
    if (!sleeping && !active && !angryUntil.has(entity.id) && !entity.isInWater && Math.random() < 0.1) entity.triggerEvent(`${NS}:sleep`);
    else if (sleeping && (active || entity.isInWater)) entity.triggerEvent(`${NS}:wake`);
  }
  if (sleeping) return;
  // idle animations (Java: random chance in aiStep, IDLE_TALK plays the ambient sound)
  if (!animEnd.has(entity.id) && Math.random() < 1 / 25) {
    const pool = mob.anims.idle.concat(Math.random() < 0.3 ? mob.anims.eat.filter((a) => !/DIG/.test(a.name)) : []);
    const a = playAnim(entity, pool);
    if (a && /TALK/.test(a.name)) sound(entity, "ambient");
  }
  // digging (boar GoHogWild / aardvark WORK_DIG) -> gameplay/digging loot
  if (mob.dig && !animEnd.has(entity.id) && Math.random() < 1 / 120) {
    const below = safe(() => entity.dimension.getBlock({ x: entity.location.x, y: entity.location.y - 0.5, z: entity.location.z }), "below");
    if (below && /grass_block|dirt|podzol|sand|mycelium/.test(below.typeId)) {
      const a = playAnim(entity, mob.anims.eat.filter((x) => /DIG/.test(x.name)));
      if (a) system.runTimeout(() => safe(() => entity.isValid && entity.runCommand(`loot spawn ~ ~0.5 ~ loot "${NS}/gameplay/digging"`), "dig loot"), Math.floor(a.ticks / 2));
    }
  }
  // FindItemsGoal: eat favourite food / meat lying nearby
  if (mob.findItems && Math.random() < 0.5) {
    const sp = mob.species.find((s) => s.v === safe(() => entity.getComponent("minecraft:variant")?.value, "v"));
    const foods = new Set([sp && sp.food, ...(mob.anims.attack.length ? FOOD_ANY_MEAT : [])].filter(Boolean));
    const items = entity.dimension.getEntities({ type: "minecraft:item", location: entity.location, maxDistance: 2 });
    for (const it of items) {
      const stack = safe(() => it.getComponent("minecraft:item")?.itemStack, "item");
      if (stack && foods.has(stack.typeId)) {
        it.remove(); playAnim(entity, mob.anims.eat);
        const h = entity.getComponent("minecraft:health"); h && h.setCurrentValue(Math.min(h.effectiveMax, h.currentValue + 4));
        break;
      }
    }
  }
  // ---- mob specific states
  switch (id) {
    case "tortoise": { // TortoiseHideInShellGoal: hide while something big is within 7 blocks
      const near = entity.dimension.getEntities({ location: entity.location, maxDistance: 7, families: ["player"] }).length > 0;
      const hideTimer = (stateUntil.get(entity.id + ":hide") || 0) > now;
      const sitting = getProp(entity, "sitting");
      if ((near || hideTimer) && !sitting) entity.triggerEvent(`${NS}:sit`);
      else if (!near && !hideTimer && sitting) entity.triggerEvent(`${NS}:stand`);
      break;
    }
    case "opossum": if (getProp(entity, "playing_dead") && (stateUntil.get(entity.id + ":dead") || 0) <= now) entity.triggerEvent(`${NS}:stop_playing_dead`); break;
    case "giant_clam": { // closes when a player gets close, reopens after a while
      const near = entity.dimension.getEntities({ location: entity.location, maxDistance: 3, families: ["player"] }).length > 0;
      const shut = near || (stateUntil.get(entity.id + ":closed") || 0) > now;
      setProp(entity, "open", !shut); break;
    }
    case "baleen_whale": { // BaleenWhaleFeedGoal (400): gulping feed
      const f = getProp(entity, "feeding");
      if (!f && Math.random() < 1 / 400 * 20) { setProp(entity, "feeding", true); stateUntil.set(entity.id + ":feed", now + 100); }
      else if (f && (stateUntil.get(entity.id + ":feed") || 0) <= now) setProp(entity, "feeding", false);
      break;
    }
    case "manatee": { // ManateeFeedGoal: grazes on seagrass/kelp
      const f = getProp(entity, "eating");
      if (!f && Math.random() < 1 / 6) { const b = safe(() => entity.dimension.getBlock({ x: entity.location.x, y: entity.location.y - 1, z: entity.location.z })?.typeId, "b"); if (b && /seagrass|kelp/.test(b)) { setProp(entity, "eating", true); stateUntil.set(entity.id + ":eat", now + 80); } }
      else if (f && (stateUntil.get(entity.id + ":eat") || 0) <= now) setProp(entity, "eating", false);
      break;
    }
    case "sunfish": { // basks near the surface (no water two blocks above)
      const b = safe(() => entity.dimension.getBlock({ x: entity.location.x, y: entity.location.y + 2, z: entity.location.z })?.typeId, "b");
      setProp(entity, "basking", !!b && b !== "minecraft:water" && entity.isInWater); break;
    }
    case "softshell_turtle": { // extends its neck now and then
      const n = getProp(entity, "neck");
      if (!n && Math.random() < 1 / 20) { setProp(entity, "neck", true); stateUntil.set(entity.id + ":neck", now + 60 + rnd(100)); }
      else if (n && (stateUntil.get(entity.id + ":neck") || 0) <= now) setProp(entity, "neck", false);
      break;
    }
  }
}

system.runInterval(() => {
  for (const dimId of ["overworld", "nether", "the_end"]) {
    let list = [];
    try { list = world.getDimension(dimId).getEntities({ families: [NS] }); } catch { continue; }
    for (const e of list) {
      const mob = mobOf(e); if (!mob || !e.isValid) continue;
      try { if (!getProp(e, "init")) initMob(e, "Loaded"); tickMob(e, mob); } catch (err) { warn("tick " + e.typeId, err); }
    }
  }
}, 20);

world.afterEvents.entityRemove.subscribe(({ removedEntityId }) => { animEnd.delete(removedEntityId); angryUntil.delete(removedEntityId); });

console.warn("[UW] Untamed Wilds scripts loaded");
