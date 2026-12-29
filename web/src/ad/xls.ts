/**
 * 옛 엑셀(.xls, BIFF8) → 새 엑셀(.xlsx).
 * 값·수식·병합·열 너비는 SheetJS 가 읽고, SheetJS 무료판이 안 주는 글꼴·색·테두리·맞춤은
 * 파일의 FONT·XF·PALETTE 기록을 직접 읽어 붙인다(기록 배치 = 마이크로소프트 [MS-XLS] 공개 문서).
 */
import { t as tx } from '../i18n';
import * as X from 'xlsx';
import type { Border, Borders, Cell, Font } from 'exceljs';

const LINE = [undefined, 'thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'] as const;
const H = [undefined, 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'] as const;
const V = ['top', 'middle', 'bottom', 'justify', 'distributed'] as const;
const BASE = '000000FFFFFFFF000000FF000000FFFFFF00FF00FF00FFFF8000000080000000808080008000800080 80C0C0C0808080'.replace(/ /g, '')
  + '9999FF993366FFFFCCCCFFFF660066FF80800066CCCCCCFF000080FF00FFFFFF0000FFFF8000808000000080800000FF00CCFFCCFFFFCCFFCCFFFF9999CCFFFF99CCCC99FFFFCC993366FF33CCCC99CC00FFCC00FF9900FF6600666699969696003366339966003300333300993300993366333399333333';

interface XF { font: Partial<Font>; h?: (typeof H)[number]; v: (typeof V)[number]; wrap: boolean; indent: number; turn: number; border: Partial<Borders>; fill?: string }

function looks(stream: Uint8Array) {
  const d = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const colors = BASE.match(/.{6}/g)!.slice(0, 56); const fonts: Partial<Font>[] = []; const fontColor: number[] = []; const raw: number[] = []; const starts: number[] = [];
  const each = (from: number, f: (type: number, at: number, len: number) => boolean | void) => {
    for (let p = from; p + 4 <= d.byteLength;) { const type = d.getUint16(p, true); const len = d.getUint16(p + 2, true); if (p + 4 + len > d.byteLength || f(type, p + 4, len)) return; p += 4 + len; }
  };
  each(0, (type, p, len) => {
    if (type === 0x0a) return true;
    if (type === 0x85) starts.push(d.getUint32(p, true));
    if (type === 0x92) { const n = d.getUint16(p, true); for (let i = 0; i < n && i < 56 && p + 6 + i * 4 <= p + len; i++) colors[i] = [0, 1, 2].map((k) => d.getUint8(p + 2 + i * 4 + k).toString(16).padStart(2, '0')).join(''); }
    if (type === 0x31) {
      const g = d.getUint16(p + 2, true); const n = d.getUint8(p + 14); const wide = d.getUint8(p + 15) & 1; let name = '';
      for (let i = 0; i < n && p + 16 + i * (wide ? 2 : 1) < p + len; i++) name += String.fromCharCode(wide ? d.getUint16(p + 16 + i * 2, true) : d.getUint8(p + 16 + i));
      fonts.push({ name, size: d.getUint16(p, true) / 20, italic: !!(g & 2), strike: !!(g & 8), bold: d.getUint16(p + 6, true) >= 600, underline: !!d.getUint8(p + 10) }); fontColor.push(d.getUint16(p + 4, true));
    }
    if (type === 0xe0 && len >= 20) raw.push(p);
    return undefined;
  });
  const rgb = (i: number) => (i >= 8 && i < 64 && colors[i - 8] ? `FF${colors[i - 8].toUpperCase()}` : undefined);
  const xfs: XF[] = raw.map((p) => {
    const fi = d.getUint16(p, true); const k = fi > 4 ? fi - 1 : fi; const a = d.getUint8(p + 6); const dg = d.getUint16(p + 10, true); const c1 = d.getUint16(p + 12, true); const c2 = d.getUint32(p + 14, true); const c3 = d.getUint16(p + 18, true);
    const color = rgb(fontColor[k]); const edge = (style: number, icv: number): Partial<Border> | undefined => (LINE[style] ? { style: LINE[style], color: { argb: rgb(icv) ?? 'FF000000' } } : undefined);
    const fls = c2 >>> 26;
    return {
      font: { ...fonts[k], ...(color ? { color: { argb: color } } : {}) }, h: H[a & 7], v: V[(a >> 4) & 7] ?? 'bottom', wrap: !!(a & 8), indent: d.getUint8(p + 8) & 15, turn: d.getUint8(p + 7),
      border: { left: edge(dg & 15, c1 & 127), right: edge((dg >> 4) & 15, (c1 >> 7) & 127), top: edge((dg >> 8) & 15, c2 & 127), bottom: edge(dg >> 12, (c2 >>> 7) & 127) },
      fill: fls === 1 ? rgb(c3 & 127) : fls ? rgb((c3 >> 7) & 127) : undefined,
    };
  });
  const sheets = starts.map((at) => {
    const cells = new Map<string, number>(); const rows = new Map<number, number>(); let deep = 0;
    each(at, (type, p, len) => {
      if (type === 0x809) { deep++; return; } if (type === 0x0a) return --deep <= 0;
      if (deep !== 1) return;
      if (type === 0x208 && d.getUint16(p + 12, true) & 0x40) rows.set(d.getUint16(p, true), (d.getUint16(p + 6, true) & 0x7fff) / 20);
      const put = (r: number, c: number, x: number) => cells.set(`${r},${c}`, x);
      if ([0x27e, 0x203, 0xfd, 0x204, 0x201, 0x205, 0x06, 0xd6].includes(type)) put(d.getUint16(p, true), d.getUint16(p + 2, true), d.getUint16(p + 4, true));
      if (type === 0xbd) for (let q = p + 4, c = d.getUint16(p + 2, true); q + 6 <= p + len - 2; q += 6) put(d.getUint16(p, true), c++, d.getUint16(q, true));
      if (type === 0xbe) for (let q = p + 4, c = d.getUint16(p + 2, true); q + 2 <= p + len - 2; q += 2) put(d.getUint16(p, true), c++, d.getUint16(q, true));
      return undefined;
    });
    return { cells, rows };
  });
  return { xfs, sheets };
}

export async function xlsToXlsx(bytes: Uint8Array): Promise<Uint8Array> {
  let wb: X.WorkBook;
  // 엑셀 95 이전 파일만 한글이 옛 완성형(cp949)이다 — 그때만 글자표를 불러온다
  if (!new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length & ~1)).includes('Workbook')) X.set_cptable(await import('xlsx/dist/cpexcel.full.mjs'));
  try { wb = X.read(bytes, { type: 'array', cellFormula: true, cellNF: true, cellDates: false, codepage: 949 }); }
  catch (e) { throw Error(/password|encrypt/i.test((e as Error).message) ? tx('암호가 걸린 옛 엑셀 파일이라 열 수 없어요.', 'This old Excel file is password-protected and can\'t be opened.') : tx('옛 엑셀 파일을 읽지 못했어요. 파일이 손상됐을 수 있어요.', 'Couldn\'t read this old Excel file. It may be damaged.')); }
  const file = X.CFB.read(bytes, { type: 'array' }) as unknown as { FileIndex: { name: string; content?: ArrayLike<number> }[] };
  const raw = file.FileIndex.find((f) => f.name === 'Workbook')?.content; const look = raw ? looks(Uint8Array.from(raw)) : { xfs: [], sheets: [] };
  const { default: Excel } = await import('exceljs'); const out = new Excel.Workbook(); const names = new Set<string>(); const lost = new Set<string>();
  for (const n of wb.Workbook?.Names ?? []) { if (n.Name.startsWith('_xlnm')) continue; try { if (!/^('?[^[\]#]+'?!)?\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?$/i.test(n.Ref)) throw Error(); out.definedNames.add(n.Ref, n.Name); names.add(n.Name); } catch { lost.add(n.Name.toUpperCase()); } }
  /** 새 파일에 넣으면 '손상' 경고가 뜰 수식(다른 파일·못 옮긴 이름)은 마지막 계산값만 남긴다 */
  const safe = (f: string) => !/[[\]{}]|#REF!/.test(f.replace(/"[^"]*"/g, '')) && ![...f.toUpperCase().matchAll(/[A-Z_\u3131-\uD79D][\w.\u3131-\uD79D]*/g)].some((m) => lost.has(m[0]));
  wb.SheetNames.forEach((name, si) => {
    const src = wb.Sheets[name]; const hidden = wb.Workbook?.Sheets?.[si]?.Hidden; const sh = out.addWorksheet(name, { state: hidden === 2 ? 'veryHidden' : hidden ? 'hidden' : 'visible' }); const lk = look.sheets[si];
    const dress = (cell: Cell, x?: XF) => {
      if (!x) return; cell.font = x.font; if (Object.values(x.border).some(Boolean)) cell.border = x.border; if (x.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: x.fill } };
      cell.alignment = { vertical: x.v as 'middle', ...(x.h ? { horizontal: x.h as 'left' } : {}), ...(x.wrap ? { wrapText: true } : {}), ...(x.indent ? { indent: x.indent } : {}), ...(x.turn ? { textRotation: x.turn === 255 ? 'vertical' : x.turn > 90 ? 90 - x.turn : x.turn } : {}) };
    };
    if (src['!ref']) {
      for (const at of Object.keys(src)) {
        if (at[0] === '!') continue; const c = src[at] as X.CellObject; const cell = sh.getCell(at); const v = c.t === 'e' ? { error: (c.w ?? '#N/A') as '#N/A' } : c.v as string | number | boolean | undefined;
        if (c.f && safe(c.f)) cell.value = { formula: c.f, result: v as number }; else if (v !== undefined) cell.value = v as number;
        if (c.z && c.z !== 'General') cell.numFmt = String(c.z);
      }
    }
    lk?.cells.forEach((x, key) => { const [r, c] = key.split(',').map(Number); if (look.xfs[x]) dress(sh.getCell(r + 1, c + 1), look.xfs[x]); });
    lk?.rows.forEach((h, r) => { if (h > 0 && h < 409) sh.getRow(r + 1).height = h; });
    src['!cols']?.forEach((c, i) => { if (!c) return; const col = sh.getColumn(i + 1); if (c.width) col.width = c.width; if (c.hidden) col.hidden = true; });
    src['!rows']?.forEach((r, i) => { if (r?.hidden) sh.getRow(i + 1).hidden = true; });
    src['!merges']?.forEach((m) => { try { sh.mergeCells(m.s.r + 1, m.s.c + 1, m.e.r + 1, m.e.c + 1); } catch { /* 겹친 병합은 건너뛴다 */ } });
  });
  return new Uint8Array(await out.xlsx.writeBuffer() as ArrayBuffer);
}
