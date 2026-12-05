// Parse `javap -c -p -constants` output into classes/methods/instructions,
// and render a quick pseudo-Java listing (expression-level, gotos kept) for reading.
"use strict";
const fs = require("fs");

function parseJavap(text) {
  const lines = text.split(/\r?\n/);
  const cls = { name: "", superName: "", fields: [], methods: [] };
  let cur = null;
  for (const raw of lines) {
    let m;
    if ((m = raw.match(/^(?:public |final |abstract |\w+ )*(?:class|interface|enum) ([\w.$]+)(?: extends ([\w.$]+))?/))) {
      cls.name = m[1]; cls.superName = (m[2] || "").replace(/<.*/, "");
      continue;
    }
    if ((m = raw.match(/^  ([^ (].*?)\s*\((.*)\);$/)) || (m = raw.match(/^  (static) \{\};$/))) {
      // method header
      let header = m[1];
      let name, params = [];
      if (header === "static") { name = "<clinit>"; }
      else {
        const parts = header.split(" ");
        name = parts[parts.length - 1];
        if (name === cls.name) name = "<init>";
        params = m[2] ? m[2].split(/,\s*/) : [];
        name = name.replace(/.*\./, "");
        if (cls.name.endsWith("." + name) || cls.name === name) name = "<init>";
      }
      cur = { name, params, header: raw.trim(), static: /\bstatic\b/.test(header), code: [] };
      cls.methods.push(cur);
      continue;
    }
    if ((m = raw.match(/^  ((?:public|private|protected|static|final|volatile|transient)\s+)*([\w.$<>\[\], ?]+) (\w+);$/))) {
      cls.fields.push({ type: m[2], name: m[3], static: /static/.test(raw) });
      cur = null;
      continue;
    }
    if (cur && (m = raw.match(/^\s+(\d+): (\w+)\s*(.*?)\s*$/))) {
      const pc = +m[1], op = m[2];
      let rest = m[3], comment = "";
      const ci = rest.indexOf("//");
      if (ci >= 0) { comment = rest.slice(ci + 2).trim(); rest = rest.slice(0, ci).trim(); }
      cur.code.push({ pc, op, arg: rest, comment });
    }
  }
  return cls;
}

// constant from comment: "float 1.5f", "double 0.1d", "int 1000", "long 5l", "String foo"
function constOf(ins) {
  const c = ins.comment;
  let m;
  if ((m = c.match(/^float (.*)f$/))) return parseFloat(m[1]);
  if ((m = c.match(/^double (.*)d$/))) return parseFloat(m[1]);
  if ((m = c.match(/^int (-?\d+)$/))) return parseInt(m[1]);
  if ((m = c.match(/^long (-?\d+)l$/))) return parseInt(m[1]);
  if ((m = c.match(/^String (.*)$/))) return { str: m[1] };
  if ((m = c.match(/^class (.*)$/))) return { cls: m[1] };
  return { unknown: c };
}

// Parse "Method owner.name:(desc)ret" / "Field owner.name:type" comments
function refOf(ins) {
  const m = ins.comment.match(/^(?:Method|Field|InterfaceMethod|class) (?:(.*)\.)?("?<?[\w$<>]+"?>?):(.*)$/);
  if (!m) return null;
  const owner = m[1] || null;
  const name = m[2].replace(/"/g, "");
  const desc = m[3];
  return { owner, name, desc };
}

function descArgs(desc) {
  const m = desc.match(/^\((.*)\)(.*)$/);
  if (!m) return { args: [], ret: desc };
  const s = m[1]; const args = []; let i = 0;
  while (i < s.length) {
    let a = "";
    while (s[i] === "[") a += s[i++];
    if (s[i] === "L") { const j = s.indexOf(";", i); a += s.slice(i, j + 1); i = j + 1; }
    else a += s[i++];
    args.push(a);
  }
  return { args, ret: m[2] };
}

// ---- pseudo-Java listing -------------------------------------------------
function short(s) { return String(s).replace(/(?:[a-z0-9_]+\/)+/g, "").replace(/(?:[a-z0-9_]+\.)+(?=[A-Z])/g, ""); }

function pseudo(method) {
  const out = [];
  const st = [];
  const binops = { add: "+", sub: "-", mul: "*", div: "/", rem: "%", and: "&", or: "|", xor: "^", shl: "<<", shr: ">>", ushr: ">>>" };
  const cmpops = { eq: "==", ne: "!=", lt: "<", ge: ">=", gt: ">", le: "<=" };
  const pop = () => (st.length ? st.pop() : "?");
  const loc = (n) => (n === 0 && !method.static ? "this" : "v" + n);
  let lastCmp = null;
  for (const ins of method.code) {
    const { op, pc } = ins;
    let m;
    const emit = (s) => out.push(`${String(pc).padStart(5)}: ${s}`);
    if (/^[aifld]const_/.test(op)) { st.push(op.split("_")[1].replace("m1", "-1")); continue; }
    if (op === "bipush" || op === "sipush") { st.push(ins.arg); continue; }
    if (op.startsWith("ldc")) { const c = constOf(ins); st.push(typeof c === "number" ? String(c) : c.str !== undefined ? JSON.stringify(c.str) : c.cls ? c.cls + ".class" : "?"); continue; }
    if ((m = op.match(/^[aifld]load(?:_(\d))?$/))) { st.push(loc(m[1] !== undefined ? +m[1] : +ins.arg)); continue; }
    if ((m = op.match(/^[aifld]store(?:_(\d))?$/))) { emit(`${loc(m[1] !== undefined ? +m[1] : +ins.arg)} = ${pop()};`); continue; }
    if (op === "iinc") { const [v, d] = ins.arg.split(/,\s*/); emit(`${loc(+v)} += ${d};`); continue; }
    if ((m = op.match(/^[ifld](add|sub|mul|div|rem|and|or|xor|shl|shr|ushr)$/))) { const b = pop(), a = pop(); st.push(`(${a} ${binops[m[1]]} ${b})`); continue; }
    if ((m = op.match(/^[ifld]neg$/))) { st.push(`-${pop()}`); continue; }
    if ((m = op.match(/^([ifld])2([ifldbcs])$/))) { st.push(`(${{ i: "int", f: "float", l: "long", d: "double", b: "byte", c: "char", s: "short" }[m[2]]})${pop()}`); continue; }
    if ((m = op.match(/^[fdl]cmp[lg]?$/))) { const b = pop(), a = pop(); st.push(`cmp(${a}, ${b})`); continue; }
    if ((m = op.match(/^if(eq|ne|lt|ge|gt|le)$/))) {
      const a = pop(); let cond;
      const cm = a.match(/^cmp\((.*), (.*)\)$/);
      if (cm) cond = `${cm[1]} ${cmpops[m[1]]} ${cm[2]}`; else cond = m[1] === "eq" ? `!${a}` : m[1] === "ne" ? a : `${a} ${cmpops[m[1]]} 0`;
      emit(`if (${cond}) goto ${ins.arg};`); continue;
    }
    if ((m = op.match(/^if_[ia]cmp(eq|ne|lt|ge|gt|le)$/))) { const b = pop(), a = pop(); emit(`if (${a} ${cmpops[m[1]]} ${b}) goto ${ins.arg};`); continue; }
    if (op === "ifnull" || op === "ifnonnull") { emit(`if (${pop()} ${op === "ifnull" ? "==" : "!="} null) goto ${ins.arg};`); continue; }
    if (op === "goto" || op === "goto_w") { emit(`goto ${ins.arg};`); continue; }
    if (op === "dup") { const a = pop(); st.push(a, a); continue; }
    if (op === "dup_x1") { const a = pop(), b = pop(); st.push(a, b, a); continue; }
    if (op === "dup2") { const a = pop(); st.push(a, a); continue; }
    if (op === "pop" || op === "pop2") { const a = pop(); if (/\(/.test(a)) emit(a + ";"); continue; }
    if (op === "swap") { const a = pop(), b = pop(); st.push(a, b); continue; }
    if (op === "aconst_null") { st.push("null"); continue; }
    if (op === "new") { st.push(`new ${short(ins.comment.replace(/^class /, ""))}`); continue; }
    if (op === "anewarray" || op === "newarray") { st.push(`new ${short(ins.comment.replace(/^class /, "") || ins.arg)}[${pop()}]`); continue; }
    if (op === "arraylength") { st.push(`${pop()}.length`); continue; }
    if ((m = op.match(/^[aifldbcs]aload$/))) { const i = pop(), a = pop(); st.push(`${a}[${i}]`); continue; }
    if ((m = op.match(/^[aifldbcs]astore$/))) { const v = pop(), i = pop(), a = pop(); emit(`${a}[${i}] = ${v};`); continue; }
    if (op === "getfield") { const r = refOf(ins); st.push(`${pop()}.${r ? r.name : "?"}`); continue; }
    if (op === "getstatic") { const r = refOf(ins); st.push(`${r && r.owner ? short(r.owner) : ""}.${r ? r.name : "?"}`); continue; }
    if (op === "putfield") { const r = refOf(ins); const v = pop(), o = pop(); emit(`${o}.${r ? r.name : "?"} = ${v};`); continue; }
    if (op === "putstatic") { const r = refOf(ins); emit(`${r && r.owner ? short(r.owner) : ""}.${r ? r.name : "?"} = ${pop()};`); continue; }
    if (op.startsWith("invoke")) {
      const r = refOf(ins);
      if (!r) { emit(`/* ${op} ${ins.comment} */`); continue; }
      const { args, ret } = descArgs(r.desc);
      const av = args.map(pop).reverse();
      let call;
      if (op === "invokestatic") call = `${r.owner ? short(r.owner) : ""}.${r.name}(${av.join(", ")})`;
      else if (op === "invokedynamic") call = `lambda:${r.name}(${av.join(", ")})`;
      else { const o = pop(); call = r.name === "<init>" ? `${o}(${av.join(", ")})` : `${o}.${r.name}(${av.join(", ")})`; if (r.name === "<init>") { // constructor: replace "new X" on stack
          if (st.length && st[st.length - 1] === o) { st.pop(); st.push(call); continue; } emit(call + ";"); continue; } }
      if (ret === "V") emit(call + ";"); else st.push(call);
      continue;
    }
    if ((m = op.match(/^([ailfd])?return$/))) { emit(m[1] ? `return ${pop()};` : "return;"); continue; }
    if (op === "checkcast") { st.push(`((${short(ins.comment.replace(/^class /, ""))})${pop()})`); continue; }
    if (op === "instanceof") { st.push(`(${pop()} instanceof ${short(ins.comment.replace(/^class /, ""))})`); continue; }
    if (op === "athrow") { emit(`throw ${pop()};`); continue; }
    if (op === "tableswitch" || op === "lookupswitch") { emit(`switch (${pop()}) {...}`); continue; }
    if (op === "monitorenter" || op === "monitorexit") { pop(); continue; }
    emit(`/* ${op} ${ins.arg} ${ins.comment} */`);
  }
  return out.join("\n");
}

module.exports = { parseJavap, constOf, refOf, descArgs, pseudo, short };

if (require.main === module) {
  // usage: node javap_parse.js <file.txt> [methodNameFilter]
  const cls = parseJavap(fs.readFileSync(process.argv[2], "utf8"));
  const filt = process.argv[3];
  console.log(`class ${cls.name} extends ${cls.superName}`);
  for (const f of cls.fields) console.log(`  field ${f.static ? "static " : ""}${short(f.type)} ${f.name}`);
  for (const m of cls.methods) {
    if (filt && !new RegExp(filt).test(m.name)) continue;
    console.log(`\n== ${m.header}`);
    console.log(pseudo(m));
  }
}
