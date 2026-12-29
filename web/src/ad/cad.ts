/** 도면(DWG·DXF) 보기. 한 손가락 = 옮기기, 두 손가락 = 확대. 도면 파일은 고치지 않는다. */
import './cad.css';
import { AcApDocManager, AcApOpenViewMode, AcApSettingManager, AcEdOpenMode, AcEdViewMode, LIBREDWG_PARSER_WORKER_FILE, MTEXT_RENDERER_WORKER_FILE, acapActivateLayoutByName, eventBus } from '@mlightcad/cad-simple-viewer';
import { AcDbDatabaseConverterManager, AcDbFileType } from '@mlightcad/data-model';
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter';
import { call, docId, home, pref, readFile, setPref, type Doc } from './native';
import { $, closeSheet, esc, fold, icon, item, sheet, start, toast, tryit } from './ui';

const info = start(); const doc = tryit(() => call<Doc>('doc', { id: docId }));
const set = pref('cad', { night: !!info?.dark });
const I = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const FIT = 'M4 3h5v2.200H5.200V9H3V4a1 1 0 0 1 1-1zm11 0h5a1 1 0 0 1 1 1v5h-2.200V5.200H15zM3 15h2.200v3.800H9V21H4a1 1 0 0 1-1-1zm15.800 0H21v5a1 1 0 0 1-1 1h-5v-2.200h3.800zM8 8h8v8H8z';
const RULE = 'M15.900 2.700a1.200 1.200 0 0 1 1.700 0l3.700 3.700a1.200 1.200 0 0 1 0 1.700L8.100 21.300a1.200 1.200 0 0 1-1.700 0l-3.700-3.700a1.200 1.200 0 0 1 0-1.700l2-2 2.300 2.300 1.300-1.300-2.300-2.300 1.700-1.700 1.500 1.500 1.300-1.300-1.500-1.500 1.700-1.700 2.300 2.300 1.300-1.300-2.300-2.300z';
const LAY = 'M12 2.500 22 8l-10 5.500L2 8zM4.300 11 12 15.300 19.700 11l2.300 1.300-10 5.500-10-5.500zm0 4.300L12 19.600l7.700-4.300 2.300 1.300-10 5.500-10-5.500z';
$('#app').innerHTML = `<div class="bar"><button class="ib" data-act="home" aria-label="목록으로">${icon('back')}</button><h1>${esc(doc?.name.replace(/\.[^.]+$/, '') ?? '')}</h1><button class="ib" data-act="share" aria-label="보내기">${icon('share')}</button></div>
<div id="paper"><div id="cv"></div><svg id="ruler" hidden></svg><div id="dist" role="status" hidden></div><div class="wait" id="wait">도면을 여는 중이에요</div></div>
<div class="tools"><button data-act="fit">${I(FIT)}전체 보기</button><button data-act="rule" aria-pressed="false">${I(RULE)}길이 재기</button><button data-act="layers">${I(LAY)}층 고르기</button><button data-act="sheets" hidden>${icon('doc')}장 고르기</button><button data-act="night" aria-pressed="false">${icon('sun')}검은 바탕</button><button data-act="fold" aria-label="메뉴 접기">${icon('down')}접기</button></div>`;
const paper = $('#paper'); const wait = $('#wait'); const fail = (m: string) => { wait.hidden = false; wait.innerHTML = `<b>${esc(m)}</b>`; };
let man: AcApDocManager | undefined; const db = () => man!.curDocument.database;

function night() {
  paper.classList.toggle('night', set.night); $('[data-act=night]').setAttribute('aria-pressed', String(set.night));
  if (man) man.curView.backgroundColor = set.night ? 0x000000 : 0xffffff;
}
const layouts = () => { const out: { name: string; no: number; id: string }[] = []; for (const l of db().objects.layout.newIterator()) out.push({ name: l.layoutName, no: l.tabOrder, id: l.blockTableRecordId }); return out.sort((a, b) => a.no - b.no); };
const sheetName = (n: string) => (/^model$/i.test(n) ? '전체 도면' : n);

// ── 길이 재기: 두 곳을 누르면 그 사이 길이. 옮기거나 확대해도 점이 도면에 붙어 있는다 ──
const UNIT: Record<number, string> = { 1: '인치', 2: '피트', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km', 10: '야드', 14: 'dm' };
let pts: { x: number; y: number }[] = []; let ruling = false; let drawn = '';
function follow() {
  if (!ruling) return; requestAnimationFrame(follow); if (!man) return;
  const at = pts.map((p) => man!.curView.worldToScreen(p)); const key = at.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  if (key === drawn) return; drawn = key;
  $('#ruler').innerHTML = `${at.length > 1 ? `<path d="M${at[0].x} ${at[0].y}L${at[1].x} ${at[1].y}"/>` : ''}${at.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="6"/>`).join('')}`;
}
function say() {
  let t = pts.length ? '끝나는 곳을 누르세요' : '재기 시작할 곳을 누르세요';
  if (pts.length === 2) { const n = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); const u = UNIT[db().insunits]; t = `${n.toLocaleString('ko', { maximumFractionDigits: n < 10 ? 3 : 1 })}${u ? ` ${u}` : ''}${u === 'mm' && n >= 1000 ? ` (${(n / 1000).toLocaleString('ko', { maximumFractionDigits: 2 })} m)` : ''}${u ? '' : ' (도면에 단위가 안 적혀 있어요)'}`; }
  $('#dist').textContent = t; drawn = '-';
}
function rule(on: boolean) { ruling = on; pts = []; $('[data-act=rule]').setAttribute('aria-pressed', String(on)); $('#ruler').toggleAttribute('hidden', !on); $('#dist').hidden = !on; if (on) { say(); follow(); } }
// 부품의 확대 감도(5)는 마우스 바퀴용 — 두 손가락에는 다섯 제곱으로 커져 도면이 날아간다
const hand = () => (man?.curView as unknown as { activeLayoutView?: { _cameraControls?: { zoomSpeed: number } } } | undefined)?.activeLayoutView?._cameraControls;
paper.addEventListener('pointerdown', (e) => { const c = hand(); if (c && e.pointerType === 'touch') c.zoomSpeed = 1; }, true);
paper.addEventListener('wheel', () => { const c = hand(); if (c) c.zoomSpeed = 5; }, { capture: true, passive: true });
let down: { x: number; y: number; id: number } | undefined; let many = false;
paper.addEventListener('pointerdown', (e) => { if (e.isPrimary) { down = { x: e.clientX, y: e.clientY, id: e.pointerId }; many = false; } else many = true; }, true);
paper.addEventListener('pointerup', (e) => {
  if (!ruling || !man || !down || many || e.pointerId !== down.id || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;
  const r = paper.getBoundingClientRect(); const p = man.curView.screenToWorld({ x: e.clientX - r.left, y: e.clientY - r.top }); if (pts.length > 1) pts = []; pts.push({ x: p.x, y: p.y }); say();
}, true);

function layers() {
  const store = man!.curDocument.layerStore; const list = store.getLayers();
  sheet('층 고르기', `<p>끄면 그 층에 그린 선과 글자가 안 보여요</p><button class="row" data-all><span class="rt"><b>모두 켜기</b></span></button>${list.map((l, i) => `<button class="row lay" role="switch" aria-checked="${l.isOn && !l.isFrozen}" data-i="${i}"><span class="dot" style="background:${esc(l.cssColor)}"></span><span class="rt"><b>${esc(l.name === '0' ? '0 (기본 층)' : l.name)}</b></span><span class="on"></span></button>`).join('')}`, (box) => box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement; const row = t.closest<HTMLElement>('.lay');
    const turn = (r: HTMLElement, on: boolean) => { const l = list[Number(r.dataset.i)]; if (on && l.isFrozen) store.setLayerFrozen(l.name, false); store.setLayerOn(l.name, on); r.setAttribute('aria-checked', String(on)); };
    if (row) turn(row, row.getAttribute('aria-checked') !== 'true'); else if (t.closest('[data-all]')) box.querySelectorAll<HTMLElement>('.lay[aria-checked=false]').forEach((r) => turn(r, true));
  }));
}
function sheets() {
  sheet('장 고르기', layouts().map((l, i) => item(String(i), /^model$/i.test(l.name) ? 'grid' : 'doc', sheetName(l.name))).join(''), (box, close) => box.addEventListener('click', (e) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act; if (i === undefined) return; close(); rule(false);
    if (acapActivateLayoutByName(db(), layouts()[Number(i)].name)) { night(); man!.curView.zoomToFitDrawing(4000); } else toast('이 장은 열지 못했어요', true);
  }));
}
document.addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).closest<HTMLElement>('.bar [data-act],.tools [data-act]')?.dataset.act; if (!act) return;
  if (act === 'fold') return fold(true); if (act === 'home') return home(); if (act === 'share') return void tryit(() => call('share', { id: docId })); if (act === 'night') { set.night = !set.night; setPref('cad', set); return night(); }
  if (!man || !wait.hidden) return;
  if (act === 'fit') man.curView.zoomToFitDrawing(2000); else if (act === 'rule') rule(!ruling); else if (act === 'layers') layers(); else if (act === 'sheets') sheets();
});
window.__adBack = () => { if (closeSheet()) return true; if (ruling) { rule(false); return true; } home(); return true; };
night();

async function open() {
  const { bytes } = await readFile(docId); const at = (n: string) => new URL(`workers/${n}`, document.baseURI).href;
  AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, new AcDbLibreDwgConverter({ convertByEntityType: false, useWorker: true, timeout: 180000, parserWorkerUrl: at(LIBREDWG_PARSER_WORKER_FILE) }));
  AcApSettingManager.instance.isShowShortCutToolbar = false; AcApSettingManager.instance.isShowCommandLine = false;
  man = AcApDocManager.createInstance({ container: $('#cv'), autoResize: true, baseUrl: new URL('cad/', document.baseURI).href, builtinOpenFileDialog: false, disableExport: true, entityHoverEnabled: false, notificationCenter: false, simpleUi: false, openFileProgressShowBrand: false,
    webworkerFileUrls: { dwgParser: at(LIBREDWG_PARSER_WORKER_FILE), mtextRender: at(MTEXT_RENDERER_WORKER_FILE) } });
  Object.assign(window, { __cad: man });
  if (!man) throw Error('이 폰에서 도면 화면을 만들지 못했어요');
  // 글꼴을 먼저 다 불러 둔다: 영문·숫자만 있는 글자는 부품이 대체 글꼴을 안 기다리고 그려서 치수·면적이 무작위로 빠진다
  await man.loadDefaultFonts().catch((e) => console.error('글꼴 미리 불러오기', e));
  let why = ''; eventBus.on('failed-to-open-file', (x: { errorMessage?: string }) => { why = x.errorMessage ?? ''; });
  const ok = await man.openDocument(doc!.name, bytes.buffer as ArrayBuffer, { mode: AcEdOpenMode.Read, openViewMode: AcApOpenViewMode.Extents, progressiveRendering: true });
  if (!ok) { console.error('도면 열기', why); throw Error('이 도면은 열지 못했어요. 파일이 상했거나 아직 못 읽는 새 형식일 수 있어요'); }
  man.curView.mode = AcEdViewMode.PAN; night(); wait.hidden = true; $('[data-act=sheets]').hidden = layouts().length < 2;
}
open().catch((e: Error) => { console.error(e); fail(e.message); });
