/** 묶음(zip·7z·rar) — 들어 있는 것을 보고, 골라 열거나 통째로 푼다. */
import { t as tx } from '../i18n';
import './home.css';
import { ask, call, docId, go, home, on, openDoc, type Doc, type Kind } from './native';
import { $, badge, closeSheet, esc, icon, sheet, size, start, toast, tryit } from './ui';

interface Item { name: string; size: number; kind: Kind }
interface Pack { lock: boolean; dir: string | null; list: Item[] }
/** 문서가 아닌 것(사진·소리·영상·설치 파일)은 우리 화면을 거치지 않고 바로 다른 앱으로 넘긴다 */
const MEDIA = /\.(jpe?g|png|webp|gif|bmp|heic|avif|mp3|m4a|wav|flac|ogg|aac|wma|mp4|m4v|mov|mkv|avi|wmv|webm|3gp|apk)$/i;
type Pass = { pass?: boolean; again?: boolean };

start(); const doc = tryit(() => call<Doc>('doc', { id: docId })); const app = $('#app'); const spot = `zip:${docId}`;
app.innerHTML = `<div class="bar"><button class="ib" id="back" aria-label="${tx('뒤로', 'Back')}">${icon('back')}</button><h1>${esc(doc?.name ?? '')}</h1></div><main id="body" style="padding-top:12px"><section class="box"><div class="bones"><div class="bone"></div><div class="bone"></div><div class="bone"></div></div></section></main>`;
const leave = () => { sessionStorage.removeItem(spot); home(); };
$('#back').addEventListener('click', leave); window.__adBack = () => { if (!closeSheet()) leave(); return true; };

/** 암호를 물어 가며 될 때까지. 그만두면 null */
async function withPass<T extends object>(run: (pass?: string) => Promise<T & Pass>): Promise<T | null> {
  let r = await run();
  while (r.pass) { const p = await askPass(!!r.again); if (p === null) return null; r = await run(p); }
  return r;
}
const askPass = (again: boolean) => new Promise<string | null>((ok) => {
  let out: string | null = null;
  const shut = sheet(tx('암호가 걸린 묶음이에요', 'This archive is password-protected'), `<input class="field" type="password" placeholder="${tx('암호', 'Password')}" aria-label="${tx('암호', 'Password')}"><p>${again ? tx('암호가 달라요. 다시 넣어 주세요.', 'Wrong password. Try again.') : tx('암호는 저장하지 않아요.', 'The password is never stored.')}</p><div class="pad"><button class="btn">${tx('열기', 'Open')}</button></div>`, (b, close) => {
    const i = $<HTMLInputElement>('input', b); i.focus(); const go2 = () => { if (!i.value) return; out = i.value; close(); };
    $('.btn', b).addEventListener('click', go2); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go2(); });
    const eye = new MutationObserver(() => { if (!b.isConnected) { eye.disconnect(); ok(out); } }); eye.observe(document.body, { childList: true });
  }); void shut;
});

let pack: Pack; let busy = false;
function draw() {
  const { list } = pack; const pics = list.filter((x) => /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(x.name)).length;
  const row = (x: Item, i: number) => { const cut = x.name.lastIndexOf('/'); const sub = `${size(x.size)}${cut > 0 ? ` · ${esc(x.name.slice(0, cut))}` : ''}`; return `<button class="row" data-i="${i}">${badge(x)}<span class="rt"><b>${esc(x.name.slice(cut + 1))}</b><i data-sub="${sub}">${sub}</i></span></button>`; };
  const top = !list.length ? '' : pack.dir ? `<div class="row still"><span class="ric">${icon('zip')}</span><span class="rt"><b>${tx('모두 풀어 두었어요', 'Everything is extracted')}</b><i>${esc(pack.dir)}</i></span></div>`
    : `<button class="row" id="all"><span class="ric">${icon('zip')}</span><span class="rt"><b>${tx('모두 풀기', 'Extract all')}</b><i>${doc?.readonly ? tx('문서 폴더에 폴더를 만들어 풀어요', 'Into a new folder in Documents') : tx('이 묶음 옆에 폴더를 만들어 풀어요', 'Into a new folder next to this archive')}</i></span></button>`;
  $('#body').innerHTML = `<section class="box">${top}${pics > 2 && !pack.lock ? `<button class="row" id="comic"><span class="ric">${icon('shelf')}</span><span class="rt"><b>${tx(`그림 ${pics}장을 만화처럼 넘겨 보기`, `Flip through ${pics} images like a comic`)}</b></span></button>` : ''}</section><section class="box"><h2>${tx(`들어 있는 파일 ${list.length}개`, `${list.length} file${list.length === 1 ? '' : 's'} inside`)}</h2>${list.map(row).join('') || `<div class="blank"><b>${tx('비어 있는 묶음이에요', 'This archive is empty')}</b></div>`}</section>`;
  $('#comic')?.addEventListener('click', () => { keep(); go(`pages.html?id=${docId}&comic=1&zip=${docId}`); }); $('#all')?.addEventListener('click', () => void all());
}
const keep = () => sessionStorage.setItem(spot, String(scrollY));
async function all() {
  if (busy) return; busy = true; const s = $('#all i'); const was = s.textContent; s.textContent = tx('푸는 중', 'Extracting');
  try { const r = await withPass((pass) => ask<{ dir: string } & Pass>('zipAll', { id: docId, pass })); if (r) { pack.dir = r.dir; pack.lock = false; const y = scrollY; draw(); scrollTo(0, y); toast(tx('다 풀었어요. 이제 여는 파일은 고칠 수 있어요', 'All extracted. Files you open now can be edited')); } else s.textContent = was; }
  catch (e) { s.textContent = was; toast((e as Error).message, true); } finally { busy = false; }
}
on('unzip', (v) => { const s = document.querySelector('#all i'); if (s) s.textContent = tx(`푸는 중 ${v.n}/${v.of}`, `Extracting ${v.n}/${v.of}`); });
$('#body').addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'); if (!b || busy) return; busy = true; const s = $('i', b); s.textContent = tx('여는 중', 'Opening'); b.classList.add('going');
  try { const d = await withPass((pass) => ask<Doc & Pass>('zipOpen', { id: docId, i: Number(b.dataset.i), pass })); if (d && MEDIA.test(d.name)) tryit(() => call('other', { id: d.id })); else if (d) { keep(); openDoc(d, `&zip=${docId}`); return; } } catch (x) { toast((x as Error).message, true); }
  s.textContent = s.dataset.sub ?? ''; b.classList.remove('going'); busy = false;
});
ask<Pack>('zip', { id: docId }).then((r) => { pack = r; draw(); scrollTo(0, Number(sessionStorage.getItem(spot) ?? 0)); }, (e: Error) => { $('#body').innerHTML = `<section class="box"><div class="blank"><b>${esc(e.message)}</b></div></section>`; });
