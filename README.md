# Untamed Wilds Bedrock

A Minecraft Bedrock add-on port of the Java mod [Untamed Wilds](https://www.curseforge.com/minecraft/mc-mods/untamedwilds)
by RayTrace082. Ported by mcaddon.net.

Download and details: https://mcaddon.net/a/untamed-wilds

- `bedrock/UW_BP`, `bedrock/UW_RP`: the generated behavior and resource packs (namespace `uw`).
- `tools/`: the generators that build them from the original mod (models, animations, items, blocks, spawn rules).
  Everything in `bedrock/` is generated, so edit the generator, not the output. Hand-written runtime files live in `tools/static/`.
- `CLAUDE.md`: how the port maps Java features to Bedrock, known deviations and notes.
- The extracted mod sources (`source/`) and the original jar are not included; the build tools expect them there.

## Credits and license

All creative credit goes to the original author, RayTrace082, and the original Untamed Wilds mod. This port respects that work.

This project is licensed under the GNU Lesser General Public License v3.0 (see `LICENSE.txt`; the LGPL refers to the GPL text in `COPYING.txt`).
