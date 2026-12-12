// 內建開源中文字型 Noto Sans TC（依 unicode-range 分片，瀏覽器只下載用到的字）
import '@fontsource/noto-sans-tc/400.css';
import '@fontsource/noto-sans-tc/700.css';
import { createRoot } from 'react-dom/client';
import { store } from './data/store';
import { BrowserWebREngine } from './engine/webr-browser';
import './styles.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);
void store.attachEngine(() => new BrowserWebREngine());

// 離線支援：正式版註冊 Service Worker，把程式與 R 執行環境存在瀏覽器裡（開發模式不註冊，以免快取到舊的程式）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(new URL('sw.js', document.baseURI))
      .then(() => navigator.serviceWorker.ready)
      // 統計引擎啟動後再預存其餘檔案，不與啟動搶頻寬
      .then((reg) => {
        const go = () => {
          if (store.engineStatus.state !== 'ready') return false;
          reg.active?.postMessage({ type: 'precache' });
          // 3D 圖的繪圖程式平常用到才載入；這裡先抓一次，之後離線也能畫
          void import('./plot3d/scene').catch(() => undefined);
          return true;
        };
        if (!go()) {
          const stop = store.subscribe(() => {
            if (go()) stop();
          });
        }
      })
      .catch(() => undefined);
  });
}
