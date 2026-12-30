// Hunger of land mobs (ComplexMobTerrestrial): 0..200, starts at 79. It decides who grazes, digs, eats dropped food,
// raids containers and breeds; a starving mob does not regenerate. Kept in a dynamic property.
import { P, mobOf, quiet, safe } from "./util.js";
export const hungerOf = (e) => { const v = quiet(() => e.getDynamicProperty(P("hunger"))); return typeof v === "number" ? v : 79; };
export function addHunger(e, n) {
  if (!mobOf(e)?.hunger) return;
  safe(() => e.setDynamicProperty(P("hunger"), Math.max(0, Math.min(200, hungerOf(e) + n))), "hunger");
}
export const isHungry = (e, below) => !mobOf(e)?.hunger || hungerOf(e) <= below;
