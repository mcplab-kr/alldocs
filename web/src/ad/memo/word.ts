import { t as tx } from '../../i18n';
import type { PrintTextRun } from '../../platform/officeLayout';
import { layoutHit } from '../../platform/layoutHit';
import { anchorParagraph } from '../../formats/nativeRich';
import { all, attr, clean, ignorable, kid, Pkg } from './pkg';
import { bare, NOPE, short, stamp, wordAt, type Change, type Memo, type Notes, type Spot } from './types';
import type { Sheet } from './index';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'; const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml'; const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments'; const REL15 = 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended';
const CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
interface Seg { t: Element; run: Element; top: Element; from: number; to: number }
interface Key { path: string; from: number; to: number }

/** 문단 바로 아래 글(글상자·바뀐 내용 추적의 지운 글 제외). 순번은 띄어쓰기를 뺀 글자 */
function segs(p: Element): Seg[] {
  const out: Seg[] = []; let n = 0;
  for (const t of all(p, 't')) {
    if (t.namespaceURI !== p.namespaceURI) continue; let run: Element | undefined; let top = t; let bad = false;
    for (let e: Element | null = t.parentElement; e && e !== p; e = e.parentElement) { if (e.localName === 'p' || e.localName === 'txbxContent') { bad = true; break; } if (e.localName === 'r' && !run) run = e; top = e; }
    if (bad || !run) continue; const len = bare(t.textContent ?? '').length; out.push({ t, run, top, from: n, to: n + len }); n += len;
  }
  return out;
}
const textOf = (p: Element) => segs(p).map((s) => s.t.textContent ?? '').join('');
/** 띄어쓰기를 뺀 순번 → 원래 글자 자리 */
function rawAt(s: string, n: number) { let k = 0; for (let i = 0; i < s.length; i++) if (!/\s/.test(s[i])) { if (k === n) return i; k++; } return s.length; }
const bareAt = (s: string, raw: number) => bare(Array.from(s).slice(0, raw).join('')).length;
/** 메모 글: 문단마다 한 줄 */
function said(c: Element) { return all(c, 'p').map((p) => all(p, 'r').map((r) => [...r.children].map((x) => (x.localName === 't' ? x.textContent : x.localName === 'tab' ? '\t' : x.localName === 'br' ? '\n' : '')).join('')).join('')).join('\n').trim(); }

export async function wordNotes(bytes: Uint8Array, sheet: Sheet): Promise<Notes> {
  const z = await Pkg.open(bytes); const main = (await z.rel('', '/officeDocument'))?.path ?? 'word/document.xml';
  const cRel = await z.rel(main, '/comments'); const xRel = await z.rel(main, '/commentsExtended');
  const list: Memo[] = []; const keys = new Map<string, Key[]>();
  let paths: Map<string, Element> | undefined;
  async function paragraphs() { if (!paths) { paths = new Map(); for (const p of all(await z.xml(main), 'p')) { if (p.namespaceURI !== W) continue; const k = anchorParagraph(p, main).layoutKey; if (k) paths.set(k, p); } } return paths; }
  const lastPara = (c: Element) => { const p = all(c, 'p'); return p[p.length - 1]; };

  if (cRel && z.has(cRel.path)) {
    const cs = all(await z.xml(cRel.path), 'comment'); const byPara = new Map<string, string>(); const up = new Map<string, string>();
    for (const c of cs) { const pid = c.children.length ? attr(lastPara(c), 'paraId') : undefined; if (pid) byPara.set(pid.toUpperCase(), attr(c, 'id')!); }
    if (xRel && z.has(xRel.path)) for (const e of all(await z.xml(xRel.path), 'commentEx')) { const a = byPara.get((attr(e, 'paraId') ?? '').toUpperCase()); const b = byPara.get((attr(e, 'paraIdParent') ?? '').toUpperCase()); if (a && b && a !== b) up.set(a, b); }
    if (cs.length) {
      const doc = await z.xml(main); const on = new Map<string, string>(); const open = new Map<string, true>();
      // 문서를 차례로 훑어 범위 안의 글과 문단을 모은다
      const at = new Map<Element, Map<string, [number, number]>>(); let n = new Map<Element, number>();
      const walk = (e: Element, p: Element | null) => {
        if (e.localName === 'p' && e.namespaceURI === W) p = e;
        const id = attr(e, 'id') ?? '';
        if (e.localName === 'commentRangeStart') open.set(id, true); else if (e.localName === 'commentRangeEnd') open.delete(id);
        else if (e.localName === 't' && e.namespaceURI === W) {
          const s = e.textContent ?? ''; const from = p ? n.get(p) ?? 0 : 0; const to = from + bare(s).length; if (p) n.set(p, to);
          for (const k of open.keys()) { const o = on.get(k) ?? ''; if (o.length < 200) on.set(k, o + s); if (p) { let m = at.get(p); if (!m) at.set(p, m = new Map()); const r = m.get(k); m.set(k, [r ? r[0] : from, to]); } }
          return;
        }
        for (const k of e.children) walk(k, p);
      };
      const body = all(doc, 'body')[0]; if (body) walk(body, null); n = new Map();
      for (const [p, m] of at) { const path = anchorParagraph(p, main).layoutKey; if (path) for (const [k, [from, to]] of m) { const l = keys.get(k) ?? []; l.push({ path, from, to }); keys.set(k, l); } }
      for (const c of cs) { const id = attr(c, 'id')!; const d = attr(c, 'date'); list.push({ id, who: attr(c, 'author') || tx('이름 없음', 'No name'), at: d ? new Date(d.replace(/Z$/, '')).getTime() || 0 : 0, text: said(c), on: short(on.get(id) ?? ''), parent: up.get(id) }); }
    }
  }

  /** 쪽을 차례로 훑어 메모 자리를 찾는다 */
  async function locate() {
    const want = new Map<string, { id: string; from: number; to: number }[]>(); for (const m of list) for (const k of keys.get(m.id) ?? []) { const l = want.get(k.path) ?? []; l.push({ id: m.id, from: k.from, to: k.to }); want.set(k.path, l); }
    if (!want.size) return; const seen = new Map<string, number>(); const byId = new Map(list.map((m) => [m.id, m])); let left = new Set([...keys.keys()].filter((k) => byId.has(k)));
    for (let i = 0; i < sheet.count && left.size; i++) {
      const runs = await sheet.runs(i); const [Wd, H] = sheet.sizes[i];
      for (const r of runs) {
        const s = r.docx?.source; if (!s || s.story !== 'body') continue; const path = s.path.join('/'); const w = want.get(path); if (!w) continue;
        const from = seen.get(path) ?? 0; const to = from + bare(r.text).length; seen.set(path, to);
        for (const k of w) { if (k.to < from || k.from > to || (k.from === to && k.to > to) || (k.to === from && k.from < from)) continue; const m = byId.get(k.id); if (!m) continue; if (m.p === undefined) { m.p = i; m.r = []; left.delete(k.id); } if (m.p !== i || m.r!.length > 40) continue; const b = box(r, Math.max(0, k.from - from), Math.min(to, k.to) - from); m.r!.push([b[0] / Wd, r.y / H, b[1] / Wd, r.height / H]); }
      }
    }
    left = new Set();
  }

  const edit = {
    async comments(): Promise<Document> {
      if (cRel && z.has(cRel.path)) return z.xml(cRel.path);
      const path = 'word/comments.xml'; const d = z.make(path, `<w:comments xmlns:w="${W}" xmlns:w14="${W14}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"/>`);
      await z.link(main, REL, path); await z.type(path, `${CT}comments+xml`); return d;
    },
    async extended(make: boolean): Promise<[Document, string] | undefined> {
      if (xRel && z.has(xRel.path)) return [await z.xml(xRel.path), xRel.path]; if (!make) return undefined;
      const path = 'word/commentsExtended.xml'; const d = z.make(path, `<w15:commentsEx xmlns:w15="${W15}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w15"/>`);
      await z.link(main, REL15, path); await z.type(path, `${CT}commentsExtended+xml`); return [d, path];
    },
  };
  const paraId = () => (1 + Math.floor(Math.random() * 0x7ffffffe)).toString(16).toUpperCase().padStart(8, '0');
  function write(d: Document, c: Element, text: string, pid: string) {
    const first = all(c, 'p')[0]; const pPr = first && kid(first, 'pPr'); const mark = first && [...first.children].find((r) => r.localName === 'r' && kid(r, 'annotationRef')); c.replaceChildren();
    const lines = clean(text).split('\n');
    lines.forEach((line, i) => {
      const p = d.createElementNS(W, 'w:p'); if (pPr) p.append(pPr.cloneNode(true)); if (i === lines.length - 1) p.setAttributeNS(W14, 'w14:paraId', pid);
      if (!i) { if (mark) p.append(mark); else { const r = d.createElementNS(W, 'w:r'); r.append(d.createElementNS(W, 'w:annotationRef')); p.append(r); } }
      const r = d.createElementNS(W, 'w:r'); const t = d.createElementNS(W, 'w:t'); t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); t.textContent = line; r.append(t); p.append(r); c.append(p);
    });
  }
  async function create(who: string, text: string, parent?: string) {
    const d = await edit.comments(); const cPath = cRel?.path ?? 'word/comments.xml'; ignorable(d, 'w14', W14); z.touch(cPath);
    const id = String(all(d, 'comment').reduce((a, c) => Math.max(a, Number(attr(c, 'id')) || 0), -1) + 1); const c = d.createElementNS(W, 'w:comment'); const pid = paraId();
    c.setAttributeNS(W, 'w:id', id); c.setAttributeNS(W, 'w:author', who); c.setAttributeNS(W, 'w:date', `${stamp()}Z`); c.setAttributeNS(W, 'w:initials', Array.from(who).slice(0, 2).join('')); write(d, c, text, pid); d.documentElement.append(c);
    const ex = await edit.extended(!!parent);
    if (ex) {
      const [x, path] = ex; z.touch(path); const add = (a: string, b?: string) => { const e = x.createElementNS(W15, 'w15:commentEx'); e.setAttributeNS(W15, 'w15:paraId', a); if (b) e.setAttributeNS(W15, 'w15:paraIdParent', b); e.setAttributeNS(W15, 'w15:done', '0'); x.documentElement.append(e); };
      let up: string | undefined;
      if (parent) { const pc = all(d, 'comment').find((k) => attr(k, 'id') === parent)!; const lp = lastPara(pc); up = attr(lp, 'paraId'); if (!up) { up = paraId(); lp.setAttributeNS(W14, 'w14:paraId', up); } if (!all(x, 'commentEx').some((e) => attr(e, 'paraId')?.toUpperCase() === up!.toUpperCase())) add(up); }
      add(pid, up);
    }
    return id;
  }
  const el = (d: Document, name: string, id: string) => { const e = d.createElementNS(W, `w:${name}`); e.setAttributeNS(W, 'w:id', id); return e; };
  const refRun = (d: Document, id: string) => { const r = d.createElementNS(W, 'w:r'); r.append(el(d, 'commentReference', id)); return r; };
  /** n 번째 글자 앞에서 문단을 가른 자리(그 앞에 끼울 요소). null = 문단 끝 */
  function cut(p: Element, n: number, end: boolean): Element | null {
    const l = segs(p).filter((s) => s.to > s.from); const s = end ? [...l].reverse().find((k) => k.from < n) : l.find((k) => k.to > n); if (!s) return null;
    const after = (e: Element) => e.nextElementSibling; if (end && s.to === n) return after(s.top); if (!end && s.from === n) return s.top;
    if (s.run.parentElement !== p || [...s.run.children].some((c) => c !== s.t && c.localName !== 'rPr')) return end ? after(s.top) : s.top;
    const raw = s.t.textContent ?? ''; const i = rawAt(raw, n - s.from) ; const right = s.run.cloneNode(true) as Element; const rt = kid(right, 't')!;
    let k = i; if (end) while (k > 0 && /\s/.test(raw[k - 1])) k--;
    s.t.textContent = raw.slice(0, k); rt.textContent = raw.slice(k); for (const t of [s.t, rt]) t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); s.run.after(right); return right;
  }

  return {
    list, locate,
    async spot(p, x, y) {
      const runs = await sheet.runs(p); const [Wd, H] = sheet.sizes[p]; const hit = layoutHit(runs, x * Wd, y * H); const src = hit?.docx?.source;
      if (!hit || !src || src.story !== 'body') throw Error(hit && src ? tx('머리말·꼬리말에는 메모를 달 수 없어요', 'You can\'t comment on headers or footers') : NOPE);
      const path = src.path.join('/'); const para = (await paragraphs()).get(path); if (!para) throw Error(tx('이 자리에는 메모를 달 수 없어요. 옆 문단을 눌러 주세요', 'You can\'t comment here. Tap a nearby paragraph'));
      const mine = runs.filter((r) => r.docx?.source?.story === 'body' && r.docx.source.path.join('/') === path); const whole = textOf(para); const P = bare(whole); if (!P) throw Error(NOPE);
      const S = bare(mine.map((r) => r.text).join('')); const off = P === S ? 0 : P.indexOf(S) >= 0 && P.indexOf(S) === P.lastIndexOf(S) ? P.indexOf(S) : -1;
      const wide: Spot = { p, label: short(whole), key: { path, from: 0, to: P.length } satisfies Key, r: mine.map((r) => [r.x / Wd, r.y / H, r.width / Wd, r.height / H]) }; if (off < 0) return wide;
      let n = off; for (const r of mine) { if (r === hit) break; n += bare(r.text).length; }
      const c = charAt(hit, x * Wd); const raw = Math.min(P.length - 1, n + bareAt(hit.text, c)); const [a, b] = wordAt(whole, Array.from(whole.slice(0, rawAt(whole, raw))).length); const from = bareAt(whole, a); const to = bareAt(whole, b); if (to <= from) return wide;
      const r: number[][] = []; let m = off; for (const q of mine) { const e = m + bare(q.text).length; if (from < e && to > m) { const bx = box(q, Math.max(from, m) - m, Math.min(to, e) - m); r.push([bx[0] / Wd, q.y / H, bx[1] / Wd, q.height / H]); } m = e; }
      return { p, r, label: short(Array.from(whole).slice(a, b).join('')), key: { path, from, to } satisfies Key, wide: to - from < P.length ? wide : undefined };
    },
    async apply(c: Change) {
      const doc = await z.xml(main); if (doc.documentElement.namespaceURI !== W) throw Error(tx('이 워드 문서는 드문 꼴이라 메모를 저장할 수 없어요', 'This Word file has an unusual structure, so comments can\'t be saved'));
      if (c.op === 'add') {
        const k = c.spot.key as Key; const p = (await paragraphs()).get(k.path)!; const id = await create(c.who, c.text); const end = cut(p, k.to, true); p.insertBefore(el(doc, 'commentRangeEnd', id), end); p.insertBefore(refRun(doc, id), end);
        p.insertBefore(el(doc, 'commentRangeStart', id), cut(p, k.from, false)); z.touch(main);
      } else if (c.op === 'reply') {
        const top = list.find((m) => m.id === c.id)?.parent ?? c.id; const id = await create(c.who, c.text, top); const find = (n: string, i: string) => all(doc, n).filter((e) => e.namespaceURI === W && attr(e, 'id') === i);
        const kin = [top, ...list.filter((m) => m.parent === top).map((m) => m.id)]; const last = (n: string) => kin.flatMap((i) => find(n, i)).reduce<Element | undefined>((a, e) => (!a || a.compareDocumentPosition(e) & 4 ? e : a), undefined);
        const start = last('commentRangeStart'); const ref = last('commentReference'); const run = ref?.parentElement; if (!run) throw Error(tx('이 메모에는 답글을 달 수 없어요', 'You can\'t reply to this comment'));
        if (start) { start.after(el(doc, 'commentRangeStart', id)); run.after(el(doc, 'commentRangeEnd', id), refRun(doc, id)); } else run.after(refRun(doc, id)); z.touch(main);
      } else {
        const d = await edit.comments(); z.touch(cRel!.path); const node = (i: string) => all(d, 'comment').find((k) => attr(k, 'id') === i);
        if (c.op === 'edit') { const n = node(c.id)!; if (['drawing', 'pict', 'object', 'hyperlink', 'altChunk', 'tbl', 'AlternateContent'].some((k) => all(n, k).length)) throw Error(tx('그림이나 링크가 든 메모라 고치면 그것이 사라져요. 답글로 이어 써 주세요', 'This comment has an image or link that editing would remove. Add a reply instead')); const old = attr(lastPara(n), 'paraId') ?? paraId(); write(d, n, c.text, old); }
        else {
          const gone = [c.id, ...list.filter((m) => m.parent === c.id).map((m) => m.id)]; const pids = new Set<string>(); for (const i of gone) { const n = node(i); if (n) { for (const p of all(n, 'p')) { const v = attr(p, 'paraId'); if (v) pids.add(v.toUpperCase()); } n.remove(); } }
          const ids = new Set(gone); for (const n of ['commentRangeStart', 'commentRangeEnd', 'commentReference']) for (const e of all(doc, n)) if (ids.has(attr(e, 'id') ?? '')) { const r = e.parentElement!; e.remove(); if (n === 'commentReference' && r.localName === 'r' && [...r.children].every((k) => k.localName === 'rPr')) r.remove(); } z.touch(main);
          const dur = new Set<string>(); for (const [end, name] of [['/commentsExtended', 'commentEx'], ['/commentsIds', 'commentId']]) { const r = await z.rel(main, end); if (!r || !z.has(r.path)) continue; for (const e of all(await z.xml(r.path), name)) if (pids.has((attr(e, 'paraId') ?? '').toUpperCase())) { const v = attr(e, 'durableId'); if (v) dur.add(v); e.remove(); z.touch(r.path); } }
          const r = await z.rel(main, '/commentsExtensible'); if (r && dur.size && z.has(r.path)) for (const e of all(await z.xml(r.path), 'commentExtensible')) if (dur.has(attr(e, 'durableId') ?? '')) { e.remove(); z.touch(r.path); }
        }
      }
      return z.bytes();
    },
  };
}

/** 조각 안에서 x 에 있는 글자 순번 */
export function charAt(r: PrintTextRun, x: number) {
  const n = Array.from(r.text).length; if (r.charBoxes?.length) { const o = r.charBoxes[0].x; const k = r.charBoxes.findIndex((b) => x < r.x + b.x - o + b.width); return k < 0 ? r.charBoxes.length - 1 : k; }
  return Math.max(0, Math.min(n - 1, Math.floor(((x - r.x) / (r.width || 1)) * n)));
}
/** 띄어쓰기를 뺀 순번 [from,to) 의 [x, 너비] */
export function box(r: PrintTextRun, from: number, to: number): [number, number] {
  const ch = Array.from(r.text); const at: number[] = []; ch.forEach((c, i) => { if (!/\s/.test(c)) at.push(i); }); if (!at.length || to <= from) return [r.x, Math.min(r.width, 2)];
  const a = at[Math.min(from, at.length - 1)]; const b = at[Math.min(to, at.length) - 1]; const cb = r.charBoxes?.length === ch.length ? r.charBoxes : undefined;
  const x = cb ? r.x + cb[a].x - cb[0].x : r.x + (r.width * a) / ch.length; const e = cb ? r.x + cb[b].x - cb[0].x + cb[b].width : r.x + (r.width * (b + 1)) / ch.length; return [x, e - x];
}
