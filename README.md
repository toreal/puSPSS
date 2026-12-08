# puSPSS / puStat — 教學用網頁統計分析系統

在瀏覽器執行的統計分析工具，用來在課堂上取代 SPSS。學生不需安裝軟體，也不需購買授權。

- **線上使用**：<https://toreal.github.io/puSPSS/>
- 統計計算一律交給 **R（webR）與 jmv 套件**執行；本專案開發的是資料編輯器、分析對話框與結果檢視器。
- R 在瀏覽器內執行，**資料不會離開使用者的電腦**。
- 規格見〈教學用網頁統計分析系統 功能規格書.md〉。

## 功能

| 類別 | 內容 |
| --- | --- |
| 資料 | 匯入 CSV／TSV（自動偵測 UTF-8、Big5 與分隔符號）、Excel、SPSS .sav；匯出同上；專案檔 `.pustat`（含資料、變數定義、轉換規則、分析設定與結果） |
| 資料編輯器 | 資料檢視（虛擬捲動、直接編輯、從 Excel 貼上、復原／重做、排序）；變數檢視（名稱、類型、測量尺度、標籤、值標籤、遺漏值、小數位數） |
| 轉換 | 計算變數、重新編碼、反向計分、篩選觀察值；計算與重新編碼以規則保存，資料變動時自動重算 |
| 分析（16 個對話框） | 描述性統計、次數分配、單一樣本／獨立樣本／成對樣本 t 檢定、單因子變異數分析、多因子變異數分析與共變數分析、重複量數變異數分析、相關分析、線性迴歸（含階層迴歸）、二元邏輯斯迴歸、信度分析、探索性因素分析、主成分分析、卡方適合度檢定、卡方獨立性檢定 |
| 圖表 | 直方圖、長條圖、盒鬚圖、散佈圖、平均數圖、Q-Q 圖、殘差圖、陡坡圖（R 繪製、SVG 輸出，可複製或另存 PNG／SVG） |
| 結果 | APA 樣式表格、可複製到 Word、中文術語與解釋、R 語法顯示、匯出 HTML／Word、可調整順序並插入文字 |

## 架構

```
src/
  r/runtime.R        R 端：資料組裝、呼叫 jmv、把結果表序列化成 JSON、ggplot2 圖表、.sav 讀寫
  engine/            計算介面 (ComputeEngine)；webR 實作。改用伺服器端 R 只需換一個實作
  analyses/defs.ts   宣告式的分析定義：變數欄位、選項、預設值 -> jmv 函數參數
  results/           表格排版（折疊列、數字格式、翻譯）、SVG 後處理、匯出
  data/              資料模型、算式、轉換、匯入匯出、專案檔、狀態管理
  ui/                React 介面
public/rlib/         自帶的 R 套件庫（jmv 及相依套件，gzip 分片），版本鎖定
scripts/             建置 R 套件庫
tests/               自動化測試
```

前端不做任何統計計算。新增一種分析只需在 `src/analyses/defs.ts` 加一份定義（必要時在 `src/results/i18n.ts` 補翻譯），不必修改核心程式。

## 開發

```bash
npm install
npm run dev          # 開發伺服器
npm test             # 全部測試（需要 .rlib/rlib.tar，見下）
npm run build        # 產生 dist/（純靜態檔案，可放在任何靜態主機）
```

### R 套件庫

```bash
npm run build:rlib            # 由快取重建
node scripts/build-rlib.mjs --fresh   # 重新從 repo.r-wasm.org 下載（升級 R／jmv 時）
```

腳本把 jmv、svglite、haven 與相依套件裝進 webR，依 `scripts/rlib-keep.json` 只保留實際用到的套件，
打包成 `.rlib/rlib.tar`（測試用）與 `public/rlib/`（瀏覽器用，約 54 MB）。
升級流程：刪除 `scripts/rlib-keep.json` → `--fresh` 重建 → `PU_RECORD_NS=1 npx vitest run tests/smoke.test.ts`
重新記錄用到的套件 → 再重建一次 → `npm test` 全部通過後才提交。

已知的修補：`vcdExtra` 匯入 `webshot2`（需要沒有 WebAssembly 版本的 `websocket`），建置時移除該匯入，否則 `jmv::contTables` 無法載入。

## 驗證

`npm test` 目前 102 個測試：

- `tests/validation.test.ts`：分析結果對照 (1) 教科書範例的已知數值（sleep、PlantGrowth、mtcars）與
  (2) 同一工作階段以 R 內建函數（`t.test`、`aov`、`cor.test`、`chisq.test`、`glm`、`eigen`…）獨立計算的結果；
  另含使用者定義遺漏值、篩選、邊界情況、中文變數與值標籤、圖表、.sav 來回轉換。
- `tests/smoke.test.ts`：每個分析定義以預設選項與全部選項開啟各跑一次。
- `tests/unit.test.ts`：算式、轉換、匯入、專案檔、表格排版。

**尚未完成的驗證**：規格要求的 SPSS 輸出基準比對還沒做（開發環境沒有 SPSS）。已知差異整理在 `docs/差異清單.md`，待以實際 SPSS 輸出逐項確認。

## 部署

推送到 `main` 後由 GitHub Actions（`.github/workflows/pages.yml`）建置並部署到 GitHub Pages。
GitHub Pages 無法設定跨來源隔離標頭，webR 會自動改用 PostMessage 通道，功能相同。

## 授權

尚未決定（規格書待決事項）。jmv 為 GPL (>= 2)，本專案散布時內含 jmv 與其相依套件的編譯檔，選擇授權時須與其相容。
