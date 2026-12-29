// @ts-nocheck
/** 실제 엑셀 여러 개로 우리 계산이 저장된 값과 같은지 견준다. CALC_LIST(파일 목록)가 없으면 건너뛴다 */
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { parseXlsx } from './spreadsheet';
import { calcOf, show } from './calc';

it.skipIf(!process.env.CALC_LIST)('전수 대조', async () => {
  const list = readFileSync(process.env.CALC_LIST, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean);
  const out = []; let tot = 0, ok = 0; const why = {};
  for (const f of list) {
    let n = 0, good = 0; const bad = []; const t = Date.now();
    try {
      const wb = await parseXlsx(new Uint8Array(readFileSync(f)));
      const t1 = Date.now() - t; const c = calcOf(wb);
      wb.sheets.forEach((s) => {
        for (const [k, cell] of Object.entries(s.cells)) {
          if (!cell.raw?.startsWith('=') || cell.src?.v === undefined) continue;
          n++; const [r, cc] = k.split(':').map(Number);
          c.why = '';
          if (c.prove(s, r, cc)) good++;
          else {
            const w = String(c.why), g = w.includes('≠') ? '값다름' : w; why[g] = (why[g] ?? 0) + 1;
            if (bad.length < 8) bad.push([s.name, k, cell.raw.slice(0, 160), typeof cell.src.v === 'object' ? cell.src.v.e : String(cell.src.v), w]);
          }
        }
      });
      if (n) out.push({ f, n, good, t1, t2: Date.now() - t - t1, dirty: [...c.dirtyCells().values()].reduce((a, b) => a + b.size, 0), bad });
    } catch (e) { out.push({ f, err: String(e?.stack ?? e).slice(0, 300) }); }
    tot += n; ok += good;
  }
  writeFileSync(process.env.CALC_OUT, JSON.stringify({ tot, ok, why, out }, null, 1));
}, 1e7);
