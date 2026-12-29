/** 문서를 바로 PDF 로 만들어 폰의 인쇄 창에 넘긴다(미리보기·쪽 고르기·PDF 저장은 폰 인쇄 창이 한다). */
import { t as tx } from '../i18n';
import type { OfficeLayout } from '../platform/officeLayout';
import type { OpenDocument } from '../types/document';
import { call, stash } from './native';
import { item, sheet, toast } from './ui';

const stem = (name: string) => `${name.replace(/\.[^./]+$/, '')}.pdf`;
export const sendPdf = async (name: string, bytes: Uint8Array) => { call('printData', { k: await stash(bytes), name: stem(name) }); };

let running = false;
/** 쪽마다 그림(200dpi) 위에 안 보이는 글자를 얹어, 저장한 PDF 에서도 글자가 찾아진다. */
export async function printLayout(name: string, lay: OfficeLayout) {
  if (running) return; running = true;
  try {
    const { PDFDocument } = await import('pdf-lib'); const { addSearchText, createPrintFont } = await import('../platform/printPdf');
    const pdf = await PDFDocument.create(); const c = document.createElement('canvas');
    let font: Awaited<ReturnType<typeof createPrintFont>> | undefined; let has: Set<number> | undefined;
    for (let i = 0; i < lay.count; i++) {
      toast(tx(`인쇄 준비 중 · ${i + 1}/${lay.count}쪽`, `Preparing to print · page ${i + 1}/${lay.count}`));
      const { widthPt: w, heightPt: h } = lay.pageSize(i); await lay.render(c, i, Math.round(Math.min(w * (200 / 72), 2600, (2600 * w) / h)), 1);
      const g = c.getContext('2d')!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9)); if (!b) throw Error(`${i + 1}${tx('쪽을 그리지 못했어요', 'Couldn\'t draw the page')}`);
      const page = pdf.addPage([w, h]); page.drawImage(await pdf.embedJpg(await b.arrayBuffer()), { x: 0, y: 0, width: w, height: h });
      const runs = await lay.textRuns?.(i) ?? [];
      if (runs.some((r) => r.text.trim())) {
        try { font ??= await createPrintFont(pdf); has ??= new Set(font.getCharacterSet()); await addSearchText(page, font, has, runs, w, h); } catch (e) { console.warn(tx('글자 얹기 실패', 'Text layer failed'), String(e)); }
      }
      await new Promise((r) => setTimeout(r));
    }
    c.width = c.height = 0; if (!lay.count) throw Error(tx('인쇄할 쪽이 없어요', 'Nothing to print'));
    await sendPdf(name, await pdf.save());
  } finally { running = false; }
}

/** 편집 화면에서 인쇄 — 지금 고친 모습 그대로 */
export async function printDoc(doc: OpenDocument) {
  try {
    toast(tx('인쇄 준비 중', 'Preparing to print')); const p = doc.payload;
    const { serializeDocumentToBytes } = await import('../formats');
    if (p.kind === 'text' || doc.format === 'csv') {
      const { buildPrintableHtml, getDefaultPrintSettings } = await import('../platform/printExport');
      call('printHtml', { k: await stash(new TextEncoder().encode(buildPrintableHtml(doc, getDefaultPrintSettings(doc)))), name: stem(doc.name) }); return;
    }
    const { bytes } = await serializeDocumentToBytes(doc);
    if (p.kind === 'pdf') return await sendPdf(doc.name, bytes);
    if (p.kind === 'spreadsheet') {
      const now = p.data.sheets[p.data.activeSheetIndex]?.name;
      const run = async (all: boolean) => {
        const { loadSpreadsheetPrintLayout } = await import('../platform/xlsxPrintLayout'); const lay = await loadSpreadsheetPrintLayout('xlsx', bytes, now, all, undefined, doc.name);
        try { await printLayout(doc.name, lay); } finally { lay.destroy(); }
      };
      if (p.data.sheets.length < 2) return await run(false);
      sheet(tx('어디까지 인쇄할까요?', 'What do you want to print?'), item('one', 'doc', tx('지금 시트만', 'This sheet'), now) + item('all', 'grid', tx('모든 시트', 'All sheets'), tx(`${p.data.sheets.length}개`, `${p.data.sheets.length} sheet${p.data.sheets.length === 1 ? '' : 's'}`)), (box, close) => box.addEventListener('click', (e) => {
        const a = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!a) return; close(); run(a === 'all').catch(oops);
      })); return;
    }
    const lay = doc.format === 'hwp' || doc.format === 'hwpx' ? await (await import('../platform/rhwpRenderer')).loadHangulPrintLayout(bytes)
      : await (await import('../platform/officeLayout')).loadOfficeLayout(doc.format === 'pptx' ? 'pptx' : 'docx', bytes);
    try { await printLayout(doc.name, lay); } finally { lay.destroy(); }
  } catch (e) { oops(e as Error); }
}
const oops = (e: Error) => { console.warn(tx('인쇄 실패', 'Print failed'), String(e)); toast(tx('인쇄 준비를 못 했어요. 다시 해 주세요', 'Couldn\'t prepare printing. Please try again'), true); };
