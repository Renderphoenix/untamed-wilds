// Untamed Wilds (Bedrock port) - helpers shared by all script modules.
import { world, system } from "@minecraft/server";
import { DATA } from "./data.js";

export const NS = "uw";
export const P = (n) => `${NS}:${n}`;
export const warn = (m, e) => console.warn(`[UW] ${m}${e ? ": " + e : ""}`);
export function safe(fn, what) { try { return fn(); } catch (e) { warn(what, e); } }
export const quiet = (fn) => { try { return fn(); } catch { return undefined; } }; // for API that older games lack
export const rnd = (n) => Math.floor(Math.random() * n);
export const now = () => system.currentTick;
export const isCreative = (p) => String(quiet(() => p.getGameMode())).toLowerCase() === "creative";
export const isSurvival = (p) => /survival|adventure/.test(String(quiet(() => p.getGameMode())).toLowerCase());

// ---- uw mobs
export const mobOf = (e) => (e && e.typeId && e.typeId.startsWith(NS + ":") ? DATA.mobs[e.typeId.slice(3)] : undefined);
export const getProp = (e, n) => quiet(() => e.getProperty(P(n)));
export const setProp = (e, n, v) => { try { const c = e.getProperty(P(n)); if (c !== undefined && c !== v) e.setProperty(P(n), v); } catch { /* property not defined for this mob */ } };
export const comp = (e, id) => quiet(() => e.getComponent(`minecraft:${id}`));
export const isBaby = (e) => !!comp(e, "is_baby");
export const isTamed = (e) => !!comp(e, "is_tamed");
export const variantOf = (e) => comp(e, "variant")?.value;
export const speciesOf = (e) => { const m = mobOf(e), v = variantOf(e); return m && (m.species.find((s) => s.v === v) || m.species[0]); };
export const trigger = (e, ev) => safe(() => e.triggerEvent(P(ev)), `event ${ev}`);
export const command = (e) => (isTamed(e) ? getProp(e, "command") || 0 : 0);
export const speciesKey = (e) => { const s = speciesOf(e); return s ? `${NS}.species.${e.typeId.slice(3)}.${s.name}` : undefined; };
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export function heal(e, n) { const h = comp(e, "health"); if (h && h.currentValue > 0) h.setCurrentValue(Math.min(h.effectiveMax, h.currentValue + n)); }
export const healthRatio = (e) => { const h = comp(e, "health"); return h ? h.currentValue / h.effectiveMax : 1; };

// JSON in dynamic properties
export const readData = (o, k) => { const s = quiet(() => o.getDynamicProperty(P(k))); if (typeof s !== "string") return undefined; try { return JSON.parse(s); } catch { return undefined; } };
export const writeData = (o, k, v) => safe(() => o.setDynamicProperty(P(k), v === undefined ? undefined : JSON.stringify(v)), `data ${k}`);

// timers that survive a restart are stored as absolute world time; `max` repairs them after /time set
export const worldTime = () => quiet(() => world.getAbsoluteTime()) || 0;
export function timeLeft(e, k, max) {
  const t = quiet(() => e.getDynamicProperty(P(k))); if (typeof t !== "number") return 0;
  const left = t - worldTime();
  if (left > max) { e.setDynamicProperty(P(k), worldTime() + max); return max; }
  return Math.max(0, left);
}
export const setTimer = (e, k, ticks) => safe(() => e.setDynamicProperty(P(k), ticks > 0 ? worldTime() + ticks : undefined), `timer ${k}`);

// ---- threat level (ComplexMob.getEcoLevel); packs count their members
export function ecoLevel(e) {
  if (e.typeId === "minecraft:player") return Math.floor(4 + (comp(e, "health")?.currentValue || 20) / 6);
  const s = speciesOf(e);
  if (s) return s.eco + (s.group > 1 ? packSize(e) : 0);
  return Math.floor(Math.sqrt((comp(e, "health")?.currentValue || 10) * 4) / 2.5);
}
export function packSize(e) {
  const v = variantOf(e);
  return (safe(() => e.dimension.getEntities({ type: e.typeId, location: e.location, maxDistance: 16 }), "pack") || []).filter((o) => variantOf(o) === v).length;
}

// ---- items
export function giveOrDrop(player, stack) {
  const inv = comp(player, "inventory")?.container; if (!inv) return;
  const left = inv.addItem(stack); if (left) player.dimension.spawnItem(left, player.location);
}
export function heldItem(player) { return comp(player, "inventory")?.container?.getItem(player.selectedSlotIndex); }
export function setHeld(player, stack) { comp(player, "inventory")?.container?.setItem(player.selectedSlotIndex, stack); }
export function consumeHeld(player, n = 1, leftover) {
  if (isCreative(player)) return;
  const held = heldItem(player); if (!held) return;
  if (held.amount <= n) setHeld(player, leftover); else { held.amount -= n; setHeld(player, held); if (leftover) giveOrDrop(player, leftover); }
}
// Replaces one item of the selected stack with `result` (bucket / bottle filling)
export function exchangeHeld(player, result) {
  if (isCreative(player)) { giveOrDrop(player, result); return; }
  const held = heldItem(player);
  if (!held || held.amount <= 1) setHeld(player, result);
  else { held.amount -= 1; setHeld(player, held); giveOrDrop(player, result); }
}
const VANILLA_FOOD = {
  apple: 4, golden_apple: 4, enchanted_golden_apple: 4, melon_slice: 2, sweet_berries: 2, glow_berries: 2, carrot: 3, golden_carrot: 6, potato: 1, baked_potato: 5, beetroot: 1, dried_kelp: 1, bread: 5, cookie: 2, pumpkin_pie: 8,
  beef: 3, cooked_beef: 8, porkchop: 3, cooked_porkchop: 8, mutton: 2, cooked_mutton: 6, chicken: 2, cooked_chicken: 6, rabbit: 3, cooked_rabbit: 5, cod: 2, cooked_cod: 5, salmon: 2, cooked_salmon: 6, tropical_fish: 1, pufferfish: 1, rotten_flesh: 4, spider_eye: 2,
};
// nutrition of a food item, 0 for anything that is not food
export function nutrition(stack) {
  if (!stack) return 0;
  const own = DATA.nutrition[stack.typeId]; if (own) return own;
  if (stack.typeId.startsWith("minecraft:")) return VANILLA_FOOD[stack.typeId.slice(10)] || 0;
  return comp(stack, "food")?.nutrition || 0;
}

// ---- individuals: what makes one mob unique (ComplexMob NBT that EntityUtils writes into items and cages)
export function snapshot(entity) {
  const d = { v: variantOf(entity) ?? 0, baby: isBaby(entity), name: entity.nameTag || undefined };
  for (const p of ["skin", "gender", "size"]) { const x = getProp(entity, p); if (x !== undefined) d[p] = x; }
  const h = comp(entity, "health"); if (h) d.health = h.currentValue;
  if (isTamed(entity)) { const o = readData(entity, "owner"); if (o) d.owner = { ...o, cmd: command(entity) }; }
  const uid = quiet(() => entity.getDynamicProperty(P("uid"))); if (uid) d.uid = uid;
  return d;
}
// Spawns a mob; main.js initMob() reads uw:force and restores species/skin/size/gender/baby/owner
export function spawnMob(dim, typeId, loc, data) {
  return safe(() => {
    const e = dim.spawnEntity(typeId, loc);
    if (data && typeId.startsWith(NS + ":")) e.setDynamicProperty(P("force"), JSON.stringify(data));
    if (data && data.name) e.nameTag = data.name;
    return e;
  }, "spawn " + typeId);
}
export const itemLabel = (id) => id.replace(/^.*:/, "").split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
export const say = (player, msg) => safe(() => player.onScreenDisplay.setActionBar(typeof msg === "string" ? { translate: msg } : msg), "message");
