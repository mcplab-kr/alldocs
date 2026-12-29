import { t as tx } from '../../i18n';
import { slidePathsInOrder } from '../../formats/pptxAnchors';
import { layoutHit } from '../../platform/layoutHit';
import { all, attr, clean, kid, Pkg } from './pkg';
import { guid, short, stamp, type Change, type Memo, type Notes } from './types';
import type { Sheet } from './index';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main'; const P15 = 'http://schemas.microsoft.com/office/powerpoint/2012/main'; const N = 'http://schemas.microsoft.com/office/powerpoint/2018/8/main'; const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'; const PC = 'http://schemas.microsoft.com/office/powerpoint/2013/main/command'; const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml.'; const THREAD = '{C676402C-5697-4E1C-873F-D02D1690AC5C}'; const LINK = '{6950BFC3-D8DA-4A85-94F7-54DA5524770B}';
const main = 'ppt/presentation.xml';
const local = (s?: string) => (s ? new Date(s.replace(/Z$/, '')).getTime() || 0 : 0); const utc = (s?: string) => (s ? new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`).getTime() || 0 : 0);
const lines = (e?: Element) => (e ? all(e, 'p').map((p) => [...p.children].map((r) => (r.localName === 'br' ? '\n' : all(r, 't').map((t) => t.textContent).join(''))).join('')).join('\n').trim() : '');
const init = (s: string) => Array.from(s).slice(0, 2).join('');

/** PPT 메모는 두 가지 꼴이다 — 예전 꼴(어디서나 보임)과 새 꼴(마이크로소프트 365). 있는 꼴을 따르고, 처음이면 예전 꼴로 단다. */
export async function slideNotes(bytes: Uint8Array, sheet: Sheet): Promise<Notes> {
  const z = await Pkg.open(bytes); const slides = await slidePathsInOrder(z.zip); const list: Memo[] = []; const where = new Map<string, { part: string; node: Element; modern: boolean; slide: number }>(); const lists = new Map<number, { part: string; doc: Document; modern: boolean }>();
  const oldNames = new Map<string, string>(); const newNames = new Map<string, string>();
  const oa = await z.rel(main, '/commentAuthors'); if (oa && z.has(oa.path)) for (const a of all(await z.xml(oa.path), 'cmAuthor')) oldNames.set(attr(a, 'id')!, attr(a, 'name') || '');
  const na = await z.rel(main, '/authors'); if (na && z.has(na.path)) for (const a of all(await z.xml(na.path), 'author')) newNames.set(attr(a, 'id')!, attr(a, 'name') || '');
  for (let i = 0; i < slides.length; i++) for (const r of await z.rels(slides[i])) {
    if (!r.type.endsWith('/comments') || !z.has(r.path)) continue; const doc = await z.xml(r.path); const modern = doc.documentElement.namespaceURI === N; lists.set(i, { part: r.path, doc, modern }); const [W, H] = sheet.sizes[i] ?? [720, 540];
    for (const cm of all(doc, 'cm')) {
      const pos = kid(cm, 'pos'); const u = modern ? 12700 : 8; let x = Number(attr(pos, 'x')) / u / W; let y = Number(attr(pos, 'y')) / u / H;
      if (!pos) { [x, y] = [0.02, 0.02]; const sp = all(cm, 'spMk')[0]; const id = attr(sp, 'id'); if (id) { const n = all(await z.xml(slides[i]), 'cNvPr').find((e) => attr(e, 'id') === id); const off = n?.parentElement?.parentElement && all(n.parentElement.parentElement, 'off')[0]; if (off) { x = Number(attr(off, 'x')) / 12700 / W; y = Number(attr(off, 'y')) / 12700 / H; } } }
      const r4 = [[Math.max(0, Math.min(0.97, x || 0)), Math.max(0, Math.min(0.97, y || 0)), 0, 0]];
      if (modern) {
        const id = attr(cm, 'id')!; where.set(id, { part: r.path, node: cm, modern, slide: i }); list.push({ id, who: newNames.get(attr(cm, 'authorId') ?? '') || tx('이름 없음', 'No name'), at: utc(attr(cm, 'created')), text: lines(kid(cm, 'txBody')), on: '', p: i, r: r4 });
        for (const q of all(cm, 'reply')) { const k = attr(q, 'id')!; where.set(k, { part: r.path, node: q, modern, slide: i }); list.push({ id: k, parent: id, who: newNames.get(attr(q, 'authorId') ?? '') || tx('이름 없음', 'No name'), at: utc(attr(q, 'created')), text: lines(kid(q, 'txBody')), on: '', p: i }); }
      } else {
        const id = `${i}/${attr(cm, 'authorId')}/${attr(cm, 'idx')}`; const up = all(cm, 'parentCm')[0]; where.set(id, { part: r.path, node: cm, modern, slide: i });
        list.push({ id, who: oldNames.get(attr(cm, 'authorId') ?? '') || tx('이름 없음', 'No name'), at: local(attr(cm, 'dt')), text: (kid(cm, 'text')?.textContent ?? '').trim(), on: '', p: i, parent: up ? `${i}/${attr(up, 'authorId')}/${attr(up, 'idx')}` : undefined, r: up ? undefined : r4 });
      }
    }
  }
  /** 새 꼴 메모가 쪽을 가리키는 두 번호 */
  async function mark(i: number): Promise<[string, string]> {
    const slide = await z.xml(slides[i]); const pres = await z.xml(main); const rid = (await z.rels(main)).find((r) => r.path === slides[i])?.id;
    return [attr(all(pres, 'sldId').find((s) => s.getAttributeNS(R, 'id') === rid), 'id') ?? '256', attr(all(kid(slide.documentElement, 'cSld')!, 'creationId').pop(), 'val') ?? '0'];
  }
  const body = (d: Document, text: string) => { const b = d.createElementNS(N, 'p188:txBody'); b.append(d.createElementNS(A, 'a:bodyPr'), d.createElementNS(A, 'a:lstStyle')); for (const l of clean(text).split('\n')) { const p = d.createElementNS(A, 'a:p'); const r = d.createElementNS(A, 'a:r'); const pr = d.createElementNS(A, 'a:rPr'); pr.setAttribute('lang', 'ko-KR'); const t = d.createElementNS(A, 'a:t'); t.textContent = l; r.append(pr, t); p.append(r); b.append(p); } return b; };
  async function newAuthor(name: string) { const d = await z.xml(na!.path); const old = all(d, 'author').find((a) => attr(a, 'name') === name); if (old) return attr(old, 'id')!; const a = d.createElementNS(N, 'p188:author'); const id = guid(); for (const [k, v] of [['id', id], ['name', name], ['initials', init(name)], ['userId', name], ['providerId', 'None']]) a.setAttribute(k, v); d.documentElement.append(a); z.touch(na!.path); return id; }
  /** 예전 꼴 글쓴이의 [번호, 다음 메모 순번] */
  async function oldAuthor(name: string): Promise<[string, string]> {
    let path = oa?.path ?? ''; if (!path || !z.has(path)) { path = 'ppt/commentAuthors.xml'; z.make(path, `<p:cmAuthorLst xmlns:p="${P}"/>`); await z.link(main, `${R}/commentAuthors`, path); await z.type(path, `${CT}commentAuthors+xml`); }
    const d = await z.xml(path); const l = all(d, 'cmAuthor'); let a = l.find((k) => attr(k, 'name') === name); if (!a) { a = d.createElementNS(P, 'p:cmAuthor'); const id = l.reduce((m, k) => Math.max(m, Number(attr(k, 'id')) || 0), -1) + 1; for (const [k, v] of [['id', String(id)], ['name', name], ['initials', init(name)], ['lastIdx', '0'], ['clrIdx', String(id)]]) a.setAttribute(k, v); d.documentElement.append(a); }
    const used = list.filter((m) => m.id.split('/')[1] === attr(a, 'id')).map((m) => Number(m.id.split('/')[2]) || 0); const n = Math.max(Number(attr(a, 'lastIdx')) || 0, ...used) + 1; a.setAttribute('lastIdx', String(n)); z.touch(path); return [attr(a, 'id')!, String(n)];
  }
  async function oldComment(d: Document, who: string, text: string, x: string, y: string, up?: Element) {
    const [aid, idx] = await oldAuthor(who); const cm = d.createElementNS(P, 'p:cm'); cm.setAttribute('authorId', aid); cm.setAttribute('dt', `${stamp()}.000`); cm.setAttribute('idx', idx); const pos = d.createElementNS(P, 'p:pos'); pos.setAttribute('x', x); pos.setAttribute('y', y); const t = d.createElementNS(P, 'p:text'); t.textContent = clean(text); cm.append(pos, t);
    const ex = d.createElementNS(P, 'p:extLst'); const e = d.createElementNS(P, 'p:ext'); e.setAttribute('uri', THREAD); const th = d.createElementNS(P15, 'p15:threadingInfo'); th.setAttribute('timeZoneBias', String(new Date().getTimezoneOffset())); if (up) { const k = d.createElementNS(P15, 'p15:parentCm'); k.setAttribute('authorId', attr(up, 'authorId')!); k.setAttribute('idx', attr(up, 'idx')!); th.append(k); } e.append(th); ex.append(e); cm.append(ex); d.documentElement.append(cm);
  }

  return {
    list,
    async spot(p, x, y) { const [W, H] = sheet.sizes[p]; const hit = layoutHit(await sheet.runs(p), x * W, y * H); return { p, r: [[x, y, 0, 0]], label: hit?.text.trim() ? short(hit.text) : tx(`${p + 1}쪽 이 자리`, `This spot on slide ${p + 1}`), key: [x, y] }; },
    async apply(c: Change) {
      if (all(await z.xml(main), 'sldSz')[0]?.namespaceURI !== P) throw Error(tx('이 PPT는 드문 꼴이라 메모를 저장할 수 없어요', 'This presentation has an unusual structure, so comments can\'t be saved'));
      if (c.op === 'add') {
        const i = c.spot.p; const [x, y] = c.spot.key as number[]; const [W, H] = sheet.sizes[i]; let l = lists.get(i); const modern = l ? l.modern : !!na && z.has(na.path);
        if (!l) {
          const slide = await z.xml(slides[i]);
          if (modern) {
            const [sid, cid] = await mark(i); const hex = (v: string) => Number(v).toString(16).toUpperCase();
            const part = z.free((n) => `ppt/comments/modernComment_${hex(sid)}_${hex(cid)}${n > 1 ? `_${n}` : ''}.xml`); const doc = z.make(part, `<p188:cmLst xmlns:a="${A}" xmlns:r="${R}" xmlns:p188="${N}"/>`); await z.type(part, 'application/vnd.ms-powerpoint.comments+xml'); const id = await z.link(slides[i], 'http://schemas.microsoft.com/office/2018/10/relationships/comments', part);
            let ex = kid(slide.documentElement, 'extLst'); if (!ex) { ex = slide.createElementNS(P, 'p:extLst'); slide.documentElement.append(ex); } const e = slide.createElementNS(P, 'p:ext'); e.setAttribute('uri', LINK); const cr = slide.createElementNS(N, 'p188:commentRel'); cr.setAttributeNS(R, 'r:id', id); e.append(cr); ex.append(e); z.touch(slides[i]); l = { part, doc, modern };
          } else { const part = z.free((n) => `ppt/comments/comment${n}.xml`); const doc = z.make(part, `<p:cmLst xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"/>`); await z.type(part, `${CT}comments+xml`); await z.link(slides[i], `${R}/comments`, part); l = { part, doc, modern }; }
        }
        const d = l.doc; z.touch(l.part);
        if (!modern) await oldComment(d, c.who, c.text, String(Math.round(x * W * 8)), String(Math.round(y * H * 8)));
        else {
          const same = all(d, 'sldMk')[0]; const old = [attr(same, 'sldId'), attr(same, 'cId')]; const [sid, cid] = old[0] && old[1] ? (old as string[]) : await mark(i);
          const cm = d.createElementNS(N, 'p188:cm'); cm.setAttribute('id', guid()); cm.setAttribute('authorId', await newAuthor(c.who)); cm.setAttribute('created', new Date().toISOString().slice(0, 23)); const mk = d.createElementNS(PC, 'pc:sldMkLst'); const sm = d.createElementNS(PC, 'pc:sldMk'); sm.setAttribute('cId', cid); sm.setAttribute('sldId', sid); mk.append(d.createElementNS(PC, 'pc:docMk'), sm);
          const pos = d.createElementNS(N, 'p188:pos'); pos.setAttribute('x', String(Math.round(x * W * 12700))); pos.setAttribute('y', String(Math.round(y * H * 12700))); cm.append(mk, pos, body(d, c.text)); d.documentElement.append(cm);
        }
        return z.bytes();
      }
      const w = where.get(c.id)!; z.touch(w.part); const d = w.node.ownerDocument!;
      if (c.op === 'edit') { if (w.modern) kid(w.node, 'txBody')?.replaceWith(body(d, c.text)); else kid(w.node, 'text')!.textContent = clean(c.text); }
      else if (c.op === 'remove') {
        for (const m of list) if (m.id === c.id || m.parent === c.id) where.get(m.id)!.node.remove(); for (const r of all(d, 'replyLst')) if (!r.children.length) r.remove();
      } else {
        const top = where.get(list.find((m) => m.id === c.id)?.parent ?? c.id)!;
        if (!w.modern) { const pos = kid(top.node, 'pos')!; await oldComment(d, c.who, c.text, attr(pos, 'x')!, attr(pos, 'y')!, top.node); }
        else { let l = kid(top.node, 'replyLst'); if (!l) { l = d.createElementNS(N, 'p188:replyLst'); top.node.insertBefore(l, kid(top.node, 'txBody')!); } const q = d.createElementNS(N, 'p188:reply'); q.setAttribute('id', guid()); q.setAttribute('authorId', await newAuthor(c.who)); q.setAttribute('created', new Date().toISOString().slice(0, 23)); q.append(body(d, c.text)); l.append(q); }
      }
      return z.bytes();
    },
  };
}
