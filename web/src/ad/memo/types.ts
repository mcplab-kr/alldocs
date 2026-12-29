import { t as tx } from '../../i18n';
/** 메모(코멘트). 파일 형식마다 어댑터 하나씩, 화면은 이 꼴만 안다. */
export interface Memo {
  id: string; who: string; /** 단 때(ms). 모르면 0 */ at: number; text: string; /** 메모가 붙은 글 */ on: string;
  parent?: string; /** 쪽(0부터)과 그 쪽에서의 자리(쪽 크기에 견준 비율 [x,y,w,h]) */ p?: number; r?: number[][];
  /** 표 칸(B3)과 시트 이름 */ cell?: string; tab?: string;
  /** 답글을 못 다는 꼴(엑셀 옛 메모) */ alone?: boolean; /** 고치거나 지울 수 없는 까닭 */ fixed?: string;
}
/** 메모를 달 자리. wide = 문단 전체로 넓힌 자리 */
export interface Spot { p: number; r: number[][]; label: string; key: unknown; wide?: Spot }
export type Change =
  | { op: 'add'; spot: Spot; who: string; text: string }
  | { op: 'reply'; id: string; who: string; text: string }
  | { op: 'edit'; id: string; text: string }
  | { op: 'remove'; id: string };
export interface Notes {
  list: Memo[];
  /** 누른 자리(쪽 비율) → 메모 달 자리. 안 되는 자리면 사람 말로 된 까닭을 던진다. */
  spot(p: number, x: number, y: number): Promise<Spot>;
  /** 바꾼 새 파일 */
  apply(c: Change): Promise<Uint8Array>;
  /** 메모가 어느 쪽 어디인지 채운다(쪽을 그려 봐야 아는 형식만) */
  locate?(): Promise<void>;
  free?(): void;
}
export const NOPE = tx('이 자리에는 메모를 달 수 없어요. 글자 위를 눌러 주세요', 'You can\'t comment here. Tap some text');
/** 띄어쓰기를 뺀 글자 순번 */
export const bare = (s: string) => s.replace(/\s+/g, '');
/** at 글자가 든 낱말의 [시작, 끝) */
export function wordAt(text: string, at: number): [number, number] {
  const ch = Array.from(text); if (!bare(text)) return [0, 0];
  let k = Math.max(0, Math.min(at, ch.length - 1));
  if (/\s/.test(ch[k])) { let l = k; let r = k; while (l >= 0 && /\s/.test(ch[l])) l--; while (r < ch.length && /\s/.test(ch[r])) r++; k = l < 0 || (r < ch.length && r - k <= k - l) ? r : l; }
  let a = k; let b = k + 1; while (a > 0 && !/\s/.test(ch[a - 1])) a--; while (b < ch.length && !/\s/.test(ch[b])) b++;
  return [a, b];
}
export const short = (s: string, n = 60) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
/** 폰 시각 그대로(오피스가 쓰는 꼴) */
export const stamp = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
export const guid = () => `{${crypto.randomUUID().toUpperCase()}}`;
/** 저장 전 확인 — 바꾼 것 말고는 메모가 그대로인지 */
export function expect(before: Memo[], c: Change): string[] {
  const l = before.map((m) => ({ ...m })); const own = (t: string) => t.replace(/\r\n?/g, '\n').trim();
  let out = l; if (c.op === 'edit') l.forEach((m) => { if (m.id === c.id) m.text = own(c.text); });
  if (c.op === 'remove') out = l.filter((m) => m.id !== c.id && m.parent !== c.id);
  if (c.op === 'add' || c.op === 'reply') out = [...l, { id: '', at: 0, on: '', who: c.who, text: own(c.text), parent: c.op === 'reply' ? 'y' : undefined }];
  return faces(out);
}
export const faces = (l: Memo[]) => l.map((m) => `${m.who}|${m.text.trim()}|${m.parent ? 'r' : ''}`).sort();
