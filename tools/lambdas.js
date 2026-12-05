// Map registry names in <clinit> to their supplier lambdas (from `javap -v -p -c` output).
// Returns [[registryName, lambdaMethodName], ...] in registration order.
const fs = require("fs");
module.exports = function (file, cls) {
  const t = fs.readFileSync(file, "utf8");
  const bs = {}; const sec = t.split(/\nBootstrapMethods:/)[1] || ""; let cur = null;
  for (const l of sec.split("\n")) {
    let m = l.match(/^\s+(\d+): #\d+ REF_invokeStatic java/); if (m) { cur = +m[1]; continue; }
    m = l.match(new RegExp(`REF_invokeStatic untamedwilds/init/${cls}\\.(lambda\\$\\w+\\$\\d+)`));
    if (m && cur !== null && bs[cur] === undefined) bs[cur] = m[1];
  }
  const cl = t.split(/\n  static \{\};/)[1] || ""; const seq = []; let name = null;
  for (const l of cl.split("\n")) {
    let m = l.match(/ldc\w* .*\/\/ String (\w+)/); if (m) name = m[1];
    m = l.match(/InvokeDynamic #(\d+):get/); if (m && name) { seq.push([name, bs[+m[1]]]); name = null; }
  }
  return seq;
};
