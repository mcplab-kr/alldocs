/** 표에서 지금 고른 칸 — 표 편집기가 알려 주고 메모가 쓴다. */
export const cell = { tab: '', ref: '' };
export function tellCell(tab: string | undefined, row: number, col: number) {
  let a = ''; for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) a = String.fromCharCode(65 + ((n - 1) % 26)) + a;
  cell.tab = tab ?? ''; cell.ref = `${a}${row + 1}`; dispatchEvent(new Event('ad:cell'));
}
