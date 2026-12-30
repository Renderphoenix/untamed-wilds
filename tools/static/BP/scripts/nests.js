// Reptile nests (NestReptileBlock + its block entity): type, species and number of eggs per position.
import { world, ItemStack } from "@minecraft/server";
import { DATA } from "./data.js";
import { NS, P, safe, rnd, spawnMob, giveOrDrop } from "./util.js";

const PREFIX = `${NS}:nest:`;
const key = (dim, l) => `${PREFIX}${dim.id}:${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)}`;
export function nestAt(dim, l) {
  const s = world.getDynamicProperty(key(dim, l));
  if (typeof s !== "string") return { t: "softshell_turtle", n: 4 }; // placed by hand
  if (s[0] !== "{") return { t: s, n: 4 };
  try { return JSON.parse(s); } catch { return { t: "softshell_turtle", n: 4 }; }
}
export const setNest = (dim, l, d) => world.setDynamicProperty(key(dim, l), d ? JSON.stringify(d) : undefined);

// LayEggsOnNestGoal: adds the eggs to a nest of the same species within 16 blocks or digs a new one
export function layEggs(entity, type, v, count) {
  const dim = entity.dimension, at = entity.location, pre = `${PREFIX}${dim.id}:`;
  for (const id of world.getDynamicPropertyIds()) {
    if (!id.startsWith(pre)) continue;
    const [x, y, z] = id.slice(pre.length).split(",").map(Number);
    if (Math.abs(x - at.x) > 16 || Math.abs(z - at.z) > 16 || Math.abs(y - at.y) > 4) continue;
    if (dim.getBlock({ x, y, z })?.typeId !== P("nest_reptile")) continue;
    const n = nestAt(dim, { x, y, z }); if (n.t !== type || n.v !== v || n.n >= 12) continue;
    n.n = Math.min(12, n.n + count); setNest(dim, { x, y, z }, n); return true;
  }
  for (let i = 0; i < 12; i++) {
    const b = dim.getBlock({ x: at.x + (i ? rnd(5) - 2 : 0), y: at.y + 0.1 + (i > 6 ? 1 - rnd(3) : 0), z: at.z + (i ? rnd(5) - 2 : 0) });
    const below = b && b.below();
    if (!b || !b.isAir || !below || below.isAir || below.isLiquid) continue;
    if (!/dirt|grass_block|sand|podzol|mycelium|mud|gravel|clay|moss/.test(below.typeId)) continue;
    b.setType(P("nest_reptile")); setNest(dim, b.location, { t: type, v, n: count });
    dim.playSound("dig.sand", b.location);
    return true;
  }
  return false;
}

export const nestComponent = {
  // 5 % per random tick at Java's tick speed (3x Bedrock's), only with a player within 40 blocks
  onRandomTick({ block, dimension }) {
    if (Math.random() > 0.15 || !dimension.getPlayers({ location: block.location, maxDistance: 40 }).length) return;
    const nest = nestAt(dimension, block.location);
    const n = Math.min(nest.n, rnd(3) + 1);
    for (let i = 0; i < n; i++) spawnMob(dimension, `${NS}:${nest.t}`, { x: block.location.x + 0.2 + Math.random() * 0.6, y: block.location.y + 0.1, z: block.location.z + 0.2 + Math.random() * 0.6 }, { v: nest.v, baby: true });
    dimension.playSound("block.turtle_egg.crack", block.location, { volume: 0.7 });
    nest.n -= n;
    if (nest.n > 0) setNest(dimension, block.location, nest); else { setNest(dimension, block.location, undefined); block.setType("minecraft:air"); }
  },
  // take one egg; it remembers its species in the lore (stackable items cannot hold data)
  onPlayerInteract({ block, dimension, player }) {
    if (!player) return;
    const nest = nestAt(dimension, block.location);
    const egg = `${NS}:egg_${nest.t}`; if (!DATA.items.eggs[egg]) return;
    safe(() => {
      const stack = new ItemStack(egg, 1); const sp = DATA.mobs[nest.t].species.find((s) => s.v === nest.v);
      if (sp) stack.setLore([`§r§7${sp.label}`.slice(0, 50)]);
      giveOrDrop(player, stack);
      dimension.playSound("random.pop", block.location);
      nest.n -= 1;
      if (nest.n > 0) setNest(dimension, block.location, nest); else { setNest(dimension, block.location, undefined); block.setType("minecraft:air"); }
    }, "take egg");
  },
  onPlayerBreak({ block, dimension }) { setNest(dimension, block.location, undefined); },
};
export function eggSpecies(stack, mob) {
  const line = (stack.getLore() || [])[0]; if (!line) return undefined;
  const label = line.replace(/§./g, ""); return DATA.mobs[mob].species.find((s) => s.label.slice(0, 46) === label)?.v;
}
