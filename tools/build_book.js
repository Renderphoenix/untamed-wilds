// Encyclopedia of Life: the mod's Patchouli book (data/untamedwilds/patchouli_books) -> scripts/book_data.js.
// static/BP/scripts/book.js shows it with @minecraft/server-ui forms.
"use strict";
const fs = require("fs");
const path = require("path");

module.exports = function buildBook({ copy, readJSON, NS, RP, ASSETS, DATA, javaLang, warnings, title }) {
  const root = path.join(DATA, "patchouli_books", "encyclopedia_of_life", "en_us");
  const VANILLA_ICONS = { "minecraft:writable_book": "textures/items/book_writable" };
  const strip = (id) => String(id || "").replace(/^untamedwilds:/, "");
  const icon = (ref) => {
    if (!ref) return undefined;
    if (VANILLA_ICONS[ref]) return VANILLA_ICONS[ref];
    const rel = strip(ref); // textures/icon/bear/black.png
    if (!rel.startsWith("textures/")) return undefined;
    const src = path.join(ASSETS, rel);
    if (!fs.existsSync(src)) { warnings.push(`book icon missing: ${rel}`); return undefined; }
    const out = rel.replace(/^textures\/icon\//, `textures/ui/${NS}/book/`);
    copy(src, path.join(RP, out));
    return out.replace(/\.png$/, "");
  };
  // item ids inside the text ("Favourite Food: minecraft:beef") -> readable names
  const itemName = (id) => { const [ns, n] = id.split(":"); return (ns === "untamedwilds" && (javaLang[`item.untamedwilds.${n}`] || javaLang[`block.untamedwilds.${n}`])) || title(n); };
  const text = (s) => String(s || "")
    .replace(/\$\(br2\)/g, "\n\n").replace(/\$\(br\)/g, "\n").replace(/\$\(o\)/g, "§o").replace(/\$\([^)]*\)/g, "§r")
    .replace(/\b(minecraft|untamedwilds):([a-z0-9_]+)/g, (m) => itemName(m)).replace(/ +\n/g, "\n").trim();

  const cats = {};
  for (const f of fs.readdirSync(path.join(root, "categories"))) {
    const j = readJSON(path.join(root, "categories", f)); const id = f.replace(/\.json$/, "");
    cats[id] = { name: j.name, text: text(j.description), icon: icon(j.icon), parent: strip(j.parent) || undefined, entries: [] };
  }
  const recipeText = { "blocks/cage_trap": "Crafted at a crafting table.", "items/ownership_deed": "Recipe: 1 Paper + 1 Name Tag." };
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) { walk(p); continue; }
      const j = readJSON(p); const cat = cats[strip(j.category)];
      if (!cat) { warnings.push(`book entry without category: ${f}`); continue; }
      const pages = [];
      for (const pg of j.pages) {
        const o = typeof pg === "string" ? { type: "text", text: pg } : pg;
        if (o.type === "entity" || !(o.text || o.recipe)) continue; // the 3D preview page
        const extra = o.recipe && recipeText[strip(o.recipe)] ? "\n\n" + recipeText[strip(o.recipe)] : "";
        pages.push((o.title && o.title !== j.name ? `§l${o.title}§r\n` : "") + text(o.text) + extra);
      }
      cat.entries.push({ name: j.name, icon: icon(j.icon), text: pages.join("\n\n") });
    }
  };
  walk(path.join(root, "entries"));
  for (const c of Object.values(cats)) c.entries.sort((a, b) => a.name.localeCompare(b.name));
  // Bedrock differences worth telling the reader
  const taming = cats.info && cats.info.entries.find((e) => e.name === "Taming");
  if (taming) taming.text += "\n\n§lIn this Bedrock port§r\nUse the favourite food on a young animal that has full health. Every try uses one item and has a 1 in 3 chance. Tamed young grow faster when you feed them their favourite food.";
  return cats;
};
