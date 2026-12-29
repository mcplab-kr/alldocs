import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** 앱에 실제로 들어간 부품만 골라 사용 허락 문구를 한 파일로 모은다(앱 안 '쓰인 부품' 화면). */
function notices(): Plugin {
  return {
    name: 'alldocs-notices', apply: 'build',
    generateBundle(_, bundle) {
      const roots = new Set<string>();
      const add = (id: string) => { const m = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id.replace(/^\0/, '').split('?')[0]); if (m) roots.add(m[1]); };
      for (const id of this.getModuleIds()) add(id);
      for (const c of Object.values(bundle)) if (c.type === 'chunk') Object.keys(c.modules).forEach(add);
      const seen = new Map<string, string>();
      for (const dir of roots) {
        const file = join(dir, 'package.json'); if (!existsSync(file)) continue;
        const p = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string; license?: string }; if (!p.name || seen.has(p.name)) continue;
        const texts = readdirSync(dir).filter((n) => /^(licen[cs]e|copying|notice|third[-_]party)/i.test(n)).map((n) => { try { return readFileSync(join(dir, n), 'utf8').trim(); } catch { return ''; } }).filter(Boolean);
        seen.set(p.name, `■ ${p.name} ${p.version ?? ''} — ${p.license ?? '아래 문구'}\n\n${texts.join('\n\n')}`);
      }
      const own = readFileSync(resolve(import.meta.dirname, 'NOTICES-APP.txt'), 'utf8');
      this.emitFile({ type: 'asset', fileName: 'notices.txt', source: `${own}\n\n■ OpenDocs — MIT\n\n${readFileSync(resolve(import.meta.dirname, 'LICENSE'), 'utf8')}\n\n${[...seen.entries()].sort().map((x) => x[1]).join('\n\n\n')}` });
    },
  };
}

/** 도면 보기가 따로 불러 쓰는 것(일꾼·글꼴). 글꼴은 하나만 싣고, 도면이 찾는 이름이 없으면 이것으로 그린다. */
function cad(): Plugin {
  const mod = (p: string) => readFileSync(resolve(import.meta.dirname, 'node_modules', p));
  return {
    name: 'alldocs-cad', apply: 'build',
    generateBundle() {
      const put = (fileName: string, source: string | Uint8Array) => this.emitFile({ type: 'asset', fileName, source });
      put('workers/mtext-renderer-worker.js', mod('@mlightcad/cad-simple-viewer/dist/mtext-renderer-worker.js'));
      for (const n of ['libredwg-parser-worker.js', 'libredwg-web.wasm']) put(`workers/${n}`, mod(`@mlightcad/libredwg-converter/dist/${n}`));
      put('cad/fonts/pretendard.woff', mod('pretendard/dist/web/static/woff/Pretendard-Regular.woff'));
      put('cad/fonts/fonts.json', JSON.stringify([{ name: ['simsun', 'malgun', 'gulim', 'dotum', 'batang', 'arial', 'txt', 'simplex', 'whgtxt', 'whgdtxt', 'hztxt'], file: 'pretendard.woff', type: 'mesh' }]));
    },
  };
}

export default defineConfig({
  base: './',
  // 글자 인식 부품(13MB)은 앱에 싣지 않는다 — 단추도 앱에서는 숨긴다
  resolve: { alias: [{ find: /^(\.\.?\/)+(platform\/)?localOcr$/, replacement: resolve(import.meta.dirname, 'src/ad/noocr.ts') }] },
  plugins: [
    notices(),
    cad(),
    react(),
    tailwindcss(),
    {
      name: 'opendocs-print-notices',
      apply: 'build',
      generateBundle() {
        // PDF.js looks up individual character maps and font programs by
        // filename. Ship those exact names, including the upstream notices.
        const pdfPackage = import.meta.resolve('pdfjs-dist/package.json');
        for (const dir of ['cmaps', 'standard_fonts']) {
          const root = new URL(`./${dir}/`, pdfPackage);
          for (const name of readdirSync(root)) {
            if (!/^(LICENSE|.*\.(bcmap|pfb|ttf)$)/.test(name)) continue;
            this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: readFileSync(new URL(name, root)) });
          }
        }
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/noto-sans-kr.txt',
          source: readFileSync(new URL('./src/assets/fonts/NotoSansKR-OFL.txt', import.meta.url), 'utf8'),
        });
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/nanum-myeongjo.txt',
          source: readFileSync(new URL('./src/assets/fonts/NanumMyeongjo-OFL.txt', import.meta.url), 'utf8'),
        });
        for (const name of ['Carlito', 'Caladea']) {
          this.emitFile({
            type: 'asset',
            fileName: `licenses/${name.toLowerCase()}.txt`,
            source: readFileSync(new URL(`./src/assets/fonts/${name}-OFL.txt`, import.meta.url), 'utf8'),
          });
        }
        for (const [specifier, filename] of [
          ['@silurus/ooxml', 'silurus-ooxml'],
          ['@silurus/ooxml-opendocument/ods', 'silurus-ooxml-opendocument'],
        ]) {
          const entry = import.meta.resolve(specifier);
          const notice = (name: string) => readFileSync(new URL(`../${name}`, entry), 'utf8');
          this.emitFile({
            type: 'asset',
            fileName: `licenses/${filename}.txt`,
            source: `${notice('LICENSE')}\n${notice('THIRD_PARTY_NOTICES.md')}`,
          });
        }
      },
    },
  ],
  optimizeDeps: {
    exclude: ['@rhwp/core', '@silurus/ooxml', '@silurus/ooxml-opendocument'],
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 9000,
    rollupOptions: { input: Object.fromEntries(['index', 'pages', 'read', 'book', 'zip', 'edit', 'cad'].map((n) => [n, resolve(import.meta.dirname, `${n}.html`)])) },
    // Keep the home screen independent of editors. Forcing unrelated vendor
    // modules into one chunk makes shared helpers preload the whole engine.
  },
});
