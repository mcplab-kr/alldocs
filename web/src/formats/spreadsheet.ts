import { decodeText, encodeText } from '../ad/text';
import { calcOf, forget, freshValue, shiftFormula, show } from './calc';
import { serializeXmlDoc, writePackagePart } from './packageXml';
import { requiredXml } from './zipEntry';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type {
  CellNumberFormat,
  CellSource,
  SheetCell,
  SheetCellStyle,
  SheetData,
  SheetMerge,
  WorkbookModel,
} from '../types/document';
import {
  createWorkbookBaseline,
  resolveWorksheetList,
  inspectXlsxPreservedFeatures,
  patchXlsxCellsInPlace,
  planXlsxModelInPlacePatch,
  setCachedFormulaValue,
  type XlsxInPlacePatchResult,
} from './xlsxInPlace';

export function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}

export function colIndexToLetter(col: number): string {
  let n = col;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function letterToColIndex(letters: string): number {
  let result = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    result = result * 26 + (upper.charCodeAt(i) - 64);
  }
  return result - 1;
}

export function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = ref.trim().match(/^\$?([A-Za-z]+)\$?(\d+)$/);
  if (!m) return null;
  const row = Number(m[2]) - 1;
  const col = letterToColIndex(m[1]);
  return row >= 0 && row < 1048576 && col >= 0 && col < 16384 ? { row, col } : null;
}

/** Apply one command to a draft sheet. Covered cells are not separate editable addresses. */
export function editSheetCell(sheet: SheetData, row: number, col: number, value: string,
  expectedValue?: string, style?: SheetCellStyle): void {
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= 1048576 || col < 0 || col >= 16384) {
    throw new Error('워크시트의 셀 범위를 벗어났습니다.');
  }
  const key = cellKey(row, col);
  const current = sheet.cells[key];
  if (expectedValue !== undefined && (current?.raw ?? '') !== expectedValue) {
    throw new Error(`${sheet.name}!${colIndexToLetter(col)}${row + 1} 값이 변경되었습니다. 다시 확인해 주세요.`);
  }
  const merge = sheet.merges?.find((m) => row >= m.sRow && row <= m.eRow && col >= m.sCol && col <= m.eCol);
  if (merge && (row !== merge.sRow || col !== merge.sCol)) {
    throw new Error(`병합된 셀은 ${sheet.name}!${colIndexToLetter(merge.sCol)}${merge.sRow + 1}에서 편집해 주세요.`);
  }
  if (!value && !current?.style && !style) delete sheet.cells[key];
  else sheet.cells[key] = { raw: value, style: style ? { ...current?.style, ...style } : current?.style };
  sheet.rowCount = Math.max(sheet.rowCount, row + 1);
  sheet.colCount = Math.max(sheet.colCount, col + 1);
}

export function parseRangeRef(range: string): SheetMerge | null {
  const parts = range.split(':');
  if (parts.length !== 2) return null;
  const a = parseCellRef(parts[0]);
  const b = parseCellRef(parts[1]);
  if (!a || !b) return null;
  return {
    sRow: Math.min(a.row, b.row),
    sCol: Math.min(a.col, b.col),
    eRow: Math.max(a.row, b.row),
    eCol: Math.max(a.col, b.col),
  };
}

export function formatCellDisplay(evaluated: string, numFmt?: CellNumberFormat): string {
  if (!numFmt || numFmt === 'general' || evaluated === '') return evaluated;
  const trimmed = evaluated.trim();
  if (!trimmed || trimmed.startsWith('#')) return evaluated;
  const n = Number(trimmed);
  if (Number.isNaN(n) || !Number.isFinite(n)) return evaluated;
  if (numFmt === 'number') {
    return new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 4 }).format(n);
  }
  if (numFmt === 'currency_krw') {
    return `₩${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(Math.round(n))}`;
  }
  if (numFmt === 'currency_usd') {
    return `$${new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n)}`;
  }
  if (numFmt === 'percent') {
    return `${(n * 100).toFixed(1)}%`;
  }
  return evaluated;
}

export function detectCellNumberFormat(rawFmt?: string): CellNumberFormat | undefined {
  if (!rawFmt || rawFmt.toLowerCase() === 'general') return undefined;
  if (rawFmt.includes('%')) return 'percent';
  if (rawFmt.includes('₩') || rawFmt.includes('원')) return 'currency_krw';
  if (rawFmt.includes('$')) return 'currency_usd';
  if (/#,##0/.test(rawFmt)) return 'number';
  return undefined;
}

function numFmtToExcelPattern(numFmt?: CellNumberFormat): string | undefined {
  switch (numFmt) {
    case 'number':
      return '#,##0';
    case 'currency_krw':
      return '₩#,##0';
    case 'currency_usd':
      return '$#,##0.00';
    case 'percent':
      return '0.0%';
    default:
      return undefined;
  }
}

/** 칸에 보일 값. 계산은 calc.ts가 하고, 못 푸는 계산식은 파일에 있던 값을 그대로 보인다 */
export function evaluateCellValue(
  sheet: SheetData,
  row: number,
  col: number,
  _visited?: Set<string>,
  workbook?: WorkbookModel,
): string {
  const cell = sheet.cells[cellKey(row, col)];
  if (!cell) return '';
  if (!cell.raw.trim().startsWith('=')) return cell.raw;
  let calc = workbook && calcOf(workbook);
  if (!calc?.sheets.includes(sheet)) {
    let own = alone.get(sheet);
    if (!own) alone.set(sheet, own = (workbook?.sheets.some((s) => s.id === sheet.id) ? workbook.sheets.map((s) => s.id === sheet.id ? sheet : s) : [sheet]));
    calc = calcOf({ ...workbook, sheets: own });
  }
  return show(calc.get(sheet, row, col).v);
}
const alone = new WeakMap<SheetData, SheetData[]>();

const slide = (cell: SheetCell, sheet: SheetData, axis: 'row' | 'col', at: number, by: 1 | -1): SheetCell => {
  const raw = shiftFormula(cell.raw, sheet.name, sheet.name, axis, at, by);
  return raw === cell.raw ? cell : { ...cell, raw };
};

export function insertSheetRow(sheet: SheetData, atRow: number): SheetData {
  const at = Math.max(0, Math.min(sheet.rowCount, atRow));
  const nextCells: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(sheet.cells)) {
    const [r, c] = k.split(':').map(Number);
    const nextR = r >= at ? r + 1 : r;
    nextCells[cellKey(nextR, c)] = slide(cell, sheet, 'row', at, 1);
  }
  const nextMerges: SheetMerge[] = (sheet.merges ?? []).map((m) => {
    if (m.sRow >= at) return { ...m, sRow: m.sRow + 1, eRow: m.eRow + 1 };
    if (m.eRow >= at) return { ...m, eRow: m.eRow + 1 };
    return m;
  });
  return {
    ...sheet,
    cells: nextCells,
    merges: nextMerges,
    rowCount: sheet.rowCount + 1,
  };
}

export function deleteSheetRow(sheet: SheetData, atRow: number): SheetData {
  if (sheet.rowCount <= 1 || atRow < 0 || atRow >= sheet.rowCount) return sheet;
  const nextCells: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(sheet.cells)) {
    const [r, c] = k.split(':').map(Number);
    if (r === atRow) continue;
    nextCells[cellKey(r > atRow ? r - 1 : r, c)] = slide(cell, sheet, 'row', atRow, -1);
  }
  const nextMerges: SheetMerge[] = [];
  for (const m of sheet.merges ?? []) {
    if (m.eRow < atRow) {
      nextMerges.push(m);
    } else if (m.sRow > atRow) {
      nextMerges.push({ ...m, sRow: m.sRow - 1, eRow: m.eRow - 1 });
    } else {
      const nextERow = m.eRow - 1;
      if (nextERow >= m.sRow && !(nextERow === m.sRow && m.eCol === m.sCol)) {
        nextMerges.push({ ...m, eRow: nextERow });
      }
    }
  }
  return {
    ...sheet,
    cells: nextCells,
    merges: nextMerges,
    rowCount: Math.max(1, sheet.rowCount - 1),
  };
}

export function insertSheetCol(sheet: SheetData, atCol: number): SheetData {
  const at = Math.max(0, Math.min(sheet.colCount, atCol));
  const nextCells: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(sheet.cells)) {
    const [r, c] = k.split(':').map(Number);
    const nextC = c >= at ? c + 1 : c;
    nextCells[cellKey(r, nextC)] = slide(cell, sheet, 'col', at, 1);
  }
  const nextColWidths: Record<number, number> = {};
  for (const [cStr, w] of Object.entries(sheet.colWidths ?? {})) {
    const c = Number(cStr);
    if (!Number.isNaN(c)) nextColWidths[c >= at ? c + 1 : c] = w;
  }
  const nextMerges: SheetMerge[] = (sheet.merges ?? []).map((m) => {
    if (m.sCol >= at) return { ...m, sCol: m.sCol + 1, eCol: m.eCol + 1 };
    if (m.eCol >= at) return { ...m, eCol: m.eCol + 1 };
    return m;
  });
  return {
    ...sheet,
    cells: nextCells,
    colWidths: nextColWidths,
    merges: nextMerges,
    colCount: sheet.colCount + 1,
  };
}

export function roundNiceExport(n: number): number {
  return Math.round(n * 1e10) / 1e10;
}

/**
 * Shifts relative A1 references inside a formula by (dRow, dCol) while keeping
 * `$`-anchored rows/columns, string literals, and sheet prefixes intact.
 */
export function shiftFormulaRefs(raw: string, dRow: number, dCol: number): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('=')) return raw;
  const shifted = trimmed
    .slice(1)
    .replace(
      /"[^"]*"|((?:'[^']+'|[A-Za-z0-9_가-힣]+)!)?(\$?)([A-Za-z]+)(\$?)(\d+)/g,
      (
        token: string,
        sheetPrefix: string | undefined,
        colAnchor: string,
        colLetters: string,
        rowAnchor: string,
        rowDigits: string,
        offset: number,
        full: string,
      ) => {
        if (token.startsWith('"')) return token;
        const nextCh = full[offset + token.length];
        if (nextCh === '(') return token;
        const prevCh = offset > 0 ? full[offset - 1] : '';
        if (/[0-9A-Za-z_.]/.test(prevCh)) return token;
        const col = letterToColIndex(colLetters);
        const row = Number(rowDigits) - 1;
        if (col < 0 || Number.isNaN(row) || row < 0) return token;
        const nextCol = colAnchor === '$' ? col : Math.max(0, col + dCol);
        const nextRow = rowAnchor === '$' ? row : Math.max(0, row + dRow);
        return `${sheetPrefix ?? ''}${colAnchor}${colIndexToLetter(nextCol)}${rowAnchor}${nextRow + 1}`;
      },
    );
  return `=${shifted}`;
}

/**
 * Computes fill-series values for drag-fill extensions: numeric arithmetic progression
 * when >= 2 source numbers share a constant step, otherwise cyclic repetition.
 */
export function computeFillSeries(sourceValues: string[], targetCount: number): string[] {
  if (sourceValues.length === 0 || targetCount <= 0) return [];
  if (sourceValues.length >= 2) {
    const nums = sourceValues.map((v) => {
      const t = v.trim();
      if (!t || t.startsWith('=')) return Number.NaN;
      return Number(t);
    });
    if (nums.every((n) => Number.isFinite(n))) {
      const step = nums[1] - nums[0];
      const isLinear = nums.every((n, i) => i === 0 || Math.abs(n - nums[i - 1] - step) < 1e-9);
      if (isLinear) {
        const last = nums[nums.length - 1];
        return Array.from({ length: targetCount }, (_, i) =>
          String(roundNiceExport(last + step * (i + 1))),
        );
      }
    }
  }
  return Array.from({ length: targetCount }, (_, i) => sourceValues[i % sourceValues.length]);
}

export function deleteSheetCol(sheet: SheetData, atCol: number): SheetData {
  if (sheet.colCount <= 1 || atCol < 0 || atCol >= sheet.colCount) return sheet;
  const nextCells: Record<string, SheetCell> = {};
  for (const [k, cell] of Object.entries(sheet.cells)) {
    const [r, c] = k.split(':').map(Number);
    if (c === atCol) continue;
    nextCells[cellKey(r, c > atCol ? c - 1 : c)] = slide(cell, sheet, 'col', atCol, -1);
  }
  const nextColWidths: Record<number, number> = {};
  for (const [cStr, w] of Object.entries(sheet.colWidths ?? {})) {
    const c = Number(cStr);
    if (Number.isNaN(c) || c === atCol) continue;
    nextColWidths[c > atCol ? c - 1 : c] = w;
  }
  const nextMerges: SheetMerge[] = [];
  for (const m of sheet.merges ?? []) {
    if (m.eCol < atCol) {
      nextMerges.push(m);
    } else if (m.sCol > atCol) {
      nextMerges.push({ ...m, sCol: m.sCol - 1, eCol: m.eCol - 1 });
    } else {
      const nextECol = m.eCol - 1;
      if (nextECol >= m.sCol && !(m.eRow === m.sRow && nextECol === m.sCol)) {
        nextMerges.push({ ...m, eCol: nextECol });
      }
    }
  }
  return {
    ...sheet,
    cells: nextCells,
    colWidths: nextColWidths,
    merges: nextMerges,
    colCount: Math.max(1, sheet.colCount - 1),
  };
}

// --- CSV / TSV ---
export function parseDelimitedText(
  bytes: Uint8Array,
  delimiter: ',' | '\t' = ',',
  sheetName = 'Sheet1',
): WorkbookModel {
  const { text, ...coding } = decodeText(bytes);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const cells: Record<string, SheetCell> = {};
  let maxCols = 10;
  rows.forEach((r, rIdx) => {
    if (r.length > maxCols) maxCols = r.length;
    r.forEach((val, cIdx) => {
      if (val !== '') {
        cells[cellKey(rIdx, cIdx)] = { raw: val };
      }
    });
  });

  return {
    sheets: [
      {
        id: 'sheet-1',
        name: sheetName,
        cells,
        rowCount: Math.max(30, rows.length + 10),
        colCount: Math.max(12, maxCols + 4),
        merges: [],
      },
    ],
    activeSheetIndex: 0,
    delimiter,
    csv: { ...coding, quote: /^\s*"/.test(text) && rows.length > 0 && (text.match(/"/g)?.length ?? 0) >= rows.reduce((n, r) => n + r.length, 0) * 2, end: /\n$/.test(text), cols: rows.reduce((n, r) => Math.max(n, r.length), 0) },
  };
}

export function serializeCsv(model: WorkbookModel): Uint8Array {
  const sheet = model.sheets[model.activeSheetIndex] ?? model.sheets[0];
  const delimiter = model.delimiter ?? ',';
  if (!sheet) return new Uint8Array();

  let maxRow = -1;
  let maxCol = -1;
  for (const [k, cell] of Object.entries(sheet.cells)) {
    if (!cell.raw) continue;
    const [r, c] = k.split(':').map(Number);
    if (r > maxRow) maxRow = r;
    if (c > maxCol) maxCol = c;
  }

  if (maxRow < 0 || maxCol < 0) return new Uint8Array();
  if (model.csv) maxCol = Math.max(maxCol, model.csv.cols - 1);

  const lines: string[] = [];
  for (let r = 0; r <= maxRow; r++) {
    const cols: string[] = [];
    for (let c = 0; c <= maxCol; c++) {
      const val = sheet.cells[cellKey(r, c)]?.raw ?? '';
      const needsQuotes = model.csv?.quote ||
        val.includes(delimiter) || val.includes('"') || val.includes('\n') || val.includes('\r');
      cols.push(needsQuotes ? `"${val.replace(/"/g, '""')}"` : val);
    }
    lines.push(cols.join(delimiter));
  }

  return encodeText(lines.join('\n') + (model.csv?.end ? '\n' : ''), model.csv);
}

// --- XLSX via ExcelJS ---
function argbToHex(argb?: string): string | undefined {
  if (!argb) return undefined;
  if (argb.length === 8) return `#${argb.slice(2)}`;
  if (argb.length === 6) return `#${argb}`;
  return undefined;
}

function hexToArgb(hex?: string): string | undefined {
  if (!hex) return undefined;
  const clean = hex.replace('#', '').toUpperCase();
  if (clean.length === 6) return `FF${clean}`;
  return undefined;
}

/** ExcelJS가 준 값을 엑셀에 저장된 꼴(날짜는 날짜 번호)로 되돌린다 */
function plain(v: unknown): CellSource['v'] {
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v instanceof Date) { const n = v.getTime() / 864e5 + 25569; return Number.isNaN(n) ? undefined : Math.round(n * 1e8) / 1e8; }
  if (v && typeof v === 'object' && 'error' in v) return { e: String(v.error) };
  return undefined;
}

export async function parseXlsx(bytes: Uint8Array): Promise<WorkbookModel> {
  const zip = await JSZip.loadAsync(bytes);
  const book = await requiredXml(zip, 'xl/workbook.xml', 'workbook');
  const worksheets = await resolveWorksheetList(zip, book);
  if (!worksheets?.length) throw Error('XLSX 워크시트 연결을 확인할 수 없습니다. 원본 앱에서 다시 저장해 주세요.');
  const declared = Array.from(book.getElementsByTagNameNS('*', 'sheet'));
  if (declared.length !== worksheets.length) {
    // Chartsheets and dialogsheets are intentionally omitted by resolveWorksheetList.
    const rels = await requiredXml(zip, 'xl/_rels/workbook.xml.rels', 'Relationships');
    const auxiliary = new Set(Array.from(rels.getElementsByTagNameNS('*', 'Relationship'))
      .filter(rel => /\/(chartsheet|dialogsheet)$/.test(rel.getAttribute('Type') ?? ''))
      .map(rel => rel.getAttribute('Id')));
    const resolved = new Set(worksheets.map(sheet => sheet.localSheetId));
    for (const [index, sheet] of declared.entries()) {
      if (resolved.has(index)) continue;
      const id = Array.from(sheet.attributes).find(attr => attr.localName === 'id')?.value;
      if (!id || !auxiliary.has(id)) throw Error('XLSX 워크시트 파일이 누락되었습니다. (' + sheet.getAttribute('name') + ')');
    }
  }
  let wb = new ExcelJS.Workbook();
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  try { await wb.xlsx.load(ab); } catch {
    // 그림·차트 자리를 못 읽어 통째로 실패하는 파일이 있다. 칸 읽기에는 필요 없으니 빼고 다시 읽는다(원본 바이트는 그대로 둔다)
    const lean = await JSZip.loadAsync(bytes);
    for (const name of Object.keys(lean.files)) if (/^xl\/(drawings|media|charts|chartEx|embeddings|ctrlProps|pivotTables|pivotCache|tables)\//.test(name)) lean.remove(name);
    for (const name of Object.keys(lean.files)) {
      if (/^xl\/worksheets\/_rels\//.test(name)) lean.remove(name);
      else if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
        const xml = await lean.file(name)!.async('string');
        lean.file(name, xml.replace(/<(?:\w+:)?(?:drawing|legacyDrawing|legacyDrawingHF|picture)\b[^>]*\/>/g, '')
          .replace(/<(?:\w+:)?(tableParts|hyperlinks|controls|oleObjects)\b[\s\S]*?<\/(?:\w+:)?\1>/g, ''));
      }
    }
    wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await lean.generateAsync({ type: 'arraybuffer' }));
  }

  const sheets: SheetData[] = [];
  wb.eachSheet((ws, idx) => {
    const cells: Record<string, SheetCell> = {};
    const colWidths: Record<number, number> = {};
    const merges: SheetMerge[] = [];
    let maxRow = 25;
    let maxCol = 10;

    // Extract column widths (Excel character width -> approximate px)
    ws.columns?.forEach((col, cIdx) => {
      if (col && typeof col.width === 'number' && col.width > 0) {
        colWidths[cIdx] = Math.max(60, Math.min(480, Math.round(col.width * 8.5)));
      }
    });

    // Extract merged cell ranges
    const rawMerges = (ws.model as { merges?: string[] })?.merges ?? [];
    for (const ref of rawMerges) {
      const parsed = parseRangeRef(ref);
      if (parsed) merges.push(parsed);
    }

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > maxRow) maxRow = rowNumber;
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (colNumber > maxCol) maxCol = colNumber;
        // Skip slave cells inside a merged range so we don't duplicate values
        if (cell.isMerged && cell.master !== cell) return;

        let raw = '';
        const val = cell.value;
        let v: unknown = val;
        if (val === null || val === undefined) {
          raw = '';
        } else if (cell.type === ExcelJS.ValueType.Formula) {
          // ExcelJS는 공유 수식의 상대 주소를 현재 셀 기준으로 풀어 준다.
          raw = `=${cell.formula ?? ''}`;
          v = cell.result;
        } else if (typeof val === 'object' && 'richText' in val && Array.isArray(val.richText)) {
          v = raw = val.richText.map((r) => r.text).join('');
        } else if (typeof val === 'object' && 'text' in val && typeof val.text === 'string') {
          v = raw = val.text;
        } else if (val instanceof Date) {
          raw = Number.isNaN(val.getTime()) ? '' : val.toISOString().slice(0, 10);
        } else if (typeof val === 'object' && 'error' in val) {
          raw = String(val.error);
        } else {
          raw = String(val);
        }

        const fill = cell.fill;
        const fillBg =
          fill && fill.type === 'pattern' && fill.fgColor?.argb
            ? argbToHex(fill.fgColor.argb)
            : undefined;
        const alignRaw = cell.alignment?.horizontal;
        const align =
          alignRaw === 'center' || alignRaw === 'right' || alignRaw === 'left'
            ? alignRaw
            : undefined;

        cells[cellKey(rowNumber - 1, colNumber - 1)] = {
          raw,
          src: { raw, v: plain(v) },
          style: {
            bold: Boolean(cell.font?.bold),
            italic: Boolean(cell.font?.italic),
            color: argbToHex(cell.font?.color?.argb),
            bg: fillBg,
            align,
            numFmt: detectCellNumberFormat(
              typeof cell.numFmt === 'string' ? cell.numFmt : undefined,
            ),
          },
        };
      });
    });

    sheets.push({
      id: `sheet-${idx}`,
      name: ws.name || `Sheet${idx}`,
      freezeTopRow: ws.views?.some((v) => v.state === 'frozen' && v.ySplit === 1) ?? false,
      cells,
      rowCount: Math.max(30, maxRow + 10),
      colCount: Math.max(12, maxCol + 4),
      colWidths,
      merges,
    });
  });

  if (sheets.length !== worksheets.length)
    throw Error('XLSX 워크시트를 모두 읽지 못했습니다. 원본 파일을 확인해 주세요.');

  // Only reparse apparently empty sheets. ExcelJS can accept a wrong root as a blank worksheet.
  const byName = new Map(worksheets.map(sheet => [sheet.name, sheet.targetPath]));
  for (const sheet of sheets) {
    const path = byName.get(sheet.name);
    if (!path) throw Error('XLSX 워크시트 이름과 연결 정보가 일치하지 않습니다.');
    if (Object.keys(sheet.cells).length) continue;
    const xml = await requiredXml(zip, path, 'worksheet');
    if (!xml.getElementsByTagNameNS('*', 'sheetData').length)
      throw Error('XLSX 워크시트 본문이 없습니다. (' + path + ')');
  }

  // 프로그램이 만든 파일은 계산을 안 하고 0만 채워 두기도 한다('열 때 전부 계산' 표시 + 계산값이 모두 0) → 값이 없는 것으로 보고 우리가 푼다
  const calcPr = book.getElementsByTagNameNS('*', 'calcPr')[0];
  if (!calcPr || calcPr.getAttribute('fullCalcOnLoad') === '1') {
    const zeros = sheets.flatMap((s) => Object.values(s.cells)).filter((c) => c.raw.startsWith('=') && typeof c.src!.v === 'number');
    // 124519 = 파이썬으로 엑셀을 만드는 도구(XlsxWriter·openpyxl)가 늘 적는 번호
    const generated = calcPr?.getAttribute('calcId') === '124519';
    if (generated || zeros.every((c) => c.src!.v === 0)) for (const c of zeros) if (c.src!.v === 0) c.src = { raw: c.raw };
  }

  const originalCopy = new Uint8Array(bytes);
  const preservedFeatures = await inspectXlsxPreservedFeatures(originalCopy);

  return {
    sheets,
    activeSheetIndex: 0,
    originalBytes: originalCopy,
    originalBaseline: createWorkbookBaseline(sheets),
    pristine: sheets.map((s) => ({ ...s, cells: { ...s.cells } })),
    names: Array.from(book.getElementsByTagNameNS('*', 'definedName')).map((n) => ({
      name: n.getAttribute('name') ?? '', text: n.textContent ?? '',
      sheet: n.hasAttribute('localSheetId') ? declared[Number(n.getAttribute('localSheetId'))]?.getAttribute('name') ?? undefined : undefined,
    })),
    preservedFeatures,
  };
}

/**
 * Parses standard OpenDocument Spreadsheets (.ods) directly via JSZip + XML
 * without relying on vulnerable legacy binary XLS packages.
 */
export async function parseLegacySpreadsheet(bytes: Uint8Array): Promise<WorkbookModel> {
  // Check ZIP header for .ods (PK\x03\x04)
  const isZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  if (!isZip) {
    throw new Error(
      '구형 바이너리 .xls(Excel 97-2003) 포맷은 보안상 지원하지 않습니다. Excel/LibreOffice에서 표준 .xlsx, .ods, 또는 .csv로 저장한 뒤 열어주세요.',
    );
  }

  const zip = await JSZip.loadAsync(bytes);
  const doc = await requiredXml(zip, 'content.xml', 'document-content');
  const tables: Element[] = [];
  const all = doc.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === 'table') tables.push(all[i]);
  }

  const sheets: SheetData[] = tables.map((tbl, idx) => {
    const name = tbl.getAttribute('table:name') || tbl.getAttribute('name') || `Sheet${idx + 1}`;
    const cells: Record<string, SheetCell> = {};
    const merges: SheetMerge[] = [];
    let rowIdx = 0;
    let maxCol = 10;

    for (const child of Array.from(tbl.children)) {
      if (child.localName !== 'table-row') continue;
      const rowRepeat = Math.min(
        50,
        Math.max(1, Number(child.getAttribute('table:number-rows-repeated') ?? '1')),
      );
      let colIdx = 0;
      const rowCells = Array.from(child.children).filter(
        (c) => c.localName === 'table-cell' || c.localName === 'covered-table-cell',
      );
      const parsedRowValues: Array<{ col: number; raw: string; colSpan: number; rowSpan: number }> = [];

      for (const tc of rowCells) {
        const colRepeat = Math.min(
          100,
          Math.max(1, Number(tc.getAttribute('table:number-columns-repeated') ?? '1')),
        );
        const colSpan = Math.max(1, Number(tc.getAttribute('table:number-columns-spanned') ?? '1'));
        const rowSpan = Math.max(1, Number(tc.getAttribute('table:number-rows-spanned') ?? '1'));

        if (tc.localName === 'table-cell') {
          const formulaAttr = tc.getAttribute('table:formula');
          const valAttr = tc.getAttribute('office:value');
          const textVal = (tc.textContent ?? '').trim();
          let raw = textVal;
          if (formulaAttr) {
            const eqIdx = formulaAttr.indexOf('=');
            raw = eqIdx >= 0 ? formulaAttr.slice(eqIdx).replace(/\[\.([A-Za-z]+\d+)\]/g, '$1') : textVal;
          } else if (valAttr && !textVal) {
            raw = valAttr;
          }
          if (raw) {
            for (let k = 0; k < colRepeat; k++) {
              parsedRowValues.push({ col: colIdx + k, raw, colSpan, rowSpan });
            }
          }
        }
        colIdx += colRepeat;
      }

      if (parsedRowValues.length > 0) {
        for (let rr = 0; rr < rowRepeat; rr++) {
          for (const item of parsedRowValues) {
            cells[cellKey(rowIdx + rr, item.col)] = { raw: item.raw };
            if (item.col + 1 > maxCol) maxCol = item.col + 1;
            if (item.colSpan > 1 || item.rowSpan > 1) {
              merges.push({
                sRow: rowIdx + rr,
                sCol: item.col,
                eRow: rowIdx + rr + item.rowSpan - 1,
                eCol: item.col + item.colSpan - 1,
              });
            }
          }
        }
      }
      rowIdx += rowRepeat;
    }

    return {
      id: `sheet-${idx + 1}`,
      name,
      cells,
      rowCount: Math.max(30, rowIdx + 10),
      colCount: Math.max(12, maxCol + 4),
      merges,
    };
  });

  if (!sheets.length) throw Error('ODS 문서에 열 수 있는 시트가 없습니다. 원본 파일을 확인해 주세요.');
  const originalCopy = new Uint8Array(bytes);
  const preservedFeatures = await inspectXlsxPreservedFeatures(originalCopy);

  return {
    sheets,
    activeSheetIndex: 0,
    originalBytes: originalCopy,
    originalBaseline: createWorkbookBaseline(sheets),
    preservedFeatures,
  };
}

export interface XlsxSaveStrategy {
  mode: 'in-place-xml' | 'model-rebuild';
  reason?: string;
  preservedFeatures: string[];
  lossy: boolean;
  editCount: number;
}

export function inspectXlsxSaveStrategy(model: WorkbookModel): XlsxSaveStrategy {
  const preservedFeatures = model.preservedFeatures ?? [];
  if (!model.originalBytes || !model.originalBaseline) {
    return {
      mode: 'model-rebuild',
      preservedFeatures,
      lossy: false,
      editCount: 0,
    };
  }
  const plan = planXlsxModelInPlacePatch(model);
  if (plan.canPatchInPlace) {
    return {
      mode: 'in-place-xml',
      preservedFeatures,
      lossy: false,
      editCount: plan.edits.length,
    };
  }
  return {
    mode: 'model-rebuild',
    reason: plan.reason,
    preservedFeatures,
    lossy: preservedFeatures.length > 0,
    editCount: 0,
  };
}

export function originalWorkbook(model: WorkbookModel): WorkbookModel {
  return {
    activeSheetIndex: model.activeSheetIndex,
    sheets: (model.originalBaseline ?? []).map((bs, idx) => ({
      ...model.sheets[idx],
      name: bs.name,
      cells: Object.fromEntries(Object.entries(bs.cells).map(([k, v]) => [k, { raw: v.raw }])),
    })),
  };
}

/** Plan and execute before granting permission to write an original workbook. */
export async function patchWorkbookModel(model: WorkbookModel): Promise<XlsxInPlacePatchResult> {
  const plan = planXlsxModelInPlacePatch(model);
  if (!model.originalBytes || !plan.canPatchInPlace) {
    return { ok: false, reason: plan.reason ?? '원본 XLSX가 없습니다.' };
  }
  const result = await patchXlsxCellsInPlace(
    model.originalBytes, plan.edits, originalWorkbook(model), model,
    (s, r, c) => freshValue(model, s, r, c),
  );
  if (!result.ok || !result.updatedSheets.length) return result;
  return { ...result, bytes: await refreshOtherSheets(model, result.bytes, new Set(result.updatedSheets)) };
}

/** 고치지 않은 시트에도 딸린 계산식이 있으면 저장된 값을 새로 적는다. 안 그러면 엑셀 말고 다른 앱에서 예전 값이 보인다 */
export async function refreshOtherSheets(model: WorkbookModel, bytes: Uint8Array, done = new Set<string>()): Promise<Uint8Array> {
  const dirty = calcOf(model).dirtyCells();
  const rest = model.sheets.filter((s) => !done.has(s.name) && dirty.get(s)?.size);
  if (!rest.length) return bytes;
  const zip = await JSZip.loadAsync(bytes);
  const paths = new Map((await resolveWorksheetList(zip, await requiredXml(zip, 'xl/workbook.xml', 'workbook')))?.map((w) => [w.name, w.targetPath]));
  let changed = false;
  for (const sheet of rest) {
    const values = new Map<string, NonNullable<ReturnType<typeof freshValue>>>();
    for (const key of dirty.get(sheet)!) {
      const [r, c] = key.split(':').map(Number);
      const v = freshValue(model, sheet, r, c);
      if (v !== undefined) values.set(`${colIndexToLetter(c)}${r + 1}`, v);
    }
    const path = paths.get(sheet.name);
    if (!values.size || !path) continue;
    const doc = await requiredXml(zip, path, 'worksheet');
    for (const cell of Array.from(doc.getElementsByTagNameNS('*', 'c'))) {
      const v = values.get(cell.getAttribute('r') ?? '');
      const f = v === undefined ? undefined : Array.from(cell.children).find((x) => x.localName === 'f');
      if (!f || ['array', 'dataTable'].includes(f.getAttribute('t') ?? '')) continue;
      setCachedFormulaValue(doc, cell.namespaceURI!, cell, v);
      changed = true;
    }
    writePackagePart(zip, path, serializeXmlDoc(doc));
  }
  return changed ? zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) : bytes;
}

export async function serializeXlsx(model: WorkbookModel, options: { allowRebuild?: boolean; onFit?: (note: string) => void } = {}): Promise<Uint8Array> {
  forget(model);
  if (model.originalBytes) {
    const result = await patchWorkbookModel(model);
    if (result.ok) {
      // 폰 앱: 고친 칸만 바꿔 넣으므로 글이 칸보다 길어도 엑셀처럼 그대로 저장한다
      if (model.layoutLocked && !options.allowRebuild && result.updatedSheets.length && !(typeof window !== 'undefined' && window.ADNative)) {
        const { fitOfficeLayout } = await import('../platform/sheetSlideLayout');
        const saved = await fitOfficeLayout('xlsx', model.originalBytes, result.bytes);
        if (saved.note) options.onFit?.(saved.note);
        return saved.bytes;
      }
      return result.bytes;
    }
    if (!options.allowRebuild) throw new Error(`${result.reason} 변환 사본으로 저장해 주세요.`);
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'OpenDocs';
  wb.created = new Date();

  for (const sheet of model.sheets) {
    const ws = wb.addWorksheet(sheet.name || 'Sheet');
    if (sheet.freezeTopRow) ws.views = [{ state: 'frozen', ySplit: 1 }];

    // Apply custom column widths
    if (sheet.colWidths) {
      for (const [colStr, px] of Object.entries(sheet.colWidths)) {
        const cIdx = Number(colStr);
        if (!Number.isNaN(cIdx) && px > 0) {
          ws.getColumn(cIdx + 1).width = Math.max(6, Math.round((px / 8.5) * 10) / 10);
        }
      }
    }

    for (const [key, cellData] of Object.entries(sheet.cells)) {
      if (!cellData.raw && !cellData.style?.bg) continue;
      const [r, c] = key.split(':').map(Number);
      const cell = ws.getCell(r + 1, c + 1);
      const raw = cellData.raw.trim();

      if (raw.startsWith('=')) {
        const { v } = calcOf(model).get(sheet, r, c);
        cell.value = {
          formula: raw.slice(1),
          result: v === null ? undefined : typeof v === 'object' ? (/^#(ERR|CYCLE!)$/.test(v.code) ? undefined : { error: v.code as ExcelJS.CellErrorValue['error'] }) : v,
        };
      } else if (raw !== '' && !Number.isNaN(Number(raw)) && !/^0\d+/.test(raw)) {
        cell.value = Number(raw);
      } else {
        cell.value = cellData.raw;
      }

      if (cellData.style) {
        const font: Partial<ExcelJS.Font> = {};
        if (cellData.style.bold) font.bold = true;
        if (cellData.style.italic) font.italic = true;
        const colorArgb = hexToArgb(cellData.style.color);
        if (colorArgb) font.color = { argb: colorArgb };
        if (Object.keys(font).length > 0) cell.font = font;

        const bgArgb = hexToArgb(cellData.style.bg);
        if (bgArgb) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: bgArgb },
          };
        }
        if (cellData.style.align) {
          cell.alignment = { horizontal: cellData.style.align };
        }
        const excelNumFmt = numFmtToExcelPattern(cellData.style.numFmt);
        if (excelNumFmt) {
          cell.numFmt = excelNumFmt;
        }
      }
    }

    // Apply merged ranges
    for (const m of sheet.merges ?? []) {
      try {
        ws.mergeCells(m.sRow + 1, m.sCol + 1, m.eRow + 1, m.eCol + 1);
      } catch {
        // Ignore overlapping merge definitions
      }
    }
  }

  const outBuf = await wb.xlsx.writeBuffer();
  return new Uint8Array(outBuf as ArrayBuffer);
}
