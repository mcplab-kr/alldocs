import { t as tx } from '../i18n';
import './home.css';
import { ask, call, go, on, openDoc, params, pref, setPref, type Doc, type Kind } from './native';
import { swipeTabs } from './swipe';
import { $, badge, closeSheet, cover, esc, icon, item, seg, sheet, size, start, toast, tryit, when, wireSegs } from './ui';

let info = start();
type Tab = 'docs' | 'shelf' | 'more';
type Sort = 'mtime' | 'name' | 'size';
const kept = JSON.parse(sessionStorage.getItem('home') || '{}') as { tab?: Tab; kind?: string; q?: string; y?: number; n?: number };
const st = { tab: kept.tab ?? ('docs' as Tab), kind: kept.kind ?? '', q: kept.q ?? '', ...pref('home', { sort: 'mtime' as Sort }) };
const app = $('#app'); const PAGE = 80;
const known = new Map<number, Doc>();
let shown = 0; let ended = false; let turn = 0;

const CHIPS: [string, string, Kind[]][] = [['', tx('전체', 'All'), []], ['fav', tx('즐겨찾기', 'Favorites'), []], ['hwp', tx('한글', 'HWP'), ['hwp']], ['word', tx('워드', 'Word'), ['word']], ['sheet', tx('엑셀', 'Excel'), ['sheet']], ['slide', 'PPT', ['slide']], ['pdf', 'PDF', ['pdf']], ['text', tx('글·MD', 'Text'), ['text', 'code']], ['cad', tx('도면', 'CAD'), ['cad']], ['zip', tx('압축', 'ZIP'), ['zip']]];

const remember = (d: Doc[]) => { d.forEach((x) => known.set(x.id, x)); return d; };
const sub = (d: Doc) => `${when(d.mtime)} · ${size(d.size)} · ${d.folder}`;
const line = (d: Doc, note = '') => `<div class="line"><button class="row" data-open="${d.id}">${badge(d)}<span class="rt"><b>${esc(d.name)}</b>${note || `<i>${esc(sub(d))}</i>`}</span></button><button class="ib" data-more="${d.id}" aria-label="${esc(d.name)}${tx(' 더보기', ' – more options')}">${icon('more')}</button></div>`;
const tile = (d: Doc) => `<button data-open="${d.id}" data-hold="${d.id}">${cover(d)}<span class="nm">${esc(d.name.replace(/\.[^.]+$/, ''))}</span>${d.frac > 0 ? `<span class="pg" role="img" aria-label="${Math.round(d.frac * 100)}${tx('% 읽음', '% read')}"><i style="width:${Math.max(4, d.frac * 100)}%"></i></span>` : ''}</button>`;

function save() { sessionStorage.setItem('home', JSON.stringify({ tab: st.tab, kind: st.kind, q: st.q, y: scrollY, n: shown })); }

function draw() {
  app.innerHTML = `${st.tab === 'more' ? `<header class="top"><h1>${tx('더보기', 'More')}</h1></header><main id="body"></main>` : `
    <header class="top"><h1>${st.tab === 'docs' ? tx('문서', 'Documents') : tx('책장', 'Bookshelf')}</h1></header>
    <div class="findwrap"><label class="find">${icon('find')}<input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${st.tab === 'docs' ? tx('제목이나 문서 속 글로 찾기', 'Search titles and text inside files') : tx('책·만화 찾기', 'Search books and comics')}" value="${esc(st.q)}" aria-label="${tx('찾기', 'Search')}"><button class="ib" id="qx" aria-label="${tx('지우기', 'Delete')}" ${st.q ? '' : 'hidden'}>${icon('close')}</button></label></div>
    ${st.tab === 'docs' ? '<div class="chips" id="chips"></div>' : ''}<main id="body"></main>`}
    <nav class="tabs">${([['docs', 'doc', tx('문서', 'Documents')], ['shelf', 'shelf', tx('책장', 'Bookshelf')], ['more', 'menu', tx('더보기', 'More')]] as const).map(([k, i, n]) => `<button data-tab="${k}" ${st.tab === k ? 'aria-current="page"' : ''}>${icon(i)}${n}</button>`).join('')}</nav>`;
  if (st.tab === 'more') { more(); return; }
  chips(); fill();
  const q = $<HTMLInputElement>('#q'); let t = 0;
  q.addEventListener('input', () => { st.q = q.value; $('#qx').hidden = !q.value; clearTimeout(t); t = window.setTimeout(() => { scrollTo(0, 0); fill(); }, 160); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') q.blur(); });
  $('#qx').addEventListener('click', (e) => { e.preventDefault(); q.value = st.q = ''; $('#qx').hidden = true; fill(); q.focus(); });
}

/** 지금 보여 줄 칩과 종류별 개수 */
function kinds() { const n = tryit(() => call<Record<string, number>>('counts')) ?? {}; return [n, CHIPS.filter(([k, , ks]) => !ks.length || k === st.kind || ks.some((x) => n[x]))] as const; }
function chips() {
  const box = $('#chips'); if (!box) return;
  const [n, list] = kinds();
  box.innerHTML = list.map(([k, name, ks]) => `<button data-kind="${k}" aria-pressed="${st.kind === k}">${name}${ks.length ? ` ${ks.reduce((a, x) => a + (n[x] ?? 0), 0)}` : ''}</button>`).join('');
}

const fetchPage = (from: number, limit = PAGE) => remember(tryit(() => call<Doc[]>('list', { kind: st.tab === 'shelf' ? 'shelf' : st.kind, q: st.q, sort: st.sort, from, limit })) ?? []);
const SORT: Record<Sort, string> = { mtime: tx('최근 순', 'Newest'), name: tx('이름 순', 'Name'), size: tx('큰 순', 'Largest') };

function fill(keep = 0) {
  const body = $('#body'); const mine = ++turn;
  if (!info.all) {
    body.innerHTML = `<section class="box"><div class="blank"><b>${tx('폰 속 문서를 한곳에 모아 볼게요', 'All your documents in one place')}</b>${tx('파일 접근을 허용하면 문서를 찾아 줘요.', 'Allow file access and the app will find your documents.')}<br>${tx('이 앱은 인터넷을 쓰지 않아요.', 'This app never uses the internet.')}<button class="btn" data-act="all">${tx('파일 접근 허용하기', 'Allow file access')}</button><button class="btn soft" data-act="pick">${tx('파일 하나만 열기', 'Open just one file')}</button></div></section>`; return;
  }
  const list = fetchPage(0, Math.max(PAGE, keep)); shown = list.length; ended = list.length < Math.max(PAGE, keep);
  let html = '';
  if (!st.q && !st.kind) {
    const now = remember(tryit(() => call<Doc[]>('list', { kind: 'recent', limit: 30 })) ?? []).filter((d) => (st.tab === 'shelf') === (d.kind === 'comic' || d.kind === 'book')).slice(0, 10);
    if (now.length) html += `<section class="box"><h2>${tx('이어 보기', 'Continue reading')}</h2><div class="now">${now.map(tile).join('')}</div></section>`;
  }
  const grid = st.tab === 'shelf';
  if (list.length) html += `<section class="box"><h2>${st.q ? tx('제목으로 찾은 것', 'Title matches') : grid ? tx('내 책', 'My books') : tx('모든 문서', 'All documents')}<button data-act="sort">${SORT[st.sort]}</button></h2><div id="list" class="${grid ? 'grid' : ''}">${list.map((d) => (grid ? tile(d) : line(d))).join('')}</div></section>`;
  else if (!st.q) html += `<section class="box"><div class="blank"><b>${grid ? tx('아직 책이 없어요', 'No books yet') : st.kind === 'fav' ? tx('즐겨찾기가 비어 있어요', 'No favorites yet') : tx('여기엔 아직 문서가 없어요', 'No documents here yet')}</b>${grid ? tx('만화책(cbz·cbr·zip)이나 전자책(epub)을 폰 아무 폴더에나 넣으면 여기 나와요. 사진은 나오지 않아요.', 'Put comics (cbz, cbr, zip) or e-books (epub) in any folder on your phone and they show up here. Photos don\'t.') : st.kind === 'fav' ? tx('문서 옆 점 세 개를 눌러 넣을 수 있어요.', 'Tap the three dots next to a document to add it.') : tx('폰에 파일을 받으면 저절로 나와요.', 'Files you download show up here by themselves.')}<button class="btn soft" data-act="pick">${tx('파일 골라 열기', 'Choose a file to open')}</button></div></section>`;
  html += st.q && !grid ? '<div id="inside"></div>' : ''; body.innerHTML = html + '<div class="end"></div>';
  if (st.q.trim().length > 1 && !grid) void inside(mine, list.length);
  if (!st.q && !st.kind && !grid) void unsaved(mine);
  watch.disconnect(); watch.observe($('.end'));
}
/** 저장하지 않고 닫힌 새 문서를 맨 위에 보여 준다 */
async function unsaved(mine: number) {
  const { listWorkspaceDocs } = await import('../platform/storage'); const rows = (await listWorkspaceDocs().catch(() => [])).filter((r) => r.draft && r.id.startsWith('ad-new-'));
  if (mine !== turn || !rows.length) return;
  $('#body').insertAdjacentHTML('afterbegin', `<section class="box"><h2>${tx('저장하지 않은 새 문서', 'Unsaved new documents')}</h2>${rows.map((r) => item(`draft:${r.id}`, 'edit', r.name, `${when(r.updatedAt)}${tx(' 고침', ' · edited')}`)).join('')}</section>`);
}
function askUnsaved(id: string) {
  sheet(tx('저장하지 않은 새 문서예요', 'This new document isn\'t saved'), `<div class="pad"><button class="btn" data-y>${tx('이어서 고치기', 'Continue editing')}</button><button class="btn soft" data-n style="margin-top:8px">${tx('지우기', 'Delete')}</button></div>`, (box, close) => box.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button'); if (!b) return; close();
    if (b.hasAttribute('data-y')) { save(); go(`edit.html?draft=${id}`); return; }
    await (await import('../platform/storage')).deleteWorkspaceDoc(id).catch(() => toast(tx('지우지 못했어요', 'Couldn\'t delete it'), true)); fill(shown);
  }));
}

const watch = new IntersectionObserver((e) => {
  if (!e[0].isIntersecting || ended || !$('#list')) return;
  const more = fetchPage(shown); shown += more.length; ended = more.length < PAGE;
  $('#list').insertAdjacentHTML('beforeend', more.map((d) => (st.tab === 'shelf' ? tile(d) : line(d))).join(''));
  watch.unobserve(e[0].target); if (!ended) watch.observe(e[0].target);
}, { rootMargin: '900px' });

/** 문서 속 글로 찾기 */
async function inside(mine: number, titles: number) {
  const q = st.q.trim(); const box = $('#inside');
  box.innerHTML = `<section class="box"><h2>${tx('문서 속에서 찾은 것', 'Found inside documents')}</h2><div class="bones"><div class="bone"></div><div class="bone"></div></div></section>`;
  try {
    const hits = remember(await ask<Doc[]>('search', { q })); if (mine !== turn) return;
    const paint = (s: string) => { const i = s.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? esc(s) : `${esc(s.slice(0, i))}<mark>${esc(s.slice(i, i + q.length))}</mark>${esc(s.slice(i + q.length))}`; };
    box.innerHTML = hits.length ? `<section class="box"><h2>${tx('문서 속에서 찾은 것', 'Found inside documents')}</h2>${hits.map((d) => line(d, `<i class="hit">${paint(d.hit ?? '')}</i>`)).join('')}</section>` : titles ? '' : `<section class="box"><div class="blank"><b>${tx('찾은 것이 없어요', 'Nothing found')}</b>${left ? `${tx(`아직 ${left}개를 읽는 중이에요. 조금 뒤 다시 찾아 보세요.`, `Still reading ${left} file${left === 1 ? '' : 's'}. Try again in a moment.`)}` : tx('낱말을 줄여서 다시 찾아 보세요.', 'Try again with fewer words.')}</div></section>`;
  } catch (e) { box.innerHTML = ''; toast((e as Error).message, true); }
}

function menu(d: Doc) {
  sheet(d.name, `<p>${esc(sub(d))}</p>${item('fav', 'star', d.fav ? tx('즐겨찾기에서 빼기', 'Remove from favorites') : tx('즐겨찾기에 넣기', 'Add to favorites'))}${item('share', 'share', tx('보내기', 'Share'))}${d.kind === 'comic' || d.kind === 'cad' || d.kind === 'zip' ? '' : item('text', 'big', tx('글자만 크게 보기', 'Large text view'), tx('작은 글씨 문서도 편하게 읽어요', 'Easier reading for small print'))}${d.opened ? item('forget', 'close', tx('이어 보기에서 빼기', 'Remove from Continue reading')) : ''}${d.readonly ? '' : item('back', 'turn', tx('고치기 전으로 되돌리기', 'Undo edits (earlier versions)'))}`, (box, close) => box.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!a) return;
    if (a === 'back') { backups(d); return; }
    close();
    tryit(() => {
      if (a === 'fav') { call('fav', { id: d.id, on: !d.fav }); toast(d.fav ? tx('즐겨찾기에서 뺐어요', 'Removed from favorites') : tx('즐겨찾기에 넣었어요', 'Added to favorites')); fill(shown); }
      if (a === 'forget') { call('forget', { id: d.id }); fill(shown); }
      if (a === 'share') call('share', { id: d.id });
      if (a === 'text') { save(); call('opened', { id: d.id }); go(`read.html?id=${d.id}&as=text`); }
    });
  }));
}
function backups(d: Doc) {
  const list = tryit(() => call<{ at: number; size: number }[]>('backups', { id: d.id })) ?? [];
  sheet(tx('고치기 전으로 되돌리기', 'Undo edits (earlier versions)'), list.length ? list.map((b) => `<button class="row" data-at="${b.at}"><span class="ric">${icon('turn')}</span><span class="rt"><b>${new Date(b.at).toLocaleString(tx('ko-KR', 'en-US'), { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</b><i>${size(b.size)}</i></span></button>`).join('') : `<p>${tx('이 앱에서 고친 적이 없는 문서예요.', 'This document was never edited in this app.')}</p>`, (box, close) => box.addEventListener('click', (e) => {
    const at = (e.target as HTMLElement).closest<HTMLElement>('[data-at]')?.dataset.at; if (!at) return;
    close(); if (tryit(() => call<Doc>('restore', { id: d.id, at: Number(at) }))) { toast(tx('되돌렸어요', 'Restored')); fill(shown); }
  }));
}

function more() {
  $('#body').innerHTML = `<section class="box"><h2>${tx('새로 만들기', 'Create new')}</h2>${item('new:hwpx', 'doc', tx('한글 문서', 'HWP document (hwpx)'))}${item('new:docx', 'doc', tx('워드 문서', 'Word document'))}${item('new:xlsx', 'grid', tx('엑셀 표', 'Excel spreadsheet'))}${item('new:md', 'edit', tx('메모(MD)', 'Note (MD)'))}</section>
    <section class="box"><h2>${tx('파일', 'Files')}</h2>${item('pick', 'plus', tx('파일 골라 열기', 'Choose a file to open'))}${item('scan', 'find', tx('문서 다시 찾기', 'Rescan for documents'), tx('방금 받은 파일이 안 보일 때', 'If a file you just downloaded is missing'))}</section>
    <section class="box"><h2>${tx('화면 색', 'Theme')}</h2>${seg('theme', pref('theme', { v: 'auto' }).v, [['auto', tx('폰대로', 'System')], ['light', tx('밝게', 'Light')], ['dark', tx('어둡게', 'Dark')]])}</section>
    <section class="box"><h2>${tx('도움', 'Help')}</h2>${item('what', 'help', tx('어떤 파일이 나오나요?', 'Which files show up?'), tx('만화책 넣는 법 · 사진은 왜 안 나오나', 'Adding comics · why photos don\'t show'))}${MAIL ? item('mail', 'mail', tx('제작자에게 메일 보내기', 'Email the developer'), tx('궁금한 점, 있었으면 하는 기능', 'Questions and feature ideas')) : ''}</section>
    <section class="box"><h2>${tx('만든 사람', 'About')}</h2>${import.meta.env.VITE_GITHUB ? item('gh', 'link', tx('깃허브', 'GitHub'), tx('소스 코드 · 고장 알리기', 'Source code · report a problem')) : ''}${item('privacy', 'help', tx('개인정보 처리방침', 'Privacy policy'), tx('모으는 정보가 없어요', 'No data is collected'))}${item('parts', 'list', tx('쓰인 공개 부품', 'Open-source licenses'))}</section><p class="blank">${tx('다열어 ', 'Dayeoreo ')}${esc(info.version)}${tx(' · 광고 없음 · 인터넷 안 씀', ' · No ads · No internet')}</p>`;
  wireSegs($('#body'), (_k, v) => { setPref('theme', { v }); tryit(() => call('view', { theme: v })); });
}
function privacy() {
  sheet(tx('개인정보 처리방침', 'Privacy policy'), `<p>${tx('다열어는 아무 정보도 모으거나 보내지 않아요. 인터넷을 쓰는 권한이 아예 없어서, 문서와 찾은 낱말, 메모에 적은 이름은 모두 이 폰 안에만 있어요.', 'Dayeoreo collects and sends nothing. It has no internet permission at all, so your documents, searches and the name you put on comments stay on this phone.')}</p><p>${tx('모든 파일 접근 권한은 폰 속 문서를 찾아 보여 주고 고친 것을 제자리에 저장할 때만 써요. 앱을 지우면 앱이 보관하던 목록과 옛 판도 함께 지워져요.', 'All-files access is used only to find your documents and to save your edits in place. Uninstalling the app also removes its file list and saved earlier versions.')}</p>${PRIVACY ? item('policy', 'link', tx('전체 글 보기', 'Read the full policy')) : ''}`, (box, close) => box.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-act]')) { close(); tryit(() => call('link', { url: PRIVACY })); }
  }));
}
const PRIVACY = import.meta.env.VITE_PRIVACY as string | undefined;
const MAIL = import.meta.env.VITE_MAIL as string | undefined;
function mail() {
  sheet(tx('제작자에게 메일 보내기', 'Email the developer'), `<p>${tx('쓰시던 메일 앱이 열려요. 내용을 적고 보내기를 누르시면 됩니다.', 'Your mail app will open. Write your message and press send.')}</p>${item('ask', 'help', tx('궁금하거나 안 되는 것이 있어요', 'I have a question or a problem'))}${item('want', 'plus', tx('이런 기능이 있었으면 좋겠어요', 'I have a feature idea'))}`, (box, close) => box.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!a) return; close();
    tryit(() => call('mail', { to: MAIL, title: `${tx('[다열어]', '[Dayeoreo]')} ${a === 'ask' ? tx('문의', 'Question') : tx('기능 요청', 'Feature request')}`, text: `\n\n\n\n────────\n${tx(`고장을 찾을 때 쓰는 정보예요. 지우셔도 됩니다.`, `This helps track down problems. Feel free to delete it.`)}\n${tx('다열어', 'Dayeoreo')} ${info.version} · ${info.phone ?? ''}` }));
  }));
}
on('nomail', (v) => toast(`${tx('메일 앱이 없어서 주소를 복사했어요. ', 'No mail app found, so the address was copied. ')}${String(v.to)}`));
function what() {
  const S = (h: string, t: string) => `<label class="set">${h}</label><p>${t}</p>`;
  sheet(tx('어떤 파일이 나오나요?', 'Which files show up?'), S(tx('어디에 넣어야 하나요', 'Where do I put files?'), tx('폰 어느 폴더에 있어도 저절로 찾아요(이름이 점으로 시작하는 숨김 폴더만 빼고요). 따로 옮기지 않으셔도 됩니다. 방금 받은 것이 안 보이면 더보기에서 문서 다시 찾기를 눌러 주세요.', 'Anywhere. Every folder on your phone is searched, except hidden ones whose names start with a dot. If something you just downloaded is missing, tap More, then Rescan for documents.'))
    + S(tx('문서 칸', 'Documents tab'), tx('한글, 워드, 엑셀, PPT, PDF, 글, 도면, 압축 파일이 나와요.', 'HWP, Word, Excel, PowerPoint, PDF, text, CAD drawings and archives.'))
    + S(tx('책장 칸', 'Bookshelf tab'), tx('만화책(cbz, cbr)과 전자책(epub)이 나와요. 만화 그림만 묶은 zip도 만화책으로 봐요.', 'Comics (cbz, cbr) and e-books (epub). A zip that holds only comic pages counts as a comic.'))
    + S(tx('사진은요', 'What about photos?'), tx('사진은 나오지 않아요. 찍은 사진을 묶은 zip은 책장이 아니라 압축 파일로 나와요.', 'Photos don\'t show up. A zip of camera photos appears as an archive, not on the bookshelf.'))
    + S(tx('그래도 안 보이면', 'Still missing?'), tx('다른 앱 안에만 있는 파일일 수 있어요. 그 앱에서 보내기나 다른 앱으로 열기를 누르고 다열어를 고르세요.', 'The file may live only inside another app. In that app, tap Share or Open with and choose Dayeoreo.')), () => {});
}
async function parts() {
  const text = await (await fetch('notices.txt')).text().catch(() => '');
  sheet(tx('쓰인 공개 부품', 'Open-source licenses'), `<pre class="pad" style="white-space:pre-wrap;font:inherit;font-size:.8125rem">${esc(text || tx('목록을 읽지 못했어요', 'Couldn\'t read the list'))}</pre>`, () => {});
}

function openTab(tab: Tab, kind = '') { st.tab = tab; st.q = ''; st.kind = kind; scrollTo(0, 0); draw(); showChip(); }
/** 고른 칩이 줄 가운데 오게 */
function showChip() { const box = $('#chips'); const b = box?.querySelector<HTMLElement>('[aria-pressed="true"]'); if (b) box.scrollLeft = b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2; }

// ── 옆으로 밀기: 문서의 칩(전체 → 즐겨찾기 → 한글 …) → 책장 → 더보기 ──
const TABS: Tab[] = ['docs', 'shelf', 'more'];
function beside(s: -1 | 1): (() => void) | undefined {
  if (st.tab === 'docs') { const ks = shownKinds(); const k = ks[ks.indexOf(st.kind) + s]; if (k !== undefined) return () => { st.kind = k; scrollTo(0, 0); chips(); showChip(); fill(); }; }
  const tab = TABS[TABS.indexOf(st.tab) + s]; if (!tab) return undefined;
  return () => openTab(tab, tab === 'docs' ? kinds()[1].at(-1)![0] : '');
}
const shownKinds = () => [...document.querySelectorAll<HTMLElement>('#chips [data-kind]')].map((b) => b.dataset.kind!);
swipeTabs(app, { body: () => $('#body'), can: (s) => !!beside(s), go: (s) => beside(s)?.() });

let left = 0; let held = false;
app.addEventListener('click', (e) => {
  if (held) { held = false; return; }
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-open],[data-more],[data-tab],[data-kind],[data-act]'); if (!t) return;
  const { open, more: m, tab, kind, act } = t.dataset;
  if (open) { save(); tryit(() => openDoc(known.get(Number(open))!)); }
  else if (m) menu(known.get(Number(m))!);
  else if (tab) { if (st.tab === tab) { scrollTo({ top: 0, behavior: 'smooth' }); return; } openTab(tab as Tab); }
  else if (kind !== undefined) { st.kind = st.kind === kind ? '' : kind; chips(); fill(); }
  else if (act === 'all') tryit(() => call('askAll'));
  else if (act === 'pick') ask<Doc[]>('pick', { many: false }).then((d) => { if (d[0]) { save(); openDoc(d[0]); } }, (x: Error) => toast(x.message, true));
  else if (act === 'mail') mail(); else if (act === 'what') what();
  else if (act === 'scan') { toast(tx('찾는 중이에요', 'Searching')); ask<number>('scan', { deep: true }).then(() => toast(tx('다 찾았어요', 'Done')), (x: Error) => toast(x.message, true)); }
  else if (act === 'sort') sheet(tx('정렬', 'Sort'), seg('sort', st.sort, [['mtime', tx('최근 순', 'Newest')], ['name', tx('이름 순', 'Name')], ['size', tx('큰 순', 'Largest')]]), (box, close) => wireSegs(box, (_, v) => { st.sort = v; setPref('home', { sort: v }); close(); fill(); }));
  else if (act?.startsWith('new:')) { save(); go(act === 'new:md' ? 'read.html?new=1' : `edit.html?new=${act.slice(4)}`); }
  else if (act?.startsWith('draft:')) askUnsaved(act.slice(6));
  else if (act === 'privacy') privacy();
  else if (act === 'gh') tryit(() => call('link', { url: import.meta.env.VITE_GITHUB }));
  else if (act === 'parts') void parts();
});
app.addEventListener('contextmenu', (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-open]'); if (!t) return; e.preventDefault(); held = true; setTimeout(() => { held = false; }, 600); menu(known.get(Number(t.dataset.open))!); });

window.__adBack = () => {
  if (closeSheet()) return true;
  if (st.q || st.kind) { st.q = ''; st.kind = ''; scrollTo(0, 0); draw(); return true; }
  if (st.tab !== 'docs') { st.tab = 'docs'; scrollTo(0, 0); draw(); return true; }
  return false;
};
on('scan', () => { if (st.tab !== 'more' && !document.querySelector('.veil') && scrollY < 40) { chips(); fill(shown); } });
on('index', (v) => { left = Number(v.left ?? 0); });
on('resume', (v) => { const was = info.all; info = { ...info, ...(v as object) }; if (info.all && !was) draw(); if (info.all) void ask('scan').catch(() => {}); });

draw();
if (st.tab !== 'more' && kept.n && kept.n > PAGE && info.all) fill(kept.n);
if (kept.y) scrollTo(0, kept.y);
if (params.get('gone')) toast(tx('문서가 너무 커서 화면을 다시 열었어요', 'The document was too big, so the screen was reloaded'), true);
if (params.get('bad')) toast(tx('보내 준 파일을 받지 못했어요. 파일을 폰에 저장한 뒤 열어 보세요', 'Couldn\'t receive that file. Save it to your phone and open it from there'), true);
if (info.all) requestAnimationFrame(() => setTimeout(() => void ask('scan').catch(() => {}), 60));
