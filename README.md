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
| 分析對話框 | 變數可用拖曳、按兩下或箭頭按鈕放入欄位；測量尺度不符時說明原因；選項變更後結果即時重算 |
| 資料編輯器 | 資料檢視（虛擬捲動、直接編輯、從 Excel 貼上、復原／重做、排序）；變數檢視（名稱、類型、測量尺度、標籤、值標籤、遺漏值、小數位數） |
| 轉換 | 計算變數（含日期函數 YEAR／MONTH／DAY／WEEKDAY／DATEDIFF／DATE）、重新編碼、反向計分、篩選觀察值；計算與重新編碼以規則保存，資料變動時自動重算 |
| 資料管理 | 合併檔案（新增觀察值：以變數名稱配對接在後面；新增變數：依索引鍵或列順序配對，支援多對一）、聚合（各組的平均數、總和、個數等，套用加權，加回目前資料或取代成一組一列）、重新架構（寬轉長可同時建立多個目標變數、長轉寬、轉置）、分割檔案（比較群組或依群組組織輸出，最多 3 個分組變數）、加權觀察值（次數加權，適用於只有彙總次數表的資料；加權值有小數時，描述性統計、t 檢定、單因子變異數分析、相關、線性迴歸直接以加權值計算）；全部可復原，分割與加權設定存入專案檔 |
| 分析（33 個對話框） | 選單依 SPSS「分析」選單的階層與用語排列。描述性統計、次數分配、交叉表（卡方獨立性）；單一樣本／獨立樣本／成對樣本 t 檢定、單因子變異數分析（事後比較：Tukey、Games-Howell、LSD、Bonferroni、Sidak、Scheffé、S-N-K、Duncan、Dunnett）；多因子變異數分析與共變數分析、多變量變異數分析、重複量數；線性混合模型（一或兩個隨機因子、隨機斜率、交互作用、重複量數的 CS／AR(1)／UN 共變數結構）；相關、偏相關；線性迴歸（含階層迴歸）、逐步迴歸（逐步、向前、向後；可先強迫進入一個區塊、候選變數可為類別變數）、二元／多項式／次序邏輯斯迴歸；對數線性模型；K 平均數集群（SPSS 的起始中心選法）、階層集群（七種集群方法、七種距離或相似性量數、群數凝聚過程、樹狀圖、成員表）、區別分析（逐步法、Box's M、Fisher 分類函數、交叉驗證）；探索性因素分析、主成分分析、驗證性因素分析、信度分析；卡方適合度、二項式、Kruskal-Wallis、Friedman、McNemar（含精確檢定；Mann-Whitney U 與 Wilcoxon 在 t 檢定對話框內）；Kaplan-Meier（成對比較、分層）、Cox 迴歸（逐步法、分層、時間相依共變數、參照組可選）。集群成員、預測組別等可存成新變數 |
| 圖表 | 圖表建立器（圖庫選類型，把變數拖曳到畫布上的 X 軸、Y 軸、分組、面板，即時預覽）、直方圖（可分組、疊加常態曲線）、長條圖（集群、堆疊、平均數與誤差線）、折線圖、圓餅圖、盒鬚圖、散佈圖（可分組）、散佈圖矩陣、3D 散佈圖（可旋轉縮放的互動圖表，可加迴歸平面）、平均數圖、Q-Q 圖，以及分析附屬的殘差圖、陡坡圖、樹狀圖、存活曲線（R 繪製、SVG 輸出，預設灰階；獨立的圖表可在「外觀」改成彩色，並調整字級、字型、圖例、格線、數值標籤、座標軸範圍與刻度；可修改圖表標題、複製或另存 PNG／SVG） |
| 結果 | APA 樣式表格、可複製到 Word、中文術語與解釋、R 語法顯示、匯出 HTML／Word（.docx）、可調整順序並插入文字 |
| 說明 | 「說明」選單：「該用哪一種分析？」以幾個問題導向建議的分析並直接開啟；「統計名詞解釋」可搜尋。結果表格裡有虛線底線的名詞（p、df、Cohen's d、Levene 檢定等）點一下就顯示解釋。t 檢定、變異數分析、相關、卡方、線性迴歸的結果下方有依實際數字產生的解讀（該看哪一列、是否顯著、效果量大小、前提是否成立），可用「中文解釋」開關關閉 |
| SPSS 語法 | 「檔案 → SPSS 語法」可貼上並執行常用指令的子集（FREQUENCIES、T-TEST、ONEWAY、REGRESSION、CROSSTABS、COMPUTE、RECODE、SPLIT FILE、WEIGHT、AGGREGATE 等 35 個指令），支援 DO IF、LOOP、DO REPEAT、巨集（DEFINE）與 TEMPORARY；分割、加權與篩選和 SPSS 一樣逐段生效；不支援的指令會指出是哪一行。分析對話框的「貼上語法」可把 32 種分析的設定轉成 SPSS 語法。語法視窗有語法上色與自動完成，可開啟、儲存 .sps 檔，內容會記在瀏覽器裡 |
| 離線使用 | 第一次連線使用後，程式與 R 執行環境存在瀏覽器裡（Service Worker），之後沒有網路也能開啟 |

## 架構

```
src/
  analyses/          分析定義：defs.ts 是入口（選單、組裝、R 語法），各類分析的定義在 defs/（basic、anova、regression、
                     scale、custom、cluster、charts；共用的欄位型別與選項在 common.ts）
  r/*.R              R 端，依檔名順序載入：00-core（資料組裝、篩選、加權、分割、呼叫 jmv、把結果序列化成 JSON）、
                     10-charts（ggplot2 圖表）、20-sav（.sav 讀寫）、30-cluster、40-posthoc-regression、50-discriminant、
                     60-mixed、70-survival（jmv 沒有的分析，實作成 pu_an_<名稱>）、80-dataops（聚合與重新架構）、
                     90-weighted（小數加權時直接以加權值計算的分析）
  syntax/            SPSS 語法：巨集與 DO REPEAT 展開（expand.ts）、解析（spss.ts）、執行（run.ts）、從對話框產生語法（paste.ts）
  engine/            計算介面 (ComputeEngine)；webR 實作。改用伺服器端 R 只需換一個實作
  results/           表格排版（折疊列、數字格式、翻譯）、SVG 後處理、匯出
  data/              資料模型、算式、轉換、匯入匯出、專案檔、狀態管理
  ui/                React 介面
public/rlib/         自帶的 R 套件庫（jmv 及相依套件；檔案系統映像，gzip 分片），版本鎖定
scripts/             建置 R 套件庫
tests/               自動化測試
```

前端不做任何統計計算。新增一種分析只需在 `src/analyses/defs.ts` 加一份定義（必要時在 `src/results/i18n.ts` 補翻譯），不必修改核心程式。

### 介面語言

右上角的 🌐 可切換介面語言：繁體中文（預設）、English、Tiếng Việt、Bahasa Indonesia、ภาษาไทย，選擇會記在瀏覽器裡。

- 程式碼裡的字串一律以**英文為鍵**，顯示時用 `tx('English text', 參數…)`（`src/i18n/index.ts`）查目前語言的字典；`{0}`、`{1}` 是代入位置。查不到就直接顯示英文鍵，所以漏譯不會出錯。
- 每個語言一個字典檔：`src/i18n/zh.ts`、`vi.ts`、`id.ts`、`th.ts`（英文不需要字典）。新增語言只要加一個字典檔，並在 `index.ts` 的 `LANGS` 與 `DICT` 各加一行。
- 分析定義（`src/analyses/defs/`）的標題、欄位與選項名稱直接寫英文鍵，由介面在顯示時翻譯；新增字串後要在各字典補上翻譯，`tests/i18n.test.ts` 會檢查鍵是否齊全、代入位置是否一致，以及原始碼有沒有寫死的中文。
- R 端自行產生的文字（圖表座標軸、儲存的變數標籤）用 `pu_tx("English")`，預設對照中文（`src/r/00-core.R` 的 `.pu$tx_zh`），切換語言時前端會把字典送進 R。
- 結果表格的統計術語（jmv 的英文輸出）只有中文對照（`src/results/i18n.ts`）：中文介面可選「中文／中英對照／English」，其他語言一律顯示英文原文。
- 切換語言不會重新計算分析；已經畫好的圖表要重新計算後，座標軸文字才會換成新的語言。

### 3D 散佈圖

3D 散佈圖是唯一由前端繪製的圖表（其餘圖表都由 R 的 ggplot2 產生 SVG）：R 端（`pu_chart` 的 `scatter3d`）只挑出三個變數都有效的觀察值、計算迴歸平面 z = b0 + b1·x + b2·y，回傳型別為 `plot3d` 的結果項目；前端用 three.js 畫成可旋轉、縮放的圖。

- `src/plot3d/scale.ts`：整齊的刻度、分組顏色、平面方程式（不依賴 three.js，有單元測試）。
- `src/plot3d/scene.ts`：three.js 場景、軌道式視角控制、滑鼠懸停、PNG 截圖。只在畫 3D 圖時動態載入，不進主程式；正式版在統計引擎就緒後會先抓一次，之後離線也能用。
- `src/ui/Plot3DView.tsx`：結果檢視器裡的元件（重設視角、XY／XZ／YZ、縮放、自動旋轉；方向鍵旋轉、+／− 縮放）。
- 匯出 HTML、Word 與複製圖表時，3D 圖是「目前視角」的靜態 PNG（`src/plot3d/registry.ts`）。
- X、Y、Z 只接受數值型的連續或次序變數，三個都指定、且互不相同才會出圖；SPSS 語法為 `GRAPH /SCATTERPLOT(XYZ)=x WITH y WITH z [BY 分組]`。

### 說明機制

- `src/help/interpret.ts`：依結果產生的解讀。每種分析一個函數，讀取 R 回傳的表格（依 jmv 的表格名稱與欄名），與慣用門檻比較（顯著水準 .05、效果量的經驗法則）後組成句子；只讀數字、不做統計計算。目前涵蓋 `ttestOneS`、`ttestIS`、`ttestPS`、`anovaOneW`、`anova`、`corrMatrix`、`contTables`、`linReg`；新增一種分析就在 `READERS` 加一個函數。分割檔案時不產生解讀；表格格式不符時寧可不顯示。解讀只顯示在畫面上，不會匯出到 HTML／Word。
- `src/help/glossary.ts`：統計名詞解釋。`match` 是 jmv 表格裡的英文原文（欄標題、列標籤、表格標題），`src/results/format.ts` 據此在表格模型標上 `term`，畫面上就能點開。
- `src/help/chooser.ts`：「該用哪一種分析？」的問題樹，葉節點是分析定義的 id。
- `src/ui/Help.tsx`：名詞的浮動說明、名詞解釋對話框、分析選擇引導。
- 解讀的判讀規則由 `tests/help.test.ts`（仿 jmv 輸出的表格）與 `tests/extra2.test.ts`（jmv 實際輸出）測試；所有文字都是英文鍵，翻譯在 `src/i18n/`。

jmv 沒有的分析在定義加上 `pkg: 'pu'`，並在 `src/r/` 寫一個 `pu_an_<fn>(data, ...)`，回傳與 jmv 結果相同結構的表格與圖表。

篩選、加權與分割檔案都在 R 端的同一處（`pu_rows`、`pu_each`）套用，所以對每個分析與圖表一律有效：
加權是把每一列依加權值重複（次數加權；加權值不是整數時，只用到類別變數的分析先加總各儲存格再四捨五入）；
分割是每一組各呼叫一次分析，再把結果包成以組別為標題的群組，或（比較群組）把欄位相同的表格併成一張。
要在 jmv 的結果後面附加自訂表格（例如 jmv 沒有的事後比較），在請求加上 `extra: [{ fn, args }]`。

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
打包成 `.rlib/rlib.tar`（測試用）與 `public/rlib/`（瀏覽器用，約 55 MB）。
瀏覽器端的是檔案系統映像（所有檔案接成一個 blob，加一份位移表），由 webR 以 WORKERFS 直接掛載，
不必在瀏覽器裡解壓縮成上千個檔案；分片下載後由瀏覽器快取。
升級流程：刪除 `scripts/rlib-keep.json` → `--fresh` 重建 → `PU_RECORD_NS=1 npx vitest run tests/smoke.test.ts`
重新記錄用到的套件 → 再重建一次 → `npm test` 全部通過後才提交。

已知的修補：`vcdExtra` 匯入 `webshot2`（需要沒有 WebAssembly 版本的 `websocket`），建置時移除該匯入，否則 `jmv::contTables` 無法載入。

## 驗證

`npm test` 目前 339 個測試（全部約 6 分鐘；`npm run test:fast` 只跑不需要 R 的部分，約 1 秒；`npm run test:r` 跑需要 R 的部分）：

- `tests/spss.test.ts`：**SPSS 基準比對**。以公開的 hsb2 資料集（200 人）對照 UCLA Statistical Consulting 網頁刊出的 SPSS 輸出，
  共 13 項（單一樣本／成對／獨立樣本 t 檢定、Mann-Whitney U、相關、線性迴歸、二元 Logistic 迴歸、卡方獨立性與適合度、
  多因子變異數分析（型 III）、共變數分析、Friedman、二項式檢定），全部一致到 SPSS 印出的位數。
- `tests/validation.test.ts`：分析結果對照 (1) 教科書範例的已知數值（sleep、PlantGrowth、mtcars）與
  (2) 同一工作階段以 R 內建函數（`t.test`、`aov`、`cor.test`、`chisq.test`、`glm`、`eigen`…）獨立計算的結果；
  另含使用者定義遺漏值、篩選、邊界情況、中文變數與值標籤、圖表（含灰階樣式）、.sav 來回轉換。
- `tests/cases.test.ts`：加權觀察值（彙總次數表加權後的卡方檢定等於 `chisq.test` 對原始次數表的結果）、分割檔案（每一組等於只分析該組）、
  集群分析（對照直接呼叫 `kmeans`、`hclust`、`aov` 的結果；Ward 法最後的係數等於總平方和；群數凝聚過程的手算例）。
- `tests/extra.test.ts`：jmv 沒有的分析，對照直接呼叫 R 函數的結果——事後比較（`pairwise.t.test`、`emmeans`）、
  逐步迴歸（以 `add1`／`drop1` 的 F 檢定逐步選取）、區別分析（`MASS::lda`、`manova`）、線性混合模型（`lmerTest::lmer`）、
  Kaplan-Meier 與 Cox 迴歸（`survival`）；K 平均數 SPSS 起始法與 Breslow 檢定的手算例子；小數加權、分割檔案的比較群組、
  聚合與重新架構、新增的圖表。**這些分析都還沒有對照 SPSS 的實際輸出。**
- `tests/extra2.test.ts`：第二批補齊的功能——S-N-K／Duncan（手算例子與 `ptukey`）、Dunnett（`multcomp::glht`）、
  逐步迴歸的強迫區塊與類別變數（`lm`）、區別分析（**iris 的 Box's M 對照文獻上的 SPSS 輸出**；逐步法對照 `manova`、
  交叉驗證對照 `MASS::lda(CV = TRUE)`）、混合模型（`lmerTest::lmer`、`nlme::gls` 的 CS／AR(1)／UN）、
  KM 成對比較與分層（`survdiff`）、中位數標準誤的手算例子、Cox 的逐步法／分層／時間相依（`coxph`）、
  階層集群的相似性量數與組內連結、聚合加權、多組寬轉長、轉置、McNemar 精確檢定（`binom.test`）、
  圖表外觀設定、個別結果專用的分割／加權／篩選、小數加權（把加權值 3 的資料列拆成兩列各 1.5，結果必須等於整數加權時 jmv 的結果）。除 Box's M 外都還沒有對照 SPSS 的實際輸出。
- `tests/syntax.test.ts`、`tests/syntax2.test.ts`：SPSS 語法的解析與執行（DO IF、LOOP、DO REPEAT、巨集、TEMPORARY、
  逐段生效的設定、資料管理指令）、「貼上語法」產生的語法能被讀回成相同的分析與變數、分割模式、統計引擎重試（不需要 R）。
- `tests/smoke.test.ts`：每個分析定義以預設選項與全部選項開啟各跑一次。
- `tests/unit.test.ts`：算式（含日期函數）、轉換、合併檔案、匯入、專案檔、表格排版。

SPSS 基準比對的範圍是有公開 SPSS 輸出可查的分析；重複量數、因素分析、信度等尚無公開基準可對照，
已知差異整理在 `docs/差異清單.md`。

### 瀏覽器與效能（2026-12-09 量測，本機）

| 項目 | 結果 |
| --- | --- |
| 瀏覽器 | Chrome 158、Edge 158、Firefox 159、WebKit 27.2（Safari 的引擎）：載入、選單、拖放、分析、圖表、標題修改、Word 匯出皆通過 |
| 統計引擎就緒 | 3.6–4.7 秒（本機；線上首次使用另需下載約 55 MB，之後由瀏覽器快取） |
| 50,000 列捲動 | 每幀中位數 16.7 ms、第 95 百分位 17.2 ms（60 fps）；畫面上只保留約 400 個儲存格 |
| 10,000 列 × 50 變數的分析 | 描述性統計（10 個變數）1.5 秒、相關（5 個變數）1.0 秒、t 檢定 0.4 秒、單因子變異數分析 0.6 秒、線性迴歸 1.0 秒（規格要求 3 秒內） |

對比度：介面文字與底色的對比皆達 WCAG AA（4.5:1 以上），表單控制項邊框達 3:1。
螢幕報讀軟體的實機測試與課堂試用尚未進行。

## 部署

推送到 `main` 後由 GitHub Actions（`.github/workflows/pages.yml`）建置並部署到 GitHub Pages。
GitHub Pages 無法設定跨來源隔離標頭，webR 會自動改用 PostMessage 通道，功能相同。

## 授權

尚未決定（規格書待決事項）。jmv 為 GPL (>= 2)，本專案散布時內含 jmv 與其相依套件的編譯檔，選擇授權時須與其相容。
