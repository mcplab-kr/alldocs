/** 고치기 화면이 처음 열 문서를 마련한다: 폰 파일 · 저장 못 한 편집 이어받기 · 빈 새 문서 */
import { t as tx } from '../i18n';
import type { OpenDocument } from '../types/document';
import type { RecentDoc } from '../platform/storage';
import { docId, docOnce, go, params, readFile } from './native';
import { handleOf, leaving } from './files';
import { setReading } from './reading';
import { sheet, toast } from './ui';

export interface Opened { doc: OpenDocument; bytes: Uint8Array; draft?: number }
const OLD = 30 * 86400000;

const askDraft = () => new Promise<boolean>((ok) => {
  let picked = false;
  sheet(tx('저장하지 못한 편집이 남아 있어요', 'You have unsaved edits'), `<p>${tx('지난번에 고치다가 저장하지 않고 닫힌 내용이에요.', 'These edits were closed last time without saving.')}</p><div class="pad"><button class="btn" data-y="1">${tx('이어서 고치기', 'Continue editing')}</button><button class="btn soft" data-y="0" style="margin-top:8px">${tx('버리고 원래 파일 열기', 'Discard and open the original')}</button></div>`, (box, close) => {
    box.addEventListener('click', (e) => { const y = (e.target as HTMLElement).closest<HTMLElement>('[data-y]')?.dataset.y; if (y) { picked = true; close(); ok(y === '1'); } });
    const gone = new MutationObserver(() => { if (!box.isConnected) { gone.disconnect(); if (!picked) ok(true); } }); gone.observe(document.body, { childList: true });
  });
});

async function blank(kind: string): Promise<Opened> {
  const { openDocumentFromBytes } = await import('../formats'); let bytes: Uint8Array; let name: string;
  if (kind === 'xlsx') { bytes = await (await import('../formats/spreadsheet')).serializeXlsx({ activeSheetIndex: 0, sheets: [{ id: 'sheet-1', name: 'Sheet1', rowCount: 100, colCount: 26, cells: {} }] }); name = tx('새 엑셀.xlsx', 'New spreadsheet.xlsx'); }
  else if (kind === 'hwpx') { bytes = await (await import('../formats/hwpx')).serializeHwpx('<p></p>'); name = tx('새 한글 문서.hwpx', 'New document.hwpx'); }
  else { bytes = await (await import('../formats/docx')).serializeDocx('<p></p>'); name = tx('새 워드 문서.docx', 'New document.docx'); }
  return { doc: await openDocumentFromBytes(name, bytes, { layoutLocked: false, id: `ad-new-${Date.now()}` }), bytes };
}

/** 저장 안 하고 닫힌 새 문서 — 첫 화면에서 골라 이어서 고친다 */
async function resume(row: RecentDoc | undefined): Promise<Opened> {
  if (!row) throw Error(tx('남아 있던 새 문서를 찾지 못했어요', 'Couldn\'t find that unsaved document'));
  const { recoverDocument } = await import('../platform/recovery'); const r = await recoverDocument(row); return { doc: r.doc, bytes: r.source, draft: r.version };
}

export async function openFirst(): Promise<Opened> {
  const { listWorkspaceDocs, deleteWorkspaceDoc } = await import('../platform/storage');
  const rows = await listWorkspaceDocs().catch(() => [] as RecentDoc[]); const kind = params.get('new'); let id = `ad-${docId}`; let draft: RecentDoc | undefined; const back = params.get('draft');
  if (back) return resume(rows.find((r) => r.id === back && r.draft));
  for (const r of rows) { if (r.draft && (r.id === id || r.id.startsWith(`${id}-`))) { if (!draft || r.updatedAt > draft.updatedAt) draft = r; } else if (!r.draft || (r.updatedAt < Date.now() - OLD && !r.id.startsWith('ad-new-'))) await deleteWorkspaceDoc(r.id).catch(() => {}); }
  if (kind) return blank(kind);
  const d = docOnce(); setReading(d.kind === 'sheet' && !draft && !params.has('edit')); const handle = d.readonly ? undefined : handleOf(d);
  if (draft && await askDraft()) {
    try {
      const { recoverDocument } = await import('../platform/recovery'); const r = await recoverDocument(draft);
      r.doc.nativeHandle = d.ext === 'xls' ? undefined : handle; return { doc: r.doc, bytes: r.source, draft: r.version };
    } catch { toast(tx('남은 편집을 되살리지 못해 원래 파일을 열어요', 'Couldn\'t restore the edits, so the original file is open'), true); id = `${id}-${Date.now()}`; } // 남은 편집은 지우지 않고 새 편집은 다른 자리에
  } else if (draft) await deleteWorkspaceDoc(draft.id).catch(() => {});
  let { bytes } = await readFile(d.id); let { name } = d; let to: unknown = handle; const { openDocumentFromBytes } = await import('../formats');
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && d.kind === 'sheet') {
    bytes = await (await import('./xls')).xlsToXlsx(bytes); name = name.replace(/\.[^.]+$/, '') + '.xlsx'; to = undefined;
    setTimeout(() => toast(tx('옛 엑셀이라 저장하면 새 엑셀 파일(.xlsx)로 따로 만들어요. 그림·차트는 빠질 수 있어요.', 'This is an old Excel format. Saving makes a separate .xlsx file, and images or charts may be left out.'), true), 400);
  } else if (d.readonly) setTimeout(() => toast(tx('받은 파일이라 저장하면 새 파일로 만들어요', 'This file came from another app, so saving makes a new file')), 400);
  if (/^[ct]sv$/.test(d.ext) && to) {
    const { decodeText, sameAgain } = await import('./text');
    if (!sameAgain(bytes, decodeText(bytes))) { to = undefined; setTimeout(() => toast(tx('깨진 글자가 섞인 파일이라 저장하면 새 파일로 만들어요. 원래 파일은 그대로 둬요', 'Some characters are damaged, so saving makes a new file and leaves the original alone'), true), 400); }
  }
  return { doc: await openDocumentFromBytes(name, bytes, { id, nativeHandle: to, ...(/^[ct]sv$/.test(d.ext) ? { layoutLocked: false } : {}) }), bytes };
}

/** 다른 파일로 저장했으면 그 파일로 갈아탄다 — 옛 문서 자리에 새 문서의 임시 보관이 붙어 옛 문서를 덮는 일을 막는다 */
export async function moveTo(oldId: string, id: number) {
  document.body.inert = true; const { deleteWorkspaceDoc } = await import('../platform/storage'); await deleteWorkspaceDoc(oldId).catch(() => {});
  setTimeout(() => { if (!leaving.on) go(`edit.html?id=${id}&edit=1`); }, 150);
}
