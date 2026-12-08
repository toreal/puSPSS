import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// base 用相對路徑，部署到 GitHub Pages 的子路徑（/puSPSS/）或任何靜態主機都能運作。
// 開發伺服器加上跨來源隔離標頭，webR 可使用 SharedArrayBuffer；
// 靜態主機沒有這些標頭時，webR 會自動改用 PostMessage 通道。
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { headers: isolation },
  preview: { headers: isolation },
  build: { chunkSizeWarningLimit: 1500 },
});
