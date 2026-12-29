import { expect, it } from 'vitest';
import * as X from 'xlsx';
import { xlsToXlsx } from './xls';
/** 이 부품은 옛 형식으로 '쓸 때' 한글을 버린다 — 영문 자리를 쓰고 그 자리에 옛 한글(CP949) 바이트를 넣어 진짜 옛 파일을 흉내 낸다 */
function put(b: Uint8Array, from: string | number[], to: number[]) {
  const f = typeof from === 'string' ? [...from].map((c) => c.charCodeAt(0)) : from; let n = 0;
  for (let i = 0; i + f.length <= b.length; i++) if (f.every((c, k) => b[i + k] === c)) { b.set(to, i); n++; }
  expect(n).toBeGreaterThan(0);
}
it('엑셀 95 한글', { timeout: 90_000 }, async () => {
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['QQQQQQ', 3], ['WWWW', 5]]), 'S1');
  const raw = new Uint8Array(X.write(wb, { type: 'array', bookType: 'biff5', codepage: 949 } as X.WritingOptions));
  put(raw, 'QQQQQQ', [0xb0, 0xa1, 0xb3, 0xaa, 0xb4, 0xd9]); put(raw, 'WWWW', [0xb8, 0xc5, 0xc3, 0xe2]);
  put(raw, [0x42, 0, 2, 0, 0xe4, 0x04], [0x42, 0, 2, 0, 0xb5, 0x03]); // '이 파일은 949(한국어)'
  const back = X.read(await xlsToXlsx(raw), { type: 'array' });
  expect(X.utils.sheet_to_json(back.Sheets.S1, { header: 1 })).toEqual([['가나다', 3], ['매출', 5]]);
});
