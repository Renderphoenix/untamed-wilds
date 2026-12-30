// Items that act on mobs: the spyglass read-out (LookThroughSpyglassEvent) and the creative tools (item.debug.*).
import { world, system } from "@minecraft/server";
import { P, safe, quiet, mobOf, comp, isBaby, isTamed, getProp, setProp, setTimer, speciesOf, speciesKey, ecoLevel, healthRatio, timeLeft } from "./util.js";
import { isPregnant, finishPregnancy } from "./wild.js";
import { hungerOf, addHunger } from "./hunger.js";
import { highlight, ownerOf } from "./taming.js";

// ---------------------------------------------------------------- what the spyglass and the analyzer say
const healthState = (r) => (r >= 0.8 ? "§aHealthy" : r >= 0.5 ? "§eInjured" : r >= 0.2 ? "§cWounded" : "§4Almost Dead");
function threat(mob, player) {
  const d = ecoLevel(player) - ecoLevel(mob);
  return d > 4 ? "§aHarmless" : d > 2 ? "§eMild threat" : d > 0 ? "§eCaution" : d > -4 ? "§cDangerous" : "§4Deadly";
}
function nameParts(e) {
  const g = getProp(e, "gender") === 1 ? "Female " : "Male ";
  return [{ text: `§r${isBaby(e) ? "Young " : ""}${g}` }, { translate: speciesKey(e) }];
}
function describe(e, player) {
  const out = nameParts(e);
  if (isTamed(e)) { const o = ownerOf(e); out.push({ text: ` §7(${o && o.name ? "owner: " + o.name : "tamed"})` }); }
  if (isPregnant(e)) out.push({ text: "\n§dThis female is pregnant" });
  out.push({ text: `\n§r(${healthState(healthRatio(e))}§r) (${threat(e, player)}§r)` });
  return { rawtext: out };
}

// ---------------------------------------------------------------- spyglass
const watching = new Map(); // player id -> tick when they raised it
world.beforeEvents.itemUse.subscribe(({ source, itemStack }) => { if (itemStack?.typeId === "minecraft:spyglass") watching.set(source.id, system.currentTick); });
for (const ev of ["itemStopUse", "itemReleaseUse"]) quiet(() => world.afterEvents[ev].subscribe(({ source }) => watching.delete(source.id)));
system.runInterval(() => {
  if (!watching.size) return;
  for (const p of world.getAllPlayers()) {
    if (!watching.has(p.id)) continue;
    const held = comp(p, "inventory")?.container?.getItem(p.selectedSlotIndex);
    if (held?.typeId !== "minecraft:spyglass" || system.currentTick - watching.get(p.id) > 1200) { watching.delete(p.id); continue; }
    safe(() => {
      const hit = p.getEntitiesFromViewDirection({ maxDistance: 64 }).find((h) => h.entity.id !== p.id);
      if (hit && mobOf(hit.entity)) p.onScreenDisplay.setActionBar(describe(hit.entity, p));
    }, "spyglass");
  }
}, 10);

// ---------------------------------------------------------------- creative tools
const days = (ticks) => `${Math.max(0.1, Math.round((ticks / 24000) * 10) / 10)} days`;
const TOOLS = {
  debug_analyzer(e, p) {
    const h = comp(e, "health"), sp = speciesOf(e); const out = describe(e, p).rawtext;
    out.push({ text: `\n§7Health ${Math.round(h.currentValue * 10) / 10}/${h.effectiveMax}, size ${Math.round((getProp(e, "size") || 1) * 100) / 100}, skin ${getProp(e, "skin")}, threat level ${ecoLevel(e)}` });
    if (mobOf(e).hunger) out.push({ text: `\n§7Hunger ${hungerOf(e)}/200` });
    if (isPregnant(e)) out.push({ text: `\n§7Birth in ${days(timeLeft(e, "breed", sp.grow * 24000))}` });
    p.sendMessage({ rawtext: out });
  },
  debug_eraser(e) { e.remove(); },
  debug_growth_tonic(e) { if (isBaby(e)) e.triggerEvent("minecraft:ageable_grow_up"); else setProp(e, "size", Math.min(4, (getProp(e, "size") || 1) + 0.1)); },
  debug_highlighter(e) { highlight(e, 1200); },
  debug_ipecac(e) { addHunger(e, -100); setTimer(e, "hunt", 0); setProp(e, "can_hunt", true); },
  debug_love_potion(e) { if (!isBaby(e)) { setTimer(e, "breed", 0); if (isPregnant(e)) finishPregnancy(e); else { addHunger(e, 200); e.dimension.spawnParticle("minecraft:heart_particle", { x: e.location.x, y: e.location.y + 1.2, z: e.location.z }); } } },
};
world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
  const id = ev.itemStack?.typeId; if (!id || !id.startsWith(P("debug_")) || !mobOf(ev.target)) return;
  const tool = TOOLS[id.slice(3)]; if (!tool) return;
  const { target, player } = ev; ev.cancel = true;
  system.run(() => safe(() => { if (!target.isValid) return; tool(target, player); quiet(() => player.dimension.playSound("random.orb", player.location, { volume: 0.4 })); }, id));
});
