// Untamed Wilds (Bedrock port) - runtime behaviour that Bedrock entity JSON cannot express.
// Mirrors ComplexMob / ComplexMobTerrestrial logic from the Java mod:
//   species-by-biome on spawn, skins (common/rare), gender, random size (scale + gaussian*0.1),
//   activity schedule + GotoSleepGoal, Citadel animations (attack / idle / eat / threat),
//   attack knockback attribute, eating dropped food, digging, mob-specific states.
// Other modules: taming.js (owner, commands, deed), wild.js (hunger, hunting, breeding, rodeo, combat extras),
//   nests.js, gear.js (spyglass, creative tools), book.js (encyclopedia), items.js (items and blocks).
import { world, system } from "@minecraft/server";
import { P, warn, safe, rnd, now, mobOf, getProp, setProp, comp, isBaby, trigger, command, variantOf, speciesOf, readData, writeData, nutrition, heal, NS } from "./util.js";
import { playAnim, isAnimating, sound, setAngry, isAngry, hasTarget, setState, inState, tickAnims, forget } from "./anims.js";
import { speciesFits } from "./biome_match.js";
import { hungerOf, addHunger, isHungry } from "./hunger.js";
import { tickWild, nextBeat, onMobHits, onMobHurt } from "./wild.js";
import { tickTamed, ownerMobHurt, inheritOwner, forgetTaming } from "./taming.js";
import "./items.js";
import "./gear.js";
import "./book.js";

const RARE_SKIN_CHANCE = 0.05; // ConfigGamerules.rareSkinChance default
function gaussian() { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const randomSize = (sp) => Math.max(0.2, Math.min(4, sp.scale + gaussian() * 0.1));

// ---------------------------------------------------------------- species by biome (ISpecies.setSpeciesByBiome)
function biomeAt(entity) { try { return entity.dimension.getBiome(entity.location).id; } catch { return undefined; } }
function chooseSpecies(mob, entity) {
  const biomeId = biomeAt(entity) || "minecraft:plains"; let underground = false;
  safe(() => { const top = entity.dimension.getTopmostBlock({ x: entity.location.x, z: entity.location.z }); underground = !!top && top.location.y > entity.location.y + 8; }, "topmost");
  const valid = mob.species.filter((s) => speciesFits(s, biomeId, underground));
  const pool = valid.length ? valid : mob.species; // spawn egg / unknown biome: any species
  let total = pool.reduce((a, s) => a + s.rarity, 0), r = Math.random() * total;
  for (const s of pool) { r -= s.rarity; if (r <= 0) return s; }
  return pool[0];
}
const randomSkin = (sp) => (sp.rare > 0 && Math.random() < RARE_SKIN_CHANCE ? 100 + rnd(sp.rare) : rnd(Math.max(1, sp.common)));

function initMob(entity, cause) {
  const mob = mobOf(entity); if (!mob || getProp(entity, "init")) return;
  // released from a bucket / bottle / cage / egg, or born to a pregnant mother: restore the stored individual
  const force = readData(entity, "force") || {};
  let sp = force.v !== undefined ? mob.species.find((s) => s.v === force.v) : undefined;
  let parents = [];
  if (!sp && cause === "Born") {
    // The newborn is a fresh entity (variant 0), so read the species from the closest adult parents instead.
    const flat = (e) => Math.hypot(e.location.x - entity.location.x, e.location.z - entity.location.z);
    parents = safe(() => entity.dimension.getEntities({ type: entity.typeId, location: entity.location, maxDistance: 12 })
      .filter((e) => e.id !== entity.id && !isBaby(e)).sort((a, b) => flat(a) - flat(b)).slice(0, 2), "parents") || [];
    const v = parents.length ? variantOf(parents[rnd(parents.length)]) : undefined;
    sp = v !== undefined ? mob.species.find((s) => s.v === v) : undefined;
  }
  if (!sp) {
    if (!force.baby && cause !== "Born" && !biomeAt(entity)) return; // chunk not ticking yet: the 1 s loop retries
    sp = chooseSpecies(mob, entity);
  }
  trigger(entity, `set_species_${sp.v}`);
  if (force.baby) trigger(entity, "make_baby");
  else if (force.baby === false && isBaby(entity)) entity.triggerEvent("minecraft:ageable_grow_up"); // entity_spawned may have rolled a baby
  setProp(entity, "skin", force.skin !== undefined ? force.skin : randomSkin(sp));
  setProp(entity, "gender", force.gender !== undefined ? force.gender : rnd(2));
  setProp(entity, "size", force.size !== undefined ? force.size : randomSize(sp));
  setProp(entity, "init", true);
  if (force.owner) writeData(entity, "owner", force.owner); // taming.js tames it to this player again
  if (force.uid) safe(() => entity.setDynamicProperty(P("uid"), force.uid), "uid");
  writeData(entity, "force", undefined);
  if (parents.length) inheritOwner(entity, parents);
  // heal to the species health once the variant group applied
  system.runTimeout(() => safe(() => { if (!entity.isValid) return; const h = comp(entity, "health"); if (h) { h.resetToMaxValue(); if (force.health) h.setCurrentValue(Math.min(h.effectiveMax, force.health)); } }, "heal"), 2);
}

world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  if (!mobOf(entity)) return;
  system.run(() => { if (entity.isValid) safe(() => initMob(entity, String(cause)), "init"); });
});

// ---------------------------------------------------------------- hits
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
      if (!damageSource.damagingProjectile) onMobHits(attacker, hurtEntity);
    }, "attacker");
  }
  const hm = mobOf(hurtEntity);
  if (hm && hurtEntity.isValid) {
    safe(() => {
      if (getProp(hurtEntity, "sleeping")) trigger(hurtEntity, "wake");
      if (attacker && hm.anims.attack.length) setAngry(hurtEntity, 300);
      const id = hurtEntity.typeId.slice(3);
      ownerMobHurt(hurtEntity);
      onMobHurt(hurtEntity, attacker, id);
      if (id === "tortoise") { trigger(hurtEntity, "sit"); setState(hurtEntity, "hide", 100); }
      if (id === "giant_clam") { setProp(hurtEntity, "open", false); setState(hurtEntity, "closed", 200); }
    }, "hurt");
  }
});

world.afterEvents.dataDrivenEntityTrigger.subscribe(({ entity, eventId }) => {
  const mob = mobOf(entity); if (!mob) return;
  if (eventId === P("on_graze")) safe(() => { playAnim(entity, mob.anims.eat); addHunger(entity, 16); }, "graze");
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
  const id = entity.typeId.slice(3);
  tickAnims(entity);
  tickTamed(entity, mob);
  tickWild(entity, mob, id);
  if (!entity.isValid) return;
  const free = command(entity) === 0; // following or sitting tamed mobs neither sleep nor wander off
  // GotoSleepGoal: 1 in 10 chance per second (executionChance 200 ticks) to fall asleep outside the active window
  const sleeping = getProp(entity, "sleeping");
  if (mob.sleeps) {
    const active = isActive(entity, speciesOf(entity).activity || mob.activity);
    if (!sleeping && !active && free && !isAngry(entity) && !hasTarget(entity) && !entity.isInWater && Math.random() < 0.1) { if (getProp(entity, "sitting")) trigger(entity, "stand"); trigger(entity, "sleep"); }
    else if (sleeping && (active || entity.isInWater || !free)) trigger(entity, "wake");
  }
  if (sleeping) return;
  // idle animations (Java: random chance in aiStep, IDLE_TALK plays the ambient sound)
  if (!isAnimating(entity) && Math.random() < 1 / 25) {
    const pool = mob.anims.idle.concat(Math.random() < 0.3 ? mob.anims.eat.filter((a) => !/DIG/.test(a.name)) : []);
    const a = playAnim(entity, pool);
    if (a && /TALK/.test(a.name)) sound(entity, "ambient");
  }
  // digging (boar GoHogWild / aardvark WORK_DIG) -> gameplay/digging loot
  if (mob.dig && free && hungerOf(entity) < 60 && !isAnimating(entity) && Math.random() < 1 / 40) {
    const below = safe(() => entity.dimension.getBlock({ x: entity.location.x, y: entity.location.y - 0.5, z: entity.location.z }), "below");
    if (below && /grass_block|dirt|podzol|sand|mycelium/.test(below.typeId)) {
      const a = playAnim(entity, mob.anims.eat.filter((x) => /DIG/.test(x.name)));
      if (a) { addHunger(entity, 20); system.runTimeout(() => safe(() => entity.isValid && entity.runCommand(`loot spawn ~ ~0.5 ~ loot "${NS}/gameplay/digging"`), "dig loot"), Math.floor(a.ticks / 2)); }
    }
  }
  // FindItemsGoal: eat favourite food / meat lying nearby
  if (mob.findItems && Math.random() < 0.5 && isHungry(entity, 80)) {
    const foods = new Set([speciesOf(entity).food, ...(mob.anims.attack.length ? FOOD_ANY_MEAT : [])].filter(Boolean));
    for (const it of entity.dimension.getEntities({ type: "minecraft:item", location: entity.location, maxDistance: 2 })) {
      const stack = safe(() => comp(it, "item")?.itemStack, "item");
      if (!stack || !foods.has(stack.typeId)) continue;
      it.remove(); playAnim(entity, mob.anims.eat); heal(entity, 4);
      addHunger(entity, Math.max(10, nutrition(stack) * 10));
      break;
    }
  }
  // ---- mob specific states
  switch (id) {
    case "tortoise": { // TortoiseHideInShellGoal: hide while something big is within 7 blocks
      const near = entity.dimension.getEntities({ location: entity.location, maxDistance: 7, families: ["player"] }).length > 0;
      const hide = near || inState(entity, "hide"), sitting = getProp(entity, "sitting");
      if (hide && !sitting) trigger(entity, "sit"); else if (!hide && sitting) trigger(entity, "stand");
      break;
    }
    case "opossum": if (getProp(entity, "playing_dead") && !inState(entity, "dead")) trigger(entity, "stop_playing_dead"); break;
    case "giant_clam": { // open by day; closes at night and when a player gets close
      const t = world.getTimeOfDay(), night = t > 13000 && t < 23000;
      const near = entity.dimension.getEntities({ location: entity.location, maxDistance: 3, families: ["player"] }).length > 0;
      setProp(entity, "open", !night && !near && !inState(entity, "closed")); break;
    }
    case "baleen_whale": { // BaleenWhaleFeedGoal (400): gulping feed
      const f = getProp(entity, "feeding");
      if (!f && Math.random() < 1 / 400 * 20) { setProp(entity, "feeding", true); setState(entity, "feed", 100); }
      else if (f && !inState(entity, "feed")) setProp(entity, "feeding", false);
      break;
    }
    case "manatee": { // ManateeFeedGoal: grazes on seagrass/kelp
      const f = getProp(entity, "eating");
      if (!f && Math.random() < 1 / 6) { const b = safe(() => entity.dimension.getBlock({ x: entity.location.x, y: entity.location.y - 1, z: entity.location.z })?.typeId, "b"); if (b && /seagrass|kelp/.test(b)) { setProp(entity, "eating", true); setState(entity, "eat", 80); } }
      else if (f && !inState(entity, "eat")) setProp(entity, "eating", false);
      break;
    }
    case "sunfish": { // basks near the surface (no water two blocks above)
      const b = safe(() => entity.dimension.getBlock({ x: entity.location.x, y: entity.location.y + 2, z: entity.location.z })?.typeId, "b");
      setProp(entity, "basking", !!b && b !== "minecraft:water" && entity.isInWater); break;
    }
    case "softshell_turtle": { // extends its neck now and then
      const n = getProp(entity, "neck");
      if (!n && Math.random() < 1 / 20) { setProp(entity, "neck", true); setState(entity, "neck", 60 + rnd(100)); }
      else if (n && !inState(entity, "neck")) setProp(entity, "neck", false);
      break;
    }
  }
}

system.runInterval(() => {
  nextBeat();
  for (const dimId of ["overworld", "nether", "the_end"]) {
    let list = [];
    try { list = world.getDimension(dimId).getEntities({ families: [NS] }); } catch { continue; }
    for (const e of list) {
      const mob = mobOf(e); if (!mob || !e.isValid) continue;
      try { if (!getProp(e, "init")) initMob(e, "Loaded"); if (e.isValid && getProp(e, "init")) tickMob(e, mob); } catch (err) { warn("tick " + e.typeId, err); }
    }
  }
}, 20);

world.afterEvents.entityRemove.subscribe(({ removedEntityId }) => { forget(removedEntityId); forgetTaming(removedEntityId); });

console.warn("[UW] Untamed Wilds scripts loaded");
