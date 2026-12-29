import { t as tx } from '../../i18n';
import type { PrintTextRun } from '../../platform/officeLayout';
import type { Kind } from '../native';
import { expect, faces, type Change, type Memo, type Notes } from './types';
export type { Change, Memo, Notes, Spot } from './types';

/** 그려 놓은 문서에서 메모가 빌려 쓰는 것 */
export interface Sheet { count: number; sizes: number[][]; runs(i: number): Promise<readonly PrintTextRun[]> }

export async function openNotes(kind: Kind, bytes: Uint8Array, sheet: Sheet): Promise<Notes> {
  if (kind === 'hwp') return (await import('./hwp')).hwpNotes(bytes);
  if (kind === 'word') return (await import('./word')).wordNotes(bytes, sheet);
  if (kind === 'slide') return (await import('./slide')).slideNotes(bytes, sheet);
  if (kind === 'pdf') return (await import('./pdf')).pdfNotes(bytes);
  return (await import('./cells')).cellNotes(bytes);
}
/** 바꾸고, 새 파일을 다시 열어 메모가 맞는지 확인한 뒤에만 돌려준다. */
export async function change(now: Notes, c: Change, open: (b: Uint8Array) => Promise<Notes>): Promise<{ bytes: Uint8Array; notes: Notes }> {
  const want = expect(now.list, c); const bytes = await now.apply(c); const notes = await open(bytes);
  if (JSON.stringify(faces(notes.list)) !== JSON.stringify(want)) { notes.free?.(); throw Error(tx('메모가 제대로 들어가지 않아 저장하지 않았어요', 'Not saved: the comment didn\'t go in correctly')); }
  return { bytes, notes };
}
/** 메모와 답글을 묶어 문서 차례로 */
export function threads(list: Memo[]) { const tops = list.filter((m) => !m.parent || !list.some((k) => k.id === m.parent)); return tops.map((m) => ({ top: m, replies: list.filter((k) => k.parent === m.id) })); }
