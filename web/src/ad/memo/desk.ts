/** 메모 창 — 목록·카드·쓰기·저장. 쪽 화면과 표 화면이 함께 쓴다. */
import './desk.css';
import { call, go, pref, readFile, setPref, writeFile, type Doc } from '../native';
import { $, esc, icon, sheet, toast, when } from '../ui';
import { change, openNotes, threads, type Change, type Memo, type Notes, type Sheet, type Spot } from './index';

export const canMemo = (d?: Doc) => !!d && ['hwp', 'hwpx', 'docx', 'docm', 'pptx', 'pptm', 'xlsx', 'xlsm', 'pdf'].includes(d.ext);
/** 여는 김에 조용히 읽어 둘 크기 — 큰 문서는 메모를 누를 때 읽는다 */
export const light = (d: Doc) => d.size < (d.ext === 'pdf' ? 4e6 : 8e6);
interface Host {
  sheet: Sheet; /** 그 메모가 있는 자리로 */ show(m: Memo): void; /** 새 메모 자리를 고르러 */ pick(): void;
  /** 저장 안 한 편집이 있으면 먼저 저장한다. 파일이 새로 적혔으면 true */ before?(): Promise<boolean>;
  /** 메모가 달라짐. saved = 방금 파일에 적음 */ changed(list: Memo[], saved: boolean): void;
}
const at = (t: number) => { if (!t) return ''; const d = new Date(t); return `${when(t)} ${d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}`; };
const where = (m: Memo) => m.cell ? `${m.tab} ${m.cell}` : m.p === undefined ? '' : `${m.p + 1}쪽`;
const who = pref('memo', { name: '' });

export function memoDesk(doc: Doc, host: Host) {
  let notes: Notes | undefined; let coming: Promise<Notes> | undefined; let mtime = 0; let busy = false;
  const open = (b: Uint8Array) => openNotes(doc.kind, b, host.sheet);
  /** 큰 문서는 몇 초 걸리니 기다리는 동안 알린다 */
  function load(quiet = false): Promise<Notes> {
    const t = notes || quiet ? 0 : window.setTimeout(() => toast('메모를 읽고 있어요'), 350);
    coming ??= (async () => { const f = await readFile(doc.id); mtime = f.mtime; const n = await open(f.bytes); if (n.list.length) await n.locate?.(); notes = n; host.changed(n.list, false); return n; })();
    coming.catch(() => { coming = undefined; }); return coming.finally(() => clearTimeout(t));
  }
  /** 문서를 따로 저장한 뒤 — 다시 읽게 한다 */
  const reset = () => { notes?.free?.(); notes = coming = undefined; };
  // 한글 부품은 오류를 글자(JSON)로 던진다 — 겹치는 자리는 한글 문서가 허락하지 않으므로 답글로 안내한다
  const fail = (e: unknown) => { console.error(e); const raw = typeof e === 'string' ? e : (e as Error | null)?.message ?? ''; toast(/memo_overlap/.test(raw + String((e as { code?: string } | null)?.code)) ? '이미 메모가 있는 글자예요. 그 메모를 눌러 답글을 달거나, 다른 글자에 달아 주세요' : raw && !raw.startsWith('{') ? raw : '메모를 저장하지 못했어요', true); };
  const copyName = () => doc.name.replace(/(\.[^.]+)$/, '_메모$1');
  async function copy(bytes: Uint8Array) { const d = await writeFile(bytes, { name: copyName() }); call('opened', { id: d.id }); go(`${d.page}?id=${d.id}&memo=copy`); }

  /** 바꾸고 → 다시 열어 확인하고 → 파일에 적는다. 적기 전엔 화면도 안 바꾼다. */
  async function run(c: Change, said: string, done: () => void) {
    if (busy) return; busy = true;
    try {
      if (await host.before?.()) reset();
      const r = await change(await load(), c, open);
      const now = await fetch(`/f/${doc.id}?t=${Date.now()}`); void now.body?.cancel(); if (Number(now.headers.get('X-Mtime')) !== mtime) { r.notes.free?.(); throw Error('그사이 파일이 바뀌었어요. 문서를 다시 열어 주세요'); }
      if (doc.readonly) { await copy(r.bytes); return; }
      let d: Doc; try { d = await writeFile(r.bytes, { id: doc.id, mtime }); } catch (e) { r.notes.free?.(); sheet('원래 파일에 저장하지 못했어요', `<p>${esc((e as Error).message)}</p><div class="pad"><button class="btn">사본에 메모 저장하기</button></div>`, (b, close) => $('.btn', b).addEventListener('click', () => { close(); copy(r.bytes).catch(fail); })); return; }
      if (r.notes.list.length) await r.notes.locate?.(); notes?.free?.(); notes = r.notes; coming = Promise.resolve(r.notes); mtime = doc.mtime = d.mtime; done(); toast(said); host.changed(notes.list, true);
    } catch (e) { fail(e); } finally { busy = false; }
  }
  const wait = (b: HTMLButtonElement) => { const t = b.textContent; b.disabled = true; b.textContent = '저장하는 중'; return () => { b.disabled = false; b.textContent = t; }; };

  const one = (m: Memo, top: boolean) => `<article class="mm-one" data-id="${esc(m.id)}"><header><b>${esc(m.who || '이름 없음')}</b><i>${esc(at(m.at))}</i></header><p>${esc(m.text) || '(빈 메모)'}</p>${m.fixed ? `<small>${esc(m.fixed)}</small>` : `<footer><button data-do="edit">고치기</button><button data-do="remove">${top ? '지우기' : '답글 지우기'}</button></footer>`}</article>`;
  const name = () => `<label class="set">이름 <span>메모를 보는 사람에게 보여요</span></label><input class="field mm-name" maxlength="40" autocomplete="off" value="${esc(who.name)}" placeholder="내 이름" aria-label="이름">`;
  const named = (box: ParentNode) => { const i = box.querySelector<HTMLInputElement>('.mm-name'); if (i) { who.name = i.value.trim(); setPref('memo', who); } return who.name || '이름 없음'; };
  const grow = (t: HTMLTextAreaElement) => { const f = () => { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight + 3, innerHeight * 0.34)}px`; }; t.addEventListener('input', f); f(); };

  /** 메모 하나와 답글 */
  function card(id: string) {
    const t = threads(notes?.list ?? []).find((x) => x.top.id === id || x.replies.some((r) => r.id === id)); if (!t) { toast('이 메모는 지워졌어요'); return; } const m = t.top; const can = !m.alone && !m.fixed;
    sheet(['메모', where(m)].filter(Boolean).join(' · '), `${m.on ? `<p class="mm-on">${esc(m.on)}</p>` : ''}${one(m, true)}${t.replies.map((r) => one(r, false)).join('')}${can ? `<textarea class="field mm-text" rows="1" placeholder="답글 쓰기" aria-label="답글"></textarea><div class="mm-more" hidden>${who.name ? '' : name()}<div class="pad"><button class="btn" data-do="reply">답글 달기</button></div></div>` : ''}`, (box, close) => {
      const text = box.querySelector<HTMLTextAreaElement>('.mm-text'); if (text) { grow(text); text.addEventListener('focus', () => { $('.mm-more', box).hidden = false; }); }
      box.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-do]'); if (!b) return; const act = b.dataset.do; const own = b.closest<HTMLElement>('[data-id]')?.dataset.id ?? m.id;
        if (act === 'reply') { const v = text!.value.trim(); if (!v) { text!.focus(); return; } const back = wait(b); void run({ op: 'reply', id: m.id, who: named(box), text: v }, '답글을 달았어요', close).finally(back); }
        if (act === 'edit') { const was = notes!.list.find((k) => k.id === own)!; write('메모 고치기', '', was.text, '저장', (v, _w, shut) => run({ op: 'edit', id: own, text: v }, '메모를 고쳤어요', shut)); }
        if (act === 'remove') { if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = own === m.id && t.replies.length ? `답글 ${t.replies.length}개까지 지우기` : '한 번 더 누르면 지워요'; return; } const back = wait(b); void run({ op: 'remove', id: own }, '지웠어요', close).finally(back); }
      });
    });
  }
  function write(title: string, head: string, first: string, ok: string, save: (text: string, wide: boolean, close: () => void) => Promise<void>, asks = false) {
    sheet(title, `${head}<textarea class="field mm-text" rows="3" placeholder="메모 내용" aria-label="메모 내용">${esc(first)}</textarea>${asks ? name() : ''}<div class="pad"><button class="btn">${ok}</button></div>`, (box, close) => {
      const t = $<HTMLTextAreaElement>('.mm-text', box); grow(t); setTimeout(() => { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }, 60); let wide = false;
      box.querySelectorAll<HTMLElement>('[data-wide]').forEach((b) => b.addEventListener('click', () => { wide = b.dataset.wide === '1'; box.querySelectorAll('[data-wide]').forEach((x) => x.setAttribute('aria-checked', String(x === b))); }));
      const b = $<HTMLButtonElement>('.btn', box); b.addEventListener('click', () => { const v = t.value.trim(); if (!v) { t.focus(); toast('메모 내용을 써 주세요'); return; } if (asks) named(box); const back = wait(b); void save(v, wide, close).finally(back); });
    });
  }
  /** 고른 자리에 새 메모 */
  function add(spot: Spot) {
    const pick = spot.wide ? `<div class="mm-pick" role="radiogroup" aria-label="메모를 달 글"><button role="radio" aria-checked="true" data-wide="0"><b>이 낱말</b>${esc(spot.label)}</button><button role="radio" aria-checked="false" data-wide="1"><b>문단 전체</b>${esc(spot.wide.label)}</button></div>` : spot.label ? `<p class="mm-on">${esc(spot.label)}</p>` : '';
    write('새 메모', pick + (doc.readonly ? '<p class="mm-tip">받은 문서라 원본은 그대로 두고, 메모를 단 사본을 ‘문서’ 폴더에 만들어요.</p>' : ''), '', '메모 달기', (v, wide, close) => run({ op: 'add', spot: wide ? spot.wide! : spot, who: who.name || '이름 없음', text: v }, '메모를 달았어요', close), true);
  }
  async function list() {
    if (!canMemo(doc)) { toast('이 형식에는 메모 기능이 없어요', true); return; }
    let n: Notes; try { n = await load(); } catch (e) { fail(e); return; } const all = threads(n.list);
    sheet(all.length ? `메모 ${all.length}개` : '메모', `<div class="pad"><button class="btn" data-new>${icon('plus')}새 메모 달기</button></div>${all.length ? '' : `<p>아직 메모가 없어요.${doc.kind === 'sheet' ? '' : ' 글자를 길게 눌러도 달 수 있어요.'}</p>`}${all.map(({ top: m, replies }) => `<button class="mm-row" data-id="${esc(m.id)}"><span><b>${esc(m.who || '이름 없음')}</b><i>${esc([where(m), m.at ? when(m.at) : ''].filter(Boolean).join(' · '))}</i></span>${m.on ? `<em>${esc(m.on)}</em>` : ''}<span class="mm-body">${esc(m.text) || '(빈 메모)'}</span>${replies.length ? `<i>답글 ${replies.length}개</i>` : ''}</button>`).join('')}`, (box, close) => box.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-new],[data-id]'); if (!b) return; if (b.dataset.id === undefined) { close(); host.pick(); return; } const m = n.list.find((k) => k.id === b.dataset.id)!; host.show(m); card(m.id);
    }));
  }
  return { load, reset, list, card, add, fail, count: () => threads(notes?.list ?? []).length, get notes() { return notes; } };
}
/** 사본을 만들고 넘어온 화면이면 한 번 알린다 */
export const saidCopy = () => { if (new URLSearchParams(location.search).get('memo') === 'copy') { history.replaceState(null, '', location.href.replace(/&memo=copy/, '')); toast('‘문서’ 폴더에 사본을 만들어 메모를 달았어요'); } };
