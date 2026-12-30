// Wild behaviour that needs scripting: hunger, hunting cooldown, natural breeding and egg laying, protecting young,
// combat extras (venom, roars, swallowing), rodeo, and the small per-mob goals of the Java mod.
import { world, system, ItemStack, BlockVolume } from "@minecraft/server";
import { P, safe, quiet, rnd, mobOf, getProp, setProp, comp, isBaby, isTamed, isSurvival, variantOf, speciesOf, trigger, command, heal, healthRatio, timeLeft, setTimer, ecoLevel, spawnMob, readData, nutrition, dist } from "./util.js";
import { playAnim, isAnimating, sound, setAngry, isAngry, hasTarget, gotTarget, lostTarget, setState, inState } from "./anims.js";
import { hungerOf, addHunger } from "./hunger.js";
import { layEggs } from "./nests.js";

const DAY = 24000, HUNT_COOLDOWN = 6000;
let beat = 0; // seconds since the script started
export const nextBeat = () => { beat++; };
const slot = (e) => { let h = 0; for (const c of e.id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const every = (e, seconds) => (beat + slot(e)) % seconds === 0; // staggered: not every mob on the same tick
const near = (e, opts) => safe(() => e.dimension.getEntities({ location: e.location, ...opts }), "near") || [];
const particle = (e, id) => quiet(() => e.dimension.spawnParticle(id, { x: e.location.x, y: e.location.y + 1.2, z: e.location.z }));
const still = (e) => { const v = quiet(() => e.getVelocity()); return !v || Math.hypot(v.x, v.z) < 0.01; };

// ---------------------------------------------------------------- hunting
function tickHunting(e, mob) {
  if (isTamed(e) || isBaby(e)) return;
  setProp(e, "can_hunt", timeLeft(e, "hunt", HUNT_COOLDOWN) === 0 && healthRatio(e) >= 1 / 3);
  // predators whose threat level (with their pack) is above the player's hunt players too; sharks only wounded ones
  const p = e.dimension.getPlayers({ location: e.location, maxDistance: 32, closest: 1 })[0];
  setProp(e, "hunts_players", !!p && isSurvival(p) && ecoLevel(e) > ecoLevel(p) && (!mob.hurtHunt || healthRatio(p) <= 0.8));
}
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  const k = damageSource?.damagingEntity; const mob = mobOf(k); if (!mob || !k.isValid) return;
  safe(() => { lostTarget(k); if (mob.hunts && !isTamed(k)) { setTimer(k, "hunt", HUNT_COOLDOWN); setProp(k, "can_hunt", false); } }, "kill");
  void deadEntity;
});
world.afterEvents.dataDrivenEntityTrigger.subscribe(({ entity, eventId }) => {
  if (eventId === P("target_acquired")) safe(() => { gotTarget(entity); if (getProp(entity, "sleeping")) trigger(entity, "wake"); standUp(entity); }, "target");
  else if (eventId === P("target_lost")) lostTarget(entity);
});

// ---------------------------------------------------------------- random sitting (1 in 3000 per tick in Java)
function standUp(e) { if (command(e) === 0 && getProp(e, "sitting") && e.typeId !== P("tortoise")) { trigger(e, "stand"); setProp(e, "burrowing", false); } }
function tickSitting(e) {
  if (command(e) !== 0 || e.typeId === P("tortoise")) return;
  const sitting = getProp(e, "sitting");
  if (sitting) { if (hasTarget(e) || isAngry(e) || e.isInWater || Math.random() < 1 / 150) standUp(e); }
  else if (!hasTarget(e) && !isAngry(e) && !e.isInWater && Math.random() < 1 / 150 && still(e)) trigger(e, "sit");
}

// ---------------------------------------------------------------- natural breeding (ComplexMob.wantsToBreed / SmartMateGoal)
const canMate = (e, mob) => !isBaby(e) && getProp(e, "init") && !getProp(e, "sleeping") && !hasTarget(e) && healthRatio(e) >= 1 && (!mob.hunger || hungerOf(e) >= 80);
export const isPregnant = (e) => quiet(() => e.getDynamicProperty(P("pregnant"))) === true;
export function finishPregnancy(e) { setTimer(e, "breed", 0); }
function tickBreeding(e, mob, id) {
  const sp = speciesOf(e); const time = sp.grow * DAY;
  if (isPregnant(e)) { if (timeLeft(e, "breed", time) === 0) birth(e, sp, id); return; }
  if (getProp(e, "gender") !== 1 || !canMate(e, mob) || timeLeft(e, "breed", time) > 0) return;
  // Java has no limit; young never despawn here, so a crowded place stops breeding (Java does this for the Spitter)
  if (near(e, { type: e.typeId, maxDistance: 32 }).length >= (id === "spitter" ? 6 : 8)) return;
  const v = variantOf(e);
  const male = near(e, { type: e.typeId, maxDistance: 8 }).find((o) => o.id !== e.id && variantOf(o) === v && getProp(o, "gender") === 0 && canMate(o, mob) && timeLeft(o, "breed", time) === 0);
  if (!male) return;
  setTimer(e, "breed", time); setTimer(male, "breed", time);
  particle(e, "minecraft:heart_particle"); particle(male, "minecraft:heart_particle");
  if (mob.eggs && (id !== "large_snake" || sp.eggs)) system.runTimeout(() => safe(() => e.isValid && layEggs(e, id, v, sp.young), "lay eggs"), 400 + rnd(300));
  else if (id === "spitter") system.runTimeout(() => safe(() => e.isValid && laySpitterEggs(e), "spitter eggs"), 400 + rnd(300));
  else safe(() => e.setDynamicProperty(P("pregnant"), true), "pregnant");
}
function birth(e, sp, id) {
  e.setDynamicProperty(P("pregnant"), undefined);
  if (id === "opossum") { setProp(e, "joeys", 1 + rnd(3)); return; } // carried on the back, see tickOpossum
  for (let n = 1 + rnd(sp.young); n > 0; n--) bringForth(e, sp.v);
}
function bringForth(e, v) {
  const o = isTamed(e) ? readData(e, "owner") : undefined;
  spawnMob(e.dimension, e.typeId, e.location, { v, baby: true, owner: o && { id: o.id, name: o.name, cmd: 0 } });
}
function laySpitterEggs(e) {
  for (let i = 0, n = 0; i < 40 && n < 3; i++) {
    const b = quiet(() => e.dimension.getBlock({ x: e.location.x + rnd(13) - 6, y: e.location.y + rnd(5) - 3, z: e.location.z + rnd(13) - 6 }));
    const below = b && b.below(); if (!b || b.typeId !== "minecraft:water" || !below || below.isLiquid || below.isAir) continue;
    b.setType(P("egg_spitter")); n++;
  }
}

// ---------------------------------------------------------------- ProtectChildrenTarget: players near the young
function tickProtect(e, mob) {
  const on = getProp(e, "provoked");
  if (on && !inState(e, "provoked")) setProp(e, "provoked", false);
  if (!mob.protects || isTamed(e) || isBaby(e) || !every(e, 2)) return;
  const p = e.dimension.getPlayers({ location: e.location, maxDistance: mob.guard, closest: 1 })[0];
  if (!p || !isSurvival(p)) return;
  if (mob.protects === "stronger" && ecoLevel(p) <= ecoLevel(e)) return; // herbivores only stand up to bigger threats
  const v = variantOf(e);
  if (near(e, { type: e.typeId, maxDistance: 8 }).some((o) => isBaby(o) && !isTamed(o) && variantOf(o) === v)) provoke(e, 200);
}
export function provoke(e, ticks) { setState(e, "provoked", ticks); setProp(e, "provoked", true); if (getProp(e, "sleeping")) trigger(e, "wake"); standUp(e); }

// ---------------------------------------------------------------- RodeoGoal (bison, boar)
function tickRodeo(e, mob) {
  if (isTamed(e) || isBaby(e)) return;
  const ride = comp(e, "rideable");
  if (!ride) { trigger(e, "rodeo_on"); return; }
  const rider = quiet(() => ride.getRiders())?.[0];
  if (!rider) { if (inState(e, "bucking")) { setState(e, "bucking", 0); trigger(e, "stop_bucking"); } return; }
  if (!inState(e, "bucking")) { if (getProp(e, "sleeping")) trigger(e, "wake"); standUp(e); trigger(e, "buck"); }
  setState(e, "bucking", 100);
  playAnim(e, mob.anims.attack); sound(e, "ambient");
  if (Math.random() > 1 / 3) return; // Java: 1 in 25 every other tick
  safe(() => { ride.ejectRider(rider); rider.applyKnockback({ x: Math.random() - 0.5, z: Math.random() - 0.5 }, 0.6); }, "throw off");
  if (rider.typeId === "minecraft:player" && isSurvival(rider)) provoke(e, 300);
}

// ---------------------------------------------------------------- per-mob goals
const blockAt = (e, dx, dy, dz) => quiet(() => e.dimension.getBlock({ x: e.location.x + dx, y: e.location.y + dy, z: e.location.z + dz }));
function raidContainer(e, mob) { // BearRaidChestsGoal, for containers the bear comes across
  const l = e.location;
  const found = quiet(() => e.dimension.getBlocks(new BlockVolume({ x: l.x - 3, y: l.y - 1, z: l.z - 3 }, { x: l.x + 3, y: l.y + 2, z: l.z + 3 }), { includeTypes: ["minecraft:chest", "minecraft:trapped_chest", "minecraft:barrel"] }));
  const at = found && [...found.getBlockLocationIterator()][0]; if (!at) return;
  const inv = comp(e.dimension.getBlock(at), "inventory")?.container; if (!inv) return;
  for (let i = 0; i < inv.size; i++) {
    const s = inv.getItem(i); const n = nutrition(s); if (!n) continue;
    if (s.amount > 1) { s.amount--; inv.setItem(i, s); } else inv.setItem(i, undefined);
    addHunger(e, n * 10); heal(e, n); playAnim(e, mob.anims.eat);
    e.dimension.playSound("random.chestopen", at, { volume: 0.5 }); e.dimension.playSound("random.eat", at);
    return;
  }
}
const PER_MOB = {
  bear(e, mob) {
    if (healthRatio(e) < 0.5 && !inState(e, "rage")) { setState(e, "rage", 1200); safe(() => e.addEffect("strength", 1200, { amplifier: 0 }), "rage"); }
    if (isBaby(e) || hasTarget(e)) return;
    if (!isTamed(e) && every(e, 20) && hungerOf(e) <= 60) raidContainer(e, mob);
    if (speciesOf(e).panda && every(e, 15) && hungerOf(e) <= 40) { // PandaBreakBamboo
      for (let i = 0; i < 12; i++) { const b = blockAt(e, rnd(5) - 2, 1, rnd(5) - 2); if (b && b.typeId === "minecraft:bamboo") { b.setType("minecraft:air"); addHunger(e, 8); playAnim(e, mob.anims.eat); break; } }
    }
  },
  bison(e, mob) { // BisonTerritorialityFight: bulls spar
    if (isBaby(e) || getProp(e, "gender") !== 0 || command(e) || hasTarget(e) || isAnimating(e) || Math.random() > 1 / 200) return;
    const rival = near(e, { type: e.typeId, maxDistance: 5 }).find((o) => o.id !== e.id && !isBaby(o) && getProp(o, "gender") === 0 && !getProp(o, "sleeping") && !isTamed(o)); if (!rival || isTamed(e)) return;
    playAnim(e, mob.anims.threat); playAnim(rival, mob.anims.threat);
    system.runTimeout(() => safe(() => {
      if (!e.isValid || !rival.isValid) return;
      playAnim(e, mob.anims.attack); playAnim(rival, mob.anims.attack);
      const d = dist(e.location, rival.location) || 1;
      rival.applyKnockback({ x: ((rival.location.x - e.location.x) / d) * 0.6, z: ((rival.location.z - e.location.z) / d) * 0.6 }, 0.1);
    }, "spar"), 52);
  },
  hippo(e) { if (hasTarget(e) || isAngry(e)) for (const b of near(e, { maxDistance: 2.5, families: ["boat"] }).concat(near(e, { type: "minecraft:boat", maxDistance: 2.5 }))) quiet(() => b.isValid && b.kill()); },
  opossum(e) { // young ride on the mother's back and drop off one by one
    const n = getProp(e, "joeys");
    if (n > 0 && every(e, 200) && rnd(2) === 0) { setProp(e, "joeys", n - 1); bringForth(e, variantOf(e)); }
  },
  sawfish(e) { // hides in the sand
    if (getProp(e, "burrowing")) {
      if (inState(e, "burrow") && !hasTarget(e) && !e.dimension.getPlayers({ location: e.location, maxDistance: 4 }).length) return;
      setProp(e, "burrowing", false); trigger(e, "stand");
    } else if (e.isInWater && !hasTarget(e) && !isBaby(e) && Math.random() < 1 / 60 && /sand|gravel/.test(blockAt(e, 0, -0.6, 0)?.typeId || "")) { setState(e, "burrow", 600 + rnd(900)); trigger(e, "sit"); setProp(e, "burrowing", true); }
  },
  football_fish(e) { // the tiny male attaches itself to a female
    if (!every(e, 30) || isBaby(e) || getProp(e, "gender") !== 1 || getProp(e, "attached_male") || rnd(3)) return;
    const male = near(e, { type: e.typeId, maxDistance: 4 }).find((o) => o.id !== e.id && getProp(o, "gender") === 0 && !o.nameTag);
    if (male) { male.remove(); setProp(e, "attached_male", true); }
  },
};
const sheds = new Set(["snake", "large_snake"]);

export function tickWild(e, mob, id) {
  // hunger and regeneration
  if (mob.hunger) { if (every(e, 50)) { addHunger(e, -mob.hunger); if (hungerOf(e) > 0) heal(e, mob.hunger < 10 ? 2 : 1); } }
  else if (every(e, 200)) heal(e, 1);
  if (mob.hunts && every(e, 3)) tickHunting(e, mob);
  if (mob.rodeo) tickRodeo(e, mob);
  if (getProp(e, "sleeping")) return;
  if (mob.sits) tickSitting(e);
  if (mob.mates && every(e, 30)) tickBreeding(e, mob, id);
  tickProtect(e, mob);
  if (PER_MOB[id]) PER_MOB[id](e, mob);
  if (sheds.has(id) && every(e, 50) && rnd(40) === 0) e.dimension.spawnItem(new ItemStack(P("material_snake_skin"), 1), e.location);
  if (hasTarget(e)) { // roars and growls while fighting
    setAngry(e, 60);
    if (mob.sounds.threat && Math.random() < 1 / 5) { if (mob.anims.threat.length) { if (playAnim(e, mob.anims.threat)) sound(e, "threat"); } else sound(e, "threat"); }
  }
}

// ---------------------------------------------------------------- hits
const SWALLOW = { large_snake: { hp: 10, cd: 144000 }, giant_salamander: { hp: 4, cd: 12000 } };
export function onMobHits(attacker, victim) {
  if (!victim.isValid) return;
  const id = attacker.typeId.slice(3); const venom = speciesOf(attacker)?.venom;
  gotTarget(attacker);
  if (venom) safe(() => victim.addEffect("poison", 140, { amplifier: venom - 1 }), "venom");
  else if (id === "tarantula") safe(() => victim.addEffect("poison", 80, { amplifier: 0 }), "venom");
  else if (id === "monitor") safe(() => victim.addEffect("poison", 40, { amplifier: 0 }), "venom");
  const sw = SWALLOW[id]; // EntityAnaconda / EntityGiantSalamander swallow small prey whole
  if (sw && victim.typeId !== "minecraft:player" && !isTamed(victim) && !victim.nameTag && (comp(victim, "health")?.effectiveMax || 99) <= sw.hp && timeLeft(attacker, "swallow", sw.cd) === 0) {
    setTimer(attacker, "swallow", sw.cd); victim.remove(); heal(attacker, 10); lostTarget(attacker);
    setTimer(attacker, "hunt", HUNT_COOLDOWN); attacker.dimension.playSound("random.burp", attacker.location, { pitch: 0.7 });
  }
}
// spit: a camel's makes you dizzy, a Spitter's is poisonous
world.afterEvents.projectileHitEntity.subscribe((ev) => {
  const id = ev.source?.typeId; if (id !== P("camel") && id !== P("spitter")) return;
  const hit = ev.getEntityHit()?.entity; if (!hit) return;
  system.run(() => safe(() => hit.isValid && hit.addEffect(id === P("camel") ? "nausea" : "poison", id === P("camel") ? 200 : 100, { amplifier: 0 }), "spit"));
});
export function onMobHurt(e, attacker, id) {
  if (getProp(e, "burrowing")) { setProp(e, "burrowing", false); trigger(e, "stand"); }
  standUp(e);
  if (id === "snake" && attacker?.typeId === "minecraft:player") { // a shovel kills a snake outright
    const held = comp(attacker, "inventory")?.container?.getItem(attacker.selectedSlotIndex)?.typeId || "";
    if (held.endsWith("_shovel") && (comp(e, "health")?.currentValue || 0) > 0 && !inState(e, "shovel")) { setState(e, "shovel", 40); e.applyDamage(1000, { cause: "entityAttack", damagingEntity: attacker }); }
  }
  if (id === "opossum" && !getProp(e, "playing_dead")) {
    const byMob = attacker && attacker.typeId !== "minecraft:player";
    if (!byMob && healthRatio(e) >= 0.5) return;
    trigger(e, "play_dead"); setState(e, "dead", byMob ? 600 : 200 + rnd(200));
    if (byMob) for (const o of near(e, { maxDistance: 3 })) if (o.id !== e.id && comp(o, "health")) quiet(() => o.addEffect("nausea", 80, { amplifier: 0 })); // the smell
  }
}
