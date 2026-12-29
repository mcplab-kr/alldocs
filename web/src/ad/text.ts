/** 글자 판별 — UTF-8 이 아니면 옛 한글 윈도우 글자(CP949)로 읽는다. */
type Enc = 'utf-8' | 'euc-kr' | 'utf-16le' | 'utf-16be';
export interface Coding { enc: Enc; bom: boolean; crlf: boolean }
export interface Decoded extends Coding { text: string }
export function decodeText(b: Uint8Array): Decoded {
  const done = (text: string, bom = false, enc: Enc = 'utf-8'): Decoded => ({ text, bom, enc, crlf: /\r\n/.test(text.slice(0, 200000)) });
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return done(new TextDecoder().decode(b.subarray(3)), true);
  if (b[0] === 0xff && b[1] === 0xfe) return done(new TextDecoder('utf-16le').decode(b), true, 'utf-16le');
  if (b[0] === 0xfe && b[1] === 0xff) return done(new TextDecoder('utf-16be').decode(b), true, 'utf-16be');
  try { return done(new TextDecoder('utf-8', { fatal: true }).decode(b)); } catch {
    // 몇 글자만 깨진 UTF-8 을 옛 한글로 읽으면 글 전체가 외계어가 된다 — 깨진 것보다 멀쩡한 글자가 훨씬 많으면 UTF-8 로 읽는다
    const u = new TextDecoder().decode(b); let bad = 0; let good = 0; for (let i = 0; i < u.length; i++) { const c = u.charCodeAt(i); if (c === 0xfffd) bad++; else if (c > 0x7f) good++; }
    return bad * 10 < good ? done(u) : done(new TextDecoder('euc-kr').decode(b), false, 'euc-kr');
  }
}
/** 읽은 글을 그대로 다시 적었을 때 원래 파일과 똑같은가. 다르면(깨진 글자가 섞인 파일) 덮어쓰면 안 된다. */
export function sameAgain(b: Uint8Array, d: Decoded): boolean {
  const again = encodeText(d.text, { enc: d.enc, bom: d.bom }); return again.length === b.length && again.every((x, i) => x === b[i]);
}
let table: Map<string, number> | undefined;
/** 원래 파일의 글자 방식·줄바꿈 그대로 적는다. 옛 한글 방식에 없는 글자(이모지 등)가 섞이면 UTF-8(표식 붙임)로 적는다. */
export function encodeText(text: string, how?: Partial<Coding>): Uint8Array {
  const s = how?.crlf ? text.replace(/\r?\n/g, '\r\n') : text;
  if (how?.enc === 'utf-16le' || how?.enc === 'utf-16be') {
    const out = new DataView(new ArrayBuffer(s.length * 2 + 2)); const le = how.enc === 'utf-16le'; out.setUint16(0, 0xfeff, le);
    for (let i = 0; i < s.length; i++) out.setUint16(i * 2 + 2, s.charCodeAt(i), le);
    return new Uint8Array(out.buffer);
  }
  if (how?.enc === 'euc-kr') {
    if (!table) {
      table = new Map(); const d = new TextDecoder('euc-kr');
      for (let a = 0x81; a < 0xff; a++) for (let b = 0x41; b < 0xff; b++) { const c = d.decode(new Uint8Array([a, b])); if (c.length === 1 && c !== '\ufffd' && !table.has(c)) table.set(c, (a << 8) | b); }
    }
    const out = new Uint8Array(s.length * 2); let n = 0; let ok = true;
    for (let i = 0; i < s.length && ok; i++) { const c = s.charCodeAt(i); const k = c < 0x80 ? c : table.get(s[i]); if (k === undefined) ok = false; else { if (k > 0xff) out[n++] = k >> 8; out[n++] = k & 0xff; } }
    if (ok) return out.slice(0, n);
  }
  return new TextEncoder().encode((how?.bom || how?.enc === 'euc-kr' ? '\uFEFF' : '') + s);
}
/** 글 읽기 모양 — 글·전자책이 같이 쓴다 */
export interface Look { size: number; gap: number; paper: 'auto' | 'white' | 'sepia' | 'night' }
export const LOOK: Look = { size: 18, gap: 1.75, paper: 'auto' };
export const PAPER = { white: ['#FFFFFF', '#191F28'], sepia: ['#F6EEDC', '#3B2F1E'], night: ['#16181C', '#D5D9DF'] } as const;
export const paperOf = (l: Look) => PAPER[l.paper === 'auto' ? (document.documentElement.dataset.dark ? 'night' : 'white') : l.paper];
