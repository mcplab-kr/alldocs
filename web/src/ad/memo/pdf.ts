import { t as tx } from '../../i18n';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFPage } from 'pdf-lib';
import { clean } from './pkg';
import { type Change, type Memo, type Notes } from './types';

const N = PDFName.of; const KINDS = ['Text', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'FreeText', 'Square', 'Circle', 'Ink', 'Line', 'Stamp', 'Polygon', 'PolyLine', 'Caret']; const LIMIT = 60 * 1024 * 1024;
const str = (d: PDFDict, k: string) => { const v = d.lookup(N(k)); return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : ''; };
const when = (s: string) => { const m = /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:(Z)|([+-])(\d\d)'?(\d\d)?)?/.exec(s); if (!m) return 0; const n = (i: number, or = 0) => (m[i] ? Number(m[i]) : or); if (m[7] || m[8]) return Date.UTC(n(1), n(2, 1) - 1, n(3, 1), n(4), n(5), n(6)) - (m[8] === '-' ? -1 : 1) * (n(9) * 60 + n(10)) * 60000; return new Date(n(1), n(2, 1) - 1, n(3, 1), n(4), n(5), n(6)).getTime(); };
const now = () => { const d = new Date(); const z = -d.getTimezoneOffset(); const p = (v: number) => String(Math.abs(v)).padStart(2, '0'); return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${z < 0 ? '-' : '+'}${p(Math.trunc(z / 60))}'${p(z % 60)}'`; };
interface Frame { x: number; y: number; w: number; h: number; turn: number }
/** 폰이 그리는 쪽 = 잘린 틀(CropBox)을 돌린 모습 */
function frame(p: PDFPage): Frame { const m = p.getMediaBox(); const c = p.getCropBox(); const x = Math.max(m.x, c.x); const y = Math.max(m.y, c.y); const w = Math.min(m.x + m.width, c.x + c.width) - x; const h = Math.min(m.y + m.height, c.y + c.height) - y; const b = w > 0 && h > 0 ? { x, y, w, h } : { x: m.x, y: m.y, w: m.width, h: m.height }; return { ...b, turn: ((p.getRotation().angle % 360) + 360) % 360 }; }
/** 문서 좌표 → 보이는 쪽의 비율 */
function seen(f: Frame, X: number, Y: number): [number, number] { const u = (X - f.x) / f.w; const v = (Y - f.y) / f.h; return f.turn === 90 ? [v, u] : f.turn === 180 ? [1 - u, v] : f.turn === 270 ? [1 - v, 1 - u] : [u, 1 - v]; }
function back(f: Frame, a: number, b: number): [number, number] { const [u, v] = f.turn === 90 ? [b, a] : f.turn === 180 ? [1 - a, b] : f.turn === 270 ? [1 - b, 1 - a] : [a, 1 - b]; return [f.x + u * f.w, f.y + v * f.h]; }
const clamp = (v: number) => Math.max(0, Math.min(1, v));

export async function pdfNotes(bytes: Uint8Array): Promise<Notes> {
  if (bytes.length > LIMIT) throw Error(tx('60MB가 넘는 PDF는 메모를 달 수 없어요', 'You can\'t comment on PDFs over 60 MB'));
  let doc: PDFDocument; try { doc = await PDFDocument.load(bytes, { updateMetadata: false }); } catch (e) { throw Error(/encrypt/i.test(String(e)) ? tx('암호나 잠금이 걸린 PDF에는 메모를 달 수 없어요', 'You can\'t comment on locked or password-protected PDFs') : tx('이 PDF는 속이 깨져 있어 메모를 달 수 없어요', 'This PDF is damaged, so comments can\'t be added')); }
  const pages = doc.getPages(); const list: Memo[] = []; const at = new Map<string, { page: PDFPage; dict: PDFDict; ref: PDFRef }>(); const links: [string, string][] = [];
  const annots = (p: PDFPage) => { const a = p.node.lookup(N('Annots')); return a instanceof PDFArray ? a : undefined; };
  const kind = (d: PDFDict) => { const s = d.lookup(N('Subtype')); return s instanceof PDFName ? s.decodeText() : ''; };
  pages.forEach((page, p) => {
    const a = annots(page); if (!a) return; const f = frame(page);
    for (let i = 0; i < a.size(); i++) {
      const ref = a.get(i); const d = a.lookup(i); if (!(ref instanceof PDFRef) || !(d instanceof PDFDict)) continue; const k = kind(d); const text = str(d, 'Contents').replace(/\r\n?/g, '\n').trim(); if (!KINDS.includes(k) || (!text && k !== 'Text')) continue;
      const rc = d.lookup(N('Rect')); const v = rc instanceof PDFArray ? Array.from({ length: 4 }, (_, n) => { const q = rc.lookup(n); return q instanceof PDFNumber ? q.asNumber() : 0; }) : [0, 0, 0, 0]; const [x1, y1] = seen(f, v[0], v[1]); const [x2, y2] = seen(f, v[2], v[3]); const x = clamp(Math.min(x1, x2)); const y = clamp(Math.min(y1, y2)); const id = `${ref.objectNumber}`; const irt = d.get(N('IRT')); if (irt instanceof PDFRef) links.push([id, `${irt.objectNumber}`]);
      at.set(id, { page, dict: d, ref }); list.push({ id, who: str(d, 'T') || tx('이름 없음', 'No name'), at: when(str(d, 'M') || str(d, 'CreationDate')), text, on: '', p, r: [k === 'Text' ? [x, y, 0, 0] : [x, y, Math.abs(x2 - x1), Math.abs(y2 - y1)]] });
    }
  });
  for (const [id, up] of links) { let top = up; for (let i = 0; i < 50; i++) { const n = links.find((l) => l[0] === top); if (!n || n[1] === id) break; top = n[1]; } const m = list.find((k) => k.id === id); if (m && at.has(top) && top !== id) m.parent = top; }
  const signed = () => { for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict)) continue; const v = o.lookup(N('V'));
    if (o.get(N('ByteRange')) || (v instanceof PDFDict && (v.get(N('ByteRange')) || o.get(N('FT')) === N('Sig')))) return true;
  } return doc.catalog.has(N('Perms')); };
  function note(page: PDFPage, x: number, y: number, who: string, text: string, up?: PDFRef) {
    const c = doc.context; const d = c.obj({ Type: 'Annot', Subtype: 'Text', Name: 'Comment', F: 28, C: [1, 0.8, 0.2], CA: 1, Open: false, Rect: [x, y - 20, x + 20, y] }) as PDFDict; const T = (k: string, v: string) => d.set(N(k), PDFHexString.fromText(v)); T('Contents', clean(text)); T('T', who); d.set(N('M'), PDFString.of(now())); d.set(N('CreationDate'), PDFString.of(now())); T('NM', crypto.randomUUID()); d.set(N('P'), page.ref);
    if (up) { d.set(N('IRT'), up); d.set(N('RT'), N('R')); } const ref = c.register(d); const l = annots(page); if (l) l.push(ref); else page.node.set(N('Annots'), c.obj([ref]));
  }
  return {
    list,
    spot: async (p, x, y) => ({ p, r: [[x, y, 0, 0]], label: tx(`${p + 1}쪽 이 자리`, `This spot on page ${p + 1}`), key: [x, y] }),
    async apply(c: Change) {
      if (signed()) throw Error(tx('전자서명된 PDF라 메모를 달면 서명이 깨져요. 그래서 막아 두었어요', 'This PDF is digitally signed. A comment would break the signature, so it\'s blocked'));
      if (c.op === 'add') { const page = pages[c.spot.p]; const f = frame(page); const [x, y] = c.spot.key as number[]; const [X, Y] = back(f, x, y); note(page, Math.max(f.x, Math.min(X, f.x + f.w - 20)), Math.min(f.y + f.h, Math.max(Y, f.y + 20)), c.who, c.text); }
      else {
        const t = at.get(c.id)!;
        if (c.op === 'reply') { const top = at.get(list.find((m) => m.id === c.id)?.parent ?? c.id)!; const rc = top.dict.lookup(N('Rect')) as PDFArray; const v = [0, 1, 2, 3].map((n) => (rc.lookup(n) as PDFNumber).asNumber()); note(top.page, Math.min(v[0], v[2]), Math.max(v[1], v[3]), c.who, c.text, top.ref); }
        else if (c.op === 'edit') { t.dict.set(N('Contents'), PDFHexString.fromText(clean(c.text))); t.dict.set(N('M'), PDFString.of(now())); t.dict.delete(N('RC')); if (kind(t.dict) === 'FreeText') t.dict.delete(N('AP')); }
        else for (const m of list) if (m.id === c.id || m.parent === c.id) { const g = at.get(m.id)!; const l = annots(g.page)!; const pop = g.dict.get(N('Popup')); for (let i = l.size() - 1; i >= 0; i--) { const r = l.get(i); if (r === g.ref || (pop && r === pop)) l.remove(i); } doc.context.delete(g.ref); if (pop instanceof PDFRef) doc.context.delete(pop); }
      }
      return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
    },
  };
}
