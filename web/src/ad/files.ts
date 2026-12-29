/** 편집기(OpenDocs)가 아는 '파일 손잡이' 모양으로 폰 파일을 감싼다. */
import { t as tx } from '../i18n';
import { readFile, writeFile } from './native';
import { $, esc, sheet } from './ui';

export const AD = typeof window !== 'undefined' && !!window.ADNative;
export interface AdHandle { ad: { id: number; readonly: boolean }; name: string; getFile(): Promise<File>; createWritable(): Promise<{ write(b: Uint8Array): Promise<void>; close(): Promise<void> }>; isSameEntry(o: AdHandle): Promise<boolean> }

export function handleOf(d: { id: number; name: string; readonly?: boolean }): AdHandle {
  const h: AdHandle = {
    ad: { id: d.id, readonly: !!d.readonly }, name: d.name,
    getFile: async () => new File([(await readFile(h.ad.id)).bytes as BlobPart], h.name),
    createWritable: async () => {
      let data: Uint8Array | undefined;
      return {
        write: async (b) => { data = b; },
        close: async () => { if (!data) return; const r = h.ad.id ? await writeFile(data, { id: h.ad.id }) : await writeFile(data, { name: h.name }); h.ad = { id: r.id, readonly: r.readonly }; h.name = r.name; },
      };
    },
    isSameEntry: async (o) => !!h.ad.id && o?.ad?.id === h.ad.id,
  };
  return h;
}
/** '저장하고 나가기' 중 — 저장 뒤 새 파일로 갈아타지 않고 목록으로 간다 */
export const leaving = { on: false };
export const idOf = (h: unknown) => (h as AdHandle | undefined)?.ad?.id ?? 0;

/** 새 파일 이름을 묻고 Documents 폴더의 새 파일 손잡이를 준다. 닫으면 '그만둠'으로 끝난다. */
export function askName(suggested: string): Promise<AdHandle> {
  const cut = suggested.lastIndexOf('.'); const stem = cut > 0 ? suggested.slice(0, cut) : suggested; const ext = cut > 0 ? suggested.slice(cut) : '';
  return new Promise((ok, no) => {
    let done = false;
    const close = sheet(tx('새 파일로 저장할게요', 'Save as a new file'), `<label class="set" for="fn">${tx('파일 이름', 'File name')}</label><input class="field" id="fn" value="${esc(stem)}" enterkeyhint="done" autocomplete="off"><p>${tx(`문서(Documents) 폴더에 ${esc(ext)} 파일로 들어가요.`, `It will be saved as a ${esc(ext)} file in your Documents folder.`)}</p><div class="pad"><button class="btn" id="fs">${tx('저장하기', 'Save')}</button></div>`, (box) => {
      const input = $<HTMLInputElement>('#fn', box);
      const go = () => { const n = input.value.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim(); if (!n) { input.focus(); return; } done = true; ok(handleOf({ id: 0, name: n + ext })); close(); };
      $('#fs', box).addEventListener('click', go); input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) go(); });
      const gone = new MutationObserver(() => { if (!box.isConnected) { gone.disconnect(); if (!done) no(new DOMException(tx('닫음', 'Closed'), 'AbortError')); } }); gone.observe(document.body, { childList: true });
      setTimeout(() => { input.focus(); input.select(); }, 230);
    });
  });
}
