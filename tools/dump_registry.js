// Dump item/block registrations (name -> supplier body in pseudo-Java) for reading.
const L = require("./lambdas.js");
const fs = require("fs");
const path = require("path");
const out = [];
for (const c of ["ModItems", "ModBlock"]) {
  const seq = L(path.join(__dirname, "out", c + ".v.txt"), c);
  const ps = fs.readFileSync(path.join(__dirname, "..", "source", "pseudo", `untamedwilds.init.${c}.java`), "utf8");
  for (const [n, lam] of seq) {
    let body = "?";
    if (lam) {
      const i = ps.indexOf(lam + "();");
      if (i >= 0) { const rest = ps.slice(ps.indexOf("\n", i) + 1); body = rest.split("\n\n")[0].replace(/^ +\d+: /gm, "").split("Item$Properties()").join("P").replace(/\.m_41491_\([^)]*\)/g, "").replace(/\n/g, " | "); }
    }
    out.push(`${c === "ModItems" ? "I" : "B"} ${n} :: ${body}`);
  }
}
fs.writeFileSync(path.join(__dirname, "out", "registry.txt"), out.join("\n"));
console.log(out.length);
