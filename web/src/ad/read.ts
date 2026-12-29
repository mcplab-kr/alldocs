/** 글 읽기 — TXT·MD·HTML·코드, 그리고 어떤 문서든 '글자만 크게 보기' */
import { t as tx } from '../i18n';
import './read.css';
import { call, docId, go, home, on, params, pref, readFile, setPref, writeFile, type Doc } from './native';
import { decodeText, encodeText, sameAgain, LOOK, paperOf, type Decoded } from './text';
import { $, closeSheet, el, esc, fold, icon, item, seg, sheet, start, toast, tryit, wireSegs } from './ui';

start();
const fresh = params.has('new'); const doc = fresh ? undefined : tryit(() => call<Doc>('doc', { id: docId }));
const own = fresh || doc?.kind === 'text' || doc?.kind === 'code' || doc?.kind === 'etc';
const asText = !own; const md = fresh || /^(md|markdown)$/.test(doc?.ext ?? ''); const web = /^html?$/.test(doc?.ext ?? '') && !params.has('as');
const rich = !!doc && ['hwp', 'hwpx', 'docx', 'docm', 'pptx', 'pptm', 'xlsx', 'xlsm', 'xls', 'csv', 'ods', 'pdf'].includes(doc.ext);
const look = pref('read', LOOK); const spotKey = `rt:${docId}`;
let file: Decoded = { text: '', bom: false, enc: 'utf-8', crlf: false }; let mtime = 0; let broken = false; let editing = false; let ed: HTMLTextAreaElement | undefined;

const app = $('#app');
app.innerHTML = `<div class="bar" id="titlebar"></div><div class="bar" id="findbar"><button class="ib" data-act="findx" aria-label="${tx('찾기 닫기', 'Close search')}">${icon('back')}</button><input type="search" enterkeyhint="search" placeholder="${tx('이 글에서 찾기', 'Find in this text')}" aria-label="${tx('이 글에서 찾기', 'Find in this text')}"><span id="fn"></span><button class="ib" data-act="fprev" aria-label="${tx('앞에 있는 것', 'Previous match')}" style="rotate:90deg">${icon('back')}</button><button class="ib" data-act="fnext" aria-label="${tx('다음 것', 'Next match')}" style="rotate:-90deg">${icon('back')}</button></div><main id="page"><div class="bone" style="height:60vh"></div></main>`;
const page = $('#page');
function bar() {
  $('#titlebar').innerHTML = editing
    ? `<button class="ib" data-act="quit" aria-label="${tx('고치기 닫기', 'Close editor')}">${icon('close')}</button><h1>${esc(doc?.name ?? tx('새 메모', 'New note'))}</h1><button class="btn sm" data-act="save">${tx('저장', 'Save')}</button>`
    : `<button class="ib" data-act="home" aria-label="${tx('목록으로', 'Back to list')}">${icon('back')}</button><h1>${esc(doc?.name ?? '')}</h1>${web ? '' : `<button class="ib" data-act="find" aria-label="${tx('글 찾기', 'Find text')}">${icon('find')}</button>`}${(own && !doc?.readonly) || rich ? `<button class="ib" data-act="edit" aria-label="${rich ? tx('원래 모양으로 열기', 'Open with original layout') : tx('고치기', 'Edit')}">${icon(rich ? 'doc' : 'edit')}</button>` : ''}<button class="ib" data-act="more" aria-label="${tx('더보기', 'More')}">${icon('more')}</button>`;
}
function dress() { const r = document.documentElement.style; const [bg, pen] = paperOf(look); r.setProperty('--paper', bg); r.setProperty('--pen', pen); r.setProperty('--rs', `${look.size}px`); r.setProperty('--rg', String(look.gap)); }

/** 문서 속 위험한 조각을 뗀다(보안 울타리는 앱이 한 번 더 친다) */
function clean(html: string) {
  const d = new DOMParser().parseFromString(html, 'text/html'); d.querySelectorAll('script,iframe,object,embed,form,meta,link,base,style').forEach((x) => x.remove());
  d.querySelectorAll('*').forEach((x) => [...x.attributes].forEach((a) => { if (/^on/i.test(a.name) || a.name === 'style' || a.name === 'id' || (a.name === 'class' && !/^language-\S+$/.test(a.value)) || (/^(href|src|xlink:href)$/i.test(a.name) && /^\s*(javascript|data:text)/i.test(a.value))) x.removeAttribute(a.name); })); return d.body.innerHTML;
}
const paras = () => [...page.querySelectorAll<HTMLElement>(md && !asText ? '.md>*' : '.chunk>p')];
async function draw() {
  page.innerHTML = '';
  if (web) { const f = el(`<iframe id="web" sandbox="allow-same-origin" title="${tx('문서', 'Documents')}"></iframe>`) as HTMLIFrameElement; f.srcdoc = file.text; page.append(f); f.addEventListener('load', () => f.contentDocument?.addEventListener('click', (e) => { const a = (e.target as HTMLElement).closest('a'); if (a) { e.preventDefault(); if (/^https?:/.test(a.href)) call('link', { url: a.href }); } })); return; }
  if (!file.text.trim()) { page.innerHTML = `<div class="blank"><b>${tx('글자가 없어요', 'No text here')}</b>${asText ? tx('사진으로만 된 문서일 수 있어요.', 'The document may be made of images only.') : tx('고치기를 눌러 적어 보세요.', 'Tap Edit to start writing.')}</div>`; return; }
  if (md && !asText) { const { marked } = await import('marked'); const box = el('<div class="md"></div>'); box.innerHTML = clean(await marked.parse(file.text, { gfm: true, breaks: true })); page.append(box); }
  else { const lines = file.text.split(/\r\n|\r|\n/); const code = doc?.kind === 'code'; const f = document.createDocumentFragment();
    for (let i = 0; i < lines.length; i += 150) { const c = document.createElement('div'); c.className = code ? 'chunk code' : 'chunk'; for (const s of lines.slice(i, i + 150)) { if (asText && !s.trim()) continue; const p = document.createElement('p'); p.textContent = s; c.append(p); } f.append(c); } page.append(f); }
  const spot = asText ? pref(spotKey, { p: 0 }).p : doc?.pos ? (JSON.parse(doc.pos) as { p?: number }).p ?? 0 : 0; if (spot > 0) { const t = paras()[spot]; if (t) { t.scrollIntoView(); scrollBy(0, -64); } }
}
function topPara() { const list = paras(); let a = 0; let b = list.length - 1; while (a < b) { const m = (a + b) >> 1; if (list[m].getBoundingClientRect().bottom < 60) a = m + 1; else b = m; } return a; }
let sT = 0; function store() { if (editing || web || !doc || !page.children.length) return; const p = topPara(); const span = document.documentElement.scrollHeight - innerHeight; tryit(() => (asText ? setPref(spotKey, { p }) : call('progress', { id: doc.id, pos: JSON.stringify({ p }), frac: span > 40 ? Math.min(1, scrollY / span) : 1 }))); }
addEventListener('scroll', () => { clearTimeout(sT); sT = window.setTimeout(store, 400); }, { passive: true });

// ── 고치기 ───────────────────────────────────────────────
const draftKey = `draft:${fresh ? 'new' : docId}`; const norm = (s: string) => s.replace(/\r\n?/g, '\n');
const dirty = () => editing && !!ed && ed.value !== norm(file.text);
window.__adDirty = dirty;
function edit() {
  if (file.text.length > 3_000_000) { toast(tx('글이 너무 길어서 여기서는 고칠 수 없어요', 'This text is too long to edit here'), true); return; }
  quietly(); editing = true; bar(); ed = el(`<textarea id="ed" aria-label="${tx('글 고치기', 'Edit text')}" spellcheck="false" placeholder="${tx('여기에 적어 보세요', 'Write here')}"></textarea>`) as HTMLTextAreaElement;
  ed.value = norm(file.text); page.append(ed); let t = 0; ed.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(keep, 700); });
  const d = localStorage.getItem(draftKey); if (d !== null && d !== ed.value) { ed.value = d; toast(tx('저장하지 않은 글을 되살렸어요', 'Restored your unsaved text')); }
  if (fresh) ed.focus(); else if (broken) toast(tx('깨진 글자가 섞인 파일이라 저장하면 새 파일로 만들어요. 원래 파일은 그대로 둬요', 'Some characters are damaged, so saving makes a new file and leaves the original alone'), true);
}
function keep() { if (ed && dirty()) try { localStorage.setItem(draftKey, ed.value); } catch { /* 자리가 모자라면 임시본 없이 */ } }
function leaveEdit() { localStorage.removeItem(draftKey); if (fresh) { home(); return; } editing = false; ed?.remove(); ed = undefined; bar(); void draw(); }
function quit() { if (!dirty()) { leaveEdit(); return; } sheet(tx('저장하지 않은 글이 있어요', 'You have unsaved text'), `<div class="pad"><button class="btn" data-y>${tx('저장하고 닫기', 'Save and close')}</button></div><div class="pad"><button class="btn soft" data-n>${tx('저장하지 않고 닫기', 'Close without saving')}</button></div>`, (b, close) => { $('[data-y]', b).addEventListener('click', () => { close(); void save(true); }); $('[data-n]', b).addEventListener('click', () => { close(); leaveEdit(); }); }); }
/** 원래 파일은 두고 새 파일로 */
async function saveNew(bytes: Uint8Array) {
  const dot = doc!.name.lastIndexOf('.'); const cut = dot > 0 ? dot : doc!.name.length;
  try { const d = await writeFile(bytes, { name: `${doc!.name.slice(0, cut)}${tx(' (고침)', ' (edited)')}${doc!.name.slice(cut)}` }); localStorage.removeItem(draftKey); go(`read.html?id=${d.id}`); } catch (e) { toast((e as Error).message, true); }
}
async function save(out = false, force = false) {
  if (!ed) return; const text = file.crlf ? ed.value.replace(/\n/g, '\r\n') : ed.value; const bytes = encodeText(text, file);
  if (!text) { toast(tx('적은 글이 없어요', 'There\'s nothing to save'), true); return; }
  try {
    if (fresh) { const name = `${(ed.value.trim().split('\n')[0].replace(/[#*\\/:?"<>|]/g, '').trim() || tx('새 메모', 'New note')).slice(0, 30)}.md`; const d = await writeFile(bytes, { name }); localStorage.removeItem(draftKey); go(`read.html?id=${d.id}`); return; }
    if (broken) { await saveNew(bytes); return; }
    if (!force && (await readFile(docId)).mtime !== mtime) { sheet(tx('그사이 다른 곳에서 파일이 바뀌었어요', 'The file was changed somewhere else'), `<p>${tx('덮어쓰면 바뀐 내용 대신 지금 글이 남아요. 바뀐 파일은 보관해 둬요.', 'Overwriting keeps your text instead of those changes. The changed file is kept as an earlier version.')}</p><div class="pad"><button class="btn">${tx('덮어쓰기', 'Overwrite')}</button></div>`, (b, close) => $('.btn', b).addEventListener('click', () => { close(); void save(out, true); })); return; }
    const d = await writeFile(bytes, { id: docId }); const back = await readFile(docId); if (back.bytes.length !== bytes.length) throw Error(tx('저장한 파일이 원래 글과 달라요. 다시 저장해 주세요', 'The saved file doesn\'t match your text. Please save again'));
    mtime = back.mtime; if (doc) doc.mtime = d.mtime; toast(tx('저장했어요', 'Saved')); file = { ...file, text }; localStorage.removeItem(draftKey); if (out) leaveEdit();
  } catch (e) {
    if (fresh) { toast((e as Error).message, true); return; }
    sheet(tx('저장하지 못했어요', 'Couldn\'t save'), `<p>${esc((e as Error).message)}</p><div class="pad"><button class="btn">${tx('새 파일로 저장하기', 'Save as a new file')}</button></div>`, (b, close) => $('.btn', b).addEventListener('click', () => { close(); void saveNew(bytes); }));
  }
}

// ── 찾기 ─────────────────────────────────────────────────
let found: Range[] = []; let fi = 0; const hl = (CSS as unknown as { highlights: Map<string, unknown> }).highlights; const HL = (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
function find(q: string) {
  found = []; fi = 0; const low = q.toLowerCase(); const w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n && found.length < 3000; n = w.nextNode()) { const s = n.nodeValue!.toLowerCase(); for (let i = s.indexOf(low); i >= 0; i = s.indexOf(low, i + low.length)) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + low.length); found.push(r); } }
  const y = found.findIndex((r) => r.getBoundingClientRect().top > 60); fi = Math.max(0, y); hop(0); if (!found.length) toast(tx('찾는 글이 없어요', 'No matches'));
}
function hop(d: number) { $('#fn').textContent = found.length ? `${((fi = (fi + d + found.length) % found.length), fi + 1)}/${found.length}` : tx('없음', 'None'); hl.set('found', new HL(...found)); if (!found.length) return; hl.set('foundnow', new HL(found[fi])); found[fi].startContainer.parentElement?.scrollIntoView({ block: 'center' }); }
const findOff = () => { document.body.classList.remove('finding'); hl.delete('found'); hl.delete('foundnow'); found = []; };
$<HTMLInputElement>('#findbar input').addEventListener('keydown', (e) => { const i = e.target as HTMLInputElement; if (e.key === 'Enter' && i.value.trim()) { i.blur(); find(i.value.trim()); } });

// ── 소리로 듣기 ───────────────────────────────────────────
let talk: { list: { p: number; s: string }[]; box: HTMLElement; sent: number; at: number; on: boolean } | undefined; const RATES = [1, 1.25, 1.5, 0.8]; let rate = pref('rate', { r: 1 }).r;
function listen() {
  quietly(); const from = topPara(); const list: { p: number; s: string }[] = []; paras().forEach((p, i) => { if (i < from) return; const s = (p.textContent ?? '').trim(); if (s) for (const m of s.match(/[\s\S]{1,300}(?:[.!?。다요]\s|$)|[\s\S]{1,300}/g) ?? []) list.push({ p: i, s: m }); });
  if (!list.length) { toast(tx('읽어 줄 글이 없어요', 'There\'s no text to read aloud')); return; }
  const box = el(`<div class="talk"><button data-t="play" aria-label="${tx('멈추기', 'Pause')}">${icon('stop')}</button><button data-t="rate">${rate}${tx('배', '×')}</button><button data-t="x" aria-label="${tx('듣기 끝내기', 'Stop reading aloud')}">${icon('close')}</button></div>`); document.body.append(box); talk = { list, box, sent: 0, at: 0, on: true }; send(0);
  box.addEventListener('click', (e) => { const a = (e.target as HTMLElement).closest<HTMLElement>('[data-t]')?.dataset.t; if (!talk || !a) return; if (a === 'x') quietly(); if (a === 'play') { if (talk.on) { talk.on = false; call('quiet'); } else { talk.on = true; send(talk.at); } $('[data-t=play]', box).innerHTML = talk.on ? icon('stop') : icon('sound'); $('[data-t=play]', box).setAttribute('aria-label', talk.on ? tx('멈추기', 'Pause') : tx('이어 듣기', 'Resume')); }
    if (a === 'rate') { rate = RATES[(RATES.indexOf(rate) + 1) % RATES.length]; setPref('rate', { r: rate }); $('[data-t=rate]', box).textContent = `${rate}${tx('배', '×')}`; if (talk.on) send(talk.at); } });
}
function send(from: number) { if (!talk) return; const part = talk.list.slice(from, from + 40); talk.sent = from + part.length; talk.at = from; if (part.length) tryit(() => call('speak', { list: part.map((x) => x.s), from, rate })); else quietly(); }
function quietly() { if (!talk) return; talk.box.remove(); talk = undefined; page.querySelector('.say')?.classList.remove('say'); tryit(() => call('quiet')); }
on('speak', (v) => { if (!talk?.on) return; if (v.err) { toast(String(v.err), true); quietly(); return; }
  if (typeof v.at === 'number') { talk.at = v.at; const p = paras()[talk.list[v.at]?.p]; page.querySelector('.say')?.classList.remove('say'); if (p) { p.classList.add('say'); const r = p.getBoundingClientRect(); if (r.top < 70 || r.bottom > innerHeight - 100) p.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }
  if (v.done === talk.sent - 1) send(talk.sent); });

function more() {
  sheet(tx('읽기', 'Reading'), `${item('fold', 'down', tx('메뉴 접기', 'Hide menu'), tx('글만 남기고 봐요', 'Show only the text'))}${web ? '' : `<label class="set">${tx('글자 크기', 'Text size')}</label>${seg('size', look.size, [[16, tx('작게', 'Small')], [18, tx('보통', 'Medium')], [22, tx('크게', 'Large')], [28, tx('아주 크게', 'Extra large')]])}<label class="set">${tx('줄 사이', 'Line spacing')}</label>${seg('gap', look.gap, [[1.5, tx('좁게', 'Tight')], [1.75, tx('보통', 'Medium')], [2.1, tx('넓게', 'Wide')]])}<label class="set">${tx('바탕', 'Background')}</label>${seg('paper', look.paper, [['auto', tx('폰대로', 'System')], ['white', tx('흰색', 'White')], ['sepia', tx('종이', 'Sepia')], ['night', tx('밤', 'Night')]])}${item('listen', 'sound', tx('소리로 듣기', 'Read aloud'), tx('지금 보는 곳부터 읽어 줘요', 'Starts from where you are'))}`}${web ? item('text', 'big', tx('글자만 크게 보기', 'Large text view')) : ''}${doc ? item('share', 'share', tx('보내기', 'Share')) + item('fav', 'star', doc.fav ? tx('즐겨찾기에서 빼기', 'Remove from favorites') : tx('즐겨찾기에 넣기', 'Add to favorites')) : ''}`, (b, close) => {
    wireSegs(b, (k, v) => { const p = topPara(); (look as unknown as Record<string, unknown>)[k] = v; setPref('read', look); dress(); paras()[p]?.scrollIntoView(); scrollBy(0, -64); });
    b.addEventListener('click', (e) => { const a = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!a) return; close(); tryit(() => { if (a === 'fold') fold(true); if (a === 'listen') listen(); if (a === 'share') call('share', { id: docId }); if (a === 'text') go(`read.html?id=${docId}&as=text`); if (a === 'fav' && doc) { doc.fav = !doc.fav; call('fav', { id: docId, on: doc.fav }); toast(doc.fav ? tx('즐겨찾기에 넣었어요', 'Added to favorites') : tx('즐겨찾기에서 뺐어요', 'Removed from favorites')); } }); });
  });
}
document.addEventListener('click', (e) => {
  const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('#page a'); if (link) { e.preventDefault(); if (/^https?:|^mailto:/.test(link.href)) tryit(() => call('link', { url: link.href })); return; }
  const a = (e.target as HTMLElement).closest<HTMLElement>('.bar [data-act]')?.dataset.act; if (!a) return;
  if (a === 'home') { store(); quietly(); home(); } else if (a === 'edit') { store(); if (rich) go(`${doc!.ext === 'pdf' ? 'pages' : 'edit'}.html?id=${docId}`); else edit(); } else if (a === 'save') void save(); else if (a === 'quit') quit(); else if (a === 'more') more();
  else if (a === 'find') { document.body.classList.add('finding'); $('#findbar input').focus(); } else if (a === 'findx') findOff(); else if (a === 'fnext') hop(1); else if (a === 'fprev') hop(-1);
});
window.__adBack = () => { if (closeSheet()) return true; if (document.body.classList.contains('finding')) { findOff(); return true; } if (editing) { quit(); return true; } store(); quietly(); home(); return true; };
on('hide', () => { keep(); store(); }); on('config', dress);

async function open() {
  dress(); bar(); if (fresh) { page.innerHTML = ''; edit(); return; } if (!doc) return;
  if (asText) { const r = await fetch(`/t/${docId}`); const t = await r.text(); if (!r.ok) throw Error(t || tx('글자를 꺼내지 못했어요', 'Couldn\'t extract the text')); file.text = t; }
  else { const f = await readFile(docId); mtime = f.mtime; if (doc.kind === 'etc' && f.bytes.subarray(0, 4000).some((b) => b < 9)) throw Error(tx('이 앱이 아직 모르는 형식이에요', 'This format isn\'t supported yet')); file = decodeText(f.bytes); broken = !sameAgain(f.bytes, file); }
  await draw(); if (own && localStorage.getItem(draftKey) !== null && !web) edit();
}
open().catch((e: Error) => { page.innerHTML = `<div class="blank"><b>${esc(e.message)}</b>${doc?.kind === 'etc' ? `<button class="btn" id="other">${tx('다른 앱으로 열기', 'Open with another app')}</button>` : ''}<button class="btn soft" id="bye">${params.has('zip') ? tx('묶음으로', 'Back to archive') : tx('목록으로', 'Back to list')}</button></div>`; $('#other')?.addEventListener('click', () => tryit(() => call('other', { id: docId }))); $('#bye').addEventListener('click', home); });
