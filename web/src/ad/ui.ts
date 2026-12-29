import { isEnglish, t as tx } from '../i18n';
import { call, go, on, type Doc, type Info, type Kind } from './native';

export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const $ = <T extends HTMLElement = HTMLElement>(q: string, from: ParentNode = document) => from.querySelector(q) as T;
export function el(html: string): HTMLElement { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement; }

/** 채운 면 아이콘(24 칸) */
const P: Record<string, string> = {
  back: 'M15.7 4.3a1 1 0 0 1 0 1.4L9.4 12l6.3 6.3a1 1 0 0 1-1.4 1.4l-7-7a1 1 0 0 1 0-1.4l7-7a1 1 0 0 1 1.4 0z',
  more: 'M12 4.5a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zm0 5.7a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zm0 5.7a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z',
  find: 'M10.5 3a7.5 7.5 0 0 1 5.96 12.05l4.24 4.24a1 1 0 0 1-1.41 1.41l-4.24-4.24A7.5 7.5 0 1 1 10.5 3zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z',
  plus: 'M12 4a1.2 1.2 0 0 1 1.2 1.2v5.6h5.6a1.2 1.2 0 0 1 0 2.4h-5.6v5.6a1.2 1.2 0 0 1-2.4 0v-5.6H5.2a1.2 1.2 0 0 1 0-2.4h5.6V5.2A1.2 1.2 0 0 1 12 4z',
  close: 'M6 4.6 12 10.6l6-6A1 1 0 0 1 19.4 6l-6 6 6 6a1 1 0 0 1-1.4 1.4l-6-6-6 6A1 1 0 0 1 4.6 18l6-6-6-6A1 1 0 0 1 6 4.6z',
  doc: 'M6 2.5h7.5L19 8v11.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zm1.5 9a.9.9 0 0 0 0 1.8h8a.9.9 0 0 0 0-1.8zm0 4a.9.9 0 0 0 0 1.8h5a.9.9 0 0 0 0-1.8z',
  shelf: 'M4 3.5h3.5a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zm6.5 2H13a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zm5.6.6 2.2-.5a1 1 0 0 1 1.2.7l2.6 12.4a1 1 0 0 1-.7 1.2l-2.2.5a1 1 0 0 1-1.2-.8L15.3 7.3a1 1 0 0 1 .8-1.2z',
  menu: 'M4 5.5h16a1.2 1.2 0 0 1 0 2.4H4a1.2 1.2 0 0 1 0-2.4zm0 5.3h16a1.2 1.2 0 0 1 0 2.4H4a1.2 1.2 0 0 1 0-2.4zm0 5.3h16a1.2 1.2 0 0 1 0 2.4H4a1.2 1.2 0 0 1 0-2.4z',
  star: 'm12 2.8 2.8 5.8 6.4.9-4.6 4.4 1.1 6.3L12 17.2l-5.7 3 1.1-6.3L2.8 9.5l6.4-.9z',
  share: 'M12.7 2.9 17 7.2a1 1 0 0 1-1.4 1.4L13 6v9a1 1 0 0 1-2 0V6L8.4 8.6A1 1 0 0 1 7 7.2l4.3-4.3a1 1 0 0 1 1.4 0zM5 12a1 1 0 0 1 1 1v6h12v-6a1 1 0 0 1 2 0v6.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.500V13a1 1 0 0 1 1-1z',
  edit: 'M16.8 3.3a2 2 0 0 1 2.800 0l1.100 1.100a2 2 0 0 1 0 2.800L9.200 18.700 4 20l1.300-5.200zM4 21.500h16a.9.9 0 0 1 0 1.800H4z',
  big: 'M3 5.500h11v2.600H9.900V19H7.100V8.100H3zm11 5h7v2.200h-2.400V19h-2.300v-6.300H14z',
  sound: 'M11.500 4.200v15.600a.8.8 0 0 1-1.300.6L5.800 16.500H3.500a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h2.300l4.400-3.900a.8.8 0 0 1 1.300.6zm3.300 4a1 1 0 0 1 1.400 0 5.400 5.400 0 0 1 0 7.600 1 1 0 0 1-1.400-1.400 3.400 3.400 0 0 0 0-4.800 1 1 0 0 1 0-1.400zm2.800-2.800a1 1 0 0 1 1.400 0 9.300 9.300 0 0 1 0 13.200 1 1 0 0 1-1.400-1.400 7.300 7.300 0 0 0 0-10.400 1 1 0 0 1 0-1.400z',
  stop: 'M6.500 5h11A1.500 1.500 0 0 1 19 6.500v11a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 17.500v-11A1.500 1.500 0 0 1 6.500 5z',
  grid: 'M4 3.500h6v7H4zm10 0h6v7h-6zM4 13.500h6v7H4zm10 0h6v7h-6z',
  one: 'M7 3h10a1.500 1.500 0 0 1 1.500 1.500v15A1.500 1.500 0 0 1 17 21H7a1.500 1.500 0 0 1-1.500-1.500v-15A1.500 1.500 0 0 1 7 3z',
  two: 'M3 5h8.300v14H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm9.700 0H21a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-8.300z',
  long: 'M6 2h12v5.500H6zm0 7h12v6H6zm0 7.500h12V22H6z',
  crop: 'M7 2a1 1 0 0 1 1 1v13h13a1 1 0 0 1 0 2h-3v3a1 1 0 0 1-2 0v-3H7a1 1 0 0 1-1-1V8H3a1 1 0 0 1 0-2h3V3a1 1 0 0 1 1-1zm3 4h7a1 1 0 0 1 1 1v7h-2V8h-6z',
  up: 'M12 7.600 4.700 14.900l1.500 1.500 5.800-5.800 5.800 5.800 1.500-1.500z', down: 'M12 16.400l7.300-7.300-1.500-1.500-5.800 5.800-5.800-5.800-1.500 1.500z', mail: 'M4 5h16a1.500 1.500 0 0 1 1.500 1.500v11A1.500 1.500 0 0 1 20 19H4a1.500 1.500 0 0 1-1.500-1.500v-11A1.500 1.500 0 0 1 4 5zm.500 3.700V17h15V8.700L12 13.600zM5.200 7 12 11.400 18.800 7z', help: 'M12 2.500a9.500 9.500 0 1 1 0 19 9.500 9.500 0 0 1 0-19zm0 2a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15zm-1 10.800h2v2h-2zm1-8.600c2 0 3.400 1.200 3.400 3 0 1.300-.7 2-1.500 2.600-.7.500-.9.800-.9 1.500h-2c0-1.600.7-2.300 1.500-2.900.600-.400.900-.7.900-1.200 0-.7-.5-1.100-1.400-1.100s-1.500.5-1.600 1.400l-2-.2c.2-1.900 1.600-3.100 3.600-3.100z',
  sun: 'M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm-1-5h2v3h-2zm0 17h2v3h-2zM2 11h3v2H2zm17 0h3v2h-3zM4.200 5.600l1.400-1.400 2.100 2.100-1.400 1.400zm12.100 12.100 1.400-1.400 2.100 2.100-1.400 1.400zM4.200 18.400l2.100-2.100 1.400 1.400-2.100 2.100zM16.300 6.300l2.100-2.100 1.400 1.400-2.100 2.100z',
  turn: 'M4 8h11.200l-2-2a1 1 0 0 1 1.400-1.400l3.700 3.700a1 1 0 0 1 0 1.400l-3.700 3.700A1 1 0 0 1 13.200 12l2-2H4zm16 8H8.800l2 2a1 1 0 0 1-1.400 1.400l-3.700-3.700a1 1 0 0 1 0-1.400l3.700-3.700a1 1 0 0 1 1.400 1.400l-2 2H20z',
  gear: 'M10.300 2h3.400l.5 2.700c.6.200 1.100.5 1.600.9l2.600-1 1.700 3-2.100 1.700a7 7 0 0 1 0 1.900l2.100 1.700-1.700 3-2.600-1c-.5.400-1 .7-1.600.9l-.5 2.700h-3.400l-.5-2.700c-.6-.2-1.100-.5-1.600-.9l-2.600 1-1.700-3L6 11.200a7 7 0 0 1 0-1.900L3.900 7.600l1.700-3 2.600 1c.5-.4 1-.7 1.600-.9zM12 7.300a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  list: 'M4 5h2.500v2.500H4zm5 0h11v2.500H9zM4 10.750h2.500v2.500H4zm5 0h11v2.500H9zM4 16.500h2.500V19H4zm5 0h11V19H9z',
  memo: 'M5 3h14a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 19 17h-6.200l-4.600 4.100a.9.9 0 0 1-1.500-.7V17H5a2.500 2.500 0 0 1-2.500-2.500v-9A2.500 2.500 0 0 1 5 3zm2.500 4.200a1 1 0 0 0 0 2h9a1 1 0 0 0 0-2zm0 3.800a1 1 0 0 0 0 2h5.500a1 1 0 0 0 0-2z',
  zip: 'M5 3h5.500l2 2.500H19A2 2 0 0 1 21 7.500v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm7 6a1 1 0 0 0-1 1v3.600l-1.300-1.300a1 1 0 0 0-1.400 1.400l3 3a1 1 0 0 0 1.400 0l3-3a1 1 0 0 0-1.400-1.400L13 13.600V10a1 1 0 0 0-1-1z',
  link: 'M5 4h6v2H6.500v11.500H18V13h2v6a1 1 0 0 1-1 1H5.500a1 1 0 0 1-1-1V5a1 1 0 0 1 .5-1zm9-1h7v7h-2V6.400l-7.300 7.300-1.400-1.400L17.600 5H14z',
};
export const icon = (n: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;

const KIND: Record<Kind, [string, string]> = {
  hwp: [tx('한글', 'HWP'), '#1C7ED6'], word: [tx('워드', 'Word'), '#3B5BDB'], sheet: [tx('엑셀', 'Excel'), '#2B8A3E'], slide: ['PPT', '#D9480F'], pdf: ['PDF', '#C92A2A'], text: [tx('글', 'TXT'), '#5C6670'],
  code: [tx('글', 'TXT'), '#5C6670'], book: [tx('책', 'Book'), '#87581C'], comic: [tx('만화', 'Comic'), '#9C36B5'], cad: [tx('도면', 'CAD'), '#0B7285'], zip: [tx('묶음', 'ZIP'), '#746215'], etc: [tx('파일', 'Files'), '#5C6670'],
};
export const badge = (d: { kind: Kind }) => `<span class="badge" style="--c:${KIND[d.kind]?.[1] ?? '#5C6670'}" aria-hidden="true">${KIND[d.kind]?.[0] ?? tx('파일', 'Files')}</span>`;
/** 표지 그림. 그림이 없는 문서는 종류 표시가 대신 남는다. */
export const cover = (d: Doc) => `<span class="cover">${badge(d)}<img loading="lazy" decoding="async" alt="" src="/c/${d.id}?${d.mtime}"></span>`;
document.addEventListener('error', (e) => { const t = e.target as HTMLElement; if (t instanceof HTMLImageElement && t.parentElement?.className === 'cover') t.remove(); }, true);

export const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)}MB` : `${(n / 1024 ** 3).toFixed(1)}GB`);
export function when(t: number): string {
  const d = new Date(t); const n = new Date(); const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const gap = Math.round((day(n) - day(d)) / 86400000);
  if (gap === 0) return tx('오늘', 'Today'); if (gap === 1) return tx('어제', 'Yesterday');
  if (isEnglish()) return d.toLocaleDateString('en-US', d.getFullYear() === n.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' });
  return d.getFullYear() === n.getFullYear() ? `${d.getMonth() + 1}월 ${d.getDate()}일` : `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
}

let toastBox: HTMLElement | undefined; let toastTimer = 0;
export function toast(msg: string, bad = false) {
  toastBox ??= document.body.appendChild(el('<div class="toast" role="status" aria-live="polite"></div>'));
  toastBox.textContent = msg; toastBox.classList.toggle('bad', bad); toastBox.classList.add('on');
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toastBox!.classList.remove('on'), bad ? 4500 : 2200);
}
/** 하다가 막히면 그 까닭을 아래에 띄운다 */
export const tryit = <T>(f: () => T): T | undefined => { try { return f(); } catch (e) { toast((e as Error).message, true); return undefined; } };

let shut: (() => void) | undefined;
/** 아래에서 올라오는 창. 뒤로 가기·바깥 누르기로 닫힌다. */
export function sheet(title: string, body: string, wire: (box: HTMLElement, close: () => void) => void): () => void {
  shut?.();
  const w = el(`<div class="veil"><section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2>${esc(title)}</h2><div class="sheet-body">${body}</div></section></div>`);
  const close = () => { if (shut !== close) return; shut = undefined; w.classList.remove('on'); setTimeout(() => w.remove(), 160); };
  shut = close; document.body.append(w); requestAnimationFrame(() => w.classList.add('on'));
  w.addEventListener('click', (e) => { if (e.target === w) close(); });
  wire($('.sheet', w), close); return close;
}
export const closeSheet = () => { if (shut) { shut(); return true; } if (document.body.classList.contains('folded')) { fold(false); return true; } return false; };
/** 메뉴 접기 — 문서만 남긴다. 옅은 단추나 뒤로 단추로 다시 편다 */
export function fold(on: boolean) {
  document.body.classList.toggle('folded', on); document.querySelector('.unfold')?.remove(); try { call('view', { bars: !on }); } catch { /* 앱 밖 미리보기 */ }
  if (on) { const b = el(`<button class="unfold" aria-label="${tx('메뉴 펴기', 'Show menu')}">${icon('up')}</button>`); b.addEventListener('click', () => fold(false)); document.body.append(b); }
  dispatchEvent(new Event('resize'));
}
export const item = (act: string, ic: string, name: string, sub = '') => `<button class="row" data-act="${act}"><span class="ric">${icon(ic)}</span><span class="rt"><b>${esc(name)}</b>${sub ? `<i>${esc(sub)}</i>` : ''}</span></button>`;
/** 고르는 단추 묶음(하나만 켜짐) */
export const seg = (key: string, now: unknown, opts: [string | number | boolean, string][]) =>
  `<div class="seg" data-key="${key}" role="radiogroup">${opts.map(([v, n]) => `<button role="radio" aria-checked="${v === now}" data-v='${JSON.stringify(v)}'>${esc(n)}</button>`).join('')}</div>`;
export function wireSegs(box: ParentNode, set: (key: string, v: never) => void) {
  box.querySelectorAll<HTMLElement>('.seg').forEach((s) => s.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button'); if (!b) return;
    s.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b))); set(s.dataset.key!, JSON.parse(b.dataset.v!) as never);
  }));
}

export const actions = (d: Doc) => ({
  share: () => tryit(() => call('share', { id: d.id })),
  text: () => { go(`read.html?id=${d.id}&as=text`); },
});

export function start(): Info {
  document.documentElement.lang = tx('ko', 'en');
  const paint = (i: Info) => { document.documentElement.dataset.dark = i.dark ? '1' : ''; document.documentElement.style.setProperty('--fs', String(Math.min(i.font || 1, 1.6))); };
  let info: Info = { version: '', all: false, dark: false, font: 1 };
  try { info = call<Info>('info'); call('view', { full: false, bars: true, awake: false, bright: -1, keys: false, rotate: '', darkbg: false }); } catch { /* 앱 밖 미리보기 */ }
  paint(info); on('config', (v) => paint(v as unknown as Info));
  return info;
}
