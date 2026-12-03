// Tiny Spreadsheet Evaluator
// Implements a subset of Excel formula functions.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Tokenizer for formula expressions
const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;

const at = (s: string): [number, number] => [s.charCodeAt(0) - 64, +s.slice(1)];
const fl = Math.floor;

function parse(src: string): any {
  const ts: any[] = [];
  let m, i = 0;
  TOK.lastIndex = 0;
  while (TOK.lastIndex < src.length && (m = TOK.exec(src))) ts.push([...m]);
  
  const op = (v: string) => ts[i]?.[5] === v;
  const bin = (next: () => any, ops: string[]) => () => {
    let a = next();
    while (ts[i] && ops.includes(ts[i][5])) a = ['b', ts[i++][5], a, next()];
    return a;
  };

  const prim = (): any => {
    const t = ts[i++];
    if (!t) return null;
    if (t[1]) return ['l', +t[1]];
    if (t[2]) return ['l', t[2].slice(1, -1).replaceAll('""', '"')];
    if (t[3]) {
      const [p, q = p] = t[3].replaceAll('$', '').split(':').map(at);
      return ['g', { c1: Math.min(p[0], q[0]), r1: Math.min(p[1], q[1]), c2: Math.max(p[0], q[0]), r2: Math.max(p[1], q[1]) }, p === q];
    }
    if (t[4]) {
      const w = t[4].toUpperCase(), args = [];
      if (!op('(')) return ['l', w === 'TRUE' ? true : w === 'FALSE' ? false : null];
      for (i++; !op(')'); op(',') && i++) args.push(cmp());
      i++;
      return ['f', w, args];
    }
    const e = cmp();
    i++;
    return e;
  };

  const un = (): any => (op('-') || op('+') ? ['n', ts[i++][5], un()] : prim());
  const pct = (): any => {
    let a = un();
    for (; op('%'); i++) a = ['p', a];
    return a;
  };

  const cmp: any = bin(bin(bin(bin(bin(pct, ['^']), ['*', '/']), ['+', '-']), ['&']), ['=', '<>', '<', '>', '<=', '>=']);
  return cmp();
}

// Date helpers for serial dates
const days = (y: number, m: number, d: number) => {
  y -= m <= 2 ? 1 : 0;
  const e = fl(y / 400), yo = y - e * 400;
  return e * 146097 + yo * 365 + fl(yo / 4) - fl(yo / 100) + fl((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1 - 719468;
};

const civil = (z: number) => {
  z += 719468;
  const e = fl(z / 146097), de = z - e * 146097, yo = fl((de - fl(de / 1460) + fl(de / 36524) - fl(de / 146096)) / 365);
  const dy = de - (365 * yo + fl(yo / 4) - fl(yo / 100)), mp = fl((5 * dy + 2) / 153), m = mp + (mp < 10 ? 3 : -9);
  return [yo + e * 400 + (m <= 2 ? 1 : 0), m, dy - fl((153 * mp + 2) / 5) + 1];
};

const EPOCH = days(1899, 12, 30);

function workbook(text: string) {
  const cells = new Map(), order: string[] = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [ref, s] = line.split('\t'), [c, r] = at(ref), x: any = {};
    if (s[0] === '=') {
        x.ast = parse(s.slice(1));
        order.push(ref);
    } else {
        x.v = s[0] === "'" ? s.slice(1) : s === 'TRUE' ? true : s === 'FALSE' ? false : /^-?\d+(\.\d+)?$/.test(s) ? +s : s;
    }
    cells.set(r * 32 + c, x);
  }

  const get = (c: number, r: number) => {
    const x = cells.get(r * 32 + c);
    if (!x) return null;
    if (x.busy) return 0;
    if (!('v' in x)) {
        x.busy = 1;
        x.v = ev(x.ast) ?? null;
        x.busy = 0;
    }
    return x.v;
  };

  const N = (v: any) => (typeof v === 'number' ? v : 0), S = (v: any) => (v == null ? '' : String(v));
  const Z = (n: any) => Math.trunc(N(ev(n)));
  const rect = (n: any) => (n[0] === 'g' ? n[1] : null);
  
  const all = (q: any) => {
    const out = [];
    for (let r = q.r1; r <= q.r2; r++) for (let c = q.c1; c <= q.c2; c++) out.push(get(c, r));
    return out;
  };

  const nums = (a: any[]) => a.flatMap(n => (rect(n) ? all(rect(n)).filter(v => typeof v === 'number') : [N(ev(n))]));

  const look = (v: any, l: any[], t: number) => {
    let f = -1;
    for (let k = 0; k < l.length; k++) {
      const x = l[k];
      if (x == null || typeof x !== typeof v) continue;
      if (!t) {
        if (x === v) return k;
      } else if (t > 0 ? x <= v : x >= v) f = k;
      else break;
    }
    return f;
  };

  const pick = (q: any, r: number, c: number) => (r < 1 || c < 1 || r > q.r2 - q.r1 + 1 || c > q.c2 - q.c1 + 1 ? null : get(q.c1 + c - 1, q.r1 + r - 1));
  const sum = (x: any[]) => x.reduce((s, y) => s + y, 0), part = (a: any, k: number) => civil(fl(N(ev(a[0]))) + EPOCH)[k];
  const ext = (x: any[], hi: number) => x.reduce((m, y) => ((hi ? y > m : y < m) ? y : m), x.length ? x[0] : 0);
  const side = ([x, y]: any[], left: number, t = S(ev(x)), n = y ? Z(y) : 1) => (left ? t.slice(0, n) : n ? t.slice(-n) : '');

  const F: any = {
    SUM: (a: any) => sum(nums(a)), 
    AVERAGE: (a: any) => sum(nums(a)) / nums(a).length, 
    MIN: (a: any) => ext(nums(a), 0), 
    MAX: (a: any) => ext(nums(a), 1),
    COUNT: (a: any) => a.reduce((n: number, x: any) => n + (rect(x) ? all(rect(x)).filter((v: any) => typeof v === 'number').length : +(typeof ev(x) === 'number')), 0),
    IF: (a: any) => (ev(a[0]) ? ev(a[1]) : a[2] ? ev(a[2]) : false),
    VLOOKUP: ([v, t, c, x]: any[], q = rect(t), k = look(ev(v), all({ ...q, c2: q.c1 }), x && !ev(x) ? 0 : 1)) => (k < 0 ? null : pick(q, k + 1, Z(c))),
    INDEX: ([t, r, c]: any[], q = rect(t)) => (c ? pick(q, Z(r), Z(c)) : q.r1 === q.r2 && q.c2 > q.c1 ? pick(q, 1, Z(r)) : pick(q, Z(r), 1)),
    MATCH: ([v, t, x]: any[], k = look(ev(v), all(rect(t)), x ? Math.sign(N(ev(x))) : 1)) => (k < 0 ? null : k + 1),
    CONCAT: (a: any) => a.map((n: any) => (rect(n) ? all(rect(n)).map(S).join('') : S(ev(n)))).join(''),
    LEFT: (a: any) => side(a, 1), 
    RIGHT: (a: any) => side(a, 0), 
    LEN: (a: any) => S(ev(a[0])).length,
    DATE: ([y, m, d]: any[], t = Z(y) * 12 + Z(m) - 1, yy = fl(t / 12)) => days(yy, t - yy * 12 + 1, 1) + Z(d) - 1 - EPOCH,
    YEAR: (a: any) => part(a, 0), 
    MONTH: (a: any) => part(a, 1), 
    DAY: (a: any) => part(a, 2),
  };

  const B: any = {
    '+': (a: any, b: any) => N(a) + N(b), '-': (a: any, b: any) => N(a) - N(b), '*': (a: any, b: any) => N(a) * N(b), '/': (a: any, b: any) => N(a) / N(b),
    '^': (a: any, b: any) => Math.pow(N(a), N(b)), '&': (a: any, b: any) => S(a) + S(b), '=': (a: any, b: any) => a === b, '<>': (a: any, b: any) => a !== b,
    '<': (a: any, b: any) => a < b, '>': (a: any, b: any) => a > b, '<=': (a: any, b: any) => a <= b, '>=': (a: any, b: any) => a >= b,
  };

  function ev(n: any): any {
    const [k, a, b, c] = n;
    if (k === 'l') return a;
    if (k === 'g') return b ? get(a.c1, a.r1) : null;
    if (k === 'n') return a === '+' ? ev(b) : -N(ev(b));
    if (k === 'p') return N(ev(a)) / 100;
    if (k === 'f') return Object.hasOwn(F, a) ? F[a](b) : null;
    return B[a](ev(b), ev(c));
  }

  const fmt = (v: any) => (typeof v === 'string' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : Number.isFinite(v) ? String(v || 0) : '0');
  return order.map(ref => `${ref}\t${fmt(get(at(ref)[0], at(ref)[1]))}\n`).join('');
}

for (const id of readdirSync(I).sort()) {
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'values.txt'), workbook(readFileSync(join(I, id, 'workbook.txt'), 'utf8')));
}
