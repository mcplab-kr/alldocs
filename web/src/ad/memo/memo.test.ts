/** 메모 — 실제 오피스·한컴이 만든 견본에 달고·답하고·고치고·지워 본 뒤 다시 열어 확인한다. OUT 을 주면 결과를 남긴다(진짜 프로그램으로 열어 볼 것). */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import JSZip from 'jszip';
import { PDFDocument, degrees } from 'pdf-lib';
import { loadNodeRhwp } from '../../agent/rhwpNode';
import { anchorParagraph } from '../../formats/nativeRich';
import type { PrintTextRun } from '../../platform/officeLayout';
import { cellSpot } from './cells';
import { change, openNotes, threads, type Notes, type Sheet, type Spot } from './index';
import type { Kind } from '../native';

vi.mock('../../platform/rhwpRenderer', async () => ({ ensureRhwpReady: async () => (await import('../../agent/rhwpNode')).loadNodeRhwp() }));
const HERE = '../시험/견본/'; const MORE = process.env.SAMPLES; const OUT = process.env.OUT;
const KIND: Record<string, Kind> = { hwp: 'hwp', hwpx: 'hwp', docx: 'word', pptx: 'slide', xlsx: 'sheet', pdf: 'pdf' };
const files = [HERE, ...(MORE ? [MORE] : [])].flatMap((d) => (existsSync(d) ? readdirSync(d).map((n) => d + n) : [])).filter((n) => KIND[n.split('.').pop()!]);
beforeAll(async () => { (globalThis as Record<string, unknown>).measureTextWidth = (_f: string, t: string) => t.length * 8; await loadNodeRhwp(); });

/** 그리는 부품 대신 문단마다 한 줄씩 놓은 가짜 쪽 */
async function paper(bytes: Uint8Array, kind: Kind): Promise<Sheet> {
  const runs: PrintTextRun[] = [];
  if (kind === 'word') { const z = await JSZip.loadAsync(bytes); const d = new DOMParser().parseFromString(await z.file('word/document.xml')!.async('string'), 'application/xml'); let y = 0; for (const p of d.getElementsByTagNameNS('*', 'p')) { const k = anchorParagraph(p, 'word/document.xml').layoutKey; const text = [...p.getElementsByTagNameNS('*', 't')].filter((t) => t.parentElement?.parentElement === p).map((t) => t.textContent).join(''); if (k && text) runs.push({ text, x: 50, y: (y += 14), width: text.length * 10, height: 12, docx: { source: { story: 'body', path: k.split('/').map(Number) } } } as unknown as PrintTextRun); } }
  return { count: 1, sizes: [[600, 14 * (runs.length + 2) + 800]], runs: async () => runs };
}
async function somewhere(n: Notes, kind: Kind, s: Sheet, bytes: Uint8Array): Promise<Spot> {
  if (kind === 'sheet') { const z = await JSZip.loadAsync(bytes); const tab = new DOMParser().parseFromString(await z.file('xl/workbook.xml')!.async('string'), 'application/xml').getElementsByTagNameNS('*', 'sheet')[0].getAttribute('name')!; const used = new Set(n.list.filter((m) => m.tab === tab).map((m) => m.cell)); return cellSpot(tab, ['B2', 'D4', 'E9'].find((r) => !used.has(r))!); }
  if (kind === 'pdf' || kind === 'slide') return n.spot(0, 0.3, 0.2);
  if (kind === 'word') { const r = (await s.runs(0)).find((k) => k.text.replace(/\s/g, '').length > 5)!; return n.spot(0, (r.x + r.width * 0.6) / s.sizes[0][0], (r.y + 6) / s.sizes[0][1]); }
  const { HwpDocument } = await loadNodeRhwp(); const d = new HwpDocument(bytes); const i = JSON.parse(d.getPageInfo(0)); const l = JSON.parse(d.getPageTextLayout(0)).runs.filter((r: { text: string }) => r.text.trim().length > 3); d.free(); const r = l[l.length >> 1]; return n.spot(0, (r.x + r.w * 0.6) / i.width, (r.y + r.h / 2) / i.height);
}
const plain = async (bytes: Uint8Array, kind: Kind) => { // 메모 말고 본문은 그대로여야 한다
  if (kind === 'pdf') return (await PDFDocument.load(bytes)).getPageCount(); if (bytes[0] !== 0x50) return ''; const z = await JSZip.loadAsync(bytes); const out: string[] = [];
  for (const [n, f] of Object.entries(z.files).sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (!f.dir && !/omment|person|uthors|Content_Types|\.rels$|vmlDrawing|content\.hpf|memoExtended/.test(n)) { let s = await f.async('string'); if (/(document|section\d+|sheet\d+|slide\d+)\.xml$/.test(n)) { s = s.replace(/<(\w+:)?fieldBegin[^>]*type="MEMO"[\s\S]*?<\/(\w+:)?fieldBegin>/g, '').replace(/<w:t[ >][^<]*<\/w:t>|<hp:t[ >][^<]*<\/hp:t>|<hp:t\/>/g, (m) => m.replace(/<[^>]+>/g, '')).replace(/<[^>]+>/g, ''); } out.push(`${n}:${s}`); }
  return out.join('\n');
};

describe.each(files.map((f) => [f.split('/').pop()!, f]))('%s', (name, path) => {
  it('달고 답하고 고치고 지운다', async () => {
    const kind = KIND[name.split('.').pop()!]; let bytes: Uint8Array = new Uint8Array(readFileSync(path)); const s = await paper(bytes, kind); const open = (b: Uint8Array) => openNotes(kind, b, s); let n = await open(bytes); const was = n.list.length; const base = await plain(bytes, kind);
    const spot = await somewhere(n, kind, s, bytes); expect(spot.label).toBeTruthy(); const go = async (c: Parameters<typeof change>[1]) => { ({ bytes, notes: n } = await change(n, c, open)); };
    await go({ op: 'add', spot, who: '박 & <민>', text: '첫 줄 <확인> & "따옴표"\n둘째 줄 😀' }); expect(n.list.length).toBe(was + 1);
    const mine = () => n.list.find((m) => m.who === '박 & <민>' && !m.parent)!; expect(mine().text).toBe('첫 줄 <확인> & "따옴표"\n둘째 줄 😀'); if (kind === 'word' || kind === 'hwp') expect(mine().on.replace(/\s/g, '')).toBe(spot.label.replace(/\s/g, '')); if (kind !== 'word') expect(mine().p).toBe(0); else { await n.locate!(); expect(mine().p).toBe(0); }
    await go({ op: 'edit', id: mine().id, text: '고친 메모' }); expect(mine().text).toBe('고친 메모');
    if (mine().alone) await expect(change(n, { op: 'reply', id: mine().id, who: '짝', text: '답' }, open)).rejects.toThrow('답글'); else { await go({ op: 'reply', id: mine().id, who: '짝', text: '답글이에요' }); await go({ op: 'reply', id: mine().id, who: '박 & <민>', text: '또 답글' }); expect(threads(n.list).find((t) => t.top.id === mine().id)!.replies.map((r) => r.text).sort()).toEqual(['답글이에요', '또 답글']); }
    expect(await plain(bytes, kind)).toBe(base); if (OUT) writeFileSync(`${OUT}/메모_${name}`, bytes);
    await go({ op: 'remove', id: mine().id }); expect(n.list.length).toBe(was); expect(await plain(bytes, kind)).toBe(base); if (OUT) writeFileSync(`${OUT}/지움_${name}`, bytes);
    for (const t of threads(n.list)) { const has = n.list.length; const id = n.list.find((m) => m.text === t.top.text && m.who === t.top.who)!.id; if (!t.top.alone) await go({ op: 'reply', id, who: '손님', text: '원래 메모에 단 답글' }); else await go({ op: 'edit', id, text: '원래 메모를 고침' }); expect(n.list.length).toBe(has + (t.top.alone ? 0 : 1)); }
    if (OUT && was) writeFileSync(`${OUT}/원래것_${name}`, bytes);
  }, 120000);
});
it('돌리고 자른 PDF 에서도 누른 자리에 앉는다', async () => {
  for (const turn of [0, 90, 180, 270]) { const d = await PDFDocument.create(); const p = d.addPage([600, 800]); p.setCropBox(50, 100, 400, 500); p.setRotation(degrees(turn)); const b = await d.save(); const open = (x: Uint8Array) => openNotes('pdf', x, { count: 1, sizes: [[400, 500]], runs: async () => [] }); const n = await open(b); const r = await change(n, { op: 'add', spot: await n.spot(0, 0.5, 0.4), who: 'ㄱ', text: 'ㄴ' }, open); const q = r.notes.list[0].r![0]; expect(Math.abs(q[0] - 0.5) + Math.abs(q[1] - 0.4)).toBeLessThan(0.12); }
});

const first = (ext: string) => files.find((f) => f.endsWith(ext))!; const load = (f: string) => new Uint8Array(readFileSync(f));
const cook = async (b: Uint8Array, f: (z: JSZip) => Promise<void> | void): Promise<Uint8Array> => { const z = await JSZip.loadAsync(b); await f(z); return new Uint8Array(await z.generateAsync({ type: 'uint8array' })); };
it('전자서명된 문서에는 달지 않는다', async () => {
  const b = await cook(load(first('.docx')), (z) => { z.file('_xmlsignatures/sig1.xml', '<Signature/>'); }); const s = await paper(b, 'word'); const n = await openNotes('word', b, s); await expect(n.apply({ op: 'add', spot: await somewhere(n, 'word', s, b), who: 'ㄱ', text: 'ㄴ' })).rejects.toThrow('전자서명');
  const d = await PDFDocument.create(); d.addPage(); d.context.register(d.context.obj({ FT: 'Sig', V: { Type: 'Sig', ByteRange: [0, 1, 2, 3], Contents: 'x' } })); const q = await d.save(); const m = await openNotes('pdf', q, await paper(q, 'pdf')); await expect(m.apply({ op: 'add', spot: await m.spot(0, 0.5, 0.5), who: 'ㄱ', text: 'ㄴ' })).rejects.toThrow('전자서명');
});
it('한글 문서 이름표는 누르지 않은 채 맨 앞에 남는다', async () => {
  const f = first('.hwpx'); const b = load(f); const s = await paper(b, 'hwp'); const n = await openNotes('hwp', b, s); const r = await n.apply({ op: 'add', spot: await somewhere(n, 'hwp', s, b), who: 'ㄱ', text: 'ㄴ' });
  expect(new DataView(r.buffer, r.byteOffset).getUint16(8, true)).toBe(0); expect(new TextDecoder().decode(r.subarray(30, 38))).toBe('mimetype');
}, 60000);
it('이모지 다음 낱말을 눌러도 그 낱말에 붙는다', async () => {
  const b = await cook(load(first('.docx')), async (z) => { const p = 'word/document.xml'; const x = await z.file(p)!.async('string'); z.file(p, x.replace(/(<w:body>)/, '$1<w:p><w:r><w:t>😀 가 나</w:t></w:r></w:p>')); });
  const s = await paper(b, 'word'); const n = await openNotes('word', b, s); const r = (await s.runs(0))[0]; expect(r.text).toBe('😀 가 나'); const [W, H] = s.sizes[0]; const seen = new Set<string>(); for (let x = r.x + 1; x < r.x + r.width; x += 3) seen.add((await n.spot(0, x / W, (r.y + 6) / H)).label); expect([...seen]).toEqual(['😀', '가', '나']);
});
it('링크가 든 워드 메모는 글만 바꿔 링크를 지우지 않는다', async () => {
  const b0 = load(first('.docx')); const s = await paper(b0, 'word'); const n0 = await openNotes('word', b0, s); const b1 = await n0.apply({ op: 'add', spot: await somewhere(n0, 'word', s, b0), who: 'ㄱ', text: '링크메모' });
  const b = await cook(b1, async (z) => { const p = Object.keys(z.files).find((k) => /word\/comments\d*\.xml$/.test(k))!; z.file(p, (await z.file(p)!.async('string')).replace(/(<w:t[^>]*>링크메모<\/w:t><\/w:r>)/, '$1<w:hyperlink w:anchor="a"><w:r><w:t>여기</w:t></w:r></w:hyperlink>')); });
  const n = await openNotes('word', b, s); await expect(n.apply({ op: 'edit', id: n.list.find((m) => m.text.includes('링크메모'))!.id, text: '바꿈' })).rejects.toThrow('링크');
});
it('새 꼴 PPT 메모를 다 지우고 다시 달아도 쪽 번호가 남는다', async () => {
  const f = files.filter((k) => k.endsWith('.pptx')); let ran = 0;
  for (const p of f) { let b: Uint8Array = load(p); const s = await paper(b, 'slide'); const open = (x: Uint8Array) => openNotes('slide', x, s); let n = await open(b); const z = await JSZip.loadAsync(b); if (!Object.keys(z.files).some((k) => k.includes('modernComment'))) continue; ran++;
    const at = n.list[0].p!; for (const t of threads(n.list).filter((k) => k.top.p === at)) ({ bytes: b, notes: n } = await change(n, { op: 'remove', id: t.top.id }, open));
    b = await n.apply({ op: 'add', spot: await n.spot(at, 0.3, 0.3), who: 'ㄱ', text: 'ㄴ' }); const x = await JSZip.loadAsync(b); const t = (await Promise.all(Object.keys(x.files).filter((k) => k.includes('modernComment')).map((k) => x.file(k)!.async('string')))).join(''); expect(t).toMatch(/sldId="\d+"/); expect(t).not.toContain('undefined'); expect(t).not.toContain('data-x'); }
  if (MORE) expect(ran).toBeGreaterThan(0);
}, 60000);
