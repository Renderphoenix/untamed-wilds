// Untamed Wilds (Citadel AdvancedEntityModel) -> Bedrock geometry + animations.
// Executes the compiled model bytecode (javap text) with a small symbolic JVM:
//   * constructor          -> concrete bones/cubes  -> geometry.uw.<model>.json
//   * setupAnim            -> Molang expressions per bone channel (path-merged branches)
//   * animate()/ModelAnimator keyframes -> sampled Bedrock keyframe animations
// usage: node convert_models.js <javapDir> <outDir>
"use strict";
const fs = require("fs");
const path = require("path");
const { parseJavap, constOf, refOf, descArgs } = require("./javap_parse.js");

const DEG = 57.29577951308232;
// ------------------------------------------------------------------ symbolic values
class Sym { constructor(s) { this.s = s; } toString() { return this.s; } }
const isNum = (v) => typeof v === "number";
const isBool = (v) => typeof v === "boolean";
function fmt(n) {
  if (!isFinite(n)) return "0";
  let r = +n.toFixed(6);
  if (Object.is(r, -0)) r = 0;
  return String(r);
}
function S(v) { // to molang string
  if (v instanceof Cond) return condStr(v);
  if (v instanceof Sym) return v.s;
  if (isNum(v)) return fmt(v);
  if (isBool(v)) return v ? "1" : "0";
  if (v === null || v === undefined) return "0";
  if (v.t === "cmp") return `(${S(v.a)} - ${S(v.b)})`;
  return "0";
}
const atom = (s) => /^[\w.()'']+$|^-?\d/.test(s) && !/[+\-*/?<>=!&|]/.test(s.replace(/^-/, "")) ? s : `(${s})`;
function num(v) { if (isBool(v)) return v ? 1 : 0; if (v instanceof Cond) { const n = norm(v); return isBool(n) ? (n ? 1 : 0) : new Sym(`(${condStr(v)} ? 1 : 0)`); } if (v && v.t === "cmp") return new Sym(S(v)); return v; }
function bin(op, a, b, f32) {
  a = num(a); b = num(b);
  if (isNum(a) && isNum(b)) {
    let r;
    switch (op) {
      case "+": r = a + b; break; case "-": r = a - b; break; case "*": r = a * b; break;
      case "/": r = b === 0 ? 0 : a / b; if (f32 === "i") r = Math.trunc(r); break;
      case "%": r = b === 0 ? 0 : a % b; break;
      case "&": r = a & b; break; case "|": r = a | b; break; case "^": r = a ^ b; break;
      case "<<": r = a << b; break; case ">>": r = a >> b; break;
    }
    return f32 === "f" ? Math.fround(r) : r;
  }
  if (op === "*") { if (a === 0 || b === 0) return 0; if (a === 1) return b; if (b === 1) return a; if (a === -1) return neg(b); if (b === -1) return neg(a); }
  if (op === "+") { if (a === 0) return b; if (b === 0) return a; }
  if (op === "-") { if (b === 0) return a; if (a === 0) return neg(b); }
  if (op === "/") { if (b === 1) return a; if (a === 0) return 0; }
  if (op === "%") return new Sym(`math.mod(${S(a)}, ${S(b)})`);
  return new Sym(`${atom(S(a))} ${op} ${atom(S(b))}`);
}
function neg(a) { a = num(a); if (isNum(a)) return -a; const s = S(a); return new Sym(s.startsWith("-") && /^-[\w.]+$/.test(s) ? s.slice(1) : `-${atom(s)}`); }
const fn = (name, ...args) => {
  if (args.every(isNum)) {
    const m = { "math.sin": (x) => Math.sin(x / DEG), "math.cos": (x) => Math.cos(x / DEG), "math.abs": Math.abs, "math.min": Math.min, "math.max": Math.max, "math.sqrt": Math.sqrt, "math.pow": Math.pow, "math.atan2": (y, x) => Math.atan2(y, x) * DEG, "math.clamp": (v, lo, hi) => Math.min(Math.max(v, lo), hi), "math.lerp": (a, b, t) => a + (b - a) * t, "math.floor": Math.floor, "math.exp": Math.exp }[name];
    if (m) return m(...args);
  }
  return new Sym(`${name}(${args.map(S).join(", ")})`);
};
const rad2arg = (x) => bin("*", x, DEG); // molang trig takes degrees
const jsin = (x) => fn("math.sin", rad2arg(num(x)));
const jcos = (x) => fn("math.cos", rad2arg(num(x)));
// ---- boolean conditions as truth tables over atoms (BigInt bitsets), printed via Shannon expansion
const NA = 17, NBITS = 1 << NA;
const ALL = (1n << BigInt(NBITS)) - 1n;
const ATOM_MASK = []; // mask of assignments where atom i is true
for (let i = 0; i < NA; i++) { let m = 0n; const blk = 1 << i; let pat = ((1n << BigInt(blk)) - 1n) << BigInt(blk); let step = BigInt(blk * 2); for (let k = 0; k < NBITS; k += blk * 2) m |= pat << BigInt(k); ATOM_MASK.push(m); }
const ATOMS = { list: [], index: new Map(), overflow: false };
function resetAtoms() { ATOMS.list = []; ATOMS.index = new Map(); ATOMS.overflow = false; }
class Cond { constructor(bits) { this.bits = bits & ALL; } }
const C_TRUE = () => new Cond(ALL);
function atomCond(str) {
  let i = ATOMS.index.get(str);
  if (i === undefined) { if (ATOMS.list.length >= NA) { ATOMS.overflow = true; console.warn("atom overflow: " + str); return new Cond(0n); } i = ATOMS.list.length; ATOMS.list.push(str); ATOMS.index.set(str, i); }
  return new Cond(ATOM_MASK[i]);
}
const toCond = (c) => (c instanceof Cond ? c : isBool(c) ? new Cond(c ? ALL : 0n) : c instanceof Sym ? atomCond(c.s) : isNum(c) ? new Cond(c ? ALL : 0n) : new Cond(c ? ALL : 0n));
function norm(c) { if (c instanceof Cond) { if (c.bits === ALL) return true; if (c.bits === 0n) return false; } return c; }
const cnot = (c) => (isBool(c) ? !c : norm(new Cond(~toCond(c).bits)));
const cand = (a, b) => (a === true ? b : b === true ? a : a === false || b === false ? false : norm(new Cond(toCond(a).bits & toCond(b).bits)));
const cor = (a, b) => (a === true || b === true ? true : a === false ? b : b === false ? a : norm(new Cond(toCond(a).bits | toCond(b).bits)));
function cofactor(bits, i, val) { const m = ATOM_MASK[i]; const sh = BigInt(1 << i); if (val) { const hi = bits & m; return hi | (hi >> sh); } const lo = bits & ~m & ALL; return lo | (lo << sh); }
const condMemo = new Map();
function condStr(c) {
  if (c === true) return "1"; if (c === false) return "0";
  if (!(c instanceof Cond)) return S(c);
  const rec = (bits, from) => {
    if (bits === ALL) return "1"; if (bits === 0n) return "0";
    const key = bits.toString(36) + ":" + from; if (condMemo.has(key)) return condMemo.get(key);
    let i = from; let c1, c0;
    for (; i < ATOMS.list.length; i++) { c1 = cofactor(bits, i, 1); c0 = cofactor(bits, i, 0); if (c1 !== c0) break; }
    if (i >= ATOMS.list.length) return "0";
    const a = atom(ATOMS.list[i]);
    let r;
    if (c0 === 0n) r = c1 === ALL ? a : `${a} && ${atom(rec(c1, i + 1))}`;
    else if (c1 === 0n) r = c0 === ALL ? `!${a}` : `!${a} && ${atom(rec(c0, i + 1))}`;
    else if (c1 === ALL) r = `${a} || ${atom(rec(c0, i + 1))}`;
    else if (c0 === ALL) r = `!${a} || ${atom(rec(c1, i + 1))}`;
    else r = `${a} ? ${atom(rec(c1, i + 1))} : ${atom(rec(c0, i + 1))}`;
    condMemo.set(key, r); return r;
  };
  return rec(c.bits, 0);
}
function cond(op, a, b) { // returns boolean or Cond
  a = num(a); b = num(b);
  if (isNum(a) && isNum(b)) return { "==": a === b, "!=": a !== b, "<": a < b, ">=": a >= b, ">": a > b, "<=": a <= b }[op];
  // canonical atom: use <, <=, == with negations
  const A = S(a), Bs = S(b);
  switch (op) {
    case "==": return atomCond(`${atom(A)} == ${atom(Bs)}`);
    case "!=": return cnot(atomCond(`${atom(A)} == ${atom(Bs)}`));
    case ">": return atomCond(`${atom(A)} > ${atom(Bs)}`);
    case "<=": return cnot(atomCond(`${atom(A)} > ${atom(Bs)}`));
    case "<": return atomCond(`${atom(A)} < ${atom(Bs)}`);
    case ">=": return cnot(atomCond(`${atom(A)} < ${atom(Bs)}`));
  }
}
function ternary(c, a, b) {
  if (c === true) return a; if (c === false) return b;
  if (a === b) return a;
  if (a instanceof Cond || b instanceof Cond || isBool(a) || isBool(b)) {
    if ((a instanceof Cond || isBool(a)) && (b instanceof Cond || isBool(b))) return cor(cand(c, a), cand(cnot(c), b));
  }
  if (!(isNum(a) || a instanceof Sym || a instanceof Cond) || !(isNum(b) || b instanceof Sym || b instanceof Cond)) return a; // non-numeric: pick first
  if (S(a) === S(b)) return a;
  return new Sym(`${atom(condStr(c))} ? ${atom(S(a))} : ${atom(S(b))}`);
}

// ------------------------------------------------------------------ model objects
class Box {
  constructor(model, texU, texV, name) {
    this.model = model; this.name = name || null; this.u = texU | 0; this.v = texV | 0;
    this.px = 0; this.py = 0; this.pz = 0; this.rx = 0; this.ry = 0; this.rz = 0;
    this.sx = 1; this.sy = 1; this.sz = 1; this.mirror = false; this.cubes = []; this.children = []; this.parent = null;
    this.show = true; this.scaleChildren = false;
  }
}

// ------------------------------------------------------------------ interpreter
class Interp {
  constructor(cls, ctx) { this.cls = cls; this.ctx = ctx; this.methods = {}; for (const m of cls.methods) (this.methods[m.name] = this.methods[m.name] || []).push(m); }

  findMethod(name, desc) {
    const list = this.methods[name]; if (!list) return null;
    if (list.length === 1) return list[0];
    const n = descArgs(desc).args.length;
    return list.find((m) => m.params.length === n && !m.header.includes("volatile")) || list[0];
  }

  // run a method with path-merging; returns return value (merged)
  run(method, args, depth = 0) {
    if (depth > 12) return 0;
    const code = method.code; const idx = new Map(code.map((c, i) => [c.pc, i]));
    const locals0 = []; let li = 0;
    if (!method.static) locals0[li++] = this.ctx.self;
    for (const a of args) { locals0[li++] = a; }
    // long/double occupy two slots in JVM; fix param slot layout by descriptor
    const slots = []; let sl = 0;
    if (!method.static) { slots[sl++] = this.ctx.self; }
    method.params.forEach((p, i) => { slots[sl] = args[i]; sl += (p === "double" || p === "long") ? 2 : 1; });
    const queue = new Map(); // pc -> state
    const push = (pc, st) => {
      const ex = queue.get(pc);
      if (!ex) { queue.set(pc, st); return; }
      // merge
      const c1 = ex.cond, c2 = st.cond; const sel = (a, b) => ternary(c1, a, b);
      const L = Math.max(ex.locals.length, st.locals.length);
      for (let i = 0; i < L; i++) ex.locals[i] = sel(ex.locals[i], st.locals[i]);
      for (let i = 0; i < Math.min(ex.stack.length, st.stack.length); i++) ex.stack[i] = sel(ex.stack[i], st.stack[i]);
      ex.cond = cor(c1, c2);
    };
    push(code[0].pc, { cond: this.ctx.baseCond || true, locals: slots, stack: [] });
    let ret = undefined, retCond = false; let steps = 0;
    while (queue.size) {
      if (++steps > 200000) { this.ctx.warn("step limit in " + method.name); break; }
      const pc = Math.min(...queue.keys()); const st = queue.get(pc); queue.delete(pc);
      let i = idx.get(pc);
      // execute straight-line until branch
      let cur = st; let jumped = false;
      while (i < code.length) {
        const ins = code[i];
        if (ins.pc !== pc && queue.has(ins.pc)) { push(ins.pc, cur); jumped = true; break; }
        const r = this.step(ins, cur, depth);
        if (r && r.ret !== undefined) {
          ret = retCond === false ? r.ret : ternary(cur.cond, r.ret, ret); retCond = cor(retCond, cur.cond); jumped = true; break;
        }
        if (r && r.branch) {
          const { c, target } = r.branch; const next = code[i + 1] ? code[i + 1].pc : null;
          if (c === true) { push(target, cur); }
          else if (c === false) { if (next !== null) push(next, cur); }
          else {
            push(target, { cond: cand(cur.cond, c), locals: cur.locals.slice(), stack: cur.stack.slice() });
            if (next !== null) push(next, { cond: cand(cur.cond, cnot(c)), locals: cur.locals.slice(), stack: cur.stack.slice() });
          }
          jumped = true; break;
        }
        if (r && r.halt) { jumped = true; break; }
        i++;
      }
      if (!jumped) break;
    }
    return ret;
  }

  step(ins, st, depth) {
    const { op } = ins; const s = st.stack; const L = st.locals; let m;
    const pop = () => s.pop(); const ctx = this.ctx;
    if (op === "nop") return;
    if ((m = op.match(/^iconst_(m1|\d)$/))) { s.push(m[1] === "m1" ? -1 : +m[1]); return; }
    if ((m = op.match(/^[fdl]const_(\d)$/))) { s.push(+m[1]); return; }
    if (op === "aconst_null") { s.push(null); return; }
    if (op === "bipush" || op === "sipush") { s.push(parseInt(ins.arg)); return; }
    if (op.startsWith("ldc")) { const c = constOf(ins); s.push(isNum(c) ? c : c.str !== undefined ? c.str : c); return; }
    if ((m = op.match(/^[aifld]load(?:_(\d))?$/))) { s.push(L[m[1] !== undefined ? +m[1] : parseInt(ins.arg)]); return; }
    if ((m = op.match(/^[aifld]store(?:_(\d))?$/))) { L[m[1] !== undefined ? +m[1] : parseInt(ins.arg)] = pop(); return; }
    if (op === "iinc") { const [v, d] = ins.arg.split(/,\s*/).map(Number); L[v] = bin("+", L[v], d); return; }
    if ((m = op.match(/^([ifld])(add|sub|mul|div|rem|and|or|xor|shl|shr|ushr)$/))) {
      const b = pop(), a = pop(); const o = { add: "+", sub: "-", mul: "*", div: "/", rem: "%", and: "&", or: "|", xor: "^", shl: "<<", shr: ">>", ushr: ">>" }[m[2]];
      s.push(bin(o, a, b, m[1] === "f" ? "f" : m[1] === "i" || m[1] === "l" ? "i" : "d")); return;
    }
    if ((m = op.match(/^[ifld]neg$/))) { s.push(neg(pop())); return; }
    if ((m = op.match(/^([ifld])2([ifldbcs])$/))) { let v = pop(); if (isNum(v)) { if ("ilbcs".includes(m[2])) v = Math.trunc(v); else if (m[2] === "f") v = Math.fround(v); } else if ("ilbcs".includes(m[2]) && v instanceof Sym) v = new Sym(`math.trunc(${v.s})`); s.push(v); return; }
    if ((m = op.match(/^[fdl]cmp[lg]?$/))) { const b = pop(), a = pop(); s.push({ t: "cmp", a, b }); return; }
    const ifs = { eq: "==", ne: "!=", lt: "<", ge: ">=", gt: ">", le: "<=" };
    if ((m = op.match(/^if(eq|ne|lt|ge|gt|le)$/))) {
      const a = pop(); let c;
      if (a instanceof Cond) c = m[1] === "eq" ? cnot(a) : m[1] === "ne" ? norm(a) : cond(ifs[m[1]], num(a), 0);
      else if (a && a.t === "cmp") c = cond(ifs[m[1]], a.a, a.b);
      else if (isBool(a)) c = m[1] === "eq" ? !a : m[1] === "ne" ? a : cond(ifs[m[1]], a ? 1 : 0, 0);
      else if (a instanceof Sym || isNum(a)) c = cond(ifs[m[1]], a, 0);
      else c = m[1] === "eq" ? !a : m[1] === "ne" ? !!a : false; // objects
      return { branch: { c, target: parseInt(ins.arg) } };
    }
    if ((m = op.match(/^if_icmp(eq|ne|lt|ge|gt|le)$/))) { const b = pop(), a = pop(); return { branch: { c: cond(ifs[m[1]], a, b), target: parseInt(ins.arg) } }; }
    if ((m = op.match(/^if_acmp(eq|ne)$/))) { const b = pop(), a = pop(); return { branch: { c: this.acmp(a, b, m[1] === "eq"), target: parseInt(ins.arg) } }; }
    if (op === "ifnull" || op === "ifnonnull") { const a = pop(); let c; if (a && a.t === "nullable") c = op === "ifnull" ? cnot(a.c) : a.c; else c = op === "ifnull" ? a == null : a != null; return { branch: { c, target: parseInt(ins.arg) } }; }
    if (op === "goto" || op === "goto_w") return { branch: { c: true, target: parseInt(ins.arg) } };
    if (op === "dup") { s.push(s[s.length - 1]); return; }
    if (op === "dup_x1") { const a = pop(), b = pop(); s.push(a, b, a); return; }
    if (op === "dup2") { s.push(s[s.length - 1]); return; } // only for long/double values here
    if (op === "pop" || op === "pop2") { pop(); return; }
    if (op === "swap") { const a = pop(), b = pop(); s.push(a, b); return; }
    if (op === "new") { s.push({ t: "new", cls: ins.comment.replace(/^class /, "") }); return; }
    if (op === "anewarray" || op === "newarray") { const n = pop(); s.push(new Array(isNum(n) ? n : 0).fill(null)); return; }
    if (op === "arraylength") { const a = pop(); s.push(Array.isArray(a) ? a.length : 0); return; }
    if ((m = op.match(/^[aifldbcs]aload$/))) { const i = pop(), a = pop(); s.push(Array.isArray(a) && isNum(i) ? a[i] : (a && a.t === "symarr") ? a.get(i) : 0); return; }
    if ((m = op.match(/^[aifldbcs]astore$/))) { const v = pop(), i = pop(), a = pop(); if (Array.isArray(a) && isNum(i)) a[i] = v; return; }
    if (op === "checkcast") return;
    if (op === "instanceof") { pop(); s.push(false); return; }
    if (op === "getfield") { const r = refOf(ins); const o = pop(); s.push(this.getField(o, r, st)); return; }
    if (op === "putfield") { const r = refOf(ins); const v = pop(), o = pop(); this.putField(o, r, v, st); return; }
    if (op === "getstatic") { const r = refOf(ins); s.push(this.getStatic(r)); return; }
    if (op === "putstatic") { pop(); return; }
    if (op.startsWith("invoke")) {
      const r = refOf(ins); if (!r) { ctx.warn("bad invoke " + ins.comment); return; }
      const { args, ret } = descArgs(r.desc);
      const av = args.map(() => pop()).reverse();
      const obj = op === "invokestatic" || op === "invokedynamic" ? null : pop();
      if (r.name === "<init>") { this.construct(obj, r, av, s); return; }
      const v = this.invoke(op, obj, r, av, st, depth);
      if (ret !== "V") s.push(v === undefined ? 0 : v);
      return;
    }
    if ((m = op.match(/^([ailfd])?return$/))) return { ret: m[1] ? pop() : null };
    if (op === "athrow") return { halt: true };
    if (op === "tableswitch" || op === "lookupswitch") { ctx.warn("switch unsupported"); pop(); return { halt: true }; }
    ctx.warn("op " + op);
  }

  acmp(a, b, eq) {
    // Animation comparisons: entity.getAnimation() == ENT.X
    const isCur = (x) => x && x.t === "curAnim"; const isAnim = (x) => x && x.t === "anim";
    if ((isCur(a) && isAnim(b)) || (isCur(b) && isAnim(a))) {
      const an = isAnim(a) ? a : b; const c = this.ctx.animCond(an.name); return eq ? c : cnot(c);
    }
    return eq ? a === b : a !== b;
  }

  construct(obj, r, av, s) {
    const owner = r.owner || "";
    if (/AdvancedModelBox$/.test(owner)) {
      const box = av.length >= 3 ? new Box(av[0], av[1], av[2]) : new Box(av[0], 0, 0, typeof av[1] === "string" ? av[1] : null);
      this.ctx.boxes.push(box);
      const i = s.lastIndexOf(obj); if (i >= 0) s[i] = box; // replace "new" placeholder (dup'd copy)
      for (let k = 0; k < s.length; k++) if (s[k] === obj) s[k] = box;
      return;
    }
    if (obj && obj.t === "new") { // other objects: Vec3 etc
      const val = /Vec3$/.test(owner) ? { t: "vec", x: av[0], y: av[1], z: av[2] } : { t: "obj", cls: owner };
      for (let k = 0; k < s.length; k++) if (s[k] === obj) s[k] = val;
      return;
    }
    // super() etc: ignore
  }

  getStatic(r) {
    if (/Animation;?$/.test(r.desc) || /Lcom\/github\/alexthe666\/citadel\/animation\/Animation;/.test(r.desc)) return { t: "anim", name: r.name, owner: r.owner };
    if (r.owner === this.cls.name.replace(/\./g, "/")) { return this.ctx.statics[r.name]; }
    if (/Direction\$Axis/.test(r.desc)) return { t: "obj" };
    return { t: "static", name: r.name };
  }

  getField(o, r, st) {
    const ctx = this.ctx;
    if (o === ctx.self) { const v = ctx.fields[r.name]; return v === undefined ? 0 : v; }
    if (o instanceof Box) return ctx.boxGet(o, r.name, st);
    if (o === ctx.entity) return ctx.entityField(r.name);
    if (o && o.t === "vec") return { f_82479_: o.x, f_82480_: o.y, f_82481_: o.z }[r.name] ?? 0;
    if (o && o.t === "nullable") return 0;
    return 0;
  }
  putField(o, r, v, st) {
    const ctx = this.ctx;
    if (o === ctx.self) { ctx.fields[r.name] = v; return; }
    if (o instanceof Box) { ctx.boxSet(o, r.name, v, st); return; }
  }

  invoke(op, obj, r, av, st, depth) {
    const ctx = this.ctx; const name = r.name; const owner = r.owner || "";
    if (op === "invokedynamic") return 0;
    // ---- java / Mth statics
    if (op === "invokestatic") {
      if (owner === "java/lang/Math") {
        switch (name) {
          case "sin": return jsin(av[0]); case "cos": return jcos(av[0]);
          case "toRadians": return bin("*", av[0], Math.PI / 180); case "toDegrees": return bin("*", av[0], DEG);
          case "abs": return fn("math.abs", num(av[0])); case "min": return fn("math.min", num(av[0]), num(av[1])); case "max": return fn("math.max", num(av[0]), num(av[1]));
          case "sqrt": return fn("math.sqrt", num(av[0])); case "pow": return fn("math.pow", num(av[0]), num(av[1]));
          case "atan2": return bin("*", fn("math.atan2", num(av[0]), num(av[1])), Math.PI / 180);
          case "signum": return isNum(av[0]) ? Math.sign(av[0]) : new Sym(`math.sign(${S(av[0])})`);
          case "floor": return fn("math.floor", num(av[0]));
        }
      }
      if (owner === "net/minecraft/util/Mth") {
        switch (name) {
          case "m_14089_": return jcos(av[0]); case "m_14031_": return jsin(av[0]);
          case "m_14036_": return fn("math.clamp", num(av[0]), num(av[1]), num(av[2])); // clamp
          case "m_14179_": case "m_14189_": case "m_14139_": return fn("math.lerp", num(av[1]), num(av[2]), num(av[0])); // lerp/rotLerp(delta,a,b)
          case "m_14136_": return bin("*", fn("math.atan2", num(av[0]), num(av[1])), Math.PI / 180);
          case "m_14154_": return fn("math.abs", num(av[0]));
          case "m_14177_": return isNum(av[0]) ? (((av[0] % 360) + 540) % 360) - 180 : new Sym(`(math.mod(${S(av[0])} + 540, 360) - 180)`); // wrapDegrees
          case "m_14116_": return fn("math.sqrt", num(av[0]));
        }
      }
      if (owner === "java/lang/Float" && name === "valueOf") return av[0];
      if (/EntityUtils$/.test(owner) && name === "hasFullHealth") return cnot(atomCond("q.health < q.max_health"));
      if (name === "create" && /ModelAnimator$/.test(owner)) return { t: "animator" };
      if (name === "of" && /ImmutableList$/.test(owner)) return av;
      ctx.warn(`static ${owner}.${name}`); return 0;
    }
    if (owner === "java/lang/Float" && name === "floatValue") return av.length ? av[0] : obj;
    if (owner === "java/lang/Double" && name === "doubleValue") return obj;
    // ---- animator
    if (obj && obj.t === "animator") return ctx.animatorCall(name, av);
    // ---- model self methods (Citadel helpers implemented natively, own helpers interpreted)
    if (obj === ctx.self) {
      const own = this.findMethod(name, r.desc);
      if (name === "animate" && ctx.mode === "setup") return; // keyframes handled separately
      if (own && name !== "setupAnim" && name !== "m_6973_") return this.run(own, av, depth + 1);
      return ctx.citadel(name, av, st);
    }
    if (obj instanceof Box) return ctx.boxCall(obj, name, av, st);
    if (obj === ctx.entity || (obj && obj.t === "entityish")) return ctx.entityCall(name, av, r);
    if (obj && obj.t === "vec") { if (name === "m_7098_") return obj.y; if (name === "m_7096_") return obj.x; if (name === "m_7094_") return obj.z; if (name === "m_82520_") return { t: "vec", x: bin("+", obj.x, av[0]), y: bin("+", obj.y, av[1]), z: bin("+", obj.z, av[2]) }; return 0; }
    if (obj && obj.t === "nullable") return 0;
    if (obj && obj.t === "pair") return name === "getA" ? obj.a : obj.b;
    if (Array.isArray(obj)) return 0;
    ctx.warn(`call ${owner}.${name}`); return 0;
  }
}

// ------------------------------------------------------------------ context: model conversion
function makeContext(modelCls, entityInfo, mobFlags) {
  const ctx = {
    boxes: [], fields: {}, statics: {}, warnings: new Set(), mode: "ctor", baseCond: true,
    self: { t: "self" }, entity: { t: "entity" },
    warn(m) { this.warnings.add(m); },
    uses: new Set(), // molang variables used
    texW: 64, texH: 32,
  };
  const V = (name) => { ctx.uses.add(name); const s = new Sym(name); return s; };
  const B = (name) => { ctx.uses.add(name); return atomCond(name); };

  // ---- channels for setup mode
  ctx.boxGet = (box, f, st) => {
    const a = box.anim;
    const map = { rotateAngleX: ["rot", 0, "rx"], rotateAngleY: ["rot", 1, "ry"], rotateAngleZ: ["rot", 2, "rz"], rotationPointX: ["pos", 0, "px"], rotationPointY: ["pos", 1, "py"], rotationPointZ: ["pos", 2, "pz"] };
    if (map[f]) { const [ch, i, d] = map[f]; return a ? bin("+", box[d], a[ch][i]) : box[d]; }
    if (f === "scaleX") return a ? a.scale[0] : box.sx; if (f === "scaleY") return a ? a.scale[1] : box.sy; if (f === "scaleZ") return a ? a.scale[2] : box.sz;
    if (f === "defaultRotationX") return box.rx; if (f === "defaultRotationY") return box.ry; if (f === "defaultRotationZ") return box.rz;
    if (f === "defaultPositionX") return box.px; if (f === "defaultPositionY") return box.py; if (f === "defaultPositionZ") return box.pz;
    if (f === "mirror") return box.mirror; if (f === "showModel") return a ? a.show : true;
    return 0;
  };
  const chanSet = (box, ch, i, absVal, def, st) => { const a = box.anim; const v = bin("-", absVal, def); a[ch][i] = ternary(st.cond, v, a[ch][i]); };
  const chanAdd = (box, ch, i, delta, st) => { const a = box.anim; if (isNum(delta) && delta === 0) return; a[ch][i] = st.cond === true ? bin("+", a[ch][i], delta) : bin("+", a[ch][i], ternary(st.cond, delta, 0)); };
  ctx.chanAdd = chanAdd;
  ctx.boxSet = (box, f, v, st) => {
    if (ctx.mode === "ctor") {
      const m = { rotateAngleX: "rx", rotateAngleY: "ry", rotateAngleZ: "rz", rotationPointX: "px", rotationPointY: "py", rotationPointZ: "pz", scaleX: "sx", scaleY: "sy", scaleZ: "sz" };
      if (m[f]) box[m[f]] = num(v); else if (f === "mirror") box.mirror = !!v; else if (f === "showModel") box.show = !!v;
      return;
    }
    if (!box.anim || ctx.mode !== "setup") return;
    const map = { rotateAngleX: ["rot", 0, "rx"], rotateAngleY: ["rot", 1, "ry"], rotateAngleZ: ["rot", 2, "rz"], rotationPointX: ["pos", 0, "px"], rotationPointY: ["pos", 1, "py"], rotationPointZ: ["pos", 2, "pz"] };
    if (map[f]) { const [ch, i, d] = map[f]; chanSet(box, ch, i, v, box[d], st); return; }
    if (f === "scaleX" || f === "scaleY" || f === "scaleZ") { const i = { scaleX: 0, scaleY: 1, scaleZ: 2 }[f]; box.anim.scale[i] = ternary(st.cond, num(v), box.anim.scale[i]); return; }
    if (f === "showModel") { box.anim.show = ternary(st.cond, isBool(v) ? (v ? 1 : 0) : v, box.anim.show); return; }
  };
  ctx.boxCall = (box, name, av, st) => {
    if (ctx.mode === "ctor") {
      switch (name) {
        case "setRotationPoint": case "setPos": box.px = av[0]; box.py = av[1]; box.pz = av[2]; return;
        case "addBox": { // (x,y,z,w,h,d,delta) and other overloads
          const [x, y, z, w, h, d] = av.map(num); let delta = 0, mirror = box.mirror;
          if (av.length >= 7) { if (isBool(av[6])) mirror = av[6]; else delta = av[6]; }
          if (av.length >= 8 && isBool(av[7])) mirror = av[7];
          box.cubes.push({ x, y, z, w, h, d, delta, mirror, u: box.u, v: box.v }); return;
        }
        case "addChild": av[0].parent = box; box.children.push(av[0]); return;
        case "setTextureOffset": box.u = av[0]; box.v = av[1]; return box;
        case "setScale": box.sx = av[0]; box.sy = av[1]; box.sz = av[2]; return;
        case "setShouldScaleChildren": box.scaleChildren = !!av[0]; return;
        case "setScaleX": box.sx = av[0]; return; case "setScaleY": box.sy = av[0]; return; case "setScaleZ": box.sz = av[0]; return;
      }
      ctx.warn("ctor box." + name); return;
    }
    if (ctx.mode === "keyframe") return;
    switch (name) {
      case "setRotationPoint": case "setPos": chanSet(box, "pos", 0, av[0], box.px, st); chanSet(box, "pos", 1, av[1], box.py, st); chanSet(box, "pos", 2, av[2], box.pz, st); return;
      case "setScale": for (let i = 0; i < 3; i++) box.anim.scale[i] = ternary(st.cond, num(av[i]), box.anim.scale[i]); return;
      case "setScaleX": box.anim.scale[0] = ternary(st.cond, num(av[0]), box.anim.scale[0]); return;
      case "setScaleY": box.anim.scale[1] = ternary(st.cond, num(av[0]), box.anim.scale[1]); return;
      case "setScaleZ": box.anim.scale[2] = ternary(st.cond, num(av[0]), box.anim.scale[2]); return;
      case "setShouldScaleChildren": box.scaleChildren = !!av[0]; return;
      case "resetToDefaultPose": return;
      case "walk": case "flap": case "swing": return citadelHelpers(box, name, av, st);
      case "bob": return citadelHelpers(box, name, av, st);
    }
    ctx.warn("box." + name);
  };
  const calcRot = (speed, degree, invert, offset, weight, f, f1) => {
    let r = bin("+", bin("*", bin("*", jcos(bin("+", bin("*", f, speed), offset)), degree), f1), bin("*", weight, f1));
    return invert ? neg(r) : r;
  };
  function citadelHelpers(box, name, av, st) {
    if (ctx.mode !== "setup") return;
    if (name === "walk" || name === "flap" || name === "swing") {
      const [speed, degree, invert, offset, weight, f, f1] = av;
      chanAdd(box, "rot", { walk: 0, swing: 1, flap: 2 }[name], calcRot(speed, degree, !!invert && invert !== 0, offset, weight, f, f1), st);
    } else if (name === "bob") {
      const [speed, degree, bounce, f, f1] = av;
      let b;
      if (bounce && bounce !== 0) b = neg(fn("math.abs", bin("*", bin("*", jsin(bin("*", f, speed)), f1), degree)));
      else b = bin("-", bin("*", bin("*", jsin(bin("*", f, speed)), f1), degree), bin("*", f1, degree));
      chanAdd(box, "pos", 1, b, st);
    }
  }
  ctx.citadel = (name, av, st) => {
    if (ctx.mode === "ctor") {
      if (name === "setRotateAngle") { const [b, x, y, z] = av; b.rx = num(x); b.ry = num(y); b.rz = num(z); return; }
      if (name === "updateDefaultPose" || name === "resetToDefaultPose") return;
      ctx.warn("ctor self." + name); return;
    }
    if (ctx.mode === "keyframe") {
      if (name === "rotate") { ctx.animatorCall("rotate", [av[1], bin("*", av[2], Math.PI / 180), bin("*", av[3], Math.PI / 180), bin("*", av[4], Math.PI / 180)]); return; }
      if (name === "rotateMinus") { const b = av[1]; ctx.animatorCall("rotate", [b, bin("-", bin("*", av[2], Math.PI / 180), b.rx), bin("-", bin("*", av[3], Math.PI / 180), b.ry), bin("-", bin("*", av[4], Math.PI / 180), b.rz)]); return; }
      return; // procedural calls ignored while extracting keyframes
    }
    switch (name) {
      case "resetToDefaultPose": case "updateDefaultPose": return;
      case "setRotateAngle": { const [b, x, y, z] = av; chanSet(b, "rot", 0, x, b.rx, st); chanSet(b, "rot", 1, y, b.ry, st); chanSet(b, "rot", 2, z, b.rz, st); return; }
      case "walk": case "flap": case "swing": case "bob": return citadelHelpers(av[0], name, av.slice(1), st);
      case "faceTarget": {
        const [yaw, pitch, div, boxes] = av; const n = Array.isArray(boxes) ? boxes.length : 1;
        const ad = bin("*", div, n);
        const ya = bin("/", bin("/", yaw, 180 / Math.PI), ad), pa = bin("/", bin("/", pitch, 180 / Math.PI), ad);
        for (const b of boxes || []) { if (!(b instanceof Box)) continue; chanAdd(b, "rot", 1, ya, st); chanAdd(b, "rot", 0, pa, st); }
        return;
      }
      case "chainSwing": case "chainWave": case "chainFlap": {
        const [boxes, speed, degree, rootOffset, swing, swingAmount] = av; if (!Array.isArray(boxes)) return;
        const offset = bin("/", bin("*", rootOffset, Math.PI), 2 * boxes.length);
        const ch = { chainSwing: 1, chainWave: 0, chainFlap: 2 }[name];
        boxes.forEach((b, i) => { if (b instanceof Box) chanAdd(b, "rot", ch, bin("*", bin("*", jcos(bin("+", bin("*", swing, speed), bin("*", offset, i))), swingAmount), degree), st); });
        return;
      }
      case "progressRotation": case "progressRotationPrev": {
        const [b, p, x, y, z, div] = av; const prev = name.endsWith("Prev");
        chanAdd(b, "rot", 0, bin("/", bin("*", p, prev ? x : bin("-", x, b.rx)), div), st);
        chanAdd(b, "rot", 1, bin("/", bin("*", p, prev ? y : bin("-", y, b.ry)), div), st);
        chanAdd(b, "rot", 2, bin("/", bin("*", p, prev ? z : bin("-", z, b.rz)), div), st);
        return;
      }
      case "progressPosition": case "progressPositionPrev": {
        const [b, p, x, y, z, div] = av; const prev = name.endsWith("Prev");
        chanAdd(b, "pos", 0, bin("/", bin("*", p, prev ? x : bin("-", x, b.px)), div), st);
        chanAdd(b, "pos", 1, bin("/", bin("*", p, prev ? y : bin("-", y, b.py)), div), st);
        chanAdd(b, "pos", 2, bin("/", bin("*", p, prev ? z : bin("-", z, b.pz)), div), st);
        return;
      }
      case "moveBox": { const [speed, degree, bounce, f, f1] = av; return bounce ? neg(fn("math.abs", bin("*", bin("*", jsin(bin("*", f, speed)), f1), degree))) : bin("-", bin("*", bin("*", jsin(bin("*", f, speed)), f1), degree), bin("*", f1, degree)); }
      case "rotate": case "rotateMinus": return; // animator helpers outside keyframe mode
    }
    ctx.warn("self." + name); return 0;
  };

  // ---- entity mapping (Java -> Molang)
  const flagCond = (flag) => {
    const vs = (mobFlags && mobFlags[flag]) || [];
    if (!vs.length) return false;
    return vs.map((v) => atomCond(`q.variant == ${v}`)).reduce((a, b) => cor(a, b));
  };
  ctx.entityCall = (name, av, r) => {
    switch (name) {
      case "m_20069_": return B("q.is_in_water");
      case "m_5803_": return B("v.sleeping");
      case "m_20096_": return B("q.is_on_ground");
      case "m_146909_": return V("q.body_x_rotation");
      case "m_146908_": return V("q.body_y_rotation");
      case "canMove": return cand(cand(cnot(B("v.sitting")), cnot(B("v.sleeping"))), cnot(B("q.has_rider")));
      case "getCurrentSpeed": return V("v.speed");
      case "isAngry": return B("v.angry");
      case "shouldRenderEyes": return cand(cnot(B("v.sleeping")), B("v.eyes_open"));
      case "getMovementOffsets": { const i = num(av[0]); ctx.uses.add("v.yaw_rate"); return { t: "symarr", get: (k) => (k === 0 ? new Sym(`(q.body_y_rotation - v.yaw_rate * ${S(i)})`) : V("q.position.y")) }; }
      case "m_21525_": return false; // isNoAi
      case "m_6162_": return B("q.is_baby");
      case "m_5448_": return { t: "nullable", c: B("q.has_target") };
      case "m_21233_": return V("q.max_health"); case "m_21223_": return V("q.health");
      case "isSitting": return B("v.sitting"); case "isPlayingDead": return B("v.playing_dead");
      case "isClimbing": return B("v.climbing"); case "isResting": return B("v.resting");
      case "isFeeding": return B("v.feeding"); case "isEating": return B("v.eating");
      case "isBurrowing": return B("v.burrowing"); case "getJoeys": return V("v.joeys");
      case "hasAttachedMale": return B("v.attached_male");
      case "isRattler": return flagCond("isRattler");
      case "hasShortSnout": return flagCond("hasShortSnout"); case "hasHump": return flagCond("hasHump");
      case "hasShortFins": return flagCond("hasShortFins"); case "hasLongFins": return flagCond("hasLongFins");
      case "hasFluffyTail": return flagCond("hasFluffyTail"); case "isPanda": return flagCond("isPanda");
      case "getAnimation": return { t: "curAnim" };
      case "getAnimationTick": return V("v.anim_tick");
      case "m_20184_": return { t: "vec", x: V("v.dx"), y: V("v.dy"), z: V("v.dz") };
      case "isMale": return B("v.male");
      case "getParent": return { t: "entityish" };
      case "m_20318_": return { t: "vec", x: 0, y: 0, z: 0 };
      case "m_6095_": return { t: "obj" };
    }
    ctx.warn("entity." + name); return 0;
  };
  ctx.entityField = (name) => {
    const prog = { sitProgress: "v.sit_progress", sleepProgress: "v.sleep_progress", swimProgress: "v.swim_progress", aggroProgress: "v.aggro_progress", angryProgress: "v.aggro_progress", gulpProgress: "v.gulp_progress", extendNeckProgress: "v.neck_progress", closeProgress: "v.close_progress", climbProgress: "v.climb_progress", baskProgress: "v.bask_progress" };
    if (prog[name]) return V(prog[name]);
    if (name === "ticksToSit") return entityInfo.ticksToSit || 40;
    if (name === "f_19797_") return new Sym("(q.life_time * 20)"); // tickCount
    if (name === "offset") return V("v.offset");
    if (name === "whisker_offset" || name === "head_movement") return { t: "pair", a: V("v." + name + "_a"), b: V("v." + name + "_b") };
    if (name === "buffer") return { t: "symarr", get: (k) => V(`v.buffer_${S(k)}`) };
    if (name === "anacondaParts") return [];
    if (name === "invertClimbing") return false;
    ctx.warn("entity field " + name); return 0;
  };
  ctx.animCond = (animName) => { const id = (entityInfo.animIds || {})[animName]; ctx.uses.add("v.anim"); return atomCond(`v.anim == ${id === undefined ? -1 : id}`); };

  // ---- animator (keyframe mode)
  ctx.animatorCall = (name, av) => {
    const K = ctx.kf; if (ctx.mode !== "keyframe" || !K) return name === "setAnimation" ? false : undefined;
    switch (name) {
      case "update": K.tempTick = K.prevTempTick = 0; K.correct = false; K.cur = new Map(); return;
      case "setAnimation": K.tempTick = K.prevTempTick = 0; K.correct = av[0] && av[0].name === K.target; if (K.correct) K.found = true; K.cur = new Map(); return K.correct;
      case "startKeyframe": if (!K.correct) return; K.prevTempTick = K.tempTick; K.tempTick += num(av[0]); return;
      case "setStaticKeyframe": ctx.animatorCall("startKeyframe", av); if (K.correct) K.frames.push({ start: K.prevTempTick, end: K.tempTick, stationary: true, tf: null }); return;
      case "resetKeyframe": ctx.animatorCall("startKeyframe", av); ctx.animatorCall("endKeyframe", []); return;
      case "rotate": case "move": { if (!K.correct) return; const [b, x, y, z] = av; if (!(b instanceof Box)) return; const t = K.cur.get(b) || { r: [0, 0, 0], o: [0, 0, 0] }; const arr = name === "rotate" ? t.r : t.o; arr[0] += num(x) || 0; arr[1] += num(y) || 0; arr[2] += num(z) || 0; K.cur.set(b, t); return; }
      case "endKeyframe": if (!K.correct) return; K.frames.push({ start: K.prevTempTick, end: K.tempTick, stationary: false, tf: K.cur }); K.cur = new Map(); return;
    }
    return 0;
  };
  return ctx;
}

// evaluate Citadel keyframes at a tick (exact ModelAnimator semantics, partialTick = 0)
function sampleKeyframes(frames, tick) {
  const out = new Map(); let prev = new Map();
  const add = (b, t, w) => { const o = out.get(b) || { r: [0, 0, 0], o: [0, 0, 0] }; for (let i = 0; i < 3; i++) { o.r[i] += w * t.r[i]; o.o[i] += w * t.o[i]; } out.set(b, o); };
  for (const f of frames) {
    if (tick >= f.start && tick < f.end) {
      if (f.stationary) { for (const [b, t] of prev) add(b, t, 1); }
      else { const tt = (tick - f.start) / (f.end - f.start); const inc = Math.sin(tt * Math.PI / 2), dec = 1 - inc; for (const [b, t] of prev) add(b, t, dec); for (const [b, t] of f.tf) add(b, t, inc); }
    }
    if (!f.stationary) prev = f.tf;
  }
  return out;
}

// ------------------------------------------------------------------ main conversion
function convertModel(modelFile, javapDir, opts) {
  const cls = parseJavap(fs.readFileSync(modelFile, "utf8"));
  const interp = new Interp(cls, null);
  const setup = cls.methods.find((m) => m.name === "setupAnim" && !m.header.includes("volatile") && m.params[0] && m.params[0].startsWith("untamedwilds")) || cls.methods.find((m) => m.name === "setupAnim");
  const entityClass = setup ? setup.params[0] : null;
  const entityInfo = opts.entityInfo(entityClass);
  resetAtoms(); condMemo.clear();
  const ctx = makeContext(cls, entityInfo, opts.flags);
  interp.ctx = ctx;
  // static init of model class (rare)
  // constructor
  const ctor = cls.methods.find((m) => m.name === "<init>");
  ctx.mode = "ctor";
  interp.run(ctor, []);
  ctx.texW = ctx.fields.texWidth || 32; ctx.texH = ctx.fields.texHeight || 32;
  // name boxes from fields
  for (const [k, v] of Object.entries(ctx.fields)) if (v instanceof Box && !v.name) v.name = k;
  ctx.boxes.forEach((b, i) => { if (!b.name) b.name = "part" + i; });
  // ---- geometry
  const bones = []; const order = [];
  const visit = (b) => { order.push(b); b.children.forEach(visit); };
  ctx.boxes.filter((b) => !b.parent).forEach(visit);
  const abs = new Map();
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const b of order) {
    const p = b.parent ? abs.get(b.parent) : [0, 0, 0];
    const a = [p[0] + b.px, p[1] + b.py, p[2] + b.pz]; abs.set(b, a);
    const bone = { name: b.name };
    if (b.parent) bone.parent = b.parent.name;
    bone.pivot = [r6(a[0]), r6(24 - a[1]), r6(a[2])];
    if (b.rx || b.ry || b.rz) bone.rotation = [r6(b.rx * DEG), r6(b.ry * DEG), r6(b.rz * DEG)];
    if (b.cubes.length) bone.cubes = b.cubes.map((c) => {
      const cube = { origin: [r6(a[0] + c.x), r6(24 - (a[1] + c.y + c.h)), r6(a[2] + c.z)], size: [r6(c.w), r6(c.h), r6(c.d)], uv: [c.u, c.v] };
      if (c.delta) cube.inflate = r6(c.delta);
      if (c.mirror) cube.mirror = true;
      minX = Math.min(minX, cube.origin[0], cube.origin[2]); maxX = Math.max(maxX, cube.origin[0] + c.w, cube.origin[2] + c.d);
      minY = Math.min(minY, cube.origin[1]); maxY = Math.max(maxY, cube.origin[1] + c.h);
      return cube;
    });
    bones.push(bone);
  }
  const short = path.basename(modelFile, ".txt").replace(/^.*\./, "");
  const geoId = `geometry.uw.${snake(short)}`;
  const vbW = Math.ceil(Math.max(Math.abs(minX), Math.abs(maxX)) * 2 / 16) + 1, vbH = Math.ceil(Math.max(maxY, 16) / 16) + 1;
  const geometry = { format_version: "1.12.0", "minecraft:geometry": [{ description: { identifier: geoId, texture_width: ctx.texW, texture_height: ctx.texH, visible_bounds_width: vbW, visible_bounds_height: vbH, visible_bounds_offset: [0, vbH / 2, 0] }, bones }] };

  // ---- setup animation (procedural)
  const animations = {}; const animName = `animation.uw.${snake(short)}`;
  let setupBones = {};
  if (setup) {
    ctx.mode = "setup";
    for (const b of ctx.boxes) b.anim = { rot: [0, 0, 0], pos: [0, 0, 0], scale: [b.sx, b.sy, b.sz], show: 1 };
    const ent = ctx.entity;
    const args = [ent, new Sym("v.limb_swing"), new Sym("q.modified_move_speed"), new Sym("(q.life_time * 20)"), new Sym("q.target_y_rotation"), new Sym("q.target_x_rotation")];
    interp.run(setup, args);
    // scale compensation: Citadel does not scale children unless scaleChildren
    const own = new Map(order.map((b) => [b, b.anim.scale.slice()]));
    for (const b of order) {
      const p = b.parent; if (!p || p.scaleChildren) continue;
      const ps = own.get(p); if (ps.every((v) => isNum(v) && v === 1)) continue;
      for (let i = 0; i < 3; i++) b.anim.scale[i] = bin("/", own.get(b)[i], fn("math.max", ps[i], 0.0001));
    }
    for (const b of order) {
      const a = b.anim; const e = {};
      const rot = a.rot.map((v) => bin("*", v, DEG)); const pos = [neg(a.pos[0]), neg(a.pos[1]), a.pos[2]];
      // Bedrock geometry scale for the bone default (ctor setScale) also goes here
      if (rot.some((v) => !(isNum(v) && Math.abs(v) < 1e-9))) e.rotation = rot.map(out);
      if (pos.some((v) => !(isNum(v) && Math.abs(v) < 1e-9))) e.position = pos.map(out);
      if (a.scale.some((v) => !(isNum(v) && v === 1))) e.scale = a.scale.map(out);
      if (Object.keys(e).length) setupBones[b.name] = e;
    }
    animations[`${animName}.setup`] = { loop: true, bones: setupBones };
  }
  // visibility (showModel) expressions
  const visibility = {};
  for (const b of ctx.boxes) if (b.anim && !(isNum(b.anim.show) && b.anim.show === 1)) visibility[b.name] = S(b.anim.show);
  for (const b of ctx.boxes) if (!b.show) visibility[b.name] = "0";

  // ---- keyframe animations
  const kfMethod = cls.methods.find((m) => m.code.some((c) => /ModelAnimator\.setAnimation/.test(c.comment)));
  const keyframeAnims = {};
  if (kfMethod) {
    const names = [...new Set(kfMethod.code.filter((c) => c.op === "getstatic" && /citadel\/animation\/Animation;/.test(c.comment)).map((c) => refOf(c).name))];
    for (const an of names) {
      ctx.mode = "keyframe"; ctx.kf = { target: an, frames: [], tempTick: 0, prevTempTick: 0, correct: false, cur: new Map(), found: false };
      for (const b of ctx.boxes) b.anim = null;
      const args = kfMethod === setup ? [ctx.entity, 0, 0, 0, 0, 0] : [ctx.entity];
      interp.run(kfMethod, args);
      const frames = ctx.kf.frames; if (!frames.length) continue;
      const total = Math.max(...frames.map((f) => f.end));
      const dur = (entityInfo.animDurations || {})[an] || total;
      const bonesKF = {};
      const touched = new Set(); frames.forEach((f) => f.tf && f.tf.forEach((_, b) => touched.add(b)));
      for (let t = 0; t <= Math.max(total, 1); t++) {
        const smp = sampleKeyframes(frames, t);
        const time = r6(t / 20);
        for (const b of touched) {
          const v = smp.get(b) || { r: [0, 0, 0], o: [0, 0, 0] };
          const bb = (bonesKF[b.name] = bonesKF[b.name] || { rotation: {}, position: {} });
          bb.rotation[String(time)] = v.r.map((x) => r4(x * DEG));
          bb.position[String(time)] = [r4(-v.o[0]), r4(-v.o[1]), r4(v.o[2])];
        }
      }
      // compress: drop constant-zero channels, dedupe equal consecutive keys
      for (const [bn, ch] of Object.entries(bonesKF)) for (const k of ["rotation", "position"]) {
        const keys = Object.keys(ch[k]); if (keys.every((t) => ch[k][t].every((x) => x === 0))) { delete ch[k]; continue; }
        const outK = {}; let prevS = null;
        keys.forEach((t, i) => { const s = JSON.stringify(ch[k][t]); const nextS = keys[i + 1] ? JSON.stringify(ch[k][keys[i + 1]]) : null; if (s !== prevS || s !== nextS) outK[t] = ch[k][t]; prevS = s; });
        ch[k] = outK; if (!Object.keys(ch[k]).length) delete ch[k];
      }
      for (const bn of Object.keys(bonesKF)) if (!Object.keys(bonesKF[bn]).length) delete bonesKF[bn];
      keyframeAnims[an] = { length: r6(dur / 20), ticks: dur };
      animations[`${animName}.${an.toLowerCase()}`] = { animation_length: r6(dur / 20), bones: bonesKF };
    }
  }
  return { short, geoId, geometry, animations: { format_version: "1.8.0", animations }, animPrefix: animName, uses: [...ctx.uses].sort(), warnings: [...ctx.warnings, ...(ATOMS.overflow ? ["atom overflow"] : [])], atoms: ATOMS.list.slice(), entityClass, keyframeAnims, visibility, texW: ctx.texW, texH: ctx.texH };
}

function out(v) { v = num(v); if (isNum(v)) return r4(v); return S(v); }
function r6(n) { return +(+n).toFixed(5) || 0; }
function r4(n) { return +(+n).toFixed(4) || 0; }
function snake(s) { return s.replace(/^Model/, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase(); }

module.exports = { convertModel, snake };

if (require.main === module) {
  const [javapDir, outDir] = process.argv.slice(2);
  const file = process.argv[4];
  const r = convertModel(file || path.join(javapDir, "untamedwilds.client.model.ModelAardvark.txt"), javapDir, { entityInfo: () => ({}), flags: {} });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, r.short + ".geo.json"), JSON.stringify(r.geometry, null, 1));
  fs.writeFileSync(path.join(outDir, r.short + ".animation.json"), JSON.stringify(r.animations, null, 1));
  console.log(r.geoId, "uses:", r.uses.join(" "), "\nwarnings:", r.warnings.join("; "), "\nkeyframes:", JSON.stringify(r.keyframeAnims), "\nvis:", JSON.stringify(r.visibility));
}
