// @ts-nocheck
/** 값 하나를 고쳐 저장한 결과를 진짜 엑셀과 견주기 위한 짝 만들기. CALC_EDIT(폴더)가 없으면 건너뛴다 */
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { editSheetCell, parseXlsx, serializeXlsx } from './spreadsheet';
import { calcOf, staleCount } from './calc';

it.skipIf(!process.env.CALC_EDIT)('고친 뒤 저장', async () => {
  const dir = process.env.CALC_EDIT, out = [];
  for (const [i, f] of readFileSync(`${dir}/list.txt`, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean).entries()) {
    try {
      const bytes = new Uint8Array(readFileSync(f));
      const wb = await parseXlsx(bytes);
      // 딸린 계산식이 가장 많은 숫자 칸을 찾는다(시트마다 앞쪽 후보 몇 개만)
      let best;
      for (const s of wb.sheets) {
        const keys = Object.keys(s.cells).filter((k) => /^-?\d+(\.\d+)?$/.test(s.cells[k].raw) && typeof s.cells[k].src?.v === 'number');
        for (let n = 0; n < Math.min(6, keys.length); n++) {
          const k = keys[Math.floor((n + 0.5) * keys.length / Math.min(6, keys.length))];
          const t = { ...s, cells: { ...s.cells, [k]: { ...s.cells[k], raw: String(Number(s.cells[k].raw) * 1.1 + 1) } } };
          const w = { ...wb, sheets: wb.sheets.map((x) => x === s ? t : x) };
          let d = 0; for (const v of calcOf(w).dirtyCells().values()) d += v.size;
          if (!best || d > best.d) best = { d, w, sheet: s.name, k, raw: t.cells[k].raw };
        }
      }
      const t0 = Date.now(); const stale = staleCount(best.w), ms = Date.now() - t0;
      const saved = await serializeXlsx(best.w);
      writeFileSync(`${dir}/${i}_ours.xlsx`, saved);
      out.push({ i, f, sheet: best.sheet, k: best.k, v: Number(best.raw), dirty: best.d, stale, ms, save: Date.now() - t0 - ms });
    } catch (e) { out.push({ i, f, err: String(e?.message ?? e).slice(0, 200) }); }
  }
  writeFileSync(`${dir}/out.json`, JSON.stringify(out, null, 1));
}, 1e7);
