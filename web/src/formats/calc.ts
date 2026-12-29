/**
 * 엑셀 계산기 (모든문서).
 * 원칙: 고친 칸에 딸린 계산식만 다시 계산하고, 원래 저장값을 스스로 재현하지 못하는 계산식은
 * 손대지 않고 예전 값을 둔다(stale). 틀린 숫자를 쓰느니 "엑셀에서 열면 새로 계산"이 낫다.
 */
import * as FX from '@formulajs/formulajs';
import SSF from 'ssf';
import type { CellSource, SheetData, WorkbookModel } from '../types/document';

export class XlErr { constructor(public code: string) {} }
export type Scalar = number | string | boolean | null | XlErr;
type Mat = Scalar[][];
interface Ref { s: SheetData; r1: number; c1: number; r2: number; c2: number }
class RefV { constructor(public a: Ref) {} }
type Val = Scalar | Mat | RefV;

class Unsupported extends Error {}
class Cycle extends Error {}
const no = (what: string): never => { throw new Unsupported(what); };
const E = (code: string) => new XlErr(code);
const NA = E('#N/A'), VALUE = E('#VALUE!'), REF = E('#REF!'), DIV0 = E('#DIV/0!'), NUM = E('#NUM!');

// ───────────── 글자 → 나무
export type Node =
  | { t: 'v'; v: Scalar }
  | { t: 'arr'; rows: Node[][] }
  | { t: 'ref'; sh?: string; sh2?: string; r1: number; c1: number; r2: number; c2: number }
  | { t: 'name'; n: string; sh?: string }
  | { t: 'fn'; n: string; a: (Node | null)[] }
  | { t: 'bin'; op: string; l: Node; r: Node }
  | { t: 'un'; op: string; x: Node }
  /** 다른 파일의 칸. 여기서 고쳐도 바뀌지 않으니 딸린 칸으로 치지 않고, 풀지도 않는다 */
  | { t: 'ext' };

const MAXR = 1048575, MAXC = 16383;
const colNum = (s: string) => { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const CELL = /^\$?([A-Za-z]{1,3})\$?(0*[1-9][0-9]{0,6})(?![\p{L}\p{N}_.(])/u;
const COLS = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})(?![\p{L}\p{N}_.(!])/u;
const ROWS = /^\$?([0-9]{1,7}):\$?([0-9]{1,7})(?![\p{L}\p{N}_.(!])/u;
const NUMB = /^(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/;
const IDENT = /^[\p{L}_\\][\p{L}\p{N}_.\\?]*/u;
const SHEETQ = /^'((?:[^']|'')+)'!/;
const EXT = /^\[\d+\](?:[\p{L}\p{N}_.]+)?!/u;
const SHEET = /^([\p{L}\p{N}_.]+(?::[\p{L}\p{N}_.]+)?)!/u;
const ERRL = /^#(?:REF!|DIV\/0!|N\/A|VALUE!|NAME\?|NUM!|NULL!)/;
const POWER: Record<string, number> = { '=': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '<>': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };

class Reader {
  i = 0;
  constructor(public s: string) {}
  ws() { while (/\s/.test(this.s[this.i] ?? '')) this.i++; }
  take(re: RegExp) { const m = re.exec(this.s.slice(this.i, this.i + 400)); if (m) this.i += m[0].length; return m; }
  is(ch: string) { this.ws(); if (this.s.startsWith(ch, this.i)) { this.i += ch.length; return true; } return false; }
  need(ch: string) { if (!this.is(ch)) no(`'${ch}' @${this.i}`); }

  expr(min = 0): Node {
    let l = this.unary();
    for (;;) {
      this.ws();
      const two = this.s.slice(this.i, this.i + 2);
      const op = ['<=', '>=', '<>'].includes(two) ? two : this.s[this.i] ?? '';
      const p = POWER[op];
      if (!p || p <= min) return l;
      this.i += op.length;
      l = { t: 'bin', op, l, r: this.expr(p) };
    }
  }

  unary(): Node {
    this.ws();
    const ch = this.s[this.i];
    if (ch === '-' || ch === '+') { this.i++; return { t: 'un', op: ch, x: this.unary() }; }
    if (ch === '@') { this.i++; return this.unary(); }
    let x = this.range();
    while (this.is('%')) x = { t: 'un', op: '%', x };
    return x;
  }

  range(): Node {
    let x = this.atom();
    while (this.s[this.i] === ':') { this.i++; x = { t: 'bin', op: ':', l: x, r: this.atom() }; }
    if (this.s[this.i] === '#') no('spill');
    return x;
  }

  atom(): Node {
    this.ws();
    const ch = this.s[this.i];
    if (ch === undefined) no('끝');
    if (ch === '(') {
      this.i++;
      const x = this.expr();
      this.need(')');
      return x;
    }
    if (ch === '"') {
      let out = '';
      this.i++;
      for (;;) {
        const j = this.s.indexOf('"', this.i);
        if (j < 0) no('따옴표');
        out += this.s.slice(this.i, j);
        this.i = j + 1;
        if (this.s[this.i] !== '"') break;
        out += '"';
        this.i++;
      }
      return { t: 'v', v: out };
    }
    if (ch === '{') {
      this.i++;
      const rows: Node[][] = [[]];
      for (;;) {
        rows[rows.length - 1].push(this.expr());
        this.ws();
        const c = this.s[this.i++];
        if (c === ';') rows.push([]);
        else if (c === '}') break;
        else if (c !== ',') no('배열');
      }
      return { t: 'arr', rows };
    }
    const er = this.take(ERRL);
    if (er) return { t: 'v', v: E(er[0]) };
    if (this.take(EXT)) { this.atom(); return { t: 'ext' }; }
    let sh: string | undefined, sh2: string | undefined;
    const q = this.take(SHEETQ) ?? this.take(SHEET);
    if (q) {
      sh = q[1].replace(/''/g, "'");
      if (/[[\]]/.test(sh)) { this.atom(); return { t: 'ext' }; }
      if (sh.includes(':')) [sh, sh2] = sh.split(':');
      if (this.take(/^#REF!/)) return { t: 'v', v: REF };
    }
    const box = (r1: number, c1: number, r2: number, c2: number): Node =>
      ({ t: 'ref', sh, sh2, r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) });
    const cs = this.take(COLS);
    if (cs) return box(0, colNum(cs[1]), MAXR, colNum(cs[2]));
    const rs = this.take(ROWS);
    if (rs) return box(+rs[1] - 1, 0, +rs[2] - 1, MAXC);
    const a = this.take(CELL);
    if (a) {
      const r = +a[2] - 1, c = colNum(a[1]);
      if (this.s[this.i] === ':') {
        const keep = this.i;
        this.i++;
        const b = this.take(CELL);
        if (b) return box(r, c, +b[2] - 1, colNum(b[1]));
        this.i = keep;
      }
      return box(r, c, r, c);
    }
    const n = this.take(NUMB);
    if (n) return { t: 'v', v: Number(n[0]) };
    const id = this.take(IDENT);
    if (!id) return no(`모르는 글자 ${ch}`);
    if (this.s[this.i] === '(') {
      this.i++;
      const args: (Node | null)[] = [];
      if (!this.is(')')) {
        for (;;) {
          this.ws();
          if (this.s[this.i] === ',' || this.s[this.i] === ')') args.push(null);
          else args.push(this.expr());
          if (this.is(')')) break;
          this.need(',');
        }
      }
      return { t: 'fn', n: id[0].toUpperCase().replace(/^(_XLFN\.|_XLWS\.)+/, ''), a: args };
    }
    if (this.s[this.i] === '[') no('표 참조');
    if (/^true$/i.test(id[0])) return { t: 'v', v: true };
    if (/^false$/i.test(id[0])) return { t: 'v', v: false };
    return { t: 'name', n: id[0].toLowerCase(), sh };
  }
}

const trees = new Map<string, Node | null>();
export function parseFormula(src: string): Node | null {
  let t = trees.get(src);
  if (t === undefined) {
    try {
      const r = new Reader(src);
      t = r.expr();
      r.ws();
      if (r.i < src.length) t = null;
    } catch { t = null; }
    if (trees.size > 200000) trees.clear();
    trees.set(src, t);
  }
  return t;
}

// ───────────── 값 다루기
const isErr = (v: unknown): v is XlErr => v instanceof XlErr;
class Thrown { constructor(public e: XlErr) {} }
const fail = (e: XlErr): never => { throw new Thrown(e); };
const NUMTXT = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?(?:[eE][+-]?\d+)?%?$/;

/** 1900 달력(엑셀) 날짜 번호 */
function serial(y: number, m: number, d: number): number {
  const w = new Date(0);
  w.setUTCFullYear(y, m - 1, d);
  const s = Math.round(w.getTime() / 864e5) + 25569;
  return s < 61 ? s - 1 : s;
}
function ymd(n: number): { y: number; m: number; d: number } {
  n = Math.floor(n);
  if (n < 0) fail(NUM);
  if (n === 60) return { y: 1900, m: 2, d: 29 };
  if (n < 60) n++;
  const w = new Date((n - 25569) * 864e5);
  return { y: w.getUTCFullYear(), m: w.getUTCMonth() + 1, d: w.getUTCDate() };
}
function textNum(s: string): number | null {
  const t = s.trim();
  if (!t || !/\d/.test(t)) return null;
  if (NUMTXT.test(t)) {
    const n = Number(t.replace(/[,%]/g, ''));
    return Number.isFinite(n) ? (t.endsWith('%') ? n / 100 : n) : null;
  }
  const d = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  if (!d || +d[2] < 1 || +d[2] > 12 || +d[3] < 1 || +d[3] > 31) return null;
  return serial(+d[1], +d[2], +d[3]) + (+(d[4] ?? 0) * 3600 + +(d[5] ?? 0) * 60 + +(d[6] ?? 0)) / 86400;
}
function num(v: Scalar): number {
  if (typeof v === 'number') return v;
  if (v === null) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isErr(v)) return fail(v);
  const n = textNum(v);
  return n === null ? fail(VALUE) : n;
}
const p15 = (n: number) => parseFloat(n.toPrecision(15));
function numText(n: number): string {
  const r = p15(n);
  if (r !== 0 && (Math.abs(r) >= 1e21 || Math.abs(r) < 1e-9)) return r.toExponential().toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2');
  return String(r);
}
export function str(v: Scalar): string {
  if (v === null) return '';
  if (typeof v === 'number') return numText(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return isErr(v) ? fail(v) : v;
}
function bool(v: Scalar): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null) return false;
  if (isErr(v)) return fail(v);
  if (/^true$/i.test(v)) return true;
  if (/^false$/i.test(v)) return false;
  return fail(VALUE);
}
const rank = (v: Scalar) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
function cmp(a: Scalar, b: Scalar): number {
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'number') {
    const d = a - (b as number);
    return Math.abs(d) <= Math.max(Math.abs(a), Math.abs(b as number)) * 4e-16 ? 0 : d;
  }
  if (typeof a === 'string') {
    const x = a.toLowerCase(), y = (b as string).toLowerCase();
    return x === y ? 0 : x.localeCompare(y, 'ko');
  }
  return Number(a) - Number(b);
}
function op2(op: string, a: Scalar, b: Scalar): Scalar {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  try {
    switch (op) {
      case '&': return str(a) + str(b);
      case '=': return cmp(a, b) === 0;
      case '<>': return cmp(a, b) !== 0;
      case '<': return cmp(a, b) < 0;
      case '>': return cmp(a, b) > 0;
      case '<=': return cmp(a, b) <= 0;
      case '>=': return cmp(a, b) >= 0;
    }
    const x = num(a), y = num(b);
    let r = 0;
    if (op === '+' || op === '-') {
      r = op === '+' ? x + y : x - y;
      if (r !== 0 && Math.abs(r) < Math.max(Math.abs(x), Math.abs(y)) * 1.8e-15) r = 0;
    } else if (op === '*') r = x * y;
    else if (op === '/') { if (y === 0) return DIV0; r = x / y; }
    else {
      if (x === 0 && y === 0) return NUM;
      if (x === 0 && y < 0) return DIV0;
      r = Math.pow(x, y);
    }
    return Number.isFinite(r) ? r : NUM;
  } catch (e) { if (e instanceof Thrown) return e.e; throw e; }
}
function nowSerial() {
  const d = new Date();
  return serial(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
}
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const weekday = (n: number) => (Math.floor(n) + 6) % 7; // 0 = 일요일
function addMonths(n: number, k: number, end = false) {
  const { y, m, d } = ymd(n);
  const t = y * 12 + m - 1 + Math.trunc(k);
  const yy = Math.floor(t / 12), mm = (t % 12) + 1, last = lastDay(yy, mm);
  return serial(yy, mm, end ? last : Math.min(d, last));
}
function roundTo(x: number, k: number, how: 'r' | 'u' | 'd'): number {
  k = Math.trunc(k);
  const shift = (v: number, e: number) => { const [m, p] = v.toExponential(15).split('e'); return Number(`${m}e${+p + e}`); };
  const t = p15(shift(Math.abs(x), k));
  const q = how === 'r' ? Math.round(t) : how === 'u' ? Math.ceil(t) : Math.floor(t);
  return Math.sign(x) * shift(q, -k) + 0;
}
function wildcard(p: string, whole = true): RegExp {
  let o = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '~' && /[*?~]/.test(p[i + 1] ?? '')) o += '\\' + p[++i];
    else o += c === '*' ? '[\\s\\S]*' : c === '?' ? '[\\s\\S]' : c.replace(/[.+^${}()|[\]\\/-]/g, '\\$&');
  }
  return new RegExp(whole ? `^${o}$` : o, 'i');
}
/** 조건(">=10", "서울*") → 검사 함수 */
function criteria(c: Scalar): (v: Scalar) => boolean {
  if (isErr(c)) { const code = c.code; return (v) => isErr(v) && v.code === code; }
  if (c === null) c = 0;
  if (typeof c !== 'string') {
    const n = c;
    return (v) => v !== null && !isErr(v)
      && (typeof v === typeof n ? cmp(v, n) === 0 : typeof v === 'string' && typeof n === 'number' && textNum(v) === n);
  }
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c)!;
  const op = m[1] ?? '', rhs = m[2], n = textNum(rhs);
  const b = /^(true|false)$/i.test(rhs) ? /^true$/i.test(rhs) : null;
  if (rhs === '') {
    if (op === '=') return (v) => v === null;
    if (op === '<>') return (v) => v !== null;
    return op === '' ? (v) => v === null || v === '' : () => false;
  }
  if (op === '' || op === '=' || op === '<>') {
    const wild = /[*?~]/.test(rhs) && n === null ? wildcard(rhs) : null, low = rhs.toLowerCase();
    const eq = (v: Scalar) => {
      if (v === null) return false;
      if (isErr(v)) return v.code === rhs.toUpperCase();
      if (n !== null) return typeof v === 'number' ? cmp(v, n) === 0 : typeof v === 'string' && textNum(v) === n;
      if (b !== null) return v === b;
      if (typeof v !== 'string') return false;
      return wild ? wild.test(v) : v.toLowerCase() === low;
    };
    return op === '<>' ? (v) => !eq(v) : eq;
  }
  return (v) => {
    if (v === null || isErr(v) || (n !== null ? typeof v !== 'number' : typeof v !== 'string')) return false;
    const d = cmp(v, n ?? rhs);
    return op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0;
  };
}
const sum = (x: number[]) => {
  let s = 0, e = 0;
  for (const v of x) { const t = s + v; e += Math.abs(s) >= Math.abs(v) ? (s - t) + v : (v - t) + s; s = t; }
  return s + e;
};
const isFormula = (raw: string) => raw.charCodeAt(0) === 61 || (raw.charCodeAt(0) <= 32 && raw.trimStart().charCodeAt(0) === 61);
const body = (raw: string) => raw.trim().slice(1);
const rc = (k: string): [number, number] => { const i = k.indexOf(':'); return [+k.slice(0, i), +k.slice(i + 1)]; };
const srcVal = ({ v }: CellSource): Scalar => typeof v === 'object' ? E(v.e) : v ?? null;
function constant(raw: string): Scalar {
  if (raw === '') return null;
  const t = raw.trim();
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  return textNum(t) ?? raw;
}
const VOLATILE = new Set(['TODAY', 'NOW', 'RAND', 'RANDBETWEEN', 'RANDARRAY']);

export function same(a: Scalar, b: Scalar): boolean {
  if (isErr(a) || isErr(b)) return isErr(a) && isErr(b) && a.code === b.code;
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (typeof a !== typeof b) return false;
  return a === b;
}

// ───────────── 계산기 한 벌(책 하나)
interface Info { node: Node | null; refs: Ref[]; loose: boolean; rand: boolean }
interface Out { v: Scalar; stale: boolean }

export class Calc {
  private memo = new Map<SheetData, Map<string, Out>>();
  private infos = new Map<SheetData, Map<string, Info>>();
  private busy = new Set<string>();
  private byName = new Map<string, SheetData>();
  private used = new Map<SheetData, [number, number]>();
  private names: Map<string, string>;
  private dirty: Map<SheetData, Set<string>> | null = null;
  private locals = new Map<string, Val>();
  private stale = false;
  private pin: { s: SheetData; r: number; c: number } = { s: null as never, r: 0, c: 0 };
  private base: Calc | null = null;
  private pristine: SheetData[] | undefined;
  /** 왜 못 풀었는지(시험용) */
  why = '';

  constructor(public sheets: SheetData[], pristine: SheetData[] | undefined, private rawNames?: WorkbookModel['names']) {
    for (const s of sheets) this.byName.set(s.name.toLowerCase(), s);
    this.names = new Map((rawNames ?? []).map((n) => [`${n.sheet?.toLowerCase() ?? ''}!${n.name.toLowerCase()}`, n.text]));
    if (pristine?.length === sheets.length && pristine.every((p, i) => p.id === sheets[i].id && p.name === sheets[i].name)) this.pristine = pristine;
  }

  private old(s: SheetData) { return this.pristine?.[this.sheets.indexOf(s)]; }
  private src(s: SheetData, key: string): CellSource | undefined {
    const cell = s.cells[key];
    const p = cell?.src ?? this.old(s)?.cells[key]?.src;
    return p && p.raw === cell.raw && p.v !== undefined ? p : undefined;
  }
  private size(s: SheetData): [number, number] {
    let u = this.used.get(s);
    if (!u) {
      u = [0, 0];
      for (const k in s.cells) { const [r, c] = rc(k); if (r > u[0]) u[0] = r; if (c > u[1]) u[1] = c; }
      this.used.set(s, u);
    }
    return u;
  }

  private info(s: SheetData, raw: string): Info {
    let m = this.infos.get(s);
    if (!m) this.infos.set(s, m = new Map());
    let x = m.get(raw);
    if (!x) {
      m.set(raw, x = { node: parseFormula(body(raw)), refs: [], loose: false, rand: false });
      if (x.node) this.walk(x.node, s, x, 0); else x.loose = true;
    }
    return x;
  }
  private walk(n: Node | null, s: SheetData, x: Info, depth: number): void {
    if (!n) return;
    if (depth > 200) { x.loose = true; return; }
    switch (n.t) {
      case 'ref': {
        const t = this.span(n, s);
        if (!t.length) x.loose = true;
        for (const q of t) x.refs.push({ s: q, r1: n.r1, c1: n.c1, r2: n.r2, c2: n.c2 });
        break;
      }
      case 'arr': n.rows.forEach((r) => r.forEach((y) => this.walk(y, s, x, depth + 1))); break;
      case 'bin':
        if (n.op === ':') x.loose = true;
        this.walk(n.l, s, x, depth + 1);
        this.walk(n.r, s, x, depth + 1);
        break;
      case 'un': this.walk(n.x, s, x, depth + 1); break;
      case 'name': {
        const t = this.nameNode(n, s);
        if (t) this.walk(t, s, x, depth + 1); else x.loose = true;
        break;
      }
      case 'fn':
        if (n.n === 'OFFSET' || n.n === 'INDIRECT') x.loose = true;
        if (VOLATILE.has(n.n)) x.rand = true;
        n.a.forEach((y) => this.walk(y, s, x, depth + 1));
    }
  }
  private span(n: { sh?: string; sh2?: string }, s: SheetData): SheetData[] {
    if (n.sh === undefined) return [s];
    const a = this.byName.get(n.sh.toLowerCase());
    if (!a) return [];
    if (n.sh2 === undefined) return [a];
    const b = this.byName.get(n.sh2.toLowerCase());
    if (!b) return [];
    const i = this.sheets.indexOf(a), j = this.sheets.indexOf(b);
    return this.sheets.slice(Math.min(i, j), Math.max(i, j) + 1);
  }
  private nameNode(n: { n: string; sh?: string }, s: SheetData): Node | null {
    const text = this.names.get(`${(n.sh ?? s.name).toLowerCase()}!${n.n}`) ?? this.names.get(`!${n.n}`);
    return text === undefined ? null : parseFormula(text);
  }

  /** 고친 칸과 거기 딸린 계산식 */
  dirtyCells(): Map<SheetData, Set<string>> {
    if (this.dirty) return this.dirty;
    const out = this.dirty = new Map(this.sheets.map((s) => [s, new Set<string>()]));
    const queue: [SheetData, number, number][] = [];
    const mark = (s: SheetData, k: string) => {
      const d = out.get(s)!;
      if (d.has(k)) return;
      d.add(k);
      queue.push([s, ...rc(k)]);
    };
    for (const s of this.sheets) {
      const p = this.old(s);
      if (p && p.cells === s.cells) continue;
      for (const k in s.cells) {
        const raw = s.cells[k].raw;
        const src = s.cells[k].src;
        if (p ? s.cells[k] !== p.cells[k] && raw !== (p.cells[k]?.raw ?? '') || (src && src.raw !== raw) : isFormula(raw)) mark(s, k);
      }
      if (p) for (const k in p.cells) if (!s.cells[k] && p.cells[k].raw !== '') mark(s, k);
    }
    const near = new Map<SheetData, Map<string, [SheetData, string][]>>(this.sheets.map((s) => [s, new Map()]));
    const wide = new Map<SheetData, { a: Ref; s: SheetData; k: string }[]>(this.sheets.map((s) => [s, []]));
    const loose: [SheetData, string][] = [];
    const edited = queue.length > 0;
    // 저장된 값이 없는 계산식(다른 프로그램이 만든 파일)은 항상 푼다
    for (const s of this.sheets) for (const k in s.cells) if (isFormula(s.cells[k].raw) && !this.src(s, k)) mark(s, k);
    if (!queue.length) return out;
    for (const s of this.sheets) for (const k in s.cells) {
      const raw = s.cells[k].raw;
      if (!isFormula(raw)) continue;
      const x = this.info(s, raw);
      if (x.loose) loose.push([s, k]);
      if (x.rand && edited) mark(s, k);
      for (const a of x.refs) {
        if ((a.r2 - a.r1 + 1) * (a.c2 - a.c1 + 1) > 40) { wide.get(a.s)!.push({ a, s, k }); continue; }
        const m = near.get(a.s)!;
        for (let r = a.r1; r <= a.r2; r++) for (let c = a.c1; c <= a.c2; c++) {
          const id = `${r}:${c}`, l = m.get(id);
          if (l) l.push([s, k]); else m.set(id, [[s, k]]);
        }
      }
    }
    if (edited) for (const [s, k] of loose) mark(s, k);
    for (let i = 0; i < queue.length; i++) {
      const [s, r, c] = queue[i];
      for (const [t, k] of near.get(s)!.get(`${r}:${c}`) ?? []) mark(t, k);
      for (const w of wide.get(s)!) if (r >= w.a.r1 && r <= w.a.r2 && c >= w.a.c1 && c <= w.a.c2) mark(w.s, w.k);
    }
    return out;
  }

  /** 칸 값. 딸린 계산식이 길게 이어져도 스택이 넘치지 않게 필요한 것부터 푼다 */
  get(s: SheetData, r: number, c: number): Out {
    const key = `${r}:${c}`;
    let memo = this.memo.get(s);
    if (!memo) this.memo.set(s, memo = new Map());
    const hit = memo.get(key);
    if (hit) return hit;
    const cell = s.cells[key];
    if (!cell) return { v: null, stale: false };
    const src = this.src(s, key);
    let o: Out;
    if (!isFormula(cell.raw)) o = { v: src ? srcVal(src) : constant(cell.raw), stale: false };
    else if (src && !this.dirtyCells().get(s)!.has(key)) o = { v: srcVal(src), stale: false };
    else {
      const id = `${this.sheets.indexOf(s)}!${key}`;
      if (this.busy.has(id)) throw new Cycle('돌고 도는 계산');
      this.busy.add(id);
      try {
        if (this.busy.size === 1) this.prepare(s, key);
        o = this.solve(s, r, c, cell.raw, src);
      } finally { this.busy.delete(id); }
    }
    memo.set(key, o);
    return o;
  }

  private prepare(s0: SheetData, k0: string) {
    const dirty = this.dirtyCells(), seen = new Set<string>();
    const stack: { s: SheetData; k: string; open: boolean }[] = [{ s: s0, k: k0, open: false }];
    const me = this.busy;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const id = `${this.sheets.indexOf(top.s)}!${top.k}`;
      if (top.open) {
        stack.pop();
        if (top.s === s0 && top.k === k0) continue;
        this.busy = new Set([`${this.sheets.indexOf(s0)}!${k0}`]);
        try { this.get(top.s, ...rc(top.k)); } catch (e) { if (!(e instanceof Cycle)) throw e; } finally { this.busy = me; }
        continue;
      }
      if (seen.has(id)) { stack.pop(); continue; }
      seen.add(id);
      top.open = true;
      const raw = top.s.cells[top.k]?.raw;
      if (raw === undefined || !isFormula(raw)) continue;
      for (const a of this.info(top.s, raw).refs) {
        const d = dirty.get(a.s)!;
        if (!d.size) continue;
        const m = this.memo.get(a.s);
        const add = (k: string) => { if (!m?.has(k) && isFormula(a.s.cells[k]?.raw ?? '')) stack.push({ s: a.s, k, open: false }); };
        if ((a.r2 - a.r1 + 1) * (a.c2 - a.c1 + 1) < d.size) {
          for (let r = a.r1; r <= a.r2; r++) for (let c = a.c1; c <= a.c2; c++) { const k = `${r}:${c}`; if (d.has(k)) add(k); }
        } else for (const k of d) { const [r, c] = rc(k); if (r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2) add(k); }
      }
    }
  }

  private solve(s: SheetData, r: number, c: number, raw: string, src?: CellSource): Out {
    const keep: Out = { v: src ? srcVal(src) : E('#ERR'), stale: true };
    const x = this.info(s, raw);
    if (!x.node) return keep;
    // 이 계산식을 우리가 맞게 푸는지, 원래 값들로 먼저 시험한다
    const p = this.old(s);
    if (src && p && p.cells[`${r}:${c}`]?.raw === raw && !x.rand) {
      this.base ??= new Calc(this.pristine!, this.pristine, this.rawNames);
      if (!this.base.prove(p, r, c)) return keep;
    }
    const outer = this.stale, pin = this.pin;
    this.stale = false;
    this.pin = { s, r, c };
    try {
      const v = this.scalar(this.ev(x.node));
      return this.stale ? keep : { v: v ?? 0, stale: false };
    } catch (e) {
      if (e instanceof Thrown) return this.stale ? keep : { v: e.e, stale: false };
      if (e instanceof Cycle && !src) return { v: E('#CYCLE!'), stale: true };
      if (e instanceof Unsupported || e instanceof Cycle || e instanceof RangeError || e instanceof TypeError) return keep;
      throw e;
    } finally { this.stale = outer; this.pin = pin; }
  }

  /** 원본 그대로일 때, 저장된 값이 나오는가 */
  prove(s: SheetData, r: number, c: number): boolean {
    const src = this.src(s, `${r}:${c}`), x = src && this.info(s, src.raw);
    this.why = '읽기';
    if (!x?.node) return false;
    this.pin = { s, r, c };
    this.stale = false;
    let got: Scalar;
    try { got = this.scalar(this.ev(x.node)); } catch (e) {
      if (!(e instanceof Thrown)) { this.why = (e as Error).message; return false; }
      got = e.e;
    }
    this.why = `${show(got ?? 0)} ≠ ${show(srcVal(src!))}`;
    // 수익률 함수는 엑셀도 조금씩 다가가며 풀어 소수 8째 자리쯤에서 멈춘다
    if (!this.stale && /\b(?:X?IRR|RATE)\(/i.test(src!.raw) && typeof got === 'number' && typeof src!.v === 'number' && Math.abs(got - src!.v) < 1e-7) return true;
    return !this.stale && same(got ?? 0, srcVal(src!));
  }

  // ── 나무 풀기
  private read(s: SheetData, r: number, c: number): Scalar {
    const o = this.get(s, r, c);
    if (o.stale) this.stale = true;
    return o.v;
  }
  private mat(v: Val): Mat {
    if (v instanceof RefV) {
      const { s, r1, c1, r2, c2 } = v.a, [ur, uc] = this.size(s);
      const R = r2 === MAXR ? Math.max(r1, ur) : r2, C = c2 === MAXC ? Math.max(c1, uc) : c2;
      if ((R - r1 + 1) * (C - c1 + 1) > 3e6) no('너무 넓음');
      const out: Mat = [];
      for (let r = r1; r <= R; r++) {
        const row: Scalar[] = [];
        for (let c = c1; c <= C; c++) row.push(this.read(s, r, c));
        out.push(row);
      }
      return out;
    }
    return Array.isArray(v) ? v : [[v]];
  }
  private scalar(v: Val): Scalar {
    if (v instanceof RefV) {
      const a = v.a, { r: pr, c: pc } = this.pin;
      let r = a.r1, c = a.c1;
      if (a.r1 !== a.r2 || a.c1 !== a.c2) {
        if (a.c1 === a.c2 && pr >= a.r1 && pr <= a.r2) r = pr;
        else if (a.r1 === a.r2 && pc >= a.c1 && pc <= a.c2) c = pc;
        else return VALUE;
      }
      return this.read(a.s, r, c);
    }
    return Array.isArray(v) ? v[0]?.[0] ?? null : v;
  }
  private ev(n: Node): Val {
    switch (n.t) {
      case 'v': return n.v;
      case 'ext': return no('다른 파일');
      case 'arr': return n.rows.map((r) => r.map((x) => this.scalar(this.ev(x))));
      case 'ref': {
        const t = this.span(n, this.pin.s);
        if (!t.length) return no('없는 시트');
        const at = (s: SheetData) => new RefV({ s, r1: n.r1, c1: n.c1, r2: n.r2, c2: n.c2 });
        return n.sh2 === undefined ? at(t[0]) : t.flatMap((s) => this.mat(at(s)));
      }
      case 'name': {
        const v = this.locals.get(n.n);
        if (v !== undefined) return v;
        const t = this.nameNode(n, this.pin.s);
        return t ? this.ev(t) : no(`이름 ${n.n}`);
      }
      case 'un': {
        const v = this.ev(n.x);
        if (n.op === '+') return v;
        return this.map1(v, (x) => n.op === '-' ? 0 - num(x) : num(x) / 100);
      }
      case 'bin': {
        const l = this.ev(n.l), r = this.ev(n.r);
        if (n.op !== ':') return this.map2(l, r, (x, y) => op2(n.op, x, y));
        if (!(l instanceof RefV) || !(r instanceof RefV) || l.a.s !== r.a.s) return no(':');
        const a = l.a, b = r.a;
        return new RefV({ s: a.s, r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) });
      }
      case 'fn': return this.call(n.n, n.a);
    }
  }
  private one(v: Val) {
    return v instanceof RefV ? v.a.r1 === v.a.r2 && v.a.c1 === v.a.c2 : !Array.isArray(v) || (v.length === 1 && v[0].length === 1);
  }
  private guard(f: () => Scalar): Scalar {
    try {
      const o = f();
      return typeof o === 'number' && !Number.isFinite(o) ? NUM : o;
    } catch (e) { if (e instanceof Thrown) return e.e; throw e; }
  }
  private spread(vs: Val[], f: (...x: Scalar[]) => Scalar): Val {
    if (vs.every((v) => this.one(v))) return this.guard(() => f(...vs.map((v) => this.scalar(v))));
    const ms = vs.map((v) => this.mat(v));
    const R = Math.max(...ms.map((m) => m.length)), C = Math.max(...ms.map((m) => m[0].length));
    const at = (m: Mat, r: number, c: number) => { const row = m.length === 1 ? m[0] : m[r]; return row === undefined ? NA : row.length === 1 ? row[0] : c < row.length ? row[c] : NA; };
    return Array.from({ length: R }, (_, r) => Array.from({ length: C }, (_, c) => this.guard(() => f(...ms.map((m) => at(m, r, c))))));
  }
  private map1(v: Val, f: (x: Scalar) => Scalar): Val { return this.spread([v], (x) => isErr(x) ? x : f(x)); }
  private map2(a: Val, b: Val, f: (x: Scalar, y: Scalar) => Scalar): Val { return this.spread([a, b], f); }
  private attempt(n: Node | null): Val {
    try { return n ? this.ev(n) : null; } catch (e) { if (e instanceof Thrown) return e.e; throw e; }
  }

  /** 숫자 모으기: 범위 속 글자·참거짓은 건너뛰고, 직접 쓴 것은 숫자로 바꾼다 */
  private nums(a: (Node | null)[]): number[] {
    const out: number[] = [];
    for (const n of a) {
      const v = n ? this.ev(n) : 0;
      if (v instanceof RefV || Array.isArray(v)) {
        for (const r of this.mat(v)) for (const x of r) if (typeof x === 'number') out.push(x); else if (isErr(x)) fail(x);
      } else out.push(num(v));
    }
    return out;
  }
  private flat(a: (Node | null)[]): Scalar[] { return a.flatMap((n) => n ? this.mat(this.ev(n)).flat() : [null]); }

  private call(f: string, a: (Node | null)[]): Val {
    const has = (i: number) => i < a.length && a[i] !== null;
    const val = (i: number): Val => has(i) ? this.ev(a[i]!) : null;
    const sc = (i: number): Scalar => this.scalar(val(i));
    const N = (i: number): number => num(sc(i));
    const M = (i: number): Mat => this.mat(val(i));
    const lift = (g: (...x: Scalar[]) => Scalar, k = a.length): Val =>
      this.spread(Array.from({ length: k }, (_, i) => val(i)), (...x) => x.find(isErr) ?? g(...x));
    const n1 = (g: (x: number) => number) => lift((x) => g(num(x)), 1);
    const n2 = (g: (x: number, y: number) => number, d = 0) => lift((x, y) => g(num(x), y === undefined ? d : num(y)), Math.min(2, a.length));
    const ref = (i: number): Ref => { const v = val(i); return v instanceof RefV ? v.a : isErr(v) ? fail(v) : no('범위 아님'); };

    switch (f) {
      // ── 갈림
      case 'IF': {
        const c = val(0);
        const yes = () => a.length > 1 ? (a[1] ? val(1) : 0) : true, nope = () => a.length > 2 ? (a[2] ? val(2) : 0) : false;
        if (this.one(c)) return bool(this.scalar(c)) ? yes() : nope();
        return this.spread([c, yes(), nope()], (t, x, y) => isErr(t) ? t : bool(t) ? x : y);
      }
      case 'IFERROR': case 'IFNA': {
        const bad = (x: Scalar) => isErr(x) && (f === 'IFERROR' || x.code === '#N/A');
        const v = this.attempt(a[0]);
        if (this.one(v)) { const x = this.scalar(v); return bad(x) ? (has(1) ? val(1) : 0) : x ?? 0; }
        return this.spread([v, val(1)], (x, y) => bad(x) ? y : x);
      }
      case 'IFS':
        for (let i = 0; i + 1 < a.length; i += 2) if (bool(sc(i))) return val(i + 1);
        return NA;
      case 'SWITCH': {
        const x = sc(0);
        if (isErr(x)) return x;
        let i = 1;
        for (; i + 1 < a.length; i += 2) if (cmp(x, sc(i)) === 0) return val(i + 1);
        return i < a.length ? val(i) : NA;
      }
      case 'CHOOSE': { const i = Math.trunc(N(0)); return i < 1 || i >= a.length ? VALUE : val(i); }
      case 'LET': {
        const keep = this.locals;
        this.locals = new Map(keep);
        try {
          for (let i = 0; i + 1 < a.length; i += 2) { const k = a[i]; if (k?.t !== 'name') return no('LET'); this.locals.set(k.n, val(i + 1)); }
          const v = val(a.length - 1);
          return v;
        } finally { this.locals = keep; }
      }
      case 'AND': case 'OR': case 'XOR': {
        let t = 0, k = 0;
        for (const n of a) {
          const v = n ? this.ev(n) : null, many = v instanceof RefV || Array.isArray(v);
          for (const x of this.mat(v).flat()) {
            if (isErr(x)) return x;
            if (many && (x === null || typeof x === 'string')) continue;
            k++;
            if (bool(x)) t++;
          }
        }
        return !k ? VALUE : f === 'AND' ? t === k : f === 'OR' ? t > 0 : t % 2 === 1;
      }
      case 'NOT': return lift((x) => !bool(x));
      case 'TRUE': return true;
      case 'FALSE': return false;
      case 'NA': return NA;

      // ── 모으기
      case 'SUM': return sum(this.nums(a));
      case 'AVERAGE': { const x = this.nums(a); return x.length ? sum(x) / x.length : DIV0; }
      case 'MAX': { const x = this.nums(a); return x.length ? x.reduce((p, q) => Math.max(p, q)) : 0; }
      case 'MIN': { const x = this.nums(a); return x.length ? x.reduce((p, q) => Math.min(p, q)) : 0; }
      case 'PRODUCT': { const x = this.nums(a); return x.length ? x.reduce((p, q) => p * q, 1) : 0; }
      case 'SUMSQ': return sum(this.nums(a).map((x) => x * x));
      case 'COUNT': {
        let k = 0;
        for (const n of a) {
          const v = n ? this.ev(n) : 0;
          if (v instanceof RefV || Array.isArray(v)) k += this.mat(v).flat().filter((x) => typeof x === 'number').length;
          else if (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && textNum(v) !== null)) k++;
        }
        return k;
      }
      case 'COUNTA': return this.flat(a).filter((x) => x !== null).length;
      case 'COUNTBLANK': {
        const q = ref(0), all = (q.r2 - q.r1 + 1) * (q.c2 - q.c1 + 1);
        return all - this.mat(new RefV(q)).flat().filter((x) => x !== null && x !== '').length;
      }
      case 'MEDIAN': {
        const x = this.nums(a).sort((p, q) => p - q), m = x.length >> 1;
        return !x.length ? NUM : x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
      }
      case 'LARGE': case 'SMALL': {
        const x = this.nums([a[0]]).sort((p, q) => f === 'LARGE' ? q - p : p - q);
        return this.map1(val(1), (k) => x[Math.ceil(num(k)) - 1] ?? NUM);
      }
      case 'RANK': case 'RANK.EQ': {
        const x = N(0), l = this.nums([a[1]]), up = has(2) && N(2) !== 0;
        return l.some((q) => cmp(q, x) === 0) ? 1 + l.filter((q) => up ? cmp(q, x) < 0 : cmp(q, x) > 0).length : NA;
      }
      case 'STDEV': case 'STDEV.S': case 'VAR': case 'VAR.S': case 'STDEVP': case 'STDEV.P': case 'VARP': case 'VAR.P': {
        const x = this.nums(a), d = x.length - (f.endsWith('P') ? 0 : 1);
        if (d <= 0) return DIV0;
        const m = sum(x) / x.length, v = sum(x.map((q) => (q - m) ** 2)) / d;
        return f.startsWith('STDEV') ? Math.sqrt(v) : v;
      }
      case 'SUBTOTAL': return this.subtotal(a);
      case 'SUMPRODUCT': {
        const ms = a.map((_, i) => M(i)), R = ms[0].length, C = ms[0][0].length, o: number[] = [];
        if (ms.some((m) => m.length !== R || m[0].length !== C)) return VALUE;
        for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
          let p = 1;
          for (const m of ms) { const x = m[r][c]; if (isErr(x)) return x; p *= typeof x === 'number' ? x : 0; }
          o.push(p);
        }
        return sum(o);
      }
      case 'COUNTIF': case 'SUMIF': case 'AVERAGEIF': case 'COUNTIFS': case 'SUMIFS': case 'AVERAGEIFS': case 'MAXIFS': case 'MINIFS': return this.ifs(f, a);

      // ── 찾기
      case 'VLOOKUP': case 'HLOOKUP': {
        const m = M(1), t = f === 'VLOOKUP' ? m : m[0].map((_, i) => m.map((r) => r[i]));
        const k = Math.trunc(N(2)), near = a.length < 4 || (has(3) && bool(sc(3)));
        if (k < 1) return VALUE;
        if (k > t[0].length) return REF;
        const col = t.map((r) => r[0]);
        return this.map1(val(0), (x) => { const i = this.find(x, col, near ? 1 : 0); return i < 0 ? NA : t[i][k - 1] ?? 0; });
      }
      case 'MATCH': {
        const l = M(1).flat(), how = a.length > 2 ? (has(2) ? Math.sign(N(2)) : 0) : 1;
        return this.map1(val(0), (x) => { const i = this.find(x, l, how); return i < 0 ? NA : i + 1; });
      }
      case 'XMATCH': {
        const how = has(2) ? N(2) : 0;
        if (has(3) && N(3) !== 1) return no(f);
        const i = this.xfind(sc(0), M(1).flat(), how);
        return i < 0 ? NA : i + 1;
      }
      case 'XLOOKUP': {
        const x = sc(0);
        if (isErr(x)) return x;
        const look = M(1), res = M(2), how = has(4) ? N(4) : 0, dir = has(5) ? N(5) : 1;
        if (Math.abs(dir) !== 1) return no(f);
        const l = look.flat();
        if (dir < 0) l.reverse();
        let i = this.xfind(x, l, how);
        if (i < 0) return has(3) ? val(3) : NA;
        if (dir < 0) i = l.length - 1 - i;
        return look.length > 1 || look[0].length === 1 ? [res[i] ?? [REF]] : res.map((r) => [r[i] ?? null]);
      }
      case 'LOOKUP': {
        const m = M(1), x = sc(0);
        if (isErr(x)) return x;
        const byRow = m[0].length > m.length, l = byRow ? m[0] : m.map((r) => r[0]);
        const i = this.find(x, l, 1);
        if (i < 0) return NA;
        if (has(2)) return M(2).flat()[i] ?? 0;
        return byRow ? m[m.length - 1][i] : m[i][m[0].length - 1];
      }
      case 'INDEX': {
        const v = val(0);
        if (isErr(v)) return v;
        if (has(3)) return no('INDEX 4');
        let r = has(1) ? Math.trunc(N(1)) : 0, c = has(2) ? Math.trunc(N(2)) : 0;
        if (r < 0 || c < 0) return VALUE;
        if (v instanceof RefV) {
          const q = v.a, R = q.r2 - q.r1 + 1, C = q.c2 - q.c1 + 1;
          if (a.length === 2 && R === 1) { c = r; r = 0; }
          if (r > R || c > C) return REF;
          return new RefV({ s: q.s, r1: r ? q.r1 + r - 1 : q.r1, r2: r ? q.r1 + r - 1 : q.r2, c1: c ? q.c1 + c - 1 : q.c1, c2: c ? q.c1 + c - 1 : q.c2 });
        }
        const m = this.mat(v);
        if (a.length === 2 && m.length === 1) { c = r; r = 0; }
        if (r > m.length || c > m[0].length) return REF;
        const rows = r ? [m[r - 1]] : m;
        return c ? rows.map((x) => [x[c - 1]]) : rows;
      }
      case 'OFFSET': {
        const q = ref(0), r = q.r1 + Math.trunc(N(1)), c = q.c1 + Math.trunc(N(2));
        const h = has(3) ? Math.trunc(N(3)) : q.r2 - q.r1 + 1, w = has(4) ? Math.trunc(N(4)) : q.c2 - q.c1 + 1;
        if (!h || !w) return REF;
        const b = { s: q.s, r1: h > 0 ? r : r + h + 1, r2: h > 0 ? r + h - 1 : r, c1: w > 0 ? c : c + w + 1, c2: w > 0 ? c + w - 1 : c };
        return b.r1 < 0 || b.c1 < 0 || b.r2 > MAXR || b.c2 > MAXC ? REF : new RefV(b);
      }
      case 'INDIRECT': {
        if (has(1) && !bool(sc(1))) return no('R1C1');
        const n = parseFormula(str(sc(0)).trim());
        return n && (n.t === 'ref' || n.t === 'name') ? this.ev(n) : no(f);
      }
      case 'ROW': {
        if (!a.length) return this.pin.r + 1;
        const q = ref(0);
        return q.r1 === q.r2 ? q.r1 + 1 : Array.from({ length: Math.min(q.r2, Math.max(q.r1, this.size(q.s)[0])) - q.r1 + 1 }, (_, i) => [q.r1 + 1 + i]);
      }
      case 'COLUMN': {
        if (!a.length) return this.pin.c + 1;
        const q = ref(0);
        return q.c1 === q.c2 ? q.c1 + 1 : [Array.from({ length: Math.min(q.c2, Math.max(q.c1, this.size(q.s)[1])) - q.c1 + 1 }, (_, i) => q.c1 + 1 + i)];
      }
      case 'ROWS': { const v = val(0); return v instanceof RefV ? v.a.r2 - v.a.r1 + 1 : this.mat(v).length; }
      case 'COLUMNS': { const v = val(0); return v instanceof RefV ? v.a.c2 - v.a.c1 + 1 : this.mat(v)[0].length; }
      case 'TRANSPOSE': { const m = M(0); return m[0].map((_, i) => m.map((r) => r[i] ?? 0)); }
      case 'HYPERLINK': return val(has(1) ? 1 : 0);

      // ── 어떤 값인지
      case 'ISBLANK': return this.is(val(0), (x) => x === null);
      case 'ISNUMBER': return this.is(this.attempt(a[0]), (x) => typeof x === 'number');
      case 'ISTEXT': return this.is(this.attempt(a[0]), (x) => typeof x === 'string');
      case 'ISNONTEXT': return this.is(this.attempt(a[0]), (x) => typeof x !== 'string');
      case 'ISLOGICAL': return this.is(this.attempt(a[0]), (x) => typeof x === 'boolean');
      case 'ISERROR': return this.is(this.attempt(a[0]), isErr);
      case 'ISNA': return this.is(this.attempt(a[0]), (x) => isErr(x) && x.code === '#N/A');
      case 'ISERR': return this.is(this.attempt(a[0]), (x) => isErr(x) && x.code !== '#N/A');
      case 'ISREF': return val(0) instanceof RefV;
      case 'ISEVEN': return lift((x) => Math.trunc(num(x)) % 2 === 0);
      case 'ISODD': return lift((x) => Math.trunc(num(x)) % 2 !== 0);
      case 'N': return this.map1(val(0), (x) => typeof x === 'number' ? x : x === true ? 1 : 0);
      case 'T': return this.map1(val(0), (x) => typeof x === 'string' ? x : '');

      // ── 숫자
      case 'ABS': return n1(Math.abs);
      case 'INT': return n1((x) => Math.floor(p15(x)));
      case 'SIGN': return n1(Math.sign);
      case 'SQRT': return n1((x) => x < 0 ? fail(NUM) : Math.sqrt(x));
      case 'EXP': return n1(Math.exp);
      case 'LN': return n1((x) => x <= 0 ? fail(NUM) : Math.log(x));
      case 'LOG10': return n1((x) => x <= 0 ? fail(NUM) : Math.log10(x));
      case 'LOG': return n2((x, b) => x <= 0 ? fail(NUM) : b === 10 ? Math.log10(x) : Math.log(x) / Math.log(b), 10);
      case 'POWER': return lift((x, y) => op2('^', x, y));
      case 'PI': return Math.PI;
      case 'MOD': return n2((x, y) => y === 0 ? fail(DIV0) : p15(x - y * Math.floor(p15(x / y))));
      case 'QUOTIENT': return n2((x, y) => y === 0 ? fail(DIV0) : Math.trunc(x / y));
      case 'ROUND': return n2((x, k) => roundTo(x, k, 'r'));
      case 'ROUNDUP': return n2((x, k) => roundTo(x, k, 'u'));
      case 'ROUNDDOWN': case 'TRUNC': return n2((x, k) => roundTo(x, k, 'd'));
      case 'MROUND': return n2((x, y) => y === 0 ? 0 : x * y < 0 ? fail(NUM) : y * Math.round(p15(x / y)));
      case 'CEILING': case 'CEILING.MATH': case 'CEILING.PRECISE': case 'FLOOR': case 'FLOOR.MATH': case 'FLOOR.PRECISE':
        return lift((x, y, z) => {
          const p = num(x), g = Math.abs(y === undefined ? 1 : num(y));
          if (z !== undefined || p < 0) return no(f); // 음수는 판마다 규칙이 달라 원래 값을 둔다
          return g === 0 ? 0 : g * (f[0] === 'C' ? Math.ceil(p15(p / g)) : Math.floor(p15(p / g)));
        });
      case 'RAND': return Math.random();
      case 'RANDBETWEEN': { const x = Math.ceil(N(0)), y = Math.floor(N(1)); return x + Math.floor(Math.random() * (y - x + 1)); }

      // ── 글자
      case 'LEN': return lift((x) => str(x).length);
      case 'LEFT': return lift((x, k) => { const q = k === undefined ? 1 : Math.trunc(num(k)); return q < 0 ? VALUE : str(x).slice(0, q); });
      case 'RIGHT': return lift((x, k) => { const q = k === undefined ? 1 : Math.trunc(num(k)); return q < 0 ? VALUE : q === 0 ? '' : str(x).slice(-q); });
      case 'MID': return lift((x, i, k) => { const p = Math.trunc(num(i)), q = Math.trunc(num(k)); return p < 1 || q < 0 ? VALUE : str(x).slice(p - 1, p - 1 + q); });
      case 'UPPER': return lift((x) => str(x).toUpperCase());
      case 'LOWER': return lift((x) => str(x).toLowerCase());
      case 'TRIM': return lift((x) => str(x).replace(/^ +| +$/g, '').replace(/ +/g, ' '));
      case 'EXACT': return lift((x, y) => str(x) === str(y));
      case 'CONCAT': return this.flat(a).map(str).join('');
      case 'CONCATENATE': return lift((...x) => x.map(str).join(''));
      case 'TEXTJOIN': { const d = str(sc(0)), skip = bool(sc(1)); return this.flat(a.slice(2)).map(str).filter((x) => !skip || x !== '').join(d); }
      case 'SUBSTITUTE': return lift((x, o, w, k) => {
        const s = str(x), p = str(o), q = str(w);
        if (!p) return s;
        if (k === undefined) return s.split(p).join(q);
        let i = -1;
        for (let t = Math.trunc(num(k)); t > 0; t--) { i = s.indexOf(p, i + 1); if (i < 0) return s; }
        return s.slice(0, i) + q + s.slice(i + p.length);
      });
      case 'REPLACE': return lift((x, i, k, w) => { const s = str(x), p = Math.trunc(num(i)) - 1; return p < 0 ? VALUE : s.slice(0, p) + str(w) + s.slice(p + Math.trunc(num(k))); });
      case 'FIND': return lift((p, x, i) => { const k = str(x).indexOf(str(p), i === undefined ? 0 : num(i) - 1); return k < 0 ? VALUE : k + 1; });
      case 'SEARCH': return lift((p, x, i) => { const b = i === undefined ? 0 : num(i) - 1, m = wildcard(str(p), false).exec(str(x).slice(b)); return m ? m.index + b + 1 : VALUE; });
      case 'REPT': return lift((x, k) => str(x).repeat(Math.max(0, Math.trunc(num(k)))));
      case 'CHAR': return lift((x) => { const k = num(x); return k > 0 && k < 128 ? String.fromCharCode(k) : no(f); });
      case 'CODE': return lift((x) => { const k = str(x).charCodeAt(0); return k < 128 ? k : no(f); });
      case 'UNICHAR': return lift((x) => String.fromCodePoint(num(x)));
      case 'UNICODE': return lift((x) => str(x).codePointAt(0) ?? VALUE);
      case 'VALUE': return lift((x) => num(x === '' ? VALUE : x));
      case 'TEXT': return lift((x, y) => this.text(x, str(y)));

      // ── 날짜
      case 'TODAY': return Math.floor(nowSerial());
      case 'NOW': return nowSerial();
      case 'DATE': return lift((y, m, d) => { let Y = Math.trunc(num(y)); if (Y < 1900) Y += 1900; const o = serial(Y, Math.trunc(num(m)), Math.trunc(num(d))); return o < 0 ? NUM : o; });
      case 'YEAR': return lift((x) => ymd(num(x)).y);
      case 'MONTH': return lift((x) => ymd(num(x)).m);
      case 'DAY': return lift((x) => ymd(num(x)).d);
      case 'HOUR': return n1((x) => Math.floor(Math.round((x - Math.floor(x)) * 86400) / 3600) % 24);
      case 'MINUTE': return n1((x) => Math.floor(Math.round((x - Math.floor(x)) * 86400) / 60) % 60);
      case 'SECOND': return n1((x) => Math.round((x - Math.floor(x)) * 86400) % 60);
      case 'TIME': return lift((h, m, s) => ((num(h) * 3600 + num(m) * 60 + num(s)) / 86400) % 1);
      case 'EDATE': return n2((x, k) => addMonths(x, k));
      case 'EOMONTH': return n2((x, k) => addMonths(x, k, true));
      case 'DATEVALUE': return lift((x) => Math.floor(num(str(x))));
      case 'DAYS360': return lift((x, y, eu) => {
        const a = ymd(num(x)), b = ymd(num(y));
        const last = (q: { y: number; m: number; d: number }) => q.m === 2 && q.d === new Date(Date.UTC(q.y, 2, 0)).getUTCDate();
        if (eu !== undefined && eu !== null && num(eu)) { a.d = Math.min(30, a.d); b.d = Math.min(30, b.d); }
        else {
          if (last(a)) a.d = 30;
          if (a.d === 31) a.d = 30;
          if (b.d === 31) { if (a.d < 30) { b.d = 1; if (++b.m > 12) { b.m = 1; b.y++; } } else b.d = 30; }
        }
        return (b.y - a.y) * 360 + (b.m - a.m) * 30 + b.d - a.d;
      });
      case 'DAYS': return n2((x, y) => Math.floor(x) - Math.floor(y));
      case 'WEEKDAY': return n2((x, k) => { const w = weekday(x); return k === 1 ? w + 1 : k === 2 ? (w + 6) % 7 + 1 : k === 3 ? (w + 6) % 7 : no(f); }, 1);
      case 'DATEDIF': return lift((x, y, u) => {
        const p = Math.floor(num(x)), q = Math.floor(num(y));
        if (p > q) return NUM;
        const A = ymd(p), B = ymd(q), mon = (B.y - A.y) * 12 + B.m - A.m - (B.d < A.d ? 1 : 0);
        switch (str(u).toUpperCase()) { case 'D': return q - p; case 'M': return mon; case 'Y': return Math.floor(mon / 12); case 'YM': return mon % 12; default: return no(f); }
      });
      case 'YEARFRAC': return lift((x, y, b) => this.yearfrac(num(x), num(y), b === undefined ? 0 : num(b)));
      case 'NETWORKDAYS': {
        const x = Math.floor(N(0)), y = Math.floor(N(1)), off = new Set(has(2) ? this.nums([a[2]]).map(Math.floor) : []);
        let k = 0;
        if (Math.abs(x - y) > 200000) return no(f);
        for (let d = Math.min(x, y); d <= Math.max(x, y); d++) if (weekday(d) % 6 !== 0 && !off.has(d)) k++;
        return x > y ? -k : k;
      }
      case 'WORKDAY': {
        let d = Math.floor(N(0)), k = Math.trunc(N(1));
        const st = Math.sign(k), off = new Set(has(2) ? this.nums([a[2]]).map(Math.floor) : []);
        if (Math.abs(k) > 200000) return no(f);
        for (k = Math.abs(k); k > 0;) { d += st; if (weekday(d) % 6 !== 0 && !off.has(d)) k--; }
        return d;
      }

      // ── 돈
      case 'NPV': { const r = N(0); return sum(this.nums(a.slice(1)).map((x, i) => x / (1 + r) ** (i + 1))); }
      case 'IRR': { const x = this.nums([a[0]]); return this.root((r) => sum(x.map((v, i) => v / (1 + r) ** i)), has(1) ? N(1) : 0.1, x); }
      case 'XNPV': case 'XIRR': {
        const irr = f === 'XIRR', x = this.nums([a[irr ? 0 : 1]]), d = this.nums([a[irr ? 1 : 2]]);
        if (x.length !== d.length || !x.length) return NUM;
        const g = (r: number) => sum(x.map((v, i) => v / (1 + r) ** ((d[i] - d[0]) / 365)));
        return irr ? this.root(g, has(2) ? N(2) : 0.1, x) : g(N(0));
      }
    }
    return this.lib(f, a);
  }

  private is(v: Val, g: (x: Scalar) => boolean): Val { return this.one(v) ? g(this.scalar(v)) : this.mat(v).map((r) => r.map(g)); }

  private root(f: (r: number) => number, guess: number, x: number[]): Scalar {
    if (!x.some((v) => v > 0) || !x.some((v) => v < 0)) return NUM;
    const small = 1e-9 * Math.max(...x.map(Math.abs));
    let r = guess;
    for (let i = 0; i < 100; i++) {
      const y = f(r), h = Math.max(1e-7, Math.abs(r) * 1e-7), d = (f(r + h) - f(r - h)) / (2 * h);
      if (!Number.isFinite(d) || d === 0) break;
      let n = r - y / d;
      if (n <= -1) n = (r - 1) / 2;
      if (Math.abs(n - r) < 1e-13 * Math.max(1, Math.abs(n))) { r = n; break; }
      r = n;
    }
    return Math.abs(f(r)) <= small ? r : no('IRR');
  }

  private yearfrac(p: number, q: number, b: number): Scalar {
    p = Math.floor(p);
    q = Math.floor(q);
    if (p > q) [p, q] = [q, p];
    if (b === 2) return (q - p) / 360;
    if (b === 3) return (q - p) / 365;
    const A = ymd(p), B = ymd(q);
    if (b === 0 || b === 4) {
      let d1 = A.d, d2 = B.d;
      if (b === 0) {
        const feb = (k: { y: number; m: number; d: number }) => k.m === 2 && k.d === lastDay(k.y, 2);
        if (feb(A) && feb(B)) d2 = 30;
        if (feb(A)) d1 = 30;
        if (d2 === 31 && d1 >= 30) d2 = 30;
        if (d1 === 31) d1 = 30;
      } else { d1 = Math.min(30, d1); d2 = Math.min(30, d2); }
      return ((B.y - A.y) * 360 + (B.m - A.m) * 30 + d2 - d1) / 360;
    }
    if (b !== 1) return no('YEARFRAC');
    const leap = (y: number) => lastDay(y, 2) === 29;
    if (B.y === A.y || (B.y === A.y + 1 && (B.m < A.m || (B.m === A.m && B.d <= A.d)))) {
      const long = A.y === B.y ? leap(A.y) : (leap(A.y) && p <= serial(A.y, 2, 29)) || (leap(B.y) && q >= serial(B.y, 2, 29));
      return (q - p) / (long ? 366 : 365);
    }
    let t = 0;
    for (let y = A.y; y <= B.y; y++) t += leap(y) ? 366 : 365;
    return (q - p) / (t / (B.y - A.y + 1));
  }

  private text(x: Scalar, fmt: string): Scalar {
    if (typeof x === 'boolean') return str(x);
    if (fmt === '') return '';
    const n = typeof x === 'string' ? textNum(x) : num(x);
    if (/^a{3,4}$/i.test(fmt) && n !== null) return '일월화수목금토'[weekday(n)] + (fmt.length === 4 ? '요일' : '');
    if (/\[\$|\[DBNum|aaa/i.test(fmt)) return no('TEXT 모양');
    try { return SSF.format(fmt, n === null ? x : n); } catch { return no('TEXT 모양'); }
  }

  private find(x: Scalar, l: Scalar[], how: number): number {
    if (isErr(x)) return fail(x);
    if (x === null) x = 0;
    const ok = (v: Scalar) => v !== null && !isErr(v) && rank(v) === rank(x);
    if (how === 0) {
      const w = typeof x === 'string' && /[*?~]/.test(x) ? wildcard(x) : null;
      return l.findIndex((v) => ok(v) && (w ? w.test(v as string) : cmp(v, x) === 0));
    }
    let o = -1;
    if (how < 0) {
      for (let i = 0; i < l.length; i++) if (ok(l[i])) { if (cmp(l[i], x) < 0) break; o = i; }
      return o;
    }
    let lo = 0, hi = l.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let j = mid;
      while (j <= hi && !ok(l[j])) j++;
      if (j > hi) hi = mid - 1;
      else if (cmp(l[j], x) <= 0) { o = j; lo = j + 1; } else hi = mid - 1;
    }
    return o;
  }
  private xfind(x: Scalar, l: Scalar[], how: number): number {
    if (how === 2) return this.find(x, l, 0);
    const ok = (v: Scalar) => v !== null && !isErr(v) && x !== null && rank(v) === rank(x);
    const hit = l.findIndex((v) => v === null ? x === null || x === '' : ok(v) && cmp(v, x) === 0);
    if (hit >= 0 || how === 0 || x === null) return hit;
    let o = -1;
    l.forEach((v, i) => {
      if (!ok(v)) return;
      const d = cmp(v, x);
      if ((how < 0 ? d < 0 : d > 0) && (o < 0 || (how < 0 ? cmp(v, l[o]) > 0 : cmp(v, l[o]) < 0))) o = i;
    });
    return o;
  }

  private subtotal(a: (Node | null)[]): Val {
    const x: Scalar[] = [];
    const g = ['', 'AVERAGE', 'COUNT', 'COUNTA', 'MAX', 'MIN', 'PRODUCT', 'STDEV', 'STDEVP', 'SUM', 'VAR', 'VARP'][num(this.scalar(this.ev(a[0]!))) % 100];
    if (!g) return VALUE;
    for (const n of a.slice(1)) {
      const v = this.ev(n!);
      if (!(v instanceof RefV)) return VALUE;
      const q = v.a, [ur, uc] = this.size(q.s);
      for (let r = q.r1; r <= Math.min(q.r2, ur); r++) for (let c = q.c1; c <= Math.min(q.c2, uc); c++) {
        const raw = q.s.cells[`${r}:${c}`]?.raw;
        if (raw === undefined || (isFormula(raw) && /(^|[^A-Z.])(SUBTOTAL|AGGREGATE)\(/i.test(raw))) continue;
        x.push(this.read(q.s, r, c));
      }
    }
    return this.call(g, [{ t: 'arr', rows: [x.map((v): Node => ({ t: 'v', v }))] }]);
  }

  private ifs(f: string, a: (Node | null)[]): Val {
    const area = (n: Node | null): Ref => { const v = n ? this.ev(n) : null; return v instanceof RefV ? v.a : no('범위 아님'); };
    const multi = f.endsWith('S'), head = multi && f !== 'COUNTIFS' ? 1 : 0;
    const conds: { a: Ref; c: Val }[] = [];
    if (multi) for (let i = head; i + 1 < a.length; i += 2) conds.push({ a: area(a[i]), c: a[i + 1] ? this.ev(a[i + 1]!) : null });
    else conds.push({ a: area(a[0]), c: a[1] ? this.ev(a[1]) : null });
    const q = conds[0].a, h = q.r2 - q.r1, w = q.c2 - q.c1;
    const fits = (x: Ref) => x.r2 - x.r1 === h && x.c2 - x.c1 === w;
    if (!conds.every((x) => fits(x.a))) return VALUE;
    let t = head ? area(a[0]) : !multi && a[2] ? area(a[2]) : q;
    if (multi && !fits(t)) return VALUE;
    t = { ...t, r2: t.r1 + h, c2: t.c1 + w };
    let R = 0, C = 0;
    for (const x of [...conds.map((z) => z.a), t]) {
      const [ur, uc] = this.size(x.s);
      R = Math.max(R, Math.min(h, ur - x.r1));
      C = Math.max(C, Math.min(w, uc - x.c1));
    }
    const counting = f.startsWith('COUNT');
    const run = (cs: Scalar[]): Scalar => {
      const ts = cs.map(criteria), o: number[] = [];
      let k = 0;
      for (let r = 0; r <= R; r++) for (let c = 0; c <= C; c++) {
        if (!ts.every((g, i) => g(this.read(conds[i].a.s, conds[i].a.r1 + r, conds[i].a.c1 + c)))) continue;
        k++;
        if (counting) continue;
        const v = this.read(t.s, t.r1 + r, t.c1 + c);
        if (isErr(v)) return v;
        if (typeof v === 'number') o.push(v);
      }
      if (counting) return ts.every((g) => g(null)) ? k + (h + 1) * (w + 1) - (R + 1) * (C + 1) : k;
      if (f.startsWith('SUM')) return sum(o);
      if (f.startsWith('AVERAGE')) return o.length ? sum(o) / o.length : DIV0;
      return o.length ? o.reduce((p, v) => f === 'MAXIFS' ? Math.max(p, v) : Math.min(p, v)) : 0;
    };
    return this.spread(conds.map((x) => x.c), (...cs) => run(cs));
  }

  /** 나머지 함수는 formulajs에 맡긴다(믿을 만한 것만 골라서) */
  private lib(f: string, a: (Node | null)[]): Val {
    if (!LIB.has(f)) return no(f);
    let g: unknown = FX;
    for (const p of f.split('.')) g = (g as Record<string, unknown> | undefined)?.[p];
    if (typeof g !== 'function') return no(f);
    const cv = (x: Scalar) => isErr(x) ? fail(x) : x;
    const args = a.map((n) => {
      if (!n) return undefined;
      const v = this.ev(n);
      return this.one(v) ? cv(this.scalar(v)) : this.mat(v).map((r) => r.map(cv));
    });
    const o = (g as (...x: unknown[]) => unknown)(...args);
    if (o instanceof Error) return E(o.message);
    if (typeof o === 'number') return Number.isFinite(o) ? o : NUM;
    return typeof o === 'string' || typeof o === 'boolean' ? o : no(f);
  }
}

const LIB = new Set(('ACOS ACOSH ASIN ASINH ATAN ATAN2 ATANH AVEDEV AVERAGEA BASE BIN2DEC BIN2HEX CLEAN COMBIN CONVERT CORREL COS COSH COVARIANCE.P COVARIANCE.S '
  + 'CUMIPMT CUMPRINC DB DDB DEC2BIN DEC2HEX DECIMAL DEGREES DEVSQ EFFECT EVEN FACT FORECAST FV FVSCHEDULE GCD GEOMEAN HARMEAN HEX2DEC INTERCEPT IPMT KURT LCM MAXA MINA MIRR '
  + 'NOMINAL NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NPER ODD PEARSON PERCENTILE PERCENTILE.EXC PERCENTILE.INC PMT PPMT PROPER PV QUARTILE QUARTILE.EXC QUARTILE.INC RADIANS '
  + 'RATE RSQ SIN SINH SKEW SLN SLOPE STANDARDIZE STEYX SUMX2MY2 SUMX2PY2 SUMXMY2 SYD TAN TANH TRIMMEAN').split(' '));

export function show(v: Scalar): string { return isErr(v) ? v.code : str(v); }

const made = new WeakMap<SheetData[], Calc>();
export function calcOf(wb: Pick<WorkbookModel, 'sheets' | 'pristine' | 'names'>): Calc {
  let c = made.get(wb.sheets);
  if (!c) made.set(wb.sheets, c = new Calc(wb.sheets, wb.pristine, wb.names));
  return c;
}
/** 칸을 그 자리에서 바꾸는 코드도 있어, 저장 직전에는 처음부터 다시 푼다 */
export function forget(wb: Pick<WorkbookModel, 'sheets'>): void { made.delete(wb.sheets); }
/** 저장·화면에 새로 써야 하는 계산값만. 바뀐 게 없거나 못 푸는 계산식은 undefined(원본 값 그대로) */
export function freshValue(wb: WorkbookModel, sheet: SheetData, row: number, col: number): string | number | boolean | XlErr | undefined {
  const c = calcOf(wb), s = c.sheets.includes(sheet) ? sheet : c.sheets.find((x) => x.name === sheet.name);
  if (!s || !c.dirtyCells().get(s)!.has(`${row}:${col}`)) return undefined;
  const o = c.get(s, row, col);
  return o.stale || o.v === null ? undefined : o.v;
}
/** 고친 칸에 딸렸지만 우리가 못 푸는 계산식 수 */
export function staleCount(wb: WorkbookModel): number {
  const c = calcOf(wb);
  let n = 0;
  for (const [s, d] of c.dirtyCells()) for (const k of d) if (isFormula(s.cells[k]?.raw ?? '') && c.get(s, ...rc(k)).stale) n++;
  return n;
}
/** 저장한 뒤: 지금 값을 새 원본 값으로 삼는다 */
export function settle<T extends WorkbookModel>(wb: T): T {
  const c = calcOf(wb), d = c.dirtyCells();
  const sheets = wb.sheets.map((s) => {
    const cells = { ...s.cells };
    for (const k in cells) {
      const cell = cells[k];
      if (!d.get(s)!.has(k) && cell.src?.raw === cell.raw) continue;
      const v = c.get(s, ...rc(k)).v;
      cells[k] = { ...cell, src: { raw: cell.raw, v: v === null ? undefined : isErr(v) ? (/^#(ERR|CYCLE!)$/.test(v.code) ? undefined : { e: v.code }) : v } };
    }
    return { ...s, cells };
  });
  return { ...wb, sheets, pristine: sheets };
}

/** 줄·칸을 넣거나 지울 때 계산식 속 주소를 함께 민다 */
export function shiftFormula(raw: string, own: string, target: string, axis: 'row' | 'col', at: number, delta: 1 | -1): string {
  if (!isFormula(raw)) return raw;
  const mine = own.toLowerCase() === target.toLowerCase();
  const mv = (n: number, end: boolean) => delta > 0 ? (n >= at ? n + 1 : n) : n > at || (n === at && end) ? n - 1 : n;
  const letter = (n: number) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  let out = '', i = 0;
  while (i < raw.length) {
    const rest = raw.slice(i);
    const quoted = /^"(?:[^"]|"")*"/.exec(rest);
    if (quoted) { out += quoted[0]; i += quoted[0].length; continue; }
    const q = SHEETQ.exec(rest) ?? SHEET.exec(rest), used = q ? q[0].length : 0;
    const on = q ? q[1].replace(/''/g, "'").toLowerCase() === target.toLowerCase() : mine;
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7}))?(?![\p{L}\p{N}_.(!])/u.exec(rest.slice(used));
    if (m) {
      out += rest.slice(0, used);
      i += used + m[0].length;
      if (!on) { out += m[0]; continue; }
      const pair = m[6] !== undefined;
      let r1 = +m[4] - 1, c1 = colNum(m[2]), r2 = pair ? +m[8] - 1 : r1, c2 = pair ? colNum(m[6]) : c1;
      const lo = axis === 'row' ? r1 : c1, hi = axis === 'row' ? r2 : c2;
      if (delta < 0 && lo === at && hi === at) { out += '#REF!'; continue; }
      if (axis === 'row') { r1 = mv(lo, false); r2 = mv(hi, true); } else { c1 = mv(lo, false); c2 = mv(hi, true); }
      out += `${m[1]}${letter(c1)}${m[3]}${r1 + 1}` + (pair ? `:${m[5]}${letter(c2)}${m[7]}${r2 + 1}` : '');
      continue;
    }
    if (q) { out += q[0]; i += used; continue; }
    const w = /^[\p{L}\p{N}_.\\$]+/u.exec(rest);
    if (w) { out += w[0]; i += w[0].length; } else out += raw[i++];
  }
  return out;
}
