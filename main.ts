import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;

const at = (s: string) => {
  const clean = s.replace(/\$/g, '');
  const m = clean.match(/([A-Z]+)(\d+)/);
  if (!m) return [0, 0];
  const colStr = m[1];
  let col = 0;
  for (let i = 0; i < colStr.length; i++) col = col * 26 + (colStr.charCodeAt(i) - 64);
  const row = parseInt(m[2]);
  return [col, row];
};

function workbook(text: string) {
  const cells = new Map();
  const order: string[] = [];

  function parse(src: string) {
    const ts: any[] = [];
    let m, i = 0;
    TOK.lastIndex = 0;
    while (TOK.lastIndex < src.length && (m = TOK.exec(src))) ts.push([...m]);

    const op = (v: string) => ts[i]?.[5] === v;
    const bin = (next: any, ops: string[]) => () => {
      let a = next();
      while (ts[i] && ops.includes(ts[i][5])) a = { k: 'b', o: ts[i++][5], a, b: next() };
      return a;
    };

    const prim: any = () => {
      const t = ts[i++];
      if (!t) return null;
      if (t[1]) return { k: 'l', v: +t[1] };
      if (t[2]) return { k: 'l', v: t[2].slice(1, -1).replaceAll('""', '"') };
      if (t[3]) {
        const parts = t[3].split(':');
        const p = at(parts[0]), q = parts[1] ? at(parts[1]) : p;
        const c1 = Math.min(p[0], q[0]), r1 = Math.min(p[1], q[1]);
        const c2 = Math.max(p[0], q[0]), r2 = Math.max(p[1], q[1]);
        return { k: 'g', c1, r1, c2, r2, single: !parts[1] };
      }
      if (t[4]) {
        const w = t[4].toUpperCase();
        if (op('(')) {
          i++;
          const args = [];
          if (!op(')')) {
            args.push(cmp());
            while (op(',')) { i++; args.push(cmp()); }
          }
          i++;
          return { k: 'f', f: w, a: args };
        }
        return { k: 'l', v: w === 'TRUE' ? true : w === 'FALSE' ? false : null };
      }
      if (op('(')) {
        i++;
        const e = cmp();
        i++;
        return e;
      }
      return null;
    };

    const un: any = () => (op('-') || op('+') ? { k: 'u', o: ts[i++][5], a: un() } : prim());
    const pct: any = () => {
      let a = un();
      while (op('%')) { i++; a = { k: 'p', a }; }
      return a;
    };

    const cmp: any = bin(bin(bin(bin(bin(pct, ['^']), ['*', '/']), ['+', '-']), ['&']), ['=', '<>', '<', '>', '<=', '>=']);
    return cmp();
  }

  for (const line of text.split('\n')) {
    if (!line) continue;
    const [ref, s] = line.split('\t');
    const [c, r] = at(ref);
    const x: any = {};
    if (s[0] === '=') x.ast = parse(s.slice(1));
    else x.v = s[0] === "'" ? s.slice(1) : s === 'TRUE' ? true : s === 'FALSE' ? false : /^-?\d+(\.\d+)?$/.test(s) ? +s : s;
    cells.set(r * 2048 + c, x);
    order.push(ref);
  }

  const get = (c: number, r: number) => {
    const x = cells.get(r * 2048 + c);
    if (!x) return null;
    if (x.busy) return '#CIRC!';
    if (!('v' in x)) {
      x.busy = 1;
      x.v = ev(x.ast);
      x.busy = 0;
    }
    return x.v;
  };

  const isErr = (v: any) => typeof v === 'string' && v.startsWith('#');
  const N = (v: any) => {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string') {
      const n = parseFloat(v);
      return isNaN(n) ? 0 : n;
    }
    return 0;
  };
  const S = (v: any) => (v == null ? '' : String(v));
  const Z = (v: any) => Math.trunc(N(v));

  function ev(n: any): any {
    if (!n) return null;
    const { k } = n;
    if (k === 'l') return n.v;
    if (k === 'g') return n.single ? get(n.c1, n.r1) : n;
    if (k === 'u') {
      const a = ev(n.a);
      if (isErr(a)) return a;
      return n.o === '+' ? N(a) : -N(a);
    }
    if (k === 'p') {
      const a = ev(n.a);
      if (isErr(a)) return a;
      return N(a) / 100;
    }
    if (k === 'b') {
      const a = ev(n.a), b = ev(n.b);
      if (isErr(a)) return a;
      if (isErr(b)) return b;
      if (n.o === '/') return N(b) === 0 ? '#DIV/0!' : N(a) / N(b);
      if (n.o === '^') {
        const res = Math.pow(N(a), N(b));
        return isNaN(res) ? '#NUM!' : res;
      }
      if (n.o === '&') return S(a) + S(b);
      if (n.o === '+') return N(a) + N(b);
      if (n.o === '-') return N(a) - N(b);
      if (n.o === '*') return N(a) * N(b);
      if (n.o === '=') return a === b;
      if (n.o === '<>') return a !== b;
      if (n.o === '<') return a < b;
      if (n.o === '>') return a > b;
      if (n.o === '<=') return a <= b;
      if (n.o === '>=') return a >= b;
    }
    if (k === 'f') {
      if (F[n.f]) return F[n.f](n.a);
      return '#NAME?';
    }
    return null;
  }

  const all = (q: any) => {
    const res = [];
    for (let r = q.r1; r <= q.r2; r++) for (let c = q.c1; c <= q.c2; c++) res.push(get(c, r));
    return res;
  };

  const nums = (args: any[]) => args.flatMap(n => {
    const v = ev(n);
    if (v && typeof v === 'object' && v.k === 'g') return all(v).filter(x => typeof x === 'number');
    return typeof v === 'number' ? [v] : [];
  });

  const civil = (z: number) => {
    z += 719468;
    const e = Math.floor(z / 146097), de = z - e * 146097;
    const yo = Math.floor((de - Math.floor(de / 1460) + Math.floor(de / 36524) - Math.floor(de / 146096)) / 365);
    const dy = de - (365 * yo + Math.floor(yo / 4) - Math.floor(yo / 100));
    const mp = Math.floor((5 * dy + 2) / 153), m = mp + (mp < 10 ? 3 : -9);
    return [yo + e * 400 + (m <= 2 ? 1 : 0), m, dy - Math.floor((153 * mp + 2) / 5) + 1];
  };

  const days = (y: number, m: number, d: number) => {
    y -= m <= 2 ? 1 : 0;
    const e = Math.floor(y / 400), yo = y - e * 400;
    return e * 146097 + yo * 365 + Math.floor(yo / 4) - Math.floor(yo / 100) + Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1 - 719468;
  };

  const EPOCH = days(1899, 12, 30);

  const F: any = {
    SUM: (a: any[]) => nums(a).reduce((s, x) => s + x, 0),
    AVERAGE: (a: any[]) => {
      const ns = nums(a);
      return ns.length ? ns.reduce((s, x) => s + x, 0) / ns.length : '#DIV/0!';
    },
    MIN: (a: any[]) => {
      const ns = nums(a);
      return ns.length ? Math.min(...ns) : 0;
    },
    MAX: (a: any[]) => {
      const ns = nums(a);
      return ns.length ? Math.max(...ns) : 0;
    },
    COUNT: (a: any[]) => a.reduce((n, x) => {
      const v = ev(x);
      if (v && typeof v === 'object' && v.k === 'g') return n + all(v).filter(y => typeof y === 'number').length;
      return n + (typeof v === 'number' ? 1 : 0);
    }, 0),
    IF: (a: any[]) => (ev(a[0]) ? ev(a[1]) : a[2] ? ev(a[2]) : false),
    VLOOKUP: (a: any[]) => {
      const v = ev(a[0]), range = ev(a[1]), col = Z(ev(a[2])), exact = a[3] ? !ev(a[3]) : true;
      if (isErr(v) || isErr(range) || isErr(col)) return v || range || col;
      if (!range || typeof range !== 'object' || range.k !== 'g') return '#VALUE!';
      const keys = [];
      for (let r = range.r1; r <= range.r2; r++) keys.push(get(range.c1, r));
      let idx = -1;
      if (exact) idx = keys.indexOf(v);
      else {
        for (let i = 0; i < keys.length; i++) {
          if (keys[i] === v) { idx = i; break; }
          if (typeof keys[i] === typeof v && keys[i] < v) idx = i;
          else if (typeof keys[i] === typeof v && keys[i] > v) break;
        }
      }
      if (idx === -1) return '#N/A';
      const resC = range.c1 + col - 1;
      if (resC > range.c2) return '#REF!';
      return get(resC, range.r1 + idx);
    },
    MATCH: (a: any[]) => {
      const v = ev(a[0]), range = ev(a[1]), type = a[2] ? Z(ev(a[2])) : 1;
      if (isErr(v) || isErr(range) || isErr(type)) return v || range || type;
      if (!range || typeof range !== 'object' || range.k !== 'g') return '#VALUE!';
      const keys = all(range);
      let idx = -1;
      if (type === 0) idx = keys.indexOf(v);
      else if (type === 1) {
        for (let i = 0; i < keys.length; i++) if (typeof keys[i] === typeof v && keys[i] <= v) idx = i; else if (typeof keys[i] === typeof v && keys[i] > v) break;
      } else {
        for (let i = 0; i < keys.length; i++) if (typeof keys[i] === typeof v && keys[i] >= v) idx = i; else if (typeof keys[i] === typeof v && keys[i] < v) break;
      }
      return idx === -1 ? '#N/A' : idx + 1;
    },
    INDEX: (a: any[]) => {
      const range = ev(a[0]), row = Z(ev(a[1])), col = a[2] ? Z(ev(a[2])) : 1;
      if (isErr(range) || isErr(row) || isErr(col)) return range || row || col;
      if (!range || typeof range !== 'object' || range.k !== 'g') return '#VALUE!';
      const r = range.r1 + row - 1, c = range.c1 + col - 1;
      if (r < range.r1 || r > range.r2 || c < range.c1 || c > range.c2) return '#REF!';
      return get(c, r);
    },
    CONCAT: (a: any[]) => {
      const vals = a.map(x => ev(x));
      for (const v of vals) if (isErr(v)) return v;
      return vals.map(v => (v && typeof v === 'object' && v.k === 'g' ? all(v).map(S).join('') : S(v))).join('');
    },
    LEFT: (a: any[]) => {
      const s = ev(a[0]), n = a[1] ? ev(a[1]) : 1;
      if (isErr(s) || isErr(n)) return s || n;
      return S(s).slice(0, Z(n));
    },
    RIGHT: (a: any[]) => {
      const s = ev(a[0]), n = a[1] ? ev(a[1]) : 1;
      if (isErr(s) || isErr(n)) return s || n;
      const ss = S(s), nn = Z(n);
      return nn ? ss.slice(-nn) : '';
    },
    LEN: (a: any[]) => {
      const s = ev(a[0]);
      if (isErr(s)) return s;
      return S(s).length;
    },
    DATE: (a: any[]) => {
      const y = ev(a[0]), m = ev(a[1]), d = ev(a[2]);
      if (isErr(y) || isErr(m) || isErr(d)) return y || m || d;
      const ty = Z(y), tm = Z(m), td = Z(d);
      const t = ty * 12 + tm - 1, yy = Math.floor(t / 12);
      return days(yy, t - yy * 12 + 1, 1) + td - 1 - EPOCH;
    },
    YEAR: (a: any[]) => {
      const v = ev(a[0]);
      if (isErr(v)) return v;
      return civil(Math.floor(N(v)) + EPOCH)[0];
    },
    MONTH: (a: any[]) => {
      const v = ev(a[0]);
      if (isErr(v)) return v;
      return civil(Math.floor(N(v)) + EPOCH)[1];
    },
    DAY: (a: any[]) => {
      const v = ev(a[0]);
      if (isErr(v)) return v;
      return civil(Math.floor(N(v)) + EPOCH)[2];
    }
  };

  const fmt = (v: any) => {
    if (typeof v === 'string') return v.startsWith('#') ? v : JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (v === null) return '';
    return Number.isFinite(v) ? String(v) : '0';
  };

  return order.map(ref => `${ref}\t${fmt(get(...at(ref) as [number, number]))}\n`).join('');
}

for (const id of readdirSync(I).sort()) {
  if (id.startsWith('.')) continue;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'values.txt'), workbook(readFileSync(join(I, id, 'workbook.txt'), 'utf8')));
}
