/** 전자책 — EPUB·MOBI·AZW3·FB2 */
import { t as tx } from '../i18n';
import './book.css';
import 'foliate-js/view.js';
import { call, docId, home, on, pref, setPref, type Doc } from './native';
import { LOOK, paperOf } from './text';
import { $, closeSheet, esc, icon, seg, sheet, start, toast, tryit, wireSegs } from './ui';

interface Toc { label: string; href: string; subitems?: Toc[] | null }
interface Spot { cfi: string; fraction: number; tocItem?: Toc }
interface View extends HTMLElement { open(f: File): Promise<void>; init(o: { lastLocation?: string; showTextStart?: boolean }): Promise<void>; goTo(h: string): Promise<void>; goToFraction(f: number): Promise<void>; goLeft(): Promise<void>; goRight(): Promise<void>; next(): Promise<void>; prev(): Promise<void>; book: { toc?: Toc[]; dir?: string }; renderer: HTMLElement & { setStyles?(s: string): void } }
start(); const doc = tryit(() => call<Doc>('doc', { id: docId }))!; const look = pref('read', LOOK); const mode = pref('book', { flow: 'paginated' as 'paginated' | 'scrolled', keys: true });
const app = $('#app');
app.innerHTML = `<div id="foot"><span></span><span></span></div><div class="hud" id="top"><div class="bar"><button class="ib" data-act="home" aria-label="${tx('목록으로', 'Back to list')}">${icon('back')}</button><h1>${esc(doc?.name.replace(/\.[^.]+$/, '') ?? '')}</h1><button class="ib" data-act="toc" aria-label="${tx('차례', 'Contents')}">${icon('list')}</button><button class="ib" data-act="set" aria-label="${tx('글자와 바탕', 'Text and background')}">${icon('big')}</button></div></div><div class="hud" id="bot"><div class="slide-row"><span id="pc">0%</span><input type="range" id="bar" min="0" max="1000" aria-label="${tx('읽는 자리 옮기기', 'Move reading position')}"></div></div>`;
let view: View; let here: Spot | undefined; let menuOn = false; let sT = 0;
const menu = (o: boolean) => { menuOn = o; document.body.classList.toggle('menu', o); };
const store = () => { clearTimeout(sT); if (here) tryit(() => call('progress', { id: doc.id, pos: here!.cfi, frac: here!.fraction })); };
function dress() {
  const [bg, pen] = paperOf(look); document.documentElement.style.setProperty('--paper', bg); document.documentElement.style.setProperty('--pen', pen);
  const r = view?.renderer; if (!r) return; r.setAttribute('flow', mode.flow); r.setAttribute('margin', '28px'); r.setAttribute('gap', '7%'); r.setAttribute('max-inline-size', '720px'); r.setAttribute('max-column-count', innerWidth > innerHeight ? '2' : '1');
  r.setStyles?.(`@namespace epub "http://www.idpf.org/2007/ops";html{color:${pen}!important;background:${bg}!important;font-size:${look.size}px!important}body{color:${pen}!important;background:none!important}p,li,blockquote,dd,div,span,font,h1,h2,h3,h4,h5,h6,td,th{color:inherit!important;background-color:transparent!important}p,li,blockquote,dd{line-height:${look.gap}!important;word-break:keep-all;overflow-wrap:anywhere;hanging-punctuation:allow-end last}a:any-link{color:${bg === '#16181C' ? '#8FA0FF' : '#2F49E8'}!important}img,svg{max-width:100%!important}pre{white-space:pre-wrap!important}`);
}
function tap(x: number) { if (menuOn) { menu(false); return; } if (mode.flow === 'scrolled') { menu(true); return; } if (x < innerWidth * 0.3) void view.goLeft(); else if (x > innerWidth * 0.7) void view.goRight(); else menu(true); }
async function open() {
  const r = await fetch(`/f/${doc.id}`); if (!r.ok) throw Error(await r.text()); const file = new File([await r.blob()], doc.name);
  view = document.createElement('foliate-view') as View; app.prepend(view);
  view.addEventListener('relocate', (e) => { here = (e as CustomEvent<Spot>).detail; const p = `${Math.round(here.fraction * 100)}%`; $('#pc').textContent = p; $<HTMLInputElement>('#bar').value = String(Math.round(here.fraction * 1000)); const s = $('#foot').children; s[0].textContent = here.tocItem?.label?.trim() ?? ''; s[1].textContent = p; clearTimeout(sT); sT = window.setTimeout(store, 500); });
  view.addEventListener('external-link', (e) => { e.preventDefault(); tryit(() => call('link', { url: (e as CustomEvent<{ href: string }>).detail.href })); });
  view.addEventListener('load', (e) => { const d = (e as CustomEvent<{ doc: Document }>).detail.doc; d.addEventListener('click', (c) => { if ((c.target as Element).closest?.('a[href]') || !d.getSelection()?.isCollapsed) return; const f = d.defaultView!.frameElement!.getBoundingClientRect(); tap((((c.clientX + f.left) % innerWidth) + innerWidth) % innerWidth); }); });
  try { await view.open(file); } catch (e) { console.warn(e); throw Error(tx('이 책은 열 수 없어요. 산 곳의 앱에서만 열리는 책(복사 방지)일 수 있어요', 'Can\'t open this book. It may be copy-protected and only open in the store\'s own app')); }
  dress(); await view.init({ lastLocation: doc.pos || undefined, showTextStart: !doc.pos }); if (!pref('bookhint', { h: false }).h) { setPref('bookhint', { h: true }); toast(tx('가운데를 누르면 차례와 글자 크기가 나와요', 'Tap the middle for contents and text size')); }
}
const flat = (t: Toc[] | null | undefined, d = 0): [Toc, number][] => (t ?? []).flatMap((x) => [[x, d] as [Toc, number], ...flat(x.subitems, d + 1)]);
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement; const a = t.closest<HTMLElement>('.hud [data-act]')?.dataset.act; if (!a) { if (t.tagName === 'FOLIATE-VIEW' || t.id === 'foot') tap(e.clientX); return; }
  if (a === 'home') { store(); home(); }
  if (a === 'toc') { const l = flat(view.book.toc); sheet(tx('차례', 'Contents'), `<div class="toc">${l.map(([x, d], i) => `<button class="row" data-i="${i}" style="padding-left:${20 + d * 18}px" ${x.href === here?.tocItem?.href ? 'aria-current="true"' : ''}><span class="rt"><b>${esc(x.label?.trim() || tx('이름 없음', 'Untitled'))}</b></span></button>`).join('') || `<p>${tx('차례가 없는 책이에요.', 'This book has no table of contents.')}</p>`}</div>`, (b, close) => { $('[aria-current]', b)?.scrollIntoView({ block: 'center' }); b.addEventListener('click', (c) => { const i = (c.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i; if (i) { close(); menu(false); void view.goTo(l[Number(i)][0].href); } }); }); }
  if (a === 'set') sheet(tx('글자와 바탕', 'Text and background'), `<label class="set">${tx('글자 크기', 'Text size')}</label>${seg('size', look.size, [[16, tx('작게', 'Small')], [18, tx('보통', 'Medium')], [22, tx('크게', 'Large')], [28, tx('아주 크게', 'Extra large')]])}<label class="set">${tx('줄 사이', 'Line spacing')}</label>${seg('gap', look.gap, [[1.5, tx('좁게', 'Tight')], [1.75, tx('보통', 'Medium')], [2.1, tx('넓게', 'Wide')]])}<label class="set">${tx('바탕', 'Background')}</label>${seg('paper', look.paper, [['auto', tx('폰대로', 'System')], ['white', tx('흰색', 'White')], ['sepia', tx('종이', 'Sepia')], ['night', tx('밤', 'Night')]])}<label class="set">${tx('넘기기', 'Turning pages')}</label>${seg('flow', mode.flow, [['paginated', tx('옆으로 한 쪽씩', 'Page by page')], ['scrolled', tx('아래로 이어서', 'Scroll down')]])}<label class="set">${tx('볼륨 단추로 넘기기', 'Turn pages with volume buttons')}</label>${seg('keys', mode.keys, [[true, tx('켜기', 'On')], [false, tx('끄기', 'Off')]])}`, (b) => wireSegs(b, (k, v) => { if (k in mode) { (mode as Record<string, unknown>)[k] = v; setPref('book', mode); call('view', { keys: mode.keys }); } else { (look as unknown as Record<string, unknown>)[k] = v; setPref('read', look); } dress(); }));
});
$('#bar').addEventListener('change', (e) => void view.goToFraction(Number((e.target as HTMLInputElement).value) / 1000)); $('#bar').addEventListener('input', (e) => { $('#pc').textContent = `${Math.round(Number((e.target as HTMLInputElement).value) / 10)}%`; });
on('key', (v) => void (v.d === 1 ? view.next() : view.prev())); on('hide', store); on('config', dress); addEventListener('resize', dress);
window.__adBack = () => { if (closeSheet()) return true; if (menuOn) { menu(false); return true; } store(); home(); return true; };
if (doc) { dress(); tryit(() => call('view', { awake: true, keys: mode.keys })); open().catch((e: Error) => { app.innerHTML = `<div class="blank"><b>${esc(e.message)}</b><button class="btn soft" id="bye">${tx('목록으로', 'Back to list')}</button></div>`; $('#bye').addEventListener('click', home); }); }
