// Taming, commands, owner feeding and the Ownership Deed.
// Java: ComplexMob.mobInteract, SmartFollowOwnerGoal, SmartOwnerHurtTargetGoal, OwnershipDeedItem.
// The taming itself is the vanilla minecraft:tameable component (young + favourite food, 1 in 3); follow / defend / stay
// are component groups (uw:cmd_*, see addTaming in tools/build.js). This file adds the rules and messages around them.
import { world, system, ItemStack } from "@minecraft/server";
import { P, safe, quiet, now, rnd, mobOf, getProp, comp, isBaby, isTamed, speciesOf, variantOf, trigger, command, heal, healthRatio, readData, writeData, heldItem, setHeld, consumeHeld, isCreative, nutrition, snapshot, spawnMob, say } from "./util.js";
import { playAnim, hasTarget, setState, inState, isAngry } from "./anims.js";
import { addHunger } from "./hunger.js";

const DEED = P("ownership_deed"), SIGNED = P("ownership_deed_signed");
const feeders = new Map();  // entity id -> player who last offered the favourite food
const lastCmd = new Map();  // entity id -> tick (one click can arrive as a script event and as a component event)
const transfers = new Set(); // entity ids that the script is taming right now

// ---------------------------------------------------------------- owner data
// The game keeps the real owner; scripts can only read it on newer versions, so it is mirrored in uw:owner {id, name}.
export function ownerOf(entity) {
  if (!isTamed(entity)) return undefined;
  const o = readData(entity, "owner");
  const id = quiet(() => comp(entity, "is_tamed").tamedToPlayerId); // @minecraft/server 2.11+
  if (id && (!o || o.id !== id)) { const p = playerById(id); const n = { id, name: p ? p.name : "" }; writeData(entity, "owner", n); return n; }
  return o;
}
const playerById = (id) => world.getAllPlayers().find((p) => p.id === id);
function setOwner(entity, player) {
  writeData(entity, "owner", { id: player.id, name: player.name });
  if (!quiet(() => entity.getDynamicProperty(P("uid")))) safe(() => entity.setDynamicProperty(P("uid"), `${now()}-${rnd(1e9)}`), "uid");
}

// Makes `player` the owner of an untamed mob (deed, cage, young of tamed parents). cb(true) once it worked.
export function tameTo(entity, player, cmd, cb) {
  if (!mobOf(entity)?.tame || transfers.has(entity.id)) return;
  transfers.add(entity.id);
  const done = (ok) => { transfers.delete(entity.id); if (cb) safe(() => cb(ok), "tame callback"); };
  trigger(entity, "allow_transfer");
  system.runTimeout(() => {
    const ok = entity.isValid && player.isValid && safe(() => comp(entity, "tameable")?.tame(player), "tame");
    system.runTimeout(() => {
      if (!entity.isValid) return done(false);
      if (!ok) return done(false);
      if (!isTamed(entity)) trigger(entity, "on_tame"); // tame() alone does not run the tame event
      setOwner(entity, player);
      system.runTimeout(() => { if (entity.isValid) trigger(entity, `cmd_${cmd || 0}`); done(entity.isValid); }, 1);
    }, 1);
  }, 1);
}

// ---------------------------------------------------------------- native taming succeeded
world.afterEvents.dataDrivenEntityTrigger.subscribe(({ entity, eventId }) => {
  if (eventId === P("next_command")) { // the component already checked that it was the owner
    const o = ownerOf(entity); let p = o && playerById(o.id);
    if (!o && isTamed(entity)) { p = entity.dimension.getPlayers({ location: entity.location, maxDistance: 8, closest: 1 })[0]; if (p) setOwner(entity, p); }
    if (p) nextCommand(entity, p);
    return;
  }
  if (eventId !== P("on_tame") || transfers.has(entity.id)) return;
  safe(() => {
    const p = feeders.get(entity.id); feeders.delete(entity.id);
    if (!p || !p.isValid) return;
    setOwner(entity, p);
    playAnim(entity, mobOf(entity).anims.eat);
    say(p, "uw.tame.done");
  }, "on tame");
});

// ---------------------------------------------------------------- commands: 0 wander, 1 follow, 2 sit
export function setCommand(entity, cmd) { trigger(entity, `cmd_${cmd}`); }
function nextCommand(entity, player) {
  const last = lastCmd.get(entity.id) ?? -99; lastCmd.set(entity.id, now());
  if (now() - last < 8) return; // the same click, or the button is being held
  let cmd = (command(entity) + 1) % 3;
  if (cmd === 2 && entity.isInWater) cmd = 0;
  setCommand(entity, cmd);
  say(player, `uw.command.${cmd}`);
}
// a sitting mob that is attacked gets up (ComplexMob.hurt) and goes back once it is calm
export function ownerMobHurt(entity) {
  if (command(entity) === 2 && getProp(entity, "sitting")) trigger(entity, "stay_break");
  setState(entity, "fight", 200);
}
export function tickTamed(entity, mob) {
  if (!mob.tame) return;
  if (!isTamed(entity)) {
    const o = readData(entity, "owner");
    if (o) { const p = playerById(o.id); if (p && !inState(entity, "retame")) { setState(entity, "retame", 200); tameTo(entity, p, o.cmd); } return; } // owner was offline when it was released or born
    if (isBaby(entity) && !comp(entity, "tameable") && !transfers.has(entity.id)) trigger(entity, `allow_taming_${variantOf(entity)}`);
    return;
  }
  if (command(entity) !== 2) return;
  if (entity.isInWater) { setCommand(entity, 0); return; }
  if (!getProp(entity, "sitting") && !inState(entity, "fight") && !hasTarget(entity) && !isAngry(entity)) setCommand(entity, 2);
}

// ---------------------------------------------------------------- owner feeding (ComplexMob.consumeItemStack)
const FOOD_EFFECTS = { "minecraft:golden_apple": [["regeneration", 100, 1], ["absorption", 2400, 0]], "minecraft:enchanted_golden_apple": [["regeneration", 400, 1], ["absorption", 2400, 3], ["resistance", 6000, 0], ["fire_resistance", 6000, 0]] };
function feed(entity, player, stack) {
  const n = nutrition(stack);
  heal(entity, n); addHunger(entity, n * 10);
  for (const [fx, t, a] of FOOD_EFFECTS[stack.typeId] || []) safe(() => entity.addEffect(fx, t, { amplifier: a }), "food effect");
  consumeHeld(player, 1, /stew|soup/.test(stack.typeId) ? new ItemStack("minecraft:bowl", 1) : undefined);
  playAnim(entity, mobOf(entity).anims.eat);
  entity.dimension.playSound("random.eat", entity.location, { volume: 1, pitch: 0.8 });
}

// ---------------------------------------------------------------- Ownership Deed
function mobName(entity) { return entity.nameTag || speciesOf(entity)?.label || "mob"; }
function signDeed(entity, player) {
  const stack = new ItemStack(SIGNED, 1);
  if (!quiet(() => entity.getDynamicProperty(P("uid")))) setOwner(entity, player);
  stack.setDynamicProperty(P("deed"), JSON.stringify({ uid: entity.getDynamicProperty(P("uid")), ownerId: player.id }));
  stack.setLore(["§r§7Transfers the ownership of:", `§r§f${mobName(entity)}`.slice(0, 50), "§r§7Use it to find the mob nearby", `§r§7§oSigned by: ${player.name}`.slice(0, 50)]);
  setHeld(player, stack);
  player.dimension.playSound("item.book.page_turn", player.location);
  say(player, "uw.deed.signed");
}
const deedData = (stack) => { const s = quiet(() => stack.getDynamicProperty(P("deed"))); try { return typeof s === "string" ? JSON.parse(s) : undefined; } catch { return undefined; } };
// The owner of a tamed mob cannot be replaced, so the same individual is spawned again and tamed to the new owner.
function claimWithDeed(entity, player, deed) {
  if (!deed || deed.uid !== entity.getDynamicProperty(P("uid"))) { say(player, "uw.deed.wrong"); return; }
  if (ownerOf(entity)?.id !== deed.ownerId) { say(player, "uw.deed.wrong"); return; } // it changed hands after the deed was signed
  const data = snapshot(entity); delete data.owner;
  const copy = spawnMob(entity.dimension, entity.typeId, entity.location, data); if (!copy) return;
  system.runTimeout(() => {
    if (!copy.isValid) return;
    if (!entity.isValid) { copy.remove(); return; }
    tameTo(copy, player, 0, (ok) => {
      if (!ok || !entity.isValid) { if (copy.isValid) copy.remove(); say(player, "uw.deed.failed"); return; }
      copy.setRotation(entity.getRotation());
      entity.remove();
      const held = heldItem(player);
      if (held && held.typeId === SIGNED && deedData(held)?.uid === deed.uid && !isCreative(player)) setHeld(player, undefined);
      copy.dimension.spawnParticle("minecraft:heart_particle", { x: copy.location.x, y: copy.location.y + 1.5, z: copy.location.z });
      say(player, "uw.deed.claimed");
    });
  }, 5);
}
export function highlight(entity, ticks) {
  for (let t = 0; t < ticks; t += 8) system.runTimeout(() => safe(() => {
    if (!entity.isValid) return;
    const h = quiet(() => entity.getHeadLocation()) || entity.location;
    for (let i = 0; i < 4; i++) entity.dimension.spawnParticle("minecraft:villager_happy", { x: h.x + Math.random() * 1.6 - 0.8, y: h.y + Math.random() * 0.8, z: h.z + Math.random() * 1.6 - 0.8 });
  }, "highlight"), t);
}
world.beforeEvents.itemUse.subscribe((ev) => {
  if (ev.itemStack?.typeId !== SIGNED) return;
  const { source: player } = ev; const deed = deedData(ev.itemStack);
  system.run(() => safe(() => {
    if (!deed) return;
    const mob = player.dimension.getEntities({ location: player.location, maxDistance: 8, families: ["uw"] }).find((e) => e.getDynamicProperty(P("uid")) === deed.uid);
    if (mob) highlight(mob, 80); else say(player, "uw.deed.far");
  }, "deed use"));
});

// ---------------------------------------------------------------- interaction
world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
  const { player, target, itemStack } = ev;
  const mob = mobOf(target); if (!mob || !mob.tame) return;
  const held = itemStack ? itemStack.typeId : undefined;
  const run = (fn, what) => { ev.cancel = true; system.run(() => safe(() => { if (target.isValid) fn(); }, what)); };
  const food = speciesOf(target)?.food;

  if (!isTamed(target)) {
    if (held === "minecraft:lead" && !isCreative(player)) { run(() => say(player, "uw.tame.lead"), "lead"); return; }
    if (held !== food) return;
    if (!isBaby(target)) { system.run(() => say(player, "uw.tame.adult")); return; } // still breeds
    if (healthRatio(target) < 1) { run(() => say(player, "uw.tame.hurt"), "hurt"); return; }
    feeders.set(target.id, player); // minecraft:tameable takes it from here
    return;
  }

  const owner = ownerOf(target); const mine = owner && owner.id === player.id;
  if (held === SIGNED && !mine) { const deed = deedData(itemStack); run(() => claimWithDeed(target, player, deed), "claim"); return; }
  if (held === DEED) { run(() => (mine ? signDeed(target, player) : say(player, "uw.deed.not_owner")), "sign"); return; }
  if (!mine) return;
  if (!held) { system.run(() => safe(() => target.isValid && nextCommand(target, player), "command")); return; }
  // the favourite food at full health goes to the game (breeding, or faster growth of the young)
  if (nutrition(itemStack) > 0 || held === food) {
    if (healthRatio(target) >= 1 && held === food) return;
    if (healthRatio(target) < 1 || FOOD_EFFECTS[held]) run(() => { const h = heldItem(player); if (h && h.typeId === held) feed(target, player, h); }, "feed");
  }
});

// Young of tamed parents: the game already tames them (inherit_tamed); this copies the owner data. Young that the script
// spawns get their owner through uw:force.
export function inheritOwner(entity, parents) {
  if (!isTamed(entity)) return;
  const p = parents.find((x) => readData(x, "owner")); if (!p) return;
  const o = readData(p, "owner"); writeData(entity, "owner", { id: o.id, name: o.name });
  safe(() => entity.setDynamicProperty(P("uid"), `${now()}-${rnd(1e9)}`), "uid");
}
export function forgetTaming(id) { feeders.delete(id); lastCmd.delete(id); transfers.delete(id); }
