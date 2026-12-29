/** 만화책·PDF·한글·워드·PPT 보기. 한쪽/두쪽은 밀어 넘기고, 이어 보기는 폰 스크롤을 그대로 쓴다. */
import { t as tx } from '../i18n';
import './pages.css';
import type { Engine, Hit } from './engine';
import { canMemo, light as small, memoDesk, saidCopy } from './memo/desk';
import type { Memo } from './memo/index';
import { ask, call, docId, go, home, on, openDoc, pref, readFile, setPref, type Doc } from './native';
import { $, closeSheet, cover, el, esc, icon, item, seg, sheet, start, toast, tryit, wireSegs } from './ui';

type Edge = Partial<Record<'top' | 'bottom' | 'left' | 'right', number>>;
const info = start() as ReturnType<typeof start> & { inset?: Edge }; let headroom = 57; // 제목 막대 높이 + 폰 위 막대
/** 전체화면이라 폰이 여백을 안 준다 — 폰 막대·카메라 구멍 자리를 받아 단추와 아래 창이 비켜 선다 */
function inset(v: Edge = {}) { for (const k of ['top', 'bottom', 'left', 'right'] as const) document.documentElement.style.setProperty(`--i${k[0]}`, `${v[k] ?? 0}px`); headroom = (v.top ?? 0) + 57; }
inset(info.inset);

type Mode = 'auto' | 'one' | 'two' | 'long';
type Crop = [number, number, number, number]; // 위·오른쪽·아래·왼쪽 잘라 낼 비율
interface Part { i: number; half?: 0 | 1 }
interface Slide { box: HTMLElement; inner: HTMLElement; w: number; h: number; base: number; z: number; x: number; y: number }

const doc = tryit(() => call<Doc>('doc', { id: docId }))!;
const comic = doc?.kind === 'comic' || new URLSearchParams(location.search).has('comic');
const office = !comic && ['hwp', 'word', 'slide'].includes(doc?.kind ?? ''); let engine: Engine | undefined; // PDF·만화는 폰이, 나머지는 화면이 그린다
const setKey = `cv:${comic ? doc.folder : 'pdf'}`;
const cv = pref(setKey, { mode: (comic ? 'auto' : 'long') as Mode, rtl: false, fit: 'whole' as 'whole' | 'width', crop: false, split: true, alone: true, night: false });
const all = pref('view', { anim: true, keys: true, bright: -1, hinted: false, menu: true, folded: false });
const saveCv = () => setPref(setKey, cv); const saveAll = () => setPref('view', all);

const app = $('#app');
app.innerHTML = `<div id="stage"></div><div id="long" hidden><div id="col"></div></div><div class="wait" id="wait">${tx('여는 중', 'Opening')}</div>
<div class="hud" id="top"><div class="bar" id="titlebar"><button class="ib" data-act="home" aria-label="${tx('목록으로', 'Back to list')}">${icon('back')}</button><h1>${esc(doc?.name.replace(/\.[^.]+$/, '') ?? '')}</h1>${comic ? '' : `<button class="ib" data-act="find" aria-label="${tx('글 찾기', 'Find text')}">${icon('find')}</button><button class="ib" data-act="edit" aria-label="${tx('고치기', 'Edit')}">${icon('edit')}</button>`}<button class="ib" data-act="more" aria-label="${tx('더보기', 'More')}">${icon('more')}</button></div>
<div class="bar" id="findbar"><button class="ib" data-act="findx" aria-label="${tx('찾기 닫기', 'Close search')}">${icon('back')}</button><input id="fq" type="search" enterkeyhint="search" placeholder="${tx('이 문서에서 찾기', 'Find in this document')}" aria-label="${tx('이 문서에서 찾기', 'Find in this document')}"><span id="fn"></span><button class="ib" data-act="fprev" aria-label="${tx('앞에 있는 것', 'Previous match')}" style="rotate:90deg">${icon('back')}</button><button class="ib" data-act="fnext" aria-label="${tx('다음 것', 'Next match')}" style="rotate:-90deg">${icon('back')}</button></div></div>
<div class="hud" id="bot"><div class="slide-row"><span id="now">1</span><input type="range" id="bar" min="0" value="0" aria-label="${tx('쪽 옮기기', 'Go to page')}"><span id="sum"></span></div><div class="tools" id="tools"></div></div>
<div class="peek" id="peek"><img alt=""><span></span></div><div class="pageno" id="pageno"></div><div class="lit" id="lit"></div><div id="pickbar" role="status"><span>${tx('메모를 달 글자를 누르세요', 'Tap the text to comment on')}</span><button class="ib" data-act="pickx" aria-label="${tx('그만두기', 'Cancel')}">${icon('close')}</button></div>`;
const stage = $('#stage'); const long = $('#long'); const col = $('#col');

let count = 0; let sizes: number[][] = []; let frames: Part[][] = []; let at = 0; let half: 0 | 1 = 0; let f = 0; let mode: Exclude<Mode, 'auto'> = 'one';
let VW = innerWidth; let VH = innerHeight; const dpr = Math.min(devicePixelRatio || 1, 3);
const crops = new Map<number, Crop>(); const slides = new Map<number, Slide>();
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const sizeOf = (i: number) => { const s = sizes[i]; return s && s[0] > 0 && s[1] > 0 ? s : comic ? [2, 3] : sizes[0] ?? [210, 297]; };
const wide = (i: number) => { const [w, h] = sizeOf(i); return w > h * 1.12; };
const spread = (i: number) => { const [w, h] = sizeOf(i); return wide(i) && w < h * 2; }; // 두 쪽이 붙은 그림. 이보다 납작하면 제목 띠 같은 한 장이라 반으로 가르지 않는다
const STEPS = [240, 720, 1080, 1440, 2000, 2800];
const px = (css: number) => (comic ? (css < 200 ? 240 : 9999) : STEPS.find((s) => s >= css * dpr * 0.92) ?? 2800);
const src = (i: number, w: number) => (comic ? `/z/${doc.id}/${i}${w === 240 ? '?w=240' : ''}` : `/p/${doc.id}/${i}?w=${w}&v=${doc.mtime}`);

// ── 쪽 나누기 ─────────────────────────────────────────────
function resolve(): Exclude<Mode, 'auto'> {
  if (cv.mode !== 'auto') return cv.mode;
  const known = sizes.filter((s) => s[0] > 0).map((s) => s[1] / s[0]).sort((a, b) => a - b);
  if (known.length && known[known.length >> 1] > 2.1) return 'long'; // 세로로 긴 그림이 절반 넘으면 웹툰
  return VW > VH ? 'two' : 'one';
}
function plan() {
  mode = resolve(); frames = [];
  if (mode === 'long') { frames = Array.from({ length: count }, (_, i) => [{ i }]); return; }
  for (let i = 0; i < count; i++) {
    if (mode === 'one') { if (comic && cv.split && spread(i) && VH > VW) { frames.push([{ i, half: 0 }], [{ i, half: 1 }]); } else frames.push([{ i }]); continue; }
    if (wide(i) || (cv.alone && i === 0) || i + 1 >= count || wide(i + 1)) frames.push([{ i }]); else { frames.push([{ i }, { i: i + 1 }]); i++; }
  }
}
const frameOf = (page: number, h: 0 | 1 = 0) => { const k = frames.findIndex((p) => p.some((x) => x.i === page && (x.half ?? 0) === h)); return k >= 0 ? k : Math.max(0, frames.findIndex((p) => p.some((x) => x.i === page))); };

/** 가장자리 빈 여백 찾기 — 작게 줄여서 테두리 색과 다른 첫 줄까지 */
function findCrop(img: HTMLImageElement): Crop {
  const w = 160; const h = Math.max(20, Math.min(320, Math.round((w * img.naturalHeight) / img.naturalWidth)));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data;
  const lum = (x: number, y: number) => { const k = (y * w + x) * 4; return (d[k] * 3 + d[k + 1] * 6 + d[k + 2]) / 10; };
  const corner = [lum(1, 1), lum(w - 2, 1), lum(1, h - 2), lum(w - 2, h - 2)].sort((a, b) => a - b); const bg = (corner[1] + corner[2]) / 2;
  if (bg > 40 && bg < 215) return [0, 0, 0, 0];
  const row = (y: number) => { let n = 0; for (let x = 0; x < w; x++) if (Math.abs(lum(x, y) - bg) > 36) n++; return n < 2; };
  const colm = (x: number) => { let n = 0; for (let y = 0; y < h; y++) if (Math.abs(lum(x, y) - bg) > 36) n++; return n < 2; };
  const run = (n: number, f2: (k: number) => boolean) => { let k = 0; while (k < n * 0.25 && f2(k)) k++; return Math.max(0, k - 2) / n; };
  return [run(h, row), run(w, (k) => colm(w - 1 - k)), run(h, (k) => row(h - 1 - k)), run(w, colm)];
}

const load = (img: HTMLImageElement, url: string) => new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(Error(tx('이 쪽은 읽지 못했어요', 'Couldn\'t read this page'))); img.src = url; });
/** 쪽 그림을 img 에 넣는다. 기다리는 사이 화면 밖으로 나갔으면(w 가 바뀌면) 그리지 않는다. */
async function fill(img: HTMLImageElement, i: number, css: number) {
  const w = px(css); const want = `${i}:${w}`; img.dataset.want = want; const alive = () => img.isConnected && img.dataset.want === want;
  if (!engine) { await load(img, src(i, w)); return; }
  await Promise.resolve(); const b = await engine.draw(i, w, alive); if (!b || !alive()) return;
  const url = URL.createObjectURL(b); try { await load(img, url); } finally { URL.revokeObjectURL(url); }
}
const wants = (img: HTMLImageElement) => Number(img.dataset.want?.split(':')[1] ?? 0);
const drop = (img: HTMLImageElement) => { img.removeAttribute('src'); delete img.dataset.want; };

function makeSlide(k: number): Slide {
  const box = el('<div class="slide"><div class="inner"></div></div>'); const s: Slide = { box, inner: $('.inner', box), w: 0, h: 0, base: 1, z: 1, x: 0, y: 0 };
  const parts = cv.rtl ? [...frames[k]].reverse() : frames[k];
  for (const p of parts) {
    const d = el(`<div class="part" data-i="${p.i}" role="img" aria-label="${tx(`${p.i + 1}쪽`, `Page ${p.i + 1}`)}"><img alt="" decoding="async"></div>`); const img = $<HTMLImageElement>('img', d);
    s.inner.append(d); img.style.visibility = 'hidden';
    void fill(img, p.i, VW / parts.length).then(() => {
      if (!img.naturalWidth) return;
      const real = [img.naturalWidth, img.naturalHeight]; if (comic && !(sizes[p.i]?.[0] > 0)) sizes[p.i] = real;
      if (cv.crop && !crops.has(p.i)) crops.set(p.i, findCrop(img));
      img.style.visibility = ''; if (slides.get(k) === s) fit(k, true);
    }, (e: Error) => { img.remove(); d.append(el(`<div class="no">${esc(e.message)}</div>`)); });
  }
  stage.append(box); slides.set(k, s); fit(k); marks(s.inner); return s;
}
/** 화면에 맞춰 크기 잡기 */
function fit(k: number, keep = false) {
  const s = slides.get(k)!; const parts = cv.rtl ? [...frames[k]].reverse() : frames[k]; const wasBase = s.z === s.base;
  const dims = parts.map((p) => {
    const [w, h] = sizeOf(p.i); const c: Crop = cv.crop ? [...(crops.get(p.i) ?? [0, 0, 0, 0])] as Crop : [0, 0, 0, 0];
    if (p.half !== undefined) { const left = (p.half === 0) !== cv.rtl; if (left) c[1] = 0.5; else c[3] = 0.5; }
    return { c, w: w * (1 - c[1] - c[3]), h: h * (1 - c[0] - c[2]) };
  });
  const ratio = dims.reduce((a, d) => a + d.w / d.h, 0); s.h = Math.min(VH, VW / ratio); s.w = s.h * ratio;
  [...s.inner.children].forEach((d, n) => {
    const { c, w, h } = dims[n]; (d as HTMLElement).style.cssText = `height:${s.h}px;width:${(s.h * w) / h}px`;
    const img = d.querySelector('img'); if (img) img.style.setProperty('object-view-box', c.some(Boolean) ? `inset(${c.map((v) => `${(v * 100).toFixed(2)}%`).join(' ')})` : 'none');
    (d as HTMLElement).dataset.crop = JSON.stringify(c);
  });
  s.base = cv.fit === 'width' ? Math.max(1, VW / s.w) : 1; if (!keep || wasBase) { s.z = s.base; s.x = (VW - s.w * s.z) / 2; s.y = 0; }
  paint(s);
}
function paint(s: Slide, move = false) {
  const w = s.w * s.z; const h = s.h * s.z;
  s.x = w <= VW ? (VW - w) / 2 : clamp(s.x, VW - w, 0); s.y = h <= VH ? (VH - h) / 2 : clamp(s.y, VH - h, 0);
  s.inner.classList.toggle('move', move); s.inner.style.transform = `translate(${s.x}px,${s.y}px) scale(${s.z})`;
}
/** 크게 봤을 때 PDF 를 더 또렷하게 다시 그린다 */
function sharpen(parts: Iterable<Element>, zoomed: number) {
  if (comic) return;
  [...parts].forEach((x) => { const d = x as HTMLElement; const img = d.querySelector('img'); if (!img?.src) return; const css = d.offsetWidth * zoomed; const i = Number(d.dataset.i);
    if (px(css) <= wants(img)) return; if (engine) { void fill(img, i, css).catch(() => {}); return; }
    const n = new Image(); const url = src(i, px(css)); void load(n, url).then(() => { if (img.isConnected) void fill(img, i, css).catch(() => {}); }, () => {}); });
}

const side = (k: number) => (cv.rtl ? f - k : k - f);
let drag = 0;
function place(move: boolean) { slides.forEach((s, k) => { s.box.classList.toggle('move', move && all.anim); s.box.style.transform = `translate3d(${side(k) * (VW + 12) + drag}px,0,0)`; }); }
function show(k: number, move = false, fromEnd = false) {
  f = clamp(k, 0, frames.length - 1); drag = 0;
  for (const [n, s] of slides) if (n < f - 2 || n > f + 3) { s.box.remove(); slides.delete(n); }
  const s = slides.get(f) ?? makeSlide(f); if (move && !slides.has(f)) place(false);
  if (s.z !== s.base || s.y < 0) { s.z = s.base; s.x = 0; s.y = 0; paint(s); } if (fromEnd && s.h * s.z > VH) { s.y = -1e6; paint(s); }
  for (const n of [f + 1, f - 1, f + 2]) if (frames[n] && !slides.has(n)) makeSlide(n);
  if (move) { void stage.offsetWidth; } place(move);
  at = frames[f][0].i; half = frames[f][0].half ?? 0; moved();
}
function step(d: 1 | -1) {
  const s = slides.get(f); if (mode === 'long') { long.scrollBy({ top: d * VH * 0.86, behavior: all.anim ? 'smooth' : 'instant' }); if (d > 0 && long.scrollTop + VH >= long.scrollHeight - 4) finish(); return; }
  if (s && s.h * s.z > VH + 2) { const min = VH - s.h * s.z; if (d > 0 && s.y > min + 4) { s.y = Math.max(min, s.y - VH * 0.86); paint(s, true); return; } if (d < 0 && s.y < -4) { s.y = Math.min(0, s.y + VH * 0.86); paint(s, true); return; } }
  if (d > 0 && f >= frames.length - 1) { finish(); return; } if (d < 0 && f <= 0) { toast(tx('첫 쪽이에요', 'This is the first page')); place(true); return; }
  show(f + d, true, d < 0);
}

// ── 이어 보기 ─────────────────────────────────────────────
let lastTop = 0; let zoom = 1; let tops: number[] = []; let PAD = comic ? 0 : headroom; // 문서 맨 위가 제목 막대에 가리지 않게
const near = new IntersectionObserver((es) => es.forEach((e) => { const d = e.target as HTMLElement; const img = $<HTMLImageElement>('img', d);
  if (e.isIntersecting) { if (!img.dataset.want) void fill(img, Number(d.dataset.i), d.offsetWidth).catch(() => { d.append(el(`<div class="no">${tx('이 쪽은 읽지 못했어요', 'Couldn\'t read this page')}</div>`)); }); } else if (!comic) drop(img); }), { root: long, rootMargin: '180% 0px' });
function measure() { const gap = comic ? 0 : 8; const w = col.offsetWidth; tops = []; let y = PAD; for (let i = 0; i < count; i++) { tops.push(y); const [a, b] = sizeOf(i); y += (w * b) / a + gap; } }
function longStart(keep = -PAD) {
  near.disconnect(); col.innerHTML = Array.from({ length: count }, (_, i) => { const [w, h] = sizeOf(i); return `<div class="part" data-i="${i}" role="img" aria-label="${tx(`${i + 1}쪽`, `Page ${i + 1}`)}" style="aspect-ratio:${w}/${h}"><img alt="" decoding="async"></div>`; }).join('');
  document.body.classList.toggle('gap', !comic); col.style.width = `${Math.min(VW, comic ? 800 : 1100) * zoom}px`; col.style.marginTop = `${PAD}px`; measure();
  long.scrollTop = tops[at] + keep; lastTop = long.scrollTop;
  col.querySelectorAll('.part').forEach((d) => near.observe(d)); marks(col);
}
function pageAt(y: number) { let a = 0; let b = count - 1; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1; } return a; }
long.addEventListener('scroll', () => { const p = long.scrollTop + VH >= long.scrollHeight - 4 ? count - 1 : pageAt(long.scrollTop + VH * 0.35); if (p !== at) { at = p; moved(); } flash(); if (Math.abs(long.scrollTop - lastTop) > 90) { lastTop = long.scrollTop; if (menuOn && !finding && !sliding) menu(false); } }, { passive: true });

// ── 옮긴 뒤 ───────────────────────────────────────────────
let saveT = 0; const bar = $<HTMLInputElement>('#bar');
function store() { clearTimeout(saveT); saveT = 0; if (count) tryit(() => call('progress', { id: doc.id, pos: JSON.stringify({ i: at, h: half }), frac: count < 2 ? 1 : at / (count - 1) })); }
function moved() {
  const last = frames[f]?.[frames[f].length - 1]?.i ?? at; $('#now').textContent = String(at + 1); if (!sliding) bar.value = String(at);
  $('#pageno').textContent = `${at + 1}${mode === 'two' && last !== at ? `-${last + 1}` : ''} / ${count}`; flash(); clearTimeout(saveT); saveT = window.setTimeout(store, 500);
}
let flashT = 0; function flash() { const n = $('#pageno'); n.classList.add('on'); clearTimeout(flashT); flashT = window.setTimeout(() => n.classList.remove('on'), 1100); }
function jump(i: number) { at = clamp(i, 0, count - 1); half = 0; if (mode === 'long') { long.scrollTop = lastTop = tops[at] - PAD; moved(); } else { slides.forEach((s) => s.box.remove()); slides.clear(); show(frameOf(at)); } }
const solo = () => count < 2 && !(comic && spread(0)); // 한 장짜리: 쪽을 옮기는 것은 모두 뺀다(반으로 나눠 보는 펼침 그림은 두 쪽처럼 다룬다)
function relayout() {
  // 화면을 돌리거나 접었다 펴도 보던 줄이 그대로 있게, 지금 쪽 안에서 어디였는지 적어 둔다
  const part = mode === 'long' && !long.hidden && long.scrollTop > 0 ? col.querySelector<HTMLElement>(`[data-i="${at}"]`) : null; const spot = part ? part.getBoundingClientRect() : undefined;
  VW = innerWidth; VH = innerHeight; const a = at; const h = half; plan(); at = a; half = h;
  document.body.classList.toggle('black', comic || cv.night); document.body.classList.toggle('night', cv.night && !comic); document.body.classList.toggle('solo', solo());
  slides.forEach((s) => s.box.remove()); slides.clear(); long.hidden = mode !== 'long'; stage.hidden = mode === 'long';
  if (mode === 'long') { longStart(); if (spot?.height) { long.scrollTop = lastTop = tops[at] - (spot.top / spot.height) * (col.offsetWidth * sizeOf(at)[1]) / sizeOf(at)[0]; } moved(); }
  else { near.disconnect(); col.innerHTML = ''; show(frameOf(at, half)); }
  tryit(() => call('view', { keys: all.keys && !solo() })); // 한 장이면 음량 단추는 음량 그대로
  bar.max = String(count - 1); bar.dir = cv.rtl && mode !== 'long' ? 'rtl' : 'ltr'; $('#sum').textContent = String(count); tools();
}

function finish() {
  store(); const n = tryit(() => call<Doc | null>('sibling', { id: doc.id, step: 1 }));
  if (!n) { toast(tx('마지막 쪽이에요', 'This is the last page')); if (mode !== 'long') place(true); return; }
  if (mode !== 'long') place(true);
  if (!comic) { toast(tx('마지막 쪽이에요', 'This is the last page')); return; }
  sheet(tx('다음 권으로 넘어갈까요?', 'Go to the next volume?'), `<div class="pad" style="width:132px;margin:auto">${cover(n)}</div><p style="text-align:center">${esc(n.name.replace(/\.[^.]+$/, ''))}</p><div class="pad"><button class="btn">${tx('이어서 보기', 'Continue')}</button></div>`, (b) => $('.btn', b).addEventListener('click', () => openDoc(n, '&first=1')));
}

// ── 손짓 ─────────────────────────────────────────────────
interface T { x: number; y: number; t: number; sx: number; sy: number; kind: '' | 'turn' | 'pan' | 'light' | 'pinch' | 'scroll'; z: number; d: number; vx: number; lx: number; lt: number; lit: number }
let g: T | undefined; let tapT = 0; let holdT = 0; // holdT = 길게 누르면 그 글자에 메모
 let lastTap = { t: 0, x: 0, y: 0 };
const mid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2, d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) });
function down(e: TouchEvent) {
  const s = slides.get(f); clearTimeout(holdT);
  if (e.touches.length === 2) { if (e.cancelable) e.preventDefault(); const m = mid(e.touches); drag = 0; g = { x: m.x, y: m.y, t: e.timeStamp, sx: mode === 'long' ? long.scrollLeft : s?.x ?? 0, sy: mode === 'long' ? long.scrollTop : s?.y ?? 0, kind: 'pinch', z: mode === 'long' ? 1 : s?.z ?? 1, d: Math.max(20, m.d), vx: 0, lx: 0, lt: 0, lit: 0 }; if (mode !== 'long') place(false); return; }
  if (e.touches.length > 2) return; const t = e.touches[0];
  g = { x: t.clientX, y: t.clientY, t: e.timeStamp, sx: s?.x ?? 0, sy: s?.y ?? 0, kind: '', z: 1, d: 0, vx: 0, lx: t.clientX, lt: e.timeStamp, lit: all.bright < 0 ? 0.5 : all.bright };
  if (desk) holdT = window.setTimeout(() => { g = undefined; void pickAt(t.clientX, t.clientY); if (menuOn) menu(false); }, 520);
}
function move(e: TouchEvent) {
  if (!g) return; const s = slides.get(f);
  if (g.kind === 'pinch') {
    if (e.touches.length < 2) return; if (e.cancelable) e.preventDefault(); const m = mid(e.touches); const k = m.d / g.d;
    if (mode === 'long') { g.z = clamp(k, 0.5 / zoom, 5 / zoom); const cr = col.offsetLeft; col.style.transform = `translate(${(g.x + g.sx - cr) * (1 - g.z) + m.x - g.x}px,${(g.y + g.sy - PAD) * (1 - g.z) + m.y - g.y}px) scale(${g.z})`; g.vx = m.x; g.lx = m.y; return; }
    if (!s) return; s.z = clamp(g.z * k, Math.min(1, s.base) * 0.8, 6); const r = s.z / g.z; s.x = m.x - (g.x - g.sx) * r; s.y = m.y - (g.y - g.sy) * r;
    s.inner.classList.remove('move'); s.inner.style.transform = `translate(${s.x}px,${s.y}px) scale(${s.z})`; return;
  }
  const t = e.touches[0]; const dx = t.clientX - g.x; const dy = t.clientY - g.y;
  if (!g.kind) {
    if (Math.hypot(dx, dy) < 9) return; clearTimeout(tapT); clearTimeout(holdT);
    if (mode === 'long') { g.kind = 'scroll'; return; }
    const overX = !!s && s.w * s.z > VW + 2; const overY = !!s && s.h * s.z > VH + 2; const flat = Math.abs(dx) > Math.abs(dy);
    const edge = overX && ((dx > 0 && s!.x >= -1) || (dx < 0 && s!.x <= VW - s!.w * s!.z + 1));
    g.kind = !flat && g.x < 44 && !overY ? 'light' : flat && (!overX || edge) ? 'turn' : overX || overY ? 'pan' : flat ? 'turn' : 'scroll';
  }
  if (g.kind === 'scroll') return; if (e.cancelable) e.preventDefault();
  if (e.timeStamp > g.lt) { g.vx = 0.6 * ((t.clientX - g.lx) / (e.timeStamp - g.lt)) + 0.4 * g.vx; g.lx = t.clientX; g.lt = e.timeStamp; }
  if (g.kind === 'turn') { const none = (dx < 0) !== cv.rtl ? f >= frames.length - 1 : f <= 0; drag = none ? dx * 0.25 : dx; place(false); }
  else if (g.kind === 'pan' && s) { s.x = g.sx + dx; s.y = g.sy + dy; paint(s); }
  else if (g.kind === 'light') light(clamp(g.lit - dy / (VH * 0.7), 0.01, 1));
}
function up(e: TouchEvent) {
  clearTimeout(holdT); if (!g) { if (e.cancelable) e.preventDefault(); return; } const was = g; if (was.kind === 'pinch' && e.touches.length) return; g = undefined; const s = slides.get(f);
  if (was.kind === 'pinch') {
    if (mode === 'long') { col.style.transform = ''; if (was.z === 1) return; const next = clamp(zoom * was.z, 1, 5); setZoom(next, was.x, was.y, was.sx, was.sy, was.vx || was.x, was.lx || was.y); return; }
    if (s) { if (s.z < s.base) { s.z = s.base; } paint(s, true); sharpen(s.inner.children, s.z); } return;
  }
  if (was.kind === 'light') { saveAll(); setTimeout(() => $('#lit').classList.remove('on'), 500); return; }
  if (was.kind === 'turn') { const go2 = Math.abs(drag) > VW * 0.22 || (Math.abs(was.vx) > 0.35 && Math.sign(was.vx) === Math.sign(drag)); const d = (drag < 0) !== cv.rtl ? 1 : -1; if (!go2) { drag = 0; place(true); return; }
    if (d > 0 && f >= frames.length - 1) { drag = 0; finish(); } else if (d < 0 && f <= 0) { drag = 0; place(true); } else show(f + d, true, false); return; }
  if (was.kind || e.timeStamp - was.t > 450) return; if (e.cancelable) e.preventDefault(); tap(was.x, was.y, e.timeStamp);
}
/** 옆을 누르면 곧바로 넘기고, 가운데는 메뉴 · 두 번 누르면 확대 */
function tap(x: number, y: number, t: number) {
  if (picking) { void pickAt(x, y); return; }
  const mark = document.elementsFromPoint(x, y).find((k) => k.matches('.mb,.mk')) as HTMLElement | undefined; if (mark?.dataset.m && desk) { clearTimeout(tapT); lastTap.t = 0; desk.card(mark.dataset.m); return; }
  const s = slides.get(f); const zoomed = mode === 'long' ? zoom > 1.01 : !!s && s.z > s.base * 1.02; const twice = t - lastTap.t < 280 && Math.hypot(x - lastTap.x, y - lastTap.y) < 40; lastTap = { t, x, y };
  const zone = solo() ? 0 : x < VW * 0.3 ? -1 : x > VW * 0.7 ? 1 : 0;
  if (menuOn) { menu(false); lastTap.t = 0; return; }
  if (twice && (zone === 0 || zoomed)) { clearTimeout(tapT); lastTap.t = 0; if (mode === 'long') { setZoom(zoomed ? 1 : 2, x, y, long.scrollLeft, long.scrollTop, x, y); return; }
    if (!s) return; const z = zoomed ? s.base : s.base * 2.2; const r = z / s.z; s.x = x - (x - s.x) * r; s.y = y - (y - s.y) * r; s.z = z; paint(s, true); sharpen(s.inner.children, z); return; }
  if (zone === 0 || zoomed) { clearTimeout(tapT); tapT = window.setTimeout(() => menu(true), 230); return; }
  step((mode === 'long' ? zone : cv.rtl ? -zone : zone) as 1 | -1);
}
function setZoom(next: number, x0: number, y0: number, sx: number, sy: number, x: number, y: number) {
  const r = next / zoom; zoom = next; col.style.width = `${Math.min(VW, comic ? 800 : 1100) * zoom}px`; measure(); long.scrollLeft = (x0 + sx) * r - x; long.scrollTop = (y0 + sy - PAD) * r + PAD - y;
  setTimeout(() => { col.querySelectorAll<HTMLElement>('.part').forEach((d) => { const b = d.getBoundingClientRect(); if (b.bottom > -VH && b.top < 2 * VH) sharpen([d], 1); }); }, 120);
}
for (const box of [stage, long]) { box.addEventListener('touchstart', down, { passive: false }); box.addEventListener('touchmove', move, { passive: false }); box.addEventListener('touchend', up, { passive: false }); box.addEventListener('touchcancel', () => { clearTimeout(holdT); if (g?.kind === 'turn') { drag = 0; place(true); } g = undefined; col.style.transform = ''; }); }
// 마우스·자판(웹 판)
let mouse = false; addEventListener('touchstart', () => { mouse = false; }, { passive: true }); addEventListener('pointerdown', (e) => { mouse = e.pointerType === 'mouse'; });
for (const box of [stage, long]) box.addEventListener('click', (e) => { if (mouse) tap(e.clientX, e.clientY, e.timeStamp); });
addEventListener('keydown', (e) => { if ((e.target as HTMLElement).tagName === 'INPUT') return; if (e.key === 'ArrowRight') step(cv.rtl ? -1 : 1); else if (e.key === 'ArrowLeft') step(cv.rtl ? 1 : -1); else if (e.key === ' ' || e.key === 'PageDown') step(1); else if (e.key === 'PageUp') step(-1); });
on('key', (v) => { if (!document.querySelector('.veil')) step(v.d as 1 | -1); });

function light(v: number) { all.bright = v; tryit(() => call('view', { bright: v })); const n = $('#lit'); n.textContent = v < 0 ? tx('밝기 폰 설정대로', 'Brightness: system') : `${tx('밝기 ', 'Brightness ')}${Math.round(v * 100)}%`; n.classList.add('on'); }

// ── 메뉴 ─────────────────────────────────────────────────
let menuOn = false; let finding = false; let sliding = false;
function menu(o: boolean) { menuOn = o; document.body.classList.toggle('menu', o); tryit(() => call('view', { bars: o })); }
const MODE = { auto: tx('알아서', 'Auto'), one: tx('한쪽', 'Single'), two: tx('두쪽', 'Double'), long: tx('이어서', 'Scroll') };
function tools() {
  const many = !solo(); $('#tools').innerHTML = `${many ? `<button data-act="mode">${icon(mode)}${MODE[mode]}</button>` : ''}${comic ? !many ? '' : `<button data-act="rtl" aria-pressed="${cv.rtl}" ${mode === 'long' ? 'disabled' : ''}>${icon('turn')}${cv.rtl ? tx('왼쪽으로', 'R → L') : tx('오른쪽으로', 'L → R')}</button>` : `<button data-act="text">${icon('big')}${tx('글자만', 'Text')}</button>`}${desk ? `<button data-act="memo">${icon('memo')}${tx('메모', 'Comments')}${desk.count() ? `<span class="cnt">${desk.count()}</span>` : ''}</button>` : `<button data-act="crop" aria-pressed="${cv.crop}" ${mode === 'long' ? 'disabled' : ''}>${icon('crop')}${tx('여백 자르기', 'Crop')}</button>`}${many ? `<button data-act="grid">${icon('grid')}${tx('쪽 모음', 'Pages')}</button>` : ''}<button data-act="set">${icon('gear')}${tx('보기 설정', 'View')}</button><button data-act="fold" aria-label="${tx('메뉴 접기', 'Hide menu')}">${icon('down')}${tx('접기', 'Hide')}</button>`;
}
function settings() {
  const S = (n: string, body: string) => `<label class="set">${n}</label>${body}`;
  const many = !solo(); const paged = many || mode !== 'long';
  sheet(tx('보기 설정', 'View'), (many ? S(tx('보기 방식', 'Layout'), seg('mode', cv.mode, [...(comic ? [['auto', tx('알아서', 'Auto')] as [string, string]] : []), ['one', tx('한쪽', 'Single')], ['two', tx('두쪽', 'Double')], ['long', tx('이어서', 'Scroll')]])) : comic ? '' : S(tx('보기 방식', 'Layout'), seg('mode', mode === 'long' ? 'long' : 'one', [['long', tx('폭에 맞게', 'Fit width')], ['one', tx('한 화면에 다', 'Fit page')]])))
    + (comic ? !many ? '' : S(tx('넘기는 방향', 'Reading direction'), seg('rtl', cv.rtl, [[false, tx('왼쪽 → 오른쪽', 'Left → right')], [true, tx('오른쪽 → 왼쪽', 'Right → left')]])) : S(tx('밤에 보기(색 뒤집기)', 'Night view (inverted colors)'), seg('night', cv.night, [[false, tx('끄기', 'Off')], [true, tx('켜기', 'On')]])))
    + (paged ? S(tx('크기', 'Size'), seg('fit', cv.fit, [['whole', tx('한 쪽 다 보이게', 'Whole page')], ['width', tx('폭에 꽉 차게', 'Fill width')]])) : '')
    + (desk && paged ? S(tx('둘레 빈 여백(이어서 볼 때는 그대로)', 'Page margins (kept when scrolling)'), seg('crop', cv.crop, [[false, tx('그대로', 'Keep')], [true, tx('잘라서 크게', 'Crop')]])) : '')
    + (comic && many ? S(tx('두 쪽이 붙은 그림', 'Two pages in one image'), seg('split', cv.split, [[true, tx('나눠서', 'Split')], [false, tx('그대로', 'Keep')]])) + S(tx('두쪽 보기에서 첫 쪽', 'First page in double view'), seg('alone', cv.alone, [[true, tx('따로', 'Alone')], [false, tx('둘째 쪽과', 'With page 2')]])) : '')
    + S(tx('화면 밝기', 'Brightness'), `<div class="slide-row"><input type="range" id="br" min="1" max="100" value="${all.bright < 0 ? 50 : Math.round(all.bright * 100)}" aria-label="${tx('화면 밝기', 'Brightness')}"><button class="btn soft sm" id="br0">${tx('폰대로', 'System')}</button></div>`)
    + (comic ? '' : S(tx('문서를 열 때 메뉴', 'Menu when opening'), seg('menu', all.menu, [[true, tx('보이기', 'Show')], [false, tx('접어 두기', 'Hidden')]])))
    + (many ? S(tx('볼륨 단추로 넘기기', 'Turn pages with volume buttons'), seg('keys', all.keys, [[true, tx('켜기', 'On')], [false, tx('끄기', 'Off')]])) + S(tx('넘기는 움직임', 'Page-turn animation'), seg('anim', all.anim, [[true, tx('켜기', 'On')], [false, tx('바로', 'Off')]])) : ''), (box) => {
    wireSegs(box, (k, v) => { if (k in all) { (all as Record<string, unknown>)[k] = v; saveAll(); if (k === 'keys') call('view', { keys: v }); return; } (cv as Record<string, unknown>)[k] = v; saveCv(); relayout(); });
    $('#br', box).addEventListener('input', (e) => { light(Number((e.target as HTMLInputElement).value) / 100); }); $('#br', box).addEventListener('change', () => { saveAll(); $('#lit').classList.remove('on'); });
    $('#br0', box).addEventListener('click', () => { light(-1); saveAll(); setTimeout(() => $('#lit').classList.remove('on'), 900); });
  });
}
function gridView() {
  sheet(tx('쪽 모음', 'Pages'), `<div class="thumbs">${Array.from({ length: count }, (_, i) => `<button data-i="${i}" ${i === at ? 'aria-current="true"' : ''}><img decoding="async" alt="">${i + 1}</button>`).join('')}</div>`, (box, close) => { $('[aria-current]', box)?.scrollIntoView({ block: 'center' });
    const eye = new IntersectionObserver((es) => es.forEach((e) => { const img = $<HTMLImageElement>('img', e.target as HTMLElement); if (e.isIntersecting) { if (!img.dataset.want) void fill(img, Number((e.target as HTMLElement).dataset.i), 80).catch(() => {}); } else if (!img.src) drop(img); }), { rootMargin: '300px 0px' }); box.querySelectorAll('[data-i]').forEach((b) => eye.observe(b));
    box.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'); if (b) { close(); jump(Number(b.dataset.i)); menu(false); } }); });
}
document.addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).closest<HTMLElement>('.hud [data-act],#pickbar [data-act]')?.dataset.act; if (!act) return;
  if (act === 'home') { store(); home(); } else if (act === 'edit') { store(); go(`edit.html?id=${doc.id}&from=read`); } else if (act === 'text') { store(); go(`read.html?id=${doc.id}&as=text`); }
  else if (act === 'mode') { const order = ['one', 'two', 'long'] as const; cv.mode = order[(order.indexOf(mode) + 1) % 3]; zoom = 1; saveCv(); relayout(); }
  else if (act === 'rtl') { cv.rtl = !cv.rtl; saveCv(); relayout(); toast(cv.rtl ? tx('왼쪽을 누르면 다음 쪽이에요', 'Tap the left side for the next page') : tx('오른쪽을 누르면 다음 쪽이에요', 'Tap the right side for the next page')); }
  else if (act === 'crop') { cv.crop = !cv.crop; saveCv(); relayout(); } else if (act === 'grid') gridView(); else if (act === 'memo') void desk?.list(); else if (act === 'pickx') pick(false); else if (act === 'set') settings(); else if (act === 'fold') { if (finding) { $('#fq').blur(); findOff(); } menu(false); if (!all.folded) { all.folded = true; saveAll(); toast(tx('화면 가운데를 누르면 메뉴가 다시 나와요', 'Tap the middle to bring the menu back')); } }
  else if (act === 'find') { finding = true; document.body.classList.add('finding'); $<HTMLInputElement>('#fq').focus(); } else if (act === 'findx') findOff(); else if (act === 'fnext') hop(1); else if (act === 'fprev') hop(-1);
  else if (act === 'more') sheet(doc.name, `${item('share', 'share', tx('보내기', 'Share'))}${comic ? '' : item('print', 'doc', office ? tx('인쇄 · PDF로 저장', 'Print · Save as PDF') : tx('인쇄하기', 'Print'))}${item('fav', 'star', doc.fav ? tx('즐겨찾기에서 빼기', 'Remove from favorites') : tx('즐겨찾기에 넣기', 'Add to favorites'))}${comic ? item('next', 'shelf', tx('다음 권 열기', 'Open next volume')) : ''}`, (box, close) => box.addEventListener('click', (x) => {
    const a = (x.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!a) return; close();
    tryit(() => { if (a === 'share') call('share', { id: doc.id }); if (a === 'print') { if (engine) engine.print(doc.name).catch(() => toast(tx('인쇄 준비를 못 했어요. 다시 해 주세요', 'Couldn\'t prepare printing. Please try again'), true)); else call('print', { id: doc.id }); } if (a === 'fav') { doc.fav = !doc.fav; call('fav', { id: doc.id, on: doc.fav }); toast(doc.fav ? tx('즐겨찾기에 넣었어요', 'Added to favorites') : tx('즐겨찾기에서 뺐어요', 'Removed from favorites')); } if (a === 'next') { const n = call<Doc | null>('sibling', { id: doc.id, step: 1 }); if (n) { store(); openDoc(n); } else toast(tx('이 폴더에 다음 권이 없어요', 'No next volume in this folder')); } });
  }));
});
let peekT = 0;
bar.addEventListener('input', () => { sliding = true; const i = Number(bar.value); $('#now').textContent = String(i + 1); const p = $('#peek'); p.classList.add('on'); $('span', p).textContent = tx(`${i + 1}쪽`, `Page ${i + 1}`); clearTimeout(peekT); peekT = window.setTimeout(() => { void fill($<HTMLImageElement>('img', p), i, 80).catch(() => {}); }, 50); });
bar.addEventListener('change', () => { sliding = false; $('#peek').classList.remove('on'); jump(Number(bar.value)); });

// ── 메모 ─────────────────────────────────────────────────
const desk = !comic && canMemo(doc) ? memoDesk(doc, {
  sheet: { get count() { return count; }, get sizes() { return sizes; }, runs: async (i) => engine?.runs(i) ?? [] },
  show: (m) => { if (m.p !== undefined) toSpot(m); }, pick: () => pick(true),
  changed: (_l, saved) => { tools(); remark(); if (saved && !engine) document.querySelectorAll<HTMLImageElement>('.part img').forEach((i) => { const d = i.parentElement!; if (i.dataset.want) void fill(i, Number(d.dataset.i), d.offsetWidth).catch(() => {}); }); }, // PDF 는 그림에도 메모 표시가 있어 다시 그린다
}) : undefined;
let picking = false;
function remark() { if (mode === 'long') marks(col); else slides.forEach((s) => marks(s.inner)); }
function pick(o: boolean) { picking = o; document.body.classList.toggle('picking', o); if (o) menu(false); }
function toSpot(m: Memo) { const r = m.r?.[0]; if (mode === 'long') { long.scrollTop = Math.max(0, tops[m.p!] + (r?.[1] ?? 0) * (col.offsetWidth * sizeOf(m.p!)[1]) / sizeOf(m.p!)[0] - VH * 0.2); } else if (frames[f].every((p) => p.i !== m.p)) jump(m.p!); if (menuOn) menu(false); }
/** 화면에서 누른 자리 → 쪽과 그 안의 비율 → 메모 쓰기 */
async function pickAt(x: number, y: number) {
  const d = document.elementsFromPoint(x, y).find((k) => k.matches('.part')) as HTMLElement | undefined; if (!d || !desk) return; const c = JSON.parse(d.dataset.crop ?? '[0,0,0,0]') as Crop; const b = d.getBoundingClientRect(); const i = Number(d.dataset.i);
  try { const n = await desk.load(); const s = await n.spot(i, c[3] + ((x - b.left) / b.width) * (1 - c[1] - c[3]), c[0] + ((y - b.top) / b.height) * (1 - c[0] - c[2])); pick(false); desk.add(s); } catch (e) { desk.fail(e); }
}

// ── 문서 속 찾기 ───────────────────────────────────────────
let hits: Hit[] = []; let hi = 0;
function marks(root: ParentNode) {
  root.querySelectorAll('.hl,.mk,.mb').forEach((x) => x.remove()); const memos = desk?.notes?.list.filter((m) => !m.parent && m.r?.length) ?? []; if (!hits.length && !memos.length) return;
  root.querySelectorAll<HTMLElement>('.part').forEach((d) => { const c = JSON.parse(d.dataset.crop ?? '[0,0,0,0]') as Crop; const kw = 1 - c[1] - c[3]; const kh = 1 - c[0] - c[2];
    hits.forEach((h, n) => { if (h.p === Number(d.dataset.i)) h.r.forEach((r) => d.append(el(`<i class="hl ${n === hi ? 'on' : ''}" style="left:${((r[0] - c[3]) / kw) * 100}%;top:${((r[1] - c[0]) / kh) * 100}%;width:${(r[2] / kw) * 100}%;height:${(r[3] / kh) * 100}%"></i>`))); });
    memos.forEach((m) => { if (m.p !== Number(d.dataset.i)) return; const put = (cls: string, r: number[], x: number, size: string) => d.append(el(`<i class="${cls}" data-m="${esc(m.id)}" style="left:${((x - c[3]) / kw) * 100}%;top:${((r[1] - c[0]) / kh) * 100}%;${size}">${cls === 'mb' ? icon('memo') : ''}</i>`)); m.r!.forEach((r) => { if (r[2] > 0) put('mk', r, r[0], `width:${(r[2] / kw) * 100}%;height:${(r[3] / kh) * 100}%`); }); const z = m.r![m.r!.length - 1]; put('mb', z, z[0] + z[2], ''); }); });
}
function hop(d: number, to?: number) { if (!hits.length) return; hi = to ?? (hi + d + hits.length) % hits.length; $('#fn').textContent = `${hi + 1}/${hits.length}`; const h = hits[hi]; if (mode === 'long') { long.scrollTop = Math.max(0, tops[h.p] + (h.r[0]?.[1] ?? 0) * (col.offsetWidth * sizeOf(h.p)[1]) / sizeOf(h.p)[0] - VH * 0.35); marks(col); } else { if (frames[f].every((p) => p.i !== h.p)) jump(h.p); slides.forEach((s) => marks(s.inner)); } }
function findOff() { finding = false; hits = []; document.body.classList.remove('finding'); marks(col); slides.forEach((s) => marks(s.inner)); $('#fn').textContent = ''; }
$('#fq').addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; const q = (e.target as HTMLInputElement).value.trim(); if (!q) return; (e.target as HTMLElement).blur(); $('#fn').textContent = tx('찾는 중', 'Searching');
  (engine ? engine.find(q) : ask<Hit[]>('pdfFind', { id: doc.id, q })).then((h) => { hits = h; if (!h.length) { $('#fn').textContent = tx('없음', 'None'); toast(office ? tx('찾는 글이 없어요', 'No matches') : tx('찾는 글이 없어요. 사진으로 된 PDF는 찾기가 안 돼요', 'No matches. Scanned PDFs can\'t be searched')); return; } hop(0, Math.max(0, h.findIndex((x) => x.p >= at))); }, (x: Error) => { $('#fn').textContent = ''; toast(x.message, true); }); });

window.__adBack = () => { if (closeSheet()) return true; if (picking) { pick(false); return true; } if (finding) { findOff(); return true; } store(); home(); return true; };
on('inset', (v) => { inset(v as Edge); const p = comic ? 0 : headroom; if (p !== PAD) { PAD = p; if (count) relayout(); } });
on('hide', store); let rT = 0; addEventListener('resize', () => { if ((finding || document.activeElement?.matches('input,textarea')) && innerWidth === VW) return; clearTimeout(rT); rT = window.setTimeout(() => { if (count && (innerWidth !== VW || innerHeight !== VH)) relayout(); }, 60); });

// ── 열기 ─────────────────────────────────────────────────
function password(again: boolean) {
  sheet(tx('암호가 걸린 PDF예요', 'This PDF is password-protected'), `<input class="field" type="password" placeholder="${tx('암호', 'Password')}" aria-label="${tx('암호', 'Password')}"><p>${again ? tx('암호가 달라요. 다시 넣어 주세요.', 'Wrong password. Try again.') : tx('암호는 저장하지 않아요.', 'The password is never stored.')}</p><div class="pad"><button class="btn">${tx('열기', 'Open')}</button></div>`, (b, close) => { const i = $<HTMLInputElement>('input', b); i.focus(); const ok = () => { const v = i.value; close(); void open(v); }; $('.btn', b).addEventListener('click', ok); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); }); });
}
async function open(pass?: string) {
  if (comic) count = (await ask<string[]>('comic', { id: doc.id })).length;
  else if (office) { const { openEngine } = await import('./engine'); engine = await openEngine((await readFile(doc.id)).bytes, doc.kind, () => at); count = engine.count; sizes = engine.sizes; }
  else { const r = await ask<{ count?: number; sizes?: number[][]; pass?: boolean }>('pdf', { id: doc.id, pass }); if (r.count === undefined) { $('#wait').hidden = true; if (r.pass) password(!!pass); else toast(tx('이 폰에서는 암호 걸린 PDF를 열 수 없어요', 'This phone can\'t open password-protected PDFs'), true); return; } count = r.count; sizes = r.sizes ?? []; }
  if (!count) throw Error(comic ? tx('이 파일 안에 그림이 없어요', 'There are no images in this file') : tx('보여 줄 쪽이 없는 문서예요', 'This document has no pages'));
  $('#wait').remove(); const first = new URLSearchParams(location.search).has('first'); const pos = !first && doc.pos ? (JSON.parse(doc.pos) as { i?: number; h?: 0 | 1 }) : {};
  at = clamp(pos.i ?? 0, 0, count - 1); half = pos.h ?? 0; if (doc.frac >= 1 && comic && at === count - 1) { at = 0; half = 0; }
  if (comic) { const s = await Promise.race([ask<number[][]>('comicSizes', { id: doc.id }).then((v) => { if (!sizes.length) sizes = v; else { sizes = v; relayout(); } return v; }), new Promise<null>((r) => setTimeout(() => r(null), 350))]); if (!s) sizes = Array.from({ length: count }, () => [0, 0]); }
  relayout(); saidCopy(); if (desk && small(doc)) setTimeout(() => { void desk!.load(true).catch((e) => console.error(e)); }, 900); // 첫 쪽이 다 그려진 뒤 조용히
  if (!all.hinted && !solo()) { const h = el(`<div class="hint"><div>${tx('누르면', 'Tap for')}<br>${tx('앞 쪽', 'previous page')}</div><div>${tx('누르면 메뉴', 'Tap for menu')}<br>${tx('두 번 누르면 확대', 'Double-tap to zoom')}</div><div>${tx('누르면', 'Tap for')}<br>${tx('다음 쪽', 'next page')}</div></div>`); document.body.append(h); h.addEventListener('click', () => { h.remove(); all.hinted = true; saveAll(); }); } else if (!comic && all.menu) menu(true);
  for (let n = sizes.length; !comic && n < count;) { const more = await ask<number[][]>('pdfSizes', { id: doc.id, from: n }); if (!more.length) break; sizes.push(...more); n = sizes.length; if (mode === 'long') { const off = long.scrollTop - tops[at]; longStart(off); } }
}
if (doc) { tryit(() => call('view', { full: true, bars: false, awake: true, keys: all.keys, bright: all.bright, darkbg: comic })); open().catch((e: Error) => { console.error(e); $('#wait').innerHTML = `<div class="blank"><b>${esc(office ? tx('이 문서는 모양 그대로 보여 주지 못했어요', 'Couldn\'t show this document with its layout') : e.message)}</b>${office ? `<button class="btn" id="asText">${tx('글자만 보기', 'Show text only')}</button>` : ''}<button class="btn soft" id="bye">${tx('목록으로', 'Back to list')}</button></div>`; if (office) $('#asText').addEventListener('click', () => go(`read.html?id=${doc.id}&as=text`)); $('#bye').addEventListener('click', home); }); }
