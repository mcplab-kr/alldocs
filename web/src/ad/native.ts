import { t as tx } from '../i18n';
/** 화면 ↔ 폰 다리. 폰 쪽 짝은 android/…/Bridge.kt 이다. */
export type Kind = 'hwp' | 'word' | 'sheet' | 'slide' | 'pdf' | 'text' | 'code' | 'book' | 'comic' | 'cad' | 'zip' | 'etc';
export interface Doc {
  id: number; name: string; ext: string; kind: Kind; size: number; mtime: number; opened: number; frac: number; pos: string;
  fav: boolean; folder: string; page: string; readonly: boolean; hit?: string;
}
export interface Info { version: string; all: boolean; dark: boolean; font: number; phone?: string }

interface Bridge { call(name: string, args: string): string }
declare global {
  interface Window {
    ADNative?: Bridge;
    __ad?: (event: string, value: Record<string, unknown>) => void;
    __adBack?: () => boolean;
    __adDirty?: () => boolean;
  }
}

/** 바로 답이 오는 부탁. 안 되면 사람 말로 된 까닭을 담아 던진다. */
export function call<T = unknown>(name: string, args: object = {}): T {
  if (!window.ADNative) throw Error(tx('앱 안에서만 쓸 수 있어요', 'Only works inside the app'));
  const r = JSON.parse(window.ADNative.call(name, JSON.stringify(args))) as { ok?: T; err?: string };
  if (r.err) throw Error(r.err);
  return r.ok as T;
}

const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
const ears = new Map<string, Set<(v: Record<string, unknown>) => void>>();
let next = 1;
window.__ad = (event, value) => {
  const w = typeof value.tok === 'number' ? waiting.get(value.tok) : undefined;
  if (w) { waiting.delete(value.tok as number); if (value.err) w.no(Error(String(value.err))); else w.ok(value.ok); }
  ears.get(event)?.forEach((f) => f(value));
};
/** 오래 걸리는 부탁 */
export function ask<T = unknown>(name: string, args: object = {}): Promise<T> {
  return new Promise((ok, no) => {
    const tok = next++;
    waiting.set(tok, { ok: ok as (v: unknown) => void, no });
    try { call(name, { ...args, tok }); } catch (e) { waiting.delete(tok); no(e as Error); }
  });
}
export function on(event: string, f: (v: Record<string, unknown>) => void) {
  if (!ears.has(event)) ears.set(event, new Set());
  ears.get(event)!.add(f);
}

export const params = new URLSearchParams(location.search);
export const docId = Number(params.get('id') || 0);
/** 묶음에서 연 문서는 어느 화면으로 옮겨 가도 zip=<묶음> 을 달고 다녀, 다 보면 묶음으로 돌아간다. */
const from = params.get('zip');
export const go = (url: string) => location.replace(from && /^\w+\.html\?/.test(url) && !/^(index|zip)\.html|[?&]zip=/.test(url) ? `${url}&zip=${from}` : url);
export const home = () => go(from ? `zip.html?id=${from}` : 'index.html');
export const openDoc = (d: Doc, more = '') => { call('opened', { id: d.id }); go(`${d.page}?id=${d.id}${more}`); };

export function pref<T>(k: string, or: T): T {
  try { const v = call<string | null>('pref', { k }); return v ? { ...or, ...JSON.parse(v) } : or; } catch { return or; }
}
export const setPref = (k: string, v: unknown) => { call('setPref', { k, v: JSON.stringify(v) }); };

/** 파일을 폰에 쓴다 — id 가 있으면 덮어쓰기(원본은 폰이 먼저 보관), 없으면 새 파일. */
export async function writeFile(bytes: Uint8Array, to: { id?: number; name?: string; /** 읽었을 때의 파일 시각 — 그사이 바뀌었으면 안 덮는다 */ mtime?: number }): Promise<Doc> {
  return call<Doc>('writeCommit', { ...to, k: await stash(bytes), size: bytes.length });
}
export async function stash(bytes: Uint8Array): Promise<string> {
  const k = call<string>('writeBegin');
  const step = 3 * 128 * 1024;
  for (let i = 0; i < bytes.length; i += step) {
    const part = bytes.subarray(i, i + step); let s = '';
    for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode(...part.subarray(j, j + 8192));
    call('writeChunk', { k, b: btoa(s) });
    if (i % (step * 8) === 0) await new Promise((r) => setTimeout(r));
  }
  return k;
}
export async function readFile(id: number): Promise<{ bytes: Uint8Array; mtime: number }> {
  const r = await fetch(`/f/${id}?t=${Date.now()}`);
  if (!r.ok) throw Error(await r.text() || tx('파일을 읽지 못했어요', 'Couldn\'t read the file'));
  return { bytes: new Uint8Array(await r.arrayBuffer()), mtime: Number(r.headers.get('X-Mtime')) };
}
/** 이 화면이 맡은 문서의 정보(열 때 한 번) */
export const docOnce = () => call<Doc>('doc', { id: docId });
