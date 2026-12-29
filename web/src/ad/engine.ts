/** 한글·워드·PPT 를 PDF 처럼 쪽 그림으로 내준다. 그리는 부품이 상태를 하나만 들고 있어 한 번에 한 쪽씩 줄 세운다. */
import { t as tx } from '../i18n';
import type { OfficeLayout, PrintTextRun } from '../platform/officeLayout';
import type { Kind } from './native';

export interface Hit { p: number; r: number[][] }
interface Job { i: number; w: number; alive: () => boolean; ok: (b: Blob | null) => void; no: (e: Error) => void }
export interface Engine { count: number; sizes: number[][]; draw(i: number, w: number, alive: () => boolean): Promise<Blob | null>; print(name: string): Promise<void>; find(q: string): Promise<Hit[]>; runs(i: number): Promise<readonly PrintTextRun[]> }

export async function openEngine(bytes: Uint8Array, kind: Kind, now: () => number): Promise<Engine> {
  const lay: OfficeLayout = kind === 'hwp' ? await (await import('../platform/rhwpRenderer')).loadHangulPrintLayout(bytes)
    : await (await import('../platform/officeLayout')).loadOfficeLayout(kind === 'word' ? 'docx' : 'pptx', bytes);
  const sizes = Array.from({ length: lay.count }, (_, i) => { const s = lay.pageSize(i); return [s.widthPt, s.heightPt]; });
  addEventListener('pagehide', () => lay.destroy(), { once: true });

  const jobs: Job[] = []; const kept = new Map<string, Blob>(); let busy = false; let chain: Promise<unknown> = Promise.resolve();
  const alone = <T>(f: () => Promise<T>) => { const p = chain.then(f); chain = p.catch(() => {}); return p; };
  async function paint(i: number, w: number): Promise<Blob> {
    const key = `${i}:${w}`; const old = kept.get(key); if (old) { kept.delete(key); kept.set(key, old); return old; }
    const c = document.createElement('canvas'); await lay.render(c, i, w, 1);
    const g = c.getContext('2d')!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92)); c.width = c.height = 0; if (!b) throw Error(tx('이 쪽은 그리지 못했어요', 'Couldn\'t draw this page'));
    kept.set(key, b); if (kept.size > 36) kept.delete(kept.keys().next().value!); return b;
  }
  async function pump() {
    if (busy) return; busy = true;
    // 지금 보는 쪽에서 가까운 것부터. 이미 지나친 쪽은 그리지 않는다.
    while (jobs.length) { const far = (j: Job) => Math.abs(j.i - now() - 0.1) + (j.w < 300 ? 500 : 0); let b = 0; jobs.forEach((j, n) => { if (far(j) < far(jobs[b])) b = n; }); const k = jobs.splice(b, 1)[0]; if (!k.alive()) { k.ok(null); continue; } await alone(() => paint(k.i, k.w)).then(k.ok, k.no); await new Promise((r) => setTimeout(r)); }
    busy = false;
  }

  const texts = new Map<number, readonly PrintTextRun[]>();
  const runsOf = (i: number) => alone(async (): Promise<readonly PrintTextRun[]> => {
    const old = texts.get(i); if (old) return old;
    if (kind !== 'hwp') { const c = document.createElement('canvas'); await lay.render(c, i, 240, 1); c.width = c.height = 0; }
    const r = await lay.textRuns?.(i) ?? []; texts.set(i, r); return r;
  });
  return {
    count: lay.count, sizes, runs: runsOf,
    draw: (i, w, alive) => new Promise((ok, no) => { jobs.push({ i, w, alive, ok, no }); void Promise.resolve().then(pump); }),
    print: (name) => alone(async () => (await import('./print')).printLayout(name, lay)),
    async find(q) {
      const want = q.toLowerCase().replace(/\s+/g, ''); const out: Hit[] = []; if (!want) return out;
      for (let i = 0; i < lay.count && out.length < 500; i++) {
        const runs = await runsOf(i); const [W, H] = sizes[i]; let all = ''; const at: [number, number][] = [];
        runs.forEach((r, n) => { for (let k = 0; k < r.text.length; k++) { const ch = r.text[k].toLowerCase(); if (/\s/.test(ch) || ch.length !== 1) continue; all += ch; at.push([n, k]); } });
        for (let p = all.indexOf(want); p >= 0; p = all.indexOf(want, p + want.length)) {
          const r: number[][] = [];
          for (let k = p; k < p + want.length;) {
            const n = at[k][0]; const from = at[k][1]; let to = from; while (k < p + want.length && at[k][0] === n) to = at[k++][1];
            const run = runs[n]; const L = run.text.length; const box = run.charBoxes?.length === L ? run.charBoxes : undefined;
            // 부품마다 글자 자리의 기준점이 달라(쪽/줄 시작) 첫 글자와의 차이만 쓴다
            const x = run.x + (box ? box[from].x - box[0].x : (run.width * from) / L); const x2 = box ? run.x + box[to].x - box[0].x + box[to].width : run.x + (run.width * (to + 1)) / L;
            r.push([x / W, run.y / H, (x2 - x) / W, run.height / H]);
          }
          out.push({ p: i, r });
        }
      }
      return out;
    },
  };
}
