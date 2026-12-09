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
