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

const CHIPS: [string, string, Kind[]][] = [['', '전체', []], ['fav', '즐겨찾기', []], ['hwp', '한글', ['hwp']], ['word', '워드', ['word']], ['sheet', '엑셀', ['sheet']], ['slide', 'PPT', ['slide']], ['pdf', 'PDF', ['pdf']], ['text', '글·MD', ['text', 'code']], ['cad', '도면', ['cad']], ['zip', '압축', ['zip']]];

const remember = (d: Doc[]) => { d.forEach((x) => known.set(x.id, x)); return d; };
const sub = (d: Doc) => `${when(d.mtime)} · ${size(d.size)} · ${d.folder}`;
const line = (d: Doc, note = '') => `<div class="line"><button class="row" data-open="${d.id}">${badge(d)}<span class="rt"><b>${esc(d.name)}</b>${note || `<i>${esc(sub(d))}</i>`}</span></button><button class="ib" data-more="${d.id}" aria-label="${esc(d.name)} 더보기">${icon('more')}</button></div>`;
const tile = (d: Doc) => `<button data-open="${d.id}" data-hold="${d.id}">${cover(d)}<span class="nm">${esc(d.name.replace(/\.[^.]+$/, ''))}</span>${d.frac > 0 ? `<span class="pg" role="img" aria-label="${Math.round(d.frac * 100)}% 읽음"><i style="width:${Math.max(4, d.frac * 100)}%"></i></span>` : ''}</button>`;

function save() { sessionStorage.setItem('home', JSON.stringify({ tab: st.tab, kind: st.kind, q: st.q, y: scrollY, n: shown })); }

function draw() {
  app.innerHTML = `${st.tab === 'more' ? '<header class="top"><h1>더보기</h1></header><main id="body"></main>' : `
    <header class="top"><h1>${st.tab === 'docs' ? '문서' : '책장'}</h1></header>
    <div class="findwrap"><label class="find">${icon('find')}<input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${st.tab === 'docs' ? '제목이나 문서 속 글로 찾기' : '책·만화 찾기'}" value="${esc(st.q)}" aria-label="찾기"><button class="ib" id="qx" aria-label="지우기" ${st.q ? '' : 'hidden'}>${icon('close')}</button></label></div>
    ${st.tab === 'docs' ? '<div class="chips" id="chips"></div>' : ''}<main id="body"></main>`}
    <nav class="tabs">${([['docs', 'doc', '문서'], ['shelf', 'shelf', '책장'], ['more', 'menu', '더보기']] as const).map(([k, i, n]) => `<button data-tab="${k}" ${st.tab === k ? 'aria-current="page"' : ''}>${icon(i)}${n}</button>`).join('')}</nav>`;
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
const SORT: Record<Sort, string> = { mtime: '최근 순', name: '이름 순', size: '큰 순' };

function fill(keep = 0) {
  const body = $('#body'); const mine = ++turn;
  if (!info.all) {
    body.innerHTML = `<section class="box"><div class="blank"><b>폰 속 문서를 한곳에 모아 볼게요</b>파일 접근을 허용하면 문서를 찾아 줘요.<br>이 앱은 인터넷을 쓰지 않아요.<button class="btn" data-act="all">파일 접근 허용하기</button><button class="btn soft" data-act="pick">파일 하나만 열기</button></div></section>`; return;
  }
  const list = fetchPage(0, Math.max(PAGE, keep)); shown = list.length; ended = list.length < Math.max(PAGE, keep);
  let html = '';
  if (!st.q && !st.kind) {
    const now = remember(tryit(() => call<Doc[]>('list', { kind: 'recent', limit: 30 })) ?? []).filter((d) => (st.tab === 'shelf') === (d.kind === 'comic' || d.kind === 'book')).slice(0, 10);
    if (now.length) html += `<section class="box"><h2>이어 보기</h2><div class="now">${now.map(tile).join('')}</div></section>`;
  }
  const grid = st.tab === 'shelf';
  if (list.length) html += `<section class="box"><h2>${st.q ? '제목으로 찾은 것' : grid ? '내 책' : '모든 문서'}<button data-act="sort">${SORT[st.sort]}</button></h2><div id="list" class="${grid ? 'grid' : ''}">${list.map((d) => (grid ? tile(d) : line(d))).join('')}</div></section>`;
  else if (!st.q) html += `<section class="box"><div class="blank"><b>${grid ? '아직 책이 없어요' : st.kind === 'fav' ? '즐겨찾기가 비어 있어요' : '여기엔 아직 문서가 없어요'}</b>${grid ? '만화책(cbz·cbr·zip)이나 전자책(epub)을 폰 아무 폴더에나 넣으면 여기 나와요. 사진은 나오지 않아요.' : st.kind === 'fav' ? '문서 옆 점 세 개를 눌러 넣을 수 있어요.' : '폰에 파일을 받으면 저절로 나와요.'}<button class="btn soft" data-act="pick">파일 골라 열기</button></div></section>`;
  html += st.q && !grid ? '<div id="inside"></div>' : ''; body.innerHTML = html + '<div class="end"></div>';
  if (st.q.trim().length > 1 && !grid) void inside(mine, list.length);
  if (!st.q && !st.kind && !grid) void unsaved(mine);
  watch.disconnect(); watch.observe($('.end'));
}
/** 저장하지 않고 닫힌 새 문서를 맨 위에 보여 준다 */
async function unsaved(mine: number) {
  const { listWorkspaceDocs } = await import('../platform/storage'); const rows = (await listWorkspaceDocs().catch(() => [])).filter((r) => r.draft && r.id.startsWith('ad-new-'));
  if (mine !== turn || !rows.length) return;
  $('#body').insertAdjacentHTML('afterbegin', `<section class="box"><h2>저장하지 않은 새 문서</h2>${rows.map((r) => item(`draft:${r.id}`, 'edit', r.name, `${when(r.updatedAt)} 고침`)).join('')}</section>`);
}
function askUnsaved(id: string) {
  sheet('저장하지 않은 새 문서예요', '<div class="pad"><button class="btn" data-y>이어서 고치기</button><button class="btn soft" data-n style="margin-top:8px">지우기</button></div>', (box, close) => box.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button'); if (!b) return; close();
    if (b.hasAttribute('data-y')) { save(); go(`edit.html?draft=${id}`); return; }
    await (await import('../platform/storage')).deleteWorkspaceDoc(id).catch(() => toast('지우지 못했어요', true)); fill(shown);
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
  box.innerHTML = '<section class="box"><h2>문서 속에서 찾은 것</h2><div class="bones"><div class="bone"></div><div class="bone"></div></div></section>';
  try {
    const hits = remember(await ask<Doc[]>('search', { q })); if (mine !== turn) return;
    const paint = (s: string) => { const i = s.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? esc(s) : `${esc(s.slice(0, i))}<mark>${esc(s.slice(i, i + q.length))}</mark>${esc(s.slice(i + q.length))}`; };
    box.innerHTML = hits.length ? `<section class="box"><h2>문서 속에서 찾은 것</h2>${hits.map((d) => line(d, `<i class="hit">${paint(d.hit ?? '')}</i>`)).join('')}</section>` : titles ? '' : `<section class="box"><div class="blank"><b>찾은 것이 없어요</b>${left ? `아직 ${left}개를 읽는 중이에요. 조금 뒤 다시 찾아 보세요.` : '낱말을 줄여서 다시 찾아 보세요.'}</div></section>`;
  } catch (e) { box.innerHTML = ''; toast((e as Error).message, true); }
}

function menu(d: Doc) {
  sheet(d.name, `<p>${esc(sub(d))}</p>${item('fav', 'star', d.fav ? '즐겨찾기에서 빼기' : '즐겨찾기에 넣기')}${item('share', 'share', '보내기')}${d.kind === 'comic' || d.kind === 'cad' || d.kind === 'zip' ? '' : item('text', 'big', '글자만 크게 보기', '작은 글씨 문서도 편하게 읽어요')}${d.opened ? item('forget', 'close', '이어 보기에서 빼기') : ''}${d.readonly ? '' : item('back', 'turn', '고치기 전으로 되돌리기')}`, (box, close) => box.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!a) return;
    if (a === 'back') { backups(d); return; }
    close();
    tryit(() => {
      if (a === 'fav') { call('fav', { id: d.id, on: !d.fav }); toast(d.fav ? '즐겨찾기에서 뺐어요' : '즐겨찾기에 넣었어요'); fill(shown); }
      if (a === 'forget') { call('forget', { id: d.id }); fill(shown); }
      if (a === 'share') call('share', { id: d.id });
      if (a === 'text') { save(); call('opened', { id: d.id }); go(`read.html?id=${d.id}&as=text`); }
    });
  }));
}
function backups(d: Doc) {
  const list = tryit(() => call<{ at: number; size: number }[]>('backups', { id: d.id })) ?? [];
  sheet('고치기 전으로 되돌리기', list.length ? list.map((b) => `<button class="row" data-at="${b.at}"><span class="ric">${icon('turn')}</span><span class="rt"><b>${new Date(b.at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</b><i>${size(b.size)}</i></span></button>`).join('') : '<p>이 앱에서 고친 적이 없는 문서예요.</p>', (box, close) => box.addEventListener('click', (e) => {
    const at = (e.target as HTMLElement).closest<HTMLElement>('[data-at]')?.dataset.at; if (!at) return;
    close(); if (tryit(() => call<Doc>('restore', { id: d.id, at: Number(at) }))) { toast('되돌렸어요'); fill(shown); }
  }));
}

function more() {
  $('#body').innerHTML = `<section class="box"><h2>새로 만들기</h2>${item('new:hwpx', 'doc', '한글 문서')}${item('new:docx', 'doc', '워드 문서')}${item('new:xlsx', 'grid', '엑셀 표')}${item('new:md', 'edit', '메모(MD)')}</section>
    <section class="box"><h2>파일</h2>${item('pick', 'plus', '파일 골라 열기')}${item('scan', 'find', '문서 다시 찾기', '방금 받은 파일이 안 보일 때')}</section>
    <section class="box"><h2>화면 색</h2>${seg('theme', pref('theme', { v: 'auto' }).v, [['auto', '폰대로'], ['light', '밝게'], ['dark', '어둡게']])}</section>
    <section class="box"><h2>도움</h2>${item('what', 'help', '어떤 파일이 나오나요?', '만화책 넣는 법 · 사진은 왜 안 나오나')}${MAIL ? item('mail', 'mail', '제작자에게 메일 보내기', '궁금한 점, 있었으면 하는 기능') : ''}</section>
    <section class="box"><h2>만든 사람</h2>${import.meta.env.VITE_GITHUB ? item('gh', 'link', '깃허브', '소스 · 새 판 · 고장 알리기') : ''}${item('parts', 'list', '쓰인 공개 부품')}</section><p class="blank">다열어 ${esc(info.version)} · 광고 없음 · 인터넷 안 씀</p>`;
  wireSegs($('#body'), (_k, v) => { setPref('theme', { v }); tryit(() => call('view', { theme: v })); });
}
const MAIL = import.meta.env.VITE_MAIL as string | undefined;
function mail() {
  sheet('제작자에게 메일 보내기', `<p>쓰시던 메일 앱이 열려요. 내용을 적고 보내기를 누르시면 됩니다.</p>${item('ask', 'help', '궁금하거나 안 되는 것이 있어요')}${item('want', 'plus', '이런 기능이 있었으면 좋겠어요')}`, (box, close) => box.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!a) return; close();
    tryit(() => call('mail', { to: MAIL, title: `[다열어] ${a === 'ask' ? '문의' : '기능 요청'}`, text: `\n\n\n\n────────\n고장을 찾을 때 쓰는 정보예요. 지우셔도 됩니다.\n다열어 ${info.version} · ${info.phone ?? ''}` }));
  }));
}
on('nomail', (v) => toast(`메일 앱이 없어서 주소를 복사했어요. ${String(v.to)}`));
function what() {
  const S = (h: string, t: string) => `<label class="set">${h}</label><p>${t}</p>`;
  sheet('어떤 파일이 나오나요?', S('어디에 넣어야 하나요', '폰 어느 폴더에 있어도 저절로 찾아요(이름이 점으로 시작하는 숨김 폴더만 빼고요). 따로 옮기지 않으셔도 됩니다. 방금 받은 것이 안 보이면 더보기에서 문서 다시 찾기를 눌러 주세요.')
    + S('문서 칸', '한글, 워드, 엑셀, PPT, PDF, 글, 도면, 압축 파일이 나와요.')
    + S('책장 칸', '만화책(cbz, cbr)과 전자책(epub)이 나와요. 만화 그림만 묶은 zip도 만화책으로 봐요.')
    + S('사진은요', '사진은 나오지 않아요. 찍은 사진을 묶은 zip은 책장이 아니라 압축 파일로 나와요.')
    + S('그래도 안 보이면', '다른 앱 안에만 있는 파일일 수 있어요. 그 앱에서 보내기나 다른 앱으로 열기를 누르고 다열어를 고르세요.'), () => {});
}
async function parts() {
  const text = await (await fetch('notices.txt')).text().catch(() => '');
  sheet('쓰인 공개 부품', `<pre class="pad" style="white-space:pre-wrap;font:inherit;font-size:.8125rem">${esc(text || '목록을 읽지 못했어요')}</pre>`, () => {});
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
  else if (act === 'scan') { toast('찾는 중이에요'); ask<number>('scan', { deep: true }).then(() => toast('다 찾았어요'), (x: Error) => toast(x.message, true)); }
  else if (act === 'sort') sheet('정렬', seg('sort', st.sort, [['mtime', '최근 순'], ['name', '이름 순'], ['size', '큰 순']]), (box, close) => wireSegs(box, (_, v) => { st.sort = v; setPref('home', { sort: v }); close(); fill(); }));
  else if (act?.startsWith('new:')) { save(); go(act === 'new:md' ? 'read.html?new=1' : `edit.html?new=${act.slice(4)}`); }
  else if (act?.startsWith('draft:')) askUnsaved(act.slice(6));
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
if (params.get('gone')) toast('문서가 너무 커서 화면을 다시 열었어요', true);
if (params.get('bad')) toast('보내 준 파일을 받지 못했어요. 파일을 폰에 저장한 뒤 열어 보세요', true);
if (info.all) requestAnimationFrame(() => setTimeout(() => void ask('scan').catch(() => {}), 60));
