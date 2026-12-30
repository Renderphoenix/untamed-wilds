# Untamed Wilds → Bedrock port

Source: `untamedwilds-1.18.2-2.4.3.jar` (Forge, Citadel). Output: `bedrock/UW_BP`, `bedrock/UW_RP`
(namespace `uw`, `@minecraft/server` 2.1.0, `product_type: "addon"` in both manifests, RP `capabilities: ["pbr"]`).

## Workflow
- **Everything in `bedrock/` is generated.** Edit the generator (`tools/`), never the output.
- `update.bat --no-pause` = run `tools/build.js` + mirror both packs into
  `%APPDATA%\Minecraft Bedrock\Users\Shared\games\com.mojang\development_{behavior,resource}_packs\Untamed Wilds {BP,RP}`.
  `--mcaddon` also builds `dist/<ADDON_NAME>.mcaddon` (off by default; build it only when asked).
- Check: `node <skill>/scripts/validate.js bedrock` and `node tools/check_refs.js` (ids/textures/geometry/lang;
  the "unknown uw:<recipe>" lines are recipe ids and are fine).
- Behaviour test: `bash tools/out/mock_test/run.sh` (simulated `@minecraft/server` that follows the real entity JSON;
  6 parts in parallel, each must print `ALL PASSED`; git-ignored). It cannot test AI goals, rendering or schema errors.
- Hand-written runtime files live in `tools/static/{BP,RP}` (manifests, icons, `scripts/*.js`, see "Scripts" below).

## Tools
| file | what |
|---|---|
| `source/jar`, `source/javap`, `source/pseudo` | extracted jar, `javap -c -p -constants` per class, pseudo-Java listings |
| `tools/javap_parse.js` | javap → pseudo-Java (`node tools/javap_parse.js <file> [methodRegex]`) |
| `tools/convert_models.js` | symbolic JVM over Citadel model classes → Bedrock geometry + Molang animations (setupAnim, ModelAnimator keyframes) |
| `tools/mobs.js` | per-mob table (renderer scale, baby model/scale, size, egg colours, locomotion kind) |
| `tools/build.js` | entities (BP+RP), render controllers, animations, spawn rules, loot, sounds, `scripts/data.js`, lang |
| `tools/build_items.js` | items, blocks (Java block model → Bedrock block geometry), recipes, flora feature rules, atlases |
| `tools/build_book.js` | Patchouli book → `scripts/book_data.js` + icons in `textures/ui/uw/book` |
| `tools/data/extra.lang` | hand-written lang lines (taming, commands, deed) |
| `tools/lambdas.js`, `tools/dump_registry.js` | ModItems/ModBlock registry → `tools/out/registry.txt` |
| `tools/crop_frames.py` | first frame of animated item textures; pack icon upscale |

## Mapping (Java → Bedrock)
- Models: Citadel `AdvancedModelBox` trees from bytecode; x/pivot/rotation conversion and scale compensation as in Citadel.
  setupAnim → client animations with Molang (limbSwing=`v.limb_swing`, amount=`q.modified_move_speed`,
  ageInTicks=`q.life_time*20`, head yaw/pitch=`q.target_*_rotation`); entity state comes from `uw:*` entity properties.
- Citadel keyframe animations → animation controller states keyed on `uw:anim` (set by main.js).
- Species: `data/untamedwilds/entities/*.json` → variant groups `uw:species_N` (health/attack/scale), skins
  (common + 5 % rare), gender, size = scale + gaussian·0.1, species picked by biome in main.js.
- Activity windows (diurnal/nocturnal/crepuscular/cathemeral) → sleep/wake in main.js.
- Spawn tables → spawn rules; Java loot tables → BP loot tables.
- Items: foods (nutrition/saturation as Java), materials, hides, chum, logo (inert), encyclopedia, ownership deed, 6 creative `debug_*` tools,
  per-species mob items (Java CustomModelData overrides → one item per species: `bucket_*`, `bottle_*`, `spawn_*`),
  mob eggs `egg_*`, flora placer items.
- Capture (items.js): water bucket → fish/newt/salamander/king crab, glass bottle → butterfly/tarantula,
  empty hand → snake/tortoise/softshell turtle, shovel (1 in 4) → giant clam. Item keeps species/skin/size/gender/health
  in an item dynamic property; using it on a block releases the same individual (bucket also places water).
- Blocks: 12 rugs/carpets, lard block, pearl block, cage trap, feeder, 3 anemones, reed, hemlock, bushes, elephant ear,
  yarrow/junegrass/canola (flower-pottable), cycad, Zimbabwe aloe, pampas grass, water hyacinth, amazon sword,
  eelgrass, 4 tree orchids (log sides), titan arum (corpse flower), reptile nest, glimmering egg, critter burrow.
  Behaviour via custom components in items.js (`uw:cage`, `uw:feeder`, `uw:column`, `uw:poison_plant`, `uw:anemone`,
  `uw:aloe`, `uw:tall_grass`, `uw:titan_arum`, `uw:nest`, `uw:strange_egg`, `uw:burrow`, `uw:needs_water`).
- Recipes: crafting/smelting/smoking/campfire converted; forge tags replaced by concrete items (fish → cod/salmon,
  cooked meats → cooked beef/porkchop/cod, berries → sweet berries, tallow → animal fat, pearls → pearl).
- World gen: FeatureVegetation/Algae/Reeds/FloatingPlants/SeaAnemone/CritterBurrow → feature rules by biome tag.

## Deviations (Bedrock limits or simplifications)
- Feeding two adults uses Bedrock breeding (either gender); natural breeding follows Java (gender, hunger, pregnancy, eggs)
  but stops at 8 of a type within 32 blocks (Spitter 6). Fish only breed when fed.
- Not ported: catfish eating dropped items, triggerfish blowing, villager trades, advancements, crop raiding (off by
  default in Java), herd leader looking, football fish lure glow layer.
- Taming (see "Release 1.1.0"): each try uses one item; wildebeest can follow (Java: no goal for it); wild tameable mobs
  cannot be leashed; 15 % of wild tameable mobs spawn as young (others 5 %; in Java young only come from breeding).
- `getMovementOffsets` approximated by yaw rate; hunting via eco-level families; FindItems eats items within 2 blocks (no pathing).
- Spawn eggs pick the species by biome (random if none fits). Spitter/camel spit uses `minecraft:llama_spit`.
- Chum thrown into water nudges nearby aquatic `uw` mobs toward it (no pathfinding target in the Script API).
- Cage keeps the captured mob per position (world dynamic property); breaking a full cage releases the mob
  instead of dropping a filled cage item.
- Random block yaw variants (cycad/hemlock/junegrass…) are not used; tree orchids are not generated on jungle trees.
- Lard block keeps shape and sound; no fall-damage reduction or sliding. Bushes don't slow you down (Java 0.95).
- Titan arum / aloe / pampas growth simplified (see items.js); multi-block plants may drop one item per piece.
- Corpse flower corm uses the cycad trunk texture where Java used vanilla jungle log.
- Java species data names `untamedwilds:aardvark_cucumber`; mapped to `uw:food_aardvark_cucumber`.

## Bedrock load errors fixed from the in-game ContentLog (2026-12-05)
Content log: `%APPDATA%\Minecraft Bedrock\logs\ContentLog<date>.txt` is the source of truth; offline checks miss schema errors.
- Float entity property defaults must be written as floats (`1.0`): `build.js` writes `"__F1.0"` and the JSON writer
  turns it into `1.0`. With `default: 1` the whole property block fails → every `q.property` errors → no texture.
- Molang reads properties only as `q.has_property('uw:x') ? q.property('uw:x') : 0`.
- No `minecraft:flopper` / `minecraft:behavior.breathe_air` on custom entities (unknown → entity not loaded).
  Fish use the vanilla cod set; air-breathing water mobs use `behavior.swim_up_for_breath`.
- Block geometry: each axis ≤ 30 px and inside -14..30 px of the block corner (unrotated *and* rotated boxes);
  `build_items.js` `fitBlockBounds` scales/shifts and logs it in `tools/out/warnings.txt` (trap_cage_open is scaled 0.62).
- `minecraft:random_offset` needs block format ≥ 1.21.100, `minecraft:flower_pottable` ≥ 1.21.120 (blocks use 1.21.120).
- Recipe `unlock` must be `[{item}]` (format 1.21.0); `minecraft:terracotta` → `minecraft:hardened_clay`.
- `sounds.json` entity entries need a non-empty `events` object (empty ones are skipped).
- main.js: `getBiome` throws in non-ticking chunks; init waits for the 1 s loop instead of picking a random species.

## Release 1.0.0 (2026-12-05)
- Manifests (`tools/static/{BP,RP}/manifest.json`): v1.0.0, description ends with "Ported by mcaddon.net",
  metadata license `LGPL-3.0` (user's choice), `LICENSE.txt` (LGPL-3.0) + `COPYING.txt` (GPL-3.0, which LGPL refers to)
  in both packs. The Java mod's mods.toml says "GNU General Public License".
- The user said to leave the add-on as it is for now.

## Spawn rules: exact biome filters
- `tools/static/BP/scripts/biome_match.js` is the one species-vs-biome matcher (main.js imports it; build.js evals it).
- `tools/data/bedrock_biome_tags.json`: vanilla biome tags from Mojang/bedrock-samples (89 biomes).
- `build.js` `biomeFilterFor`: for each mob, the vanilla overworld biomes where ≥ 1 species fits → the smallest
  `has_biome_tag` filter per biome, using semantic tags only (ocean/cold/deep/forest…, never spawn_*/monster/high_seas).
  Vanilla tag traps: `forest` is also on taigas and wooded hills, `beach` carries `warm`, mutated biomes have
  `overworld_generation` instead of `overworld`.
- Cave biomes are left out of surface/water rules; underground rules are `has_biome_tag overworld`.
- Check: `node tools/out/biome_test.js` (every rule × every biome, both directions; must print `problems 0`).

## Untested in game (check first)
Taming, commands, follow/protect AI, deed, rodeo, encyclopedia forms, spyglass text, nests (1.1.0). Block geometry orientation/UVs (uv_rotation, x mirroring), `minecraft:liquid_detection` on water plants, block
custom component events (2.x names: `onPlayerBreak`, `beforeOnPlayerPlace`), feature rule placement, item icons,
capture/release, feeder/cage/nest/burrow behaviour, food effects, entity animations and sleep cycle.

## Walk animation speed + release 1.0.1 (2026-12-05)
- Java limbSwing grows each tick by animationSpeed (= `q.modified_move_speed`); `q.modified_distance_moved` is plain
  metres, so legs ran up to 4x slow. build.js pre_animation keeps `v.limb_swing += q.modified_move_speed * delta_ticks`
  (init 0); convert_models.js passes `v.limb_swing` as limbSwing. Java's x3 limbSwing for babies is not applied.
- main.js `playAnim`: `uw:anim` is cleared exactly when that animation ends (a newer anim is not cut short).
- v1.0.1 uploaded to mcaddon.net (file approved, 1.0.0 file archived). The site's checker warns "unknown type
  resources" for the RP module; that is the site's checker, the manifest is correct.

## Release 1.0.2 (2026-12-05)
- Breeding fix: a newborn is a fresh entity (variant 0), so `initMob` (cause "Born") now takes the species from the
  nearest adult parents (within 12 blocks) instead of the baby's own variant. Lion cubs no longer become mountain lions.
- Uploaded to mcaddon.net and GitHub (release v1.0.2); the 1.0.1 file is archived on the site.

## Release 1.1.0 (2026-12-30): taming and missed features (not tested in game at release)
- Tameable: bear, big_cat, rhino, hyena, boar, bison, camel, wildebeest, terror_bird, spitter. Only young at full health,
  with the species' favourite food, 1 in 3 per item. Empty hand cycles the command: 0 wander, 1 protect/follow, 2 sit.
- JSON side (`addTaming` in build.js): `uw:tameable_N` → `uw:on_tame` → `uw:tamed` / `uw:tamed_baby` + `uw:cmd_guard|follow|stay`.
  Script side (taming.js): owner in the dynamic property `uw:owner` {id,name,cmd}; it survives cages and the deed.
- `Entity.target` is experimental, so targets are tracked with `minecraft:on_target_acquired/on_target_escape` events.
- `ItemStack.setDynamicProperty` fails on stackable items: eggs keep their species in the lore.
- Scripts: `util.js` helpers, `anims.js` animations and timed states, `taming.js`, `hunger.js`, `wild.js` (hunting pause,
  natural breeding, protecting young, rodeo, venom, per-mob goals), `nests.js`, `gear.js` (spyglass, creative tools),
  `book.js` (encyclopedia, needs `@minecraft/server-ui` 2.0.0), `main.js` (init, sleep, idle), `items.js` (items, blocks).
- Encyclopedia recipe: book + leather or any uw hide (Java: Patchouli's namespace).
