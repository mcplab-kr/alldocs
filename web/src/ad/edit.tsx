import { t as tx } from '../i18n';
import { createRoot } from 'react-dom/client';
import '../styles/app.css';
import './edit.css';
import { start } from './ui';
import { on } from './native';
import { AD, askName } from './files';

// 원래 편집기가 기억하는 '열린 탭'은 앱에선 쓰지 않는다 — 문서 하나를 열고 나가면 끝이다.
try { localStorage.removeItem('opendocs.tabs.v1'); localStorage.removeItem('opendocs.locale'); } catch { /* 저장 공간이 막혀도 열기는 된다 */ }
const info = start();
const paint = (dark: boolean) => { try { localStorage.setItem('opendocs.dark', String(dark)); } catch { /* 이번만 */ } window.dispatchEvent(new CustomEvent('ad:dark', { detail: dark })); };
paint(info.dark); on('config', (v) => paint(!!v.dark)); on('hide', () => window.dispatchEvent(new Event('pagehide')));
if (AD) { document.documentElement.classList.add('ad'); (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = (o: { suggestedName?: string }) => askName(o.suggestedName ?? tx('문서', 'Document')); }

const root = document.getElementById('root')!;
Promise.all([import('../App'), import('../hooks/mobileViewport'), import('../platform/localFonts')]).then(([{ App }, v, f]) => {
  v.installMobileViewport(root); void f.restoreLocalFonts(); createRoot(root).render(<App />);
});
