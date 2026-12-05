// Java biome tests (data/untamedwilds/entities/*.json "spawnBiomes") against Bedrock biome ids.
// Shared by main.js (species choice) and tools/build.js (spawn rule biome filters), so both always agree.
export const CATEGORY = {
  forest: (id) => /forest|birch|roofed|cherry|pale_garden/.test(id),
  taiga: (id) => /taiga|redwood/.test(id),
  jungle: (id) => /jungle|bamboo/.test(id),
  swamp: (id) => /swamp/.test(id),
  savanna: (id) => /savanna/.test(id),
  desert: (id) => /desert/.test(id),
  mesa: (id) => /mesa|badlands/.test(id),
  plains: (id) => /plains|meadow/.test(id) && !/ice_plains/.test(id),
  extreme_hills: (id) => /extreme_hills|mountain|peaks|slopes|meadow|grove/.test(id) && id !== "cherry_grove",
  icy: (id) => /^ice_|frozen|snowy|cold_taiga|jagged|grove|ice_mountains/.test(id) && id !== "cherry_grove",
  ocean: (id) => /ocean/.test(id),
  river: (id) => /river/.test(id),
  beach: (id) => /beach|shore/.test(id),
};
export function matchTest(test, biomeId, underground) {
  const neg = test.startsWith("!"); const t = neg ? test.slice(1) : test;
  const [kind, val] = t.split("|"); let ok = false;
  const id = biomeId.replace(/^minecraft:/, "");
  if (kind === "category") ok = val === "underground" ? underground || /caves|deep_dark/.test(id) : !!(CATEGORY[val] && CATEGORY[val](id));
  else if (kind === "resource") { const r = val.replace(/^.*:/, ""); ok = r === id || r.replace(/_hills$/, "") === id || (r === "warm_beach" && id === "beach"); }
  else if (kind === "dictionary") ok = val === "wasteland" ? /desert|mesa|badlands/.test(id) : false;
  return neg ? !ok : ok;
}
export const speciesFits = (s, biomeId, underground) => s.biomes.some((group) => group.every((t) => matchTest(t, biomeId, underground)));
