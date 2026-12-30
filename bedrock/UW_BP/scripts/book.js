// Encyclopedia of Life: the mod's guide book as menus (Java uses Patchouli). Texts come from book_data.js.
import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { BOOK } from "./book_data.js";
import { P, safe } from "./util.js";

const TOP = Object.keys(BOOK).filter((id) => !BOOK[id].parent).sort((a, b) => (a === "info" ? -1 : b === "info" ? 1 : BOOK[a].name.localeCompare(BOOK[b].name)));
const children = (id) => Object.keys(BOOK).filter((c) => BOOK[c].parent === id).sort((a, b) => BOOK[a].name.localeCompare(BOOK[b].name));

async function menu(player, title, body, items) { // items: [label, icon, action]
  const f = new ActionFormData().title(title).body(body || "");
  for (const [label, icon] of items) if (icon) f.button(label, icon); else f.button(label);
  const r = await f.show(player);
  if (!r.canceled && items[r.selection]) await items[r.selection][2]();
}
const home = (player) => menu(player, "Encyclopedia of Life", "This interactive encyclopedia contains information about all recorded wildlife inhabiting the world.", TOP.map((id) => [BOOK[id].name, BOOK[id].icon, () => category(player, id)]));
function category(player, id) {
  const c = BOOK[id];
  const items = [...children(id).map((k) => [BOOK[k].name, BOOK[k].icon, () => category(player, k)]), ...c.entries.map((e) => [e.name, e.icon, () => entry(player, id, e)])];
  items.push(["Back", undefined, () => (c.parent ? category(player, c.parent) : home(player))]);
  return menu(player, c.name, c.text, items);
}
const entry = (player, cat, e) => menu(player, e.name, e.text, [["Back", undefined, () => category(player, cat)]]);

world.beforeEvents.itemUse.subscribe(({ source, itemStack }) => {
  if (itemStack?.typeId !== P("encyclopedia")) return;
  system.run(() => { const r = safe(() => home(source), "encyclopedia"); if (r) r.catch((e) => console.warn(`[UW] encyclopedia: ${e}`)); });
});
