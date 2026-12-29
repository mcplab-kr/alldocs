/** 옆으로 밀어 탭 넘기기 — 48px 넘게 밀었거나 짧아도 빠르게 튕기면 이웃 탭. */
export const FAR = 48; export const FLICK = 16; export const SPEED = 0.25;   // px, px, px/ms

/** 손을 뗐을 때 갈 쪽. 1 = 다음 · -1 = 앞 · 0 = 제자리 (dx·v 는 왼쪽이 음수) */
export function step(dx: number, v: number): -1 | 0 | 1 {
  if (v * dx < 0 && Math.abs(v) >= SPEED) return 0;   // 밀다가 도로 튕겨 놓음
  if (Math.abs(dx) < FAR && !(Math.abs(dx) >= FLICK && Math.abs(v) >= SPEED)) return 0;
  return dx < 0 ? 1 : -1;
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** from 부터 위로 올라가며 저 혼자 옆으로 구르는 줄이 있나 — 거기서 민 것은 그 줄 몫 */
const rolls = (from: Element | null, top: Element) => { for (let e = from; e && e !== top; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true; return false; };

/** area 안에서 옆으로 밀면 body() 가 손가락을 따라오고, 놓으면 go(±1). 위아래로 시작한 손짓은 끝까지 스크롤에 맡긴다. */
export function swipeTabs(area: HTMLElement, o: { body: () => HTMLElement | null; can: (s: -1 | 1) => boolean; go: (s: -1 | 1) => void }) {
  let g: { x: number; y: number; on: boolean; dx: number; v: number; lx: number; lt: number; el?: HTMLElement } | undefined;
  const back = () => {
    const b = g?.el; const dx = g?.dx ?? 0; g = undefined; if (!b) return;
    const at = b.style.transform; b.style.transform = ''; if (dx && !calm()) b.animate([{ transform: at }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
  };
  area.addEventListener('touchstart', (e) => {
    if (g) { back(); return; }                                             // 둘째 손가락 = 밀기 그만
    const t = e.touches[0]; if (e.touches.length > 1 || (window.visualViewport?.scale ?? 1) > 1.01 || (e.target as Element).closest('input') || rolls(e.target as Element, area)) return;
    g = { x: t.clientX, y: t.clientY, on: false, dx: 0, v: 0, lx: t.clientX, lt: e.timeStamp };
  }, { passive: true });
  area.addEventListener('touchmove', (e) => {
    if (!g) return; const t = e.touches[0]; const dx = t.clientX - g.x; const dy = t.clientY - g.y;
    if (!g.on) {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dx) <= Math.abs(dy) || !e.cancelable) { g = undefined; return; }
      g.on = true; g.el = o.body() ?? undefined;
    }
    if (e.cancelable) e.preventDefault();
    if (e.timeStamp > g.lt) { g.v = 0.6 * ((t.clientX - g.lx) / (e.timeStamp - g.lt)) + 0.4 * g.v; g.lx = t.clientX; g.lt = e.timeStamp; }
    g.dx = dx; if (g.el) g.el.style.transform = `translateX(${o.can(dx < 0 ? 1 : -1) ? dx : dx * 0.2}px)`;
  }, { passive: false });
  area.addEventListener('touchend', (e) => {
    if (!g) return; if (!g.on) { g = undefined; return; }
    const s = step(g.dx, e.timeStamp - g.lt > 90 ? 0 : g.v);               // 멈췄다 놓으면 튕긴 게 아니다
    if (!s || !o.can(s)) { back(); return; }
    if (g.el) g.el.style.transform = ''; g = undefined; o.go(s);
    if (!calm()) o.body()?.animate([{ transform: `translateX(${s * 30}%)`, opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'ease-out' });
  });
  area.addEventListener('touchcancel', back);
}
