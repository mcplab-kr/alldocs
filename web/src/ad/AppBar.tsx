import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { OpenDocument } from '../types/document';
import { call, go, home as list, params, type Doc } from './native';
import { cell } from './cell';
import { canMemo, light, memoDesk, saidCopy } from './memo/desk';
import { cellSpot } from './memo/cells';
import type { Memo } from './memo/index';
import { jumpTo } from '../platform/documentJump';
import { isReading, setReading, watchReading } from './reading';
import { idOf, leaving } from './files';
import { closeSheet, esc, fold, icon, item, sheet, toast, tryit } from './ui';

/** 읽던 문서에서 연필로 들어왔으면 읽던 자리로, 아니면 목록으로 */
const home = () => { const id = idOf(last?.nativeHandle) || Number(params.get('id')); if (params.get('from') === 'read' && id) go(`pages.html?id=${id}`); else list(); };
let last: OpenDocument | null = null;

const Icon = ({ n }: { n: string }) => <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: icon(n) }} />;
interface Props {
  doc: OpenDocument | null; busy: boolean; locked: boolean; canLock: boolean;
  save(as?: boolean): Promise<void>; find(): void; print(): void; lock(): void; compare?: () => void;
  /** 열려 있는 큰 창(인쇄·찾기 등)을 하나 닫는다. 닫을 게 없으면 false */
  dismiss(): boolean;
  /** 가장 새 저장 함수를 밖에 알려 준다 */
  loose(save: (o?: { forceSaveAs?: boolean }) => Promise<void>): void;
  /** 저장 안 한 편집을 기기 임시 보관에서 지운다 */
  drop(): Promise<void>;
}

/** 원래 모양을 지킬 수 없을 때 — 그대로 저장할지 묻는다 */
export function askLoose(why: string, go: () => Promise<void>) {
  sheet('저장하면 모양이 조금 달라져요', `<p>${esc(why.replace(/^원본 고정( 중에는)?[ ·]*/, ''))}</p><p>저장하기 전 모습은 앱이 보관해 두니 언제든 되돌릴 수 있어요.</p><div class="pad"><button class="btn" data-y>그대로 저장하기</button><button class="btn soft" data-n style="margin-top:8px">더 고치기</button></div>`, (box, close) => box.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button'); if (!b) return; close(); if (b.hasAttribute('data-y')) void go();
  }));
}

/** 편집 화면 위쪽 막대. 나가기·저장·더 보기만 남긴 앱 전용 막대다. */
export function AppBar(p: Props) {
  const now = useRef(p); now.current = p; last = p.doc; const reading = useSyncExternalStore(watchReading, isReading); const ready = !!p.doc;
  p.loose((o) => now.current.save(o?.forceSaveAs));
  useEffect(() => { if (ready && params.has('print')) now.current.print(); }, [ready]);
  const leave = () => {
    const { doc, drop, save } = now.current;
    if (!doc?.dirty) { void drop().finally(home); return; }
    sheet('저장하지 않은 내용이 있어요', `<p>${esc(doc.name)}</p><div class="pad"><button class="btn" data-act="yes">저장하고 나가기</button><button class="btn soft" data-act="no" style="margin-top:8px">저장하지 않고 나가기</button></div>`, (box, close) => box.addEventListener('click', async (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!act) return; close();
      if (act === 'yes') { leaving.on = true; await save(); setTimeout(() => { if (!now.current.doc?.dirty) void now.current.drop().finally(home); else leaving.on = false; }, 60); } else void drop().finally(home);
    }));
  };
  useEffect(() => {
    window.__adDirty = () => !!now.current.doc?.dirty;
    window.__adBack = () => { if (!closeSheet() && !now.current.dismiss()) leave(); return true; };
  }, []);
  // ── 메모(엑셀) ──
  const desk = useRef<{ id: number; d: ReturnType<typeof memoDesk> } | undefined>(undefined); const [chip, setChip] = useState<Memo>();
  const here = () => setChip(desk.current?.d.notes?.list.find((m) => !m.parent && m.tab === cell.tab && m.cell === cell.ref));
  const toCell = (tab: string, ref: string) => { const p = now.current.doc?.payload; if (p?.kind === 'spreadsheet') jumpTo({ sheet: p.data.sheets.findIndex((s) => s.name === tab) + 1 || undefined, cell: ref }); };
  const memos = () => {
    const id = idOf(now.current.doc?.nativeHandle); if (!id) return undefined; if (desk.current?.id === id) return desk.current.d;
    const doc = tryit(() => call<Doc>('doc', { id })); if (!canMemo(doc) || doc!.kind !== 'sheet') return undefined;
    const d = memoDesk(doc!, { sheet: { count: 0, sizes: [], runs: async () => [] }, show: (m) => toCell(m.tab!, m.cell!), pick: () => d.add(cellSpot(cell.tab, cell.ref)),
      before: async () => { if (!now.current.doc?.dirty) return false; await now.current.save(); await new Promise((r) => setTimeout(r, 60)); if (now.current.doc?.dirty) throw Error('고친 내용을 먼저 저장해 주세요. 그다음 메모를 달 수 있어요'); return true; },
      // 편집기가 들고 있는 옛 파일로 다시 저장하면 메모가 사라지므로, 적은 뒤엔 문서를 새로 연다
      changed: (_l, saved) => { if (!saved) { here(); return; } sessionStorage.setItem('ad:cell', JSON.stringify([cell.tab, cell.ref])); leaving.on = true; setTimeout(() => void now.current.drop().finally(() => location.reload()), 500); } });
    desk.current = { id, d }; return d;
  };
  useEffect(() => {
    if (!ready) return; saidCopy(); addEventListener('ad:cell', here); const d = memos(); const doc = d && tryit(() => call<Doc>('doc', { id: desk.current!.id })); const t = d && doc && light(doc) ? window.setTimeout(() => void d.load(true).catch((e) => console.error(e)), 900) : 0;
    const back = sessionStorage.getItem('ad:cell'); let n = 0; let tick = 0; if (back) { sessionStorage.removeItem('ad:cell'); const [tab, ref] = JSON.parse(back) as [string, string]; tick = window.setInterval(() => { if ((cell.tab === tab && cell.ref === ref) || ++n > 40) clearInterval(tick); else if (n > 20 || document.querySelector('[data-testid="xlsx-layout-view"] [role="region"] canvas')) toCell(tab, ref); }, 250); }
    return () => { removeEventListener('ad:cell', here); clearTimeout(t); clearInterval(tick); };
  }, [ready]);
  const undoTo = (id: number) => {
    const list = tryit(() => call<{ at: number; size: number }[]>('backups', { id })); if (!list) return;
    if (!list.length) { toast('아직 보관된 옛 판이 없어요. 저장할 때마다 바로 전 판을 보관해요.'); return; }
    sheet('어느 때로 되돌릴까요?', list.map((b, i) => item(String(i), 'turn', new Date(b.at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }), '이때 저장하기 바로 전 모습')).join(''), (box, close) => box.addEventListener('click', (e) => {
      const i = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!i) return; close();
      if (tryit(() => call('restore', { id, at: list[Number(i)].at }))) void now.current.drop().finally(() => location.reload());
    }));
  };
  const more = () => {
    const { doc, locked, canLock, compare } = p; if (!doc) return; const id = idOf(doc.nativeHandle);
    sheet(doc.name, [
      item('fold', 'down', '메뉴 접기', '문서만 남기고 봐요'),
      id && item('text', 'big', '글자만 크게 보기', '소리 내어 읽기도 여기서 해요'), id && item('share', 'share', '보내기', doc.dirty ? '먼저 저장하고 보내요' : '카톡·메일 등으로 파일 보내기'),
      id && canMemo(tryit(() => call<Doc>('doc', { id }))) && item('memo', 'memo', '메모', `고른 칸 ${cell.ref}에 달거나, 달린 메모를 봐요`), item('print', 'doc', '인쇄 · PDF로 저장'), item('as', 'plus', '새 이름으로 저장'),
      canLock && item('lock', 'crop', locked ? '모양까지 자유롭게 고치기' : '원래 모양 지키며 고치기', locked ? '지금은 원래 문서 모양을 지키며 글자를 고쳐요' : '지금은 모양이 바뀔 수 있어요'),
      doc.dirty && compare && item('compare', 'two', '고치기 전과 나란히 보기'), id && item('old', 'turn', '예전 판으로 되돌리기'),
    ].filter(Boolean).join(''), (box, close) => box.addEventListener('click', async (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (!act) return; close(); const me = now.current;
      if (act === 'fold') fold(true); if (act === 'print') me.print(); if (act === 'as') void me.save(true); if (act === 'lock') me.lock(); if (act === 'compare') me.compare?.(); if (act === 'old') undoTo(id);
      if (act === 'share' || act === 'text' || act === 'memo') {
        if (me.doc?.dirty) { await me.save(); await new Promise((r) => setTimeout(r, 60)); if (now.current.doc?.dirty) return; }
        if (act === 'memo') { const d = memos(); if (!d) toast('이 형식에는 메모 기능이 없어요', true); else { d.reset(); void d.list(); } return; }
        const cur = idOf(now.current.doc?.nativeHandle); if (act === 'share') tryit(() => call('share', { id: cur })); else go(`read.html?id=${cur}&as=text`);
      }
    }));
  };
  return (<>
    {chip && <button type="button" className="ad-chip" onClick={() => memos()?.card(chip.id)}><Icon n="memo" /><span><b>{chip.who || '메모'}</b> {chip.text}</span></button>}
    <div className="bar ad-bar">
      <button type="button" className="ib" aria-label="목록으로" onClick={leave}><Icon n="back" /></button>
      <h1>{p.doc ? p.doc.name : '문서 여는 중'}</h1>
      {p.doc && <>
        <button type="button" className="ib" aria-label="찾기" onClick={p.find}><Icon n="find" /></button>
        <button type="button" className="ib" aria-label="더 보기" onClick={more}><Icon n="more" /></button>
        {reading ? <button type="button" className="ib" aria-label="고치기" onClick={() => { setReading(false); toast('칸을 두 번 누르면 고칠 수 있어요'); }}><Icon n="edit" /></button> : <button type="button" className="btn sm ad-save" disabled={p.busy || (!p.doc.dirty && !!p.doc.nativeHandle)} onClick={() => void p.save()}>{p.busy ? '저장 중' : '저장'}</button>}
      </>}
    </div>
  </>);
}
