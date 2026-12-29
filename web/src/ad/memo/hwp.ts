import { t as tx } from '../../i18n';
import CFB from 'cfb';
import type { HwpDocument } from '@rhwp/core';
import { ensureRhwpReady } from '../../platform/rhwpRenderer';
import { applyHwpxPaper } from '../../platform/hwpxPaper';
import { all, attr, clean, kid, Pkg } from './pkg';
import { NOPE, short, wordAt, type Change, type Memo, type Notes, type Spot } from './types';

type Cell = { controlIndex: number; cellIndex: number; cellParaIndex: number }[];
interface Raw { id: number; parentId: number | null; author: string; date: string; text: string; place: string; sectionIndex: number; paraIndex: number; startCharIdx: number; endCharIdx: number; path: { controlIndex: number; cellIndex: number; paraIndex: number }[] | null; page: number; editable: boolean; readOnlyReason: string | null }
interface Key { s: number; p: number; path: Cell | null; from: number; to: number }
interface Hit { sectionIndex: number; paragraphIndex: number; charOffset: number; parentParaIndex?: number; cellPath?: Cell }
type Rect = { pageIndex: number; x: number; y: number; width: number; height: number };

const locked = (flags: number) => { if (flags & 0x06) throw Error(tx('암호가 걸리거나 배포용으로 만든 한글 문서에는 메모를 달 수 없어요', 'You can\'t comment on password-protected or distribution-only HWP files')); if (flags & 0x80) throw Error(tx('전자서명된 문서라 메모를 달면 서명이 깨져요. 그래서 막아 두었어요', 'This document is digitally signed. A comment would break the signature, so it\'s blocked')); };
function streams(bytes: Uint8Array) { const f = CFB.read(bytes, { type: 'array' }); const h = CFB.find(f, '/FileHeader')?.content; if (!h || h.length < 40) throw Error(tx('이 한글 문서에는 메모를 저장할 수 없어요', 'Comments can\'t be saved in this HWP file')); locked(new DataView(new Uint8Array(h).buffer).getUint32(36, true)); return f; }
/** 본문·글꼴표 말고 딸린 자료(그림·첨부 등)는 한 글자도 달라지면 안 된다 */
function sameExtras(before: Uint8Array, after: Uint8Array) {
  const a = streams(before); const b = streams(after); const by = new Map(b.FullPaths.map((p, i) => [p, b.FileIndex[i]]));
  a.FullPaths.forEach((p, i) => { const e = a.FileIndex[i]; if (e.type !== 2 || /^[^/]+\/(BodyText\/Section\d+|DocInfo|PrvText|PrvImage|RhwpLineSegTags|\u0005HwpSummaryInformation|DocHistory\/.*|Memo.*)$/i.test(p)) return; const d = by.get(p)?.content; if (!d || d.length !== e.content.length || !d.every((v, k) => v === e.content[k])) throw Error(tx('메모를 넣으면 문서의 다른 부분이 바뀌어 저장하지 않았어요', 'Not saved: the comment would have changed other parts of the document')); });
}
const read = (d: HwpDocument) => { const v = JSON.parse(d.getMemoList()) as Raw[] | { memos: Raw[] }; return Array.isArray(v) ? v : v.memos ?? []; };
/** 문단 글자 수 — 메모 말고 달라진 게 없는지 보는 지문 */
function print(d: HwpDocument) { const out: number[] = [d.pageCount()]; for (let s = 0; s < d.getSectionCount(); s++) { const n = d.getParagraphCount(s); out.push(-n); for (let p = 0; p < n; p++) out.push(d.getParagraphLength(s, p)); } return out.join(); }
const len = (d: HwpDocument, k: Omit<Key, 'from' | 'to'>) => (k.path ? d.getCellParagraphLengthByPath(k.s, k.p, JSON.stringify(k.path)) : d.getParagraphLength(k.s, k.p));
const text = (d: HwpDocument, k: Omit<Key, 'from' | 'to'>, from: number, n: number) => (k.path ? d.getTextInCellByPath(k.s, k.p, JSON.stringify(k.path), from, n) : d.getTextRange(k.s, k.p, from, n));
const rects = (d: HwpDocument, k: Key): Rect[] => { if (k.to <= k.from) return []; const last = k.path?.[k.path.length - 1].cellParaIndex ?? 0; return JSON.parse(k.path ? d.getSelectionRectsInCellByPath(k.s, k.p, JSON.stringify(k.path), last, k.from, last, k.to) : d.getSelectionRects(k.s, k.p, k.from, k.p, k.to)) as Rect[]; };

export async function hwpNotes(bytes: Uint8Array): Promise<Notes> {
  const { HwpDocument } = await ensureRhwpReady(); const doc = new HwpDocument(bytes); const x = bytes[0] === 0x50; if (x) await applyHwpxPaper(doc, bytes);
  const size = (p: number) => { const i = JSON.parse(doc.getPageInfo(p)) as { width: number; height: number }; return [i.width, i.height]; };
  const place = (k: Key, page?: number) => { let l: Rect[] = []; try { l = rects(doc, k); } catch { /* 자리를 못 잡으면 쪽만 */ } const p = l[0]?.pageIndex ?? page; if (p === undefined || p < 0) return {}; const [W, H] = size(p); return { p, r: l.filter((q) => q.pageIndex === p).slice(0, 40).map((q) => [q.x / W, q.y / H, q.width / W, q.height / H]) }; };
  const list: Memo[] = read(doc).map((m) => { const k: Key = { s: m.sectionIndex, p: m.paraIndex, path: m.path?.length ? m.path.map((c) => ({ controlIndex: c.controlIndex, cellIndex: c.cellIndex, cellParaIndex: c.paraIndex })) : null, from: m.startCharIdx, to: m.endCharIdx }; let on = ''; try { on = short(text(doc, k, k.from, k.to - k.from)); } catch { /* 머리말 따위 */ }
    return { id: String(m.id), who: m.author || tx('이름 없음', 'No name'), at: m.date ? new Date(m.date.replace(/Z$/, '')).getTime() || 0 : 0, text: m.text.trim(), on, parent: m.parentId == null ? undefined : String(m.parentId), ...place(k, m.page - 1), fixed: m.editable ? undefined : m.readOnlyReason || tx('이 메모는 고칠 수 없어요', 'This comment can\'t be edited') }; });
  return {
    list, free: () => doc.free(),
    async spot(p, x0, y0) {
      const [W, H] = size(p); const h = JSON.parse(doc.hitTest(p, x0 * W, y0 * H)) as Hit; const k = { s: h.sectionIndex, p: h.cellPath ? h.parentParaIndex! : h.paragraphIndex, path: h.cellPath?.length ? h.cellPath : null };
      if (k.s === undefined || k.p === undefined) throw Error(NOPE); const n = len(doc, k); const s = n ? text(doc, k, 0, n) : ''; if (!s.trim()) throw Error(tx('빈 줄에는 메모를 달 수 없어요. 글자 위를 눌러 주세요', 'You can\'t comment on an empty line. Tap some text'));
      const whole: Key = { ...k, from: 0, to: n }; const make = (key: Key): Spot => ({ p, r: place(key, p).r ?? [], label: short(text(doc, key, key.from, key.to - key.from)), key }); const near = rects(doc, whole); const on = near.filter((q) => q.pageIndex === p);
      // 글자에서 멀리 떨어진 빈 곳을 누른 것이면 달지 않는다
      if (on.length && !on.some((q) => y0 * H > q.y - q.height && y0 * H < q.y + q.height * 2 && x0 * W > q.x - 24 && x0 * W < q.x + q.width + 24)) throw Error(NOPE);
      const [a, b] = wordAt(s, Math.max(0, h.charOffset)); const w = make({ ...k, from: a, to: b }); if (b - a < Array.from(s.trim()).length) w.wide = make(whole); return w;
    },
    async apply(c: Change) {
      if (!x) streams(bytes); const d = new HwpDocument(bytes);
      try {
        const was = print(d); const ok = (r: string) => { const v = JSON.parse(r) as { ok: boolean; message?: string }; if (!v.ok) throw Error(tx('이 자리에는 메모를 넣을 수 없어요', 'You can\'t put a comment here')); };
        if (c.op === 'add') { const k = c.spot.key as Key; const j = JSON.stringify({ author: c.who, text: clean(c.text) }); ok(k.path ? d.insertMemoByPath(k.s, k.p, JSON.stringify(k.path), k.from, k.to, j) : d.insertMemo(k.s, k.p, k.from, k.to, j)); }
        else if (c.op === 'reply') ok(d.insertMemoReply(Number(c.id), JSON.stringify({ author: c.who, text: clean(c.text) }))); else if (c.op === 'edit') ok(d.setMemoText(Number(c.id), clean(c.text))); else ok(d.removeMemo(Number(c.id)));
        let out: Uint8Array;
        if (x) out = await splice(bytes, d.exportHwpx());
        else { const r = d.exportHwpWithReport(); try { const rep = JSON.parse(r.contentLoss()) as { count: number }; if (rep.count) throw Error(tx('이 문서는 메모를 넣으면 일부 내용이 빠져서 저장하지 않았어요', 'Not saved: adding a comment would have dropped part of this document')); out = r.takeBytes(); } finally { r.free(); } sameExtras(bytes, out); }
        const again = new HwpDocument(out); try { if (print(again) !== was) throw Error(tx('메모를 넣으면 문서 모양이 달라져 저장하지 않았어요', 'Not saved: the comment would have changed the layout')); } finally { again.free(); }
        return out;
      } finally { d.free(); }
    },
  };
}

// ── 한글 새 형식(hwpx) ───────────────────────────────────────
// 부품이 통째로 다시 쓴 파일은 문단 설정 일부가 빠진다. 그래서 원본에 메모만 옮겨 심는다.
const isMemo = (e: Element) => e.localName === 'fieldBegin' && attr(e, 'type') === 'MEMO';
const inMemo = (e: Element) => { for (let p = e.parentElement; p; p = p.parentElement) if (isMemo(p)) return true; return false; };
const paras = (d: Document) => all(d, 'p').filter((p) => !inMemo(p));
interface Bit { node: Node; host: Element; n: number }
/** 문단 바로 아래 글자 조각들. 글 안의 탭·줄바꿈 표시는 한 글자로 센다 */
function bits(p: Element): Bit[] { const out: Bit[] = []; for (const run of p.children) if (run.localName === 'run') for (const t of run.children) if (t.localName === 't') for (const n of t.childNodes) { if (n.nodeType === 3) out.push({ node: n, host: t, n: n.textContent!.length }); else if (n.nodeType === 1) out.push({ node: n, host: t, n: 1 }); } return out; }
const own = (p: Element) => bits(p).map((b) => (b.node.nodeType === 3 ? b.node.textContent : '\u0001')).join('');
/** 문단 안에서 이 요소 앞에 있는 글자 수 */
const before = (p: Element, e: Element) => bits(p).reduce((a, b) => a + (e.compareDocumentPosition(b.node) & 2 ? b.n : 0), 0);
/** 문단을 n 번째 글자에서 갈라 그 사이에 ctrl 을 넣는다. atEnd 면 앞 글자에 붙인다 */
function plant(p: Element, n: number, ctrl: Element, atEnd: boolean) {
  const l = bits(p); let k = 0; let i = 0; for (; i < l.length; i++) { if (atEnd ? k + l[i].n >= n && l[i].n : k + l[i].n > n) break; k += l[i].n; }
  const b = l[i]; if (!b) { const runs = [...p.children].filter((c) => c.localName === 'run'); const t = l[l.length - 1]?.host; if (t) t.after(ctrl); else if (runs.length) runs[runs.length - 1].append(ctrl); else throw Error(tx('이 자리에는 메모를 넣을 수 없어요', 'You can\'t put a comment here')); return; }
  const cut = n - k; let edge: Node | null = b.node; if (b.node.nodeType === 3 && cut > 0 && cut < b.n) edge = (b.node as Text).splitText(cut); else if (cut >= b.n) edge = b.node.nextSibling;
  const t = b.host; if (edge === t.firstChild && edge) { t.before(ctrl); return; } if (!edge) { t.after(ctrl); return; }
  const right = t.cloneNode(false) as Element; while (edge) { const next: Node | null = edge.nextSibling; right.append(edge); edge = next; } t.after(ctrl, right);
}
/** 줄 나눔 표는 조판 부호까지 센 순번이라, 메모 표시(8칸)를 넣거나 뺀 만큼 민다 */
function shiftLines(p: Element, at: number, by: number) { const seg = kid(p, 'linesegarray'); if (!seg) return; for (const s of seg.children) { const v = Number(attr(s, 'textpos')); if (v > at) s.setAttribute('textpos', String(v + by)); } }
/** 이 요소가 놓인 자리(조판 순번). 글자 1칸, 탭·표·그림·부호 8칸 */
function pos(p: Element, stop: Element) {
  let n = 0;
  for (const run of p.children) { if (run.localName !== 'run') continue; for (const c of run.children) { if (c === stop) return n; if (c.localName === 't') for (const x of c.childNodes) n += x.nodeType === 3 ? x.textContent!.length : (x as Element).localName === 'tab' ? 8 : 1; else n += c.localName === 'ctrl' ? 8 * Math.max(1, c.children.length) : 8; } }
  return n;
}
async function splice(before0: Uint8Array, made: Uint8Array): Promise<Uint8Array> {
  const a = await Pkg.open(before0); const b = await Pkg.open(made); const parts = Object.keys(b.zip.files).filter((n) => /^Contents\/section\d+\.xml$/i.test(n)); const stop = () => Error(tx('이 한글 문서는 구조가 복잡해 메모를 안전하게 넣을 수 없어요', 'This HWP file is too complex to add comments safely'));
  let style: { p?: string; c?: string; s?: string } = {}; const head = await a.xml('Contents/header.xml'); const st = all(head, 'style').find((s) => attr(s, 'name') === tx('메모', 'Comments') || attr(s, 'engName') === 'Memo'); if (st) style = { p: attr(st, 'paraPrIDRef'), c: attr(st, 'charPrIDRef'), s: attr(st, 'id') };
  for (const path of parts) {
    const A = await a.xml(path); const B = await b.xml(path); const memosA = all(A, 'fieldBegin').filter(isMemo); const memosB = all(B, 'fieldBegin').filter(isMemo); const idA = new Map(memosA.map((m) => [attr(m, 'id'), m])); const idB = new Set(memosB.map((m) => attr(m, 'id')));
    const HP = A.documentElement.firstElementChild!.namespaceURI!; const body = (m: Element) => kid(m, 'subList'); const words = (m: Element) => all(m, 'p').map((p) => own(p)).join('\n');
    const dress = (m: Element) => { for (const p of all(m, 'p')) { if (style.p) p.setAttribute('paraPrIDRef', style.p); if (style.s) p.setAttribute('styleIDRef', style.s); if (style.c) for (const r of p.children) if (r.localName === 'run') r.setAttribute('charPrIDRef', style.c); } };
    const host = (e: Element) => { let p = e.parentElement; while (p && p.localName !== 'p') p = p.parentElement; return p!; };
    for (const m of memosA) if (!idB.has(attr(m, 'id'))) {
      const end = all(A, 'fieldEnd').find((e) => attr(e, 'beginIDRef') === attr(m, 'id')); a.touch(path);
      for (const e of [end, m]) { if (!e) continue; const ctrl = e.parentElement!; const p = host(e); const n = pos(p, ctrl); e.remove(); if (!ctrl.children.length) ctrl.remove(); shiftLines(p, n, -8); }
    }
    for (const m of memosB) { const o = idA.get(attr(m, 'id')); if (!o) continue; if (words(o) !== words(m)) { const n = A.importNode(body(m)!, true); dress(n); body(o)?.replaceWith(n); a.touch(path); } }
    const fresh = memosB.filter((m) => !idA.has(attr(m, 'id'))); if (!fresh.length) continue;
    const pa = paras(A); const pb = paras(B); if (pa.length !== pb.length) throw stop();
    for (const m of fresh) {
      const p = host(m); const i = pb.indexOf(p); const to = pa[i]; const id = attr(m, 'id')!; const end = all(B, 'fieldEnd').find((e) => attr(e, 'beginIDRef') === id); if (!to || !end || host(end) !== p || own(to) !== own(p)) throw stop();
      const ctrl = (inner: Element) => { const c = A.createElementNS(HP, `${A.documentElement.lookupPrefix(HP) ?? 'hp'}:ctrl`); c.append(inner); return c; };
      const begin = A.importNode(m, true); begin.setAttribute('zorder', '1'); begin.setAttribute('fieldid', '623209829'); dress(begin); const fin = A.importNode(end, true); fin.setAttribute('fieldid', '623209829');
      const s = before(p, m); const e = before(p, end); const cb = ctrl(begin); const ce = ctrl(fin); plant(to, e, ce, true); shiftLines(to, pos(to, ce), 8); plant(to, s, cb, false); shiftLines(to, pos(to, cb), 8); a.touch(path);
    }
  }
  // 답글 관계는 따로 적힌다
  const ex = 'Contents/memoExtended.xml'; if (b.has(ex)) { const t = await b.text(ex); if (!a.has(ex) || (await a.text(ex)) !== t) { a.write(ex, t); const opf = 'Contents/content.hpf'; const d = await a.xml(opf); if (!all(d, 'item').some((i) => attr(i, 'href') === ex)) { const man = all(d, 'manifest')[0]; const it = d.createElementNS(man.namespaceURI, `${man.prefix ? `${man.prefix}:` : ''}item`); it.setAttribute('id', 'memoextended'); it.setAttribute('href', ex); it.setAttribute('media-type', 'application/xml'); man.append(it); a.touch(opf); } } }
  return a.bytes();
}
