// Citadel animations, sounds and anger: the state every mob shares (uw:anim / uw:angry are synced to the client).
import { system } from "@minecraft/server";
import { mobOf, setProp, getProp, safe, rnd, now } from "./util.js";

const animEnd = new Map();    // entity id -> tick when its animation ends
const angryUntil = new Map(); // entity id -> tick
const targets = new Map();    // entity id -> tick when it got its target (minecraft:on_target_acquired)
const states = new Map();     // `${id}:${name}` -> tick

export function playAnim(entity, list) {
  if (!list || !list.length) return null;
  if ((animEnd.get(entity.id) || 0) > now()) return null;
  const a = list[rnd(list.length)];
  setProp(entity, "anim", a.id);
  const end = now() + a.ticks;
  animEnd.set(entity.id, end);
  // clear exactly when the animation ends (the 1 s loop alone held the last pose up to a second longer)
  system.runTimeout(() => safe(() => {
    if (entity.isValid && animEnd.get(entity.id) === end) { setProp(entity, "anim", 0); animEnd.delete(entity.id); }
  }, "anim end"), a.ticks);
  return a;
}
export const isAnimating = (e) => animEnd.has(e.id);
export function sound(entity, key) {
  const mob = mobOf(entity); const s = mob && mob.sounds[key]; if (!s) return;
  safe(() => entity.dimension.playSound(s, entity.location, { volume: 1, pitch: 0.9 + Math.random() * 0.2 }), "sound");
}
export function setAngry(entity, ticks) {
  angryUntil.set(entity.id, Math.max(angryUntil.get(entity.id) || 0, now() + ticks));
  if (!getProp(entity, "angry")) { setProp(entity, "angry", true); const mob = mobOf(entity); if (mob && mob.anims.threat.length && playAnim(entity, mob.anims.threat)) sound(entity, "threat"); }
}
export const isAngry = (e) => angryUntil.has(e.id);

export const gotTarget = (e) => targets.set(e.id, now());
export const lostTarget = (e) => targets.delete(e.id);
// a target counts for one minute unless a fight refreshes it: on_target_escape is not sent when the target dies
export const hasTarget = (e) => now() - (targets.get(e.id) ?? -9999) < 1200;

export const setState = (e, name, ticks) => states.set(`${e.id}:${name}`, now() + ticks);
export const inState = (e, name) => (states.get(`${e.id}:${name}`) || 0) > now();

export function tickAnims(entity) {
  const end = animEnd.get(entity.id);
  if (end !== undefined && end <= now()) { setProp(entity, "anim", 0); animEnd.delete(entity.id); }
  const au = angryUntil.get(entity.id);
  if (au !== undefined && au <= now()) { setProp(entity, "angry", false); angryUntil.delete(entity.id); }
  else if (au === undefined && getProp(entity, "angry")) setProp(entity, "angry", false); // left over from a restart
}
export function forget(id) {
  animEnd.delete(id); angryUntil.delete(id); targets.delete(id);
  for (const k of states.keys()) if (k.startsWith(id + ":")) states.delete(k);
}
