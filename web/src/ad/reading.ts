/** 엑셀·CSV 는 '보기'로 열고 연필을 눌러야 고친다. 보는 동안엔 고치는 손짓과 자판을 문서까지 보내지 않는다. */
let on = false; const ears = new Set<() => void>();
export const isReading = () => on;
export const watchReading = (f: () => void) => { ears.add(f); return () => { ears.delete(f); }; };
export function setReading(v: boolean) { on = v; document.documentElement.classList.toggle('ad-read', v); ears.forEach((f) => f()); }
for (const type of ['dblclick', 'beforeinput', 'paste', 'cut', 'keydown', 'contextmenu']) document.addEventListener(type, (e) => {
  if (!on || !(e.target as HTMLElement).closest?.('main') || (e.target as HTMLElement).closest('[data-find]')) return;
  if (e instanceof KeyboardEvent && (e.ctrlKey || /^(Arrow|Page|Home|End|Escape)/.test(e.key))) return;
  e.stopImmediatePropagation(); e.preventDefault();
}, true);

/** 두 손가락으로 표 크기 바꾸기 — 손가락 사이 자리가 그대로 남게 옮긴다 */
interface Zoomable { getScale(): number; setScale(s: number): void; getViewportOffset(): { x: number; y: number }; setViewportOffset(o: { x: number; y: number }): Promise<void> }
export function pinchSheet(box: HTMLElement, v: Zoomable) {
  let g: { d: number; z: number; x: number; y: number; ox: number; oy: number } | undefined; let raf = 0; const stop = new AbortController(); const o = { passive: false, capture: true, signal: stop.signal };
  const at = (t: TouchList) => { const b = box.getBoundingClientRect(); return { x: (t[0].clientX + t[1].clientX) / 2 - b.left, y: (t[0].clientY + t[1].clientY) / 2 - b.top, d: Math.max(24, Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)) }; };
  box.addEventListener('touchstart', (e) => { if (e.touches.length !== 2) return; e.preventDefault(); e.stopPropagation(); const p = at(e.touches); const f = v.getViewportOffset(); g = { d: p.d, z: v.getScale(), x: p.x, y: p.y, ox: f.x, oy: f.y }; }, o);
  box.addEventListener('touchmove', (e) => {
    if (!g || e.touches.length < 2) return; e.preventDefault(); e.stopPropagation(); const p = at(e.touches); cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { if (!g) return; const z = Math.max(0.3, Math.min(3, (g.z * p.d) / g.d)); const k = z / g.z; v.setScale(z); void v.setViewportOffset({ x: Math.max(0, (g.ox + g.x) * k - p.x), y: Math.max(0, (g.oy + g.y) * k - p.y) }).catch(() => {}); });
  }, o);
  for (const n of ['touchend', 'touchcancel'] as const) box.addEventListener(n, (e) => { if (g) { e.stopPropagation(); if (!e.touches.length) g = undefined; } }, o);
  return () => { cancelAnimationFrame(raf); stop.abort(); };
}
