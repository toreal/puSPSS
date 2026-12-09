// 把 R / jmv 的錯誤訊息轉成中文，並附上可能原因。

interface Rule {
  re: RegExp;
  msg: (m: RegExpMatchArray) => string;
  hint?: string;
}

const RULES: Rule[] = [
  {
    re: /Grouping variable '(.+)' must have exactly 2 levels/,
    msg: (m) => `分組變數「${m[1]}」必須恰好有兩個組別`,
    hint: '獨立樣本 t 檢定只能比較兩組。三組以上請改用單因子變異數分析，或先用「篩選觀察值」只留下兩組。',
  },
  { re: /PU_NOVAR:(.+)/, msg: (m) => `找不到變數「${m[1]}」`, hint: '變數可能已被刪除或改名，請重新指定。' },
  { re: /PU_NOTNUM:(.+)/, msg: (m) => `變數「${m[1]}」不是數值型，無法放入需要數值的欄位`, hint: '請到變數檢視確認類型，或先重新編碼成數值。' },
  { re: /PU_WEIGHTBIG/, msg: () => '加權後的觀察值超過 1,000,000 個，無法計算', hint: '請確認加權變數是「次數」而不是其他數值（例如身分證字號或金額）。' },
  { re: /PU_SPLITMANY/, msg: () => '分割檔案的組別超過 50 個', hint: '請改用組別較少的分組變數，或到「資料 → 分割檔案」解除分割。' },
  { re: /PU_SPLITEMPTY/, msg: () => '分組變數全部是遺漏值，沒有可分析的觀察值', hint: '請到「資料 → 分割檔案」更換分組變數或解除分割。' },
  { re: /PU_CLUSTFEW/, msg: () => '有效觀察值太少，無法分成指定的集群個數', hint: '請減少集群個數，或檢查遺漏值與篩選條件。數值完全相同的觀察值不能分到不同的集群。' },
  { re: /PU_CLUSTBIG/, msg: () => '階層集群分析最多處理 5,000 個觀察值', hint: '觀察值較多時請改用 K 平均數集群分析，或先篩選觀察值。' },
  { re: /PU_STEPNONE/, msg: () => '沒有任何自變數達到進入模型的標準', hint: '所有候選自變數的 p 值都大於進入標準 (PIN)。可以放寬進入標準，或改用一般的線性迴歸（強迫進入法）。' },
  { re: /PU_STEPFIN/, msg: () => '進入的 F 值必須大於移除的 F 值' },
  { re: /PU_BOXM_SINGULAR/, msg: () => "無法計算 Box's M：有組別的人數不多於變數個數，或共變數矩陣為奇異矩陣" },
  { re: /PU_MEMBERBIG/, msg: () => '觀察值超過 1,000 個，不列出集群成員表', hint: '請按「儲存為新變數」把集群成員存成變數。' },
  { re: /PU_WITHINBIG/, msg: () => '組內連結法最多處理 500 個觀察值', hint: '請改用其他集群方法，或先篩選觀察值。' },
  { re: /PU_SIMMETHOD/, msg: () => 'Ward 法、重心法與中位數法只能搭配距離量數，不能搭配相關或餘弦', hint: '請改用組間連結、組內連結、最近鄰或最遠鄰法，或改選歐氏距離平方。' },
  { re: /PU_SIMVARS/, msg: () => 'Pearson 相關與餘弦至少需要 2 個變數' },
  { re: /PU_SIMCONST/, msg: () => '有觀察值在所有變數上的數值都相同（或全為 0），無法計算相關或餘弦', hint: '請改用距離量數，或先篩選掉這些觀察值。' },
  { re: /PU_REPDUP/, msg: () => '同一位受試者在同一個時間點有超過一筆資料', hint: '請確認「集群（受試者）變數」是受試者編號，且資料是長格式（每人每個時間點一列）。' },
  { re: /PU_NOPRED/, msg: () => '請指定至少一個共變數' },
  { re: /PU_STEPPIN/, msg: () => '進入的機率 (PIN) 不可大於移除的機率 (POUT)' },
  { re: /PU_MIXEDGROUPS/, msg: () => '集群變數必須至少有兩個群組，而且群組數要少於觀察值個數', hint: '每個觀察值各自一群時無法估計隨機效果。重複量數資料請先用「資料 → 重新架構」轉成長格式。' },
  { re: /PU_SURVNEG/, msg: () => '時間變數不可以有負值' },
  { re: /PU_SURVNOEVENT/, msg: () => '沒有任何觀察值發生事件', hint: '請確認「代表事件發生的數值」與狀態變數的編碼一致（例如 1 = 事件發生、0 = 設限）。' },
  { re: /PU_CHARTNEEDY/, msg: () => '這個統計量需要指定 Y 軸（摘要）變數', hint: '要畫次數或百分比時，請把統計量改成次數或百分比。' },
  { re: /PU_AXISRANGE/, msg: () => '座標軸的最大值必須大於最小值', hint: '請到圖表設定的「外觀」修改座標軸範圍，或留空讓系統自動決定。' },
  { re: /PU_FEWDATA/, msg: () => '有效資料筆數不足，無法繪圖', hint: '請檢查篩選條件與遺漏值設定。' },
  {
    re: /No observations remain|contains? (only|all) missing|0 (non-NA|rows)|dataset contains 0 rows|no non-missing/i,
    msg: () => '排除遺漏值後沒有可分析的觀察值',
    hint: '請檢查篩選條件與各變數的遺漏值設定。',
  },
  {
    re: /not enough ['"x y]* ?observations|need at least \d+ observations|sample size must be|too few/i,
    msg: () => '樣本數太少，無法進行這項分析',
    hint: '每一組至少需要 2 個有效觀察值。',
  },
  {
    re: /must have (at least )?(2|two)( or more)? levels|contrasts can be applied only to factors with 2 or more levels/i,
    msg: () => '分組變數（因子）至少要有兩個組別',
    hint: '篩選或遺漏值可能讓某個因子只剩一組。',
  },
  {
    re: /dependent variable.*must have (exactly )?2 levels|must have 2 levels/i,
    msg: () => '依變數必須恰好有兩個類別',
    hint: '二元邏輯斯迴歸的依變數只能有兩個類別。',
  },
  { re: /data are essentially constant|essentially constant|variance is zero|zero variance|standard deviation is zero/i, msg: () => '變數的變異數為零（所有數值都相同），無法計算', hint: '請檢查該變數的數值是否全部相同。' },
  { re: /singular|not positive definite|computationally singular|rank deficien/i, msg: () => '資料矩陣為奇異矩陣，無法求解', hint: '可能有變數完全共線（例如兩個變數完全相同，或一個變數是其他變數的總和），請移除多餘的變數。' },
  { re: /ratio.*length|number of.*ratio|Ratio/i, msg: () => '期望比例的個數必須與類別數相同', hint: '請依類別順序輸入每一類的比例，例如三個類別輸入 1,1,2。' },
  { re: /infinite or missing values|NA\/NaN\/Inf/i, msg: () => '資料中含有無法計算的數值（無限大或遺漏值）', hint: '請檢查資料與遺漏值設定。' },
  { re: /evaluation nested too deeply|stack/i, msg: () => '計算超出瀏覽器內 R 的資源限制', hint: '請減少變數個數後再試一次。' },
  { re: /at least (\d+) variables|requires at least/i, msg: () => '放入的變數個數不足', hint: '請多放入幾個變數。' },
];

export interface FriendlyError {
  message: string;
  hint?: string;
  original: string;
}

export function friendlyError(original: string): FriendlyError {
  for (const r of RULES) {
    const m = original.match(r.re);
    if (m) return { message: r.msg(m), hint: r.hint, original };
  }
  return {
    message: '分析無法完成',
    hint: '請檢查放入的變數類型、測量尺度與遺漏值設定是否符合這項分析的要求。',
    original,
  };
}

const WARNINGS: [RegExp, string][] = [
  [/PU_WEIGHT_DIRECT/, '加權變數含有非整數的值：這項分析改由本系統直接以加權值計算（與 SPSS 相同的定義：個數為加權值的總和），只列出主要的統計量，對話框的其他選項（圖表、事後比較、假設檢查等）不適用。'],
  [/PU_WEIGHT_ROUNDED/, '加權變數含有非整數的值。這項分析無法直接使用小數加權，已把每個觀察值的加權值四捨五入成整數（SPSS 會直接使用小數，結果可能略有不同）。'],
  [/PU_WEIGHT_CELLS/, '加權變數含有非整數的值，已把每個儲存格（類別組合）的加權次數加總後四捨五入，與 SPSS 交叉表的預設作法相同。'],
  [/PU_KM_MAXIT/, 'K 平均數在最大迭代次數內尚未收斂（集群中心仍在移動），可調高最大迭代次數。'],
  [/boundary \(singular\) fit|singular/i, '混合模型的適配結果為奇異（某個隨機效果的變異數估計為 0），模型可能過於複雜。'],
  [/failed to converge|convergence code/i, '模型未收斂，結果可能不可靠；可嘗試把連續變數標準化或簡化模型。'],
  [/Quick-TRANSfer stage steps exceeded|did not converge in \d+ iterations/i, 'K 平均數演算法在迭代上限內未收斂，分群結果可能不穩定，請嘗試不同的集群個數或先將變數標準化。'],
  [/ultra-Heywood/i, '偵測到 Heywood 個案（共同性大於 1），因素解可能不適當，請謹慎解讀或減少因素個數。'],
  [/Chi-squared approximation may be incorrect/i, '部分儲存格的期望次數過小，χ² 近似可能不準確。'],
  [/cannot compute exact p-value with ties/i, '資料中有同分，無法計算精確 p 值，改用常態近似。'],
  [/fitted probabilities numerically 0 or 1/i, '模型出現完全分離：某些自變數幾乎可完美預測依變數，係數估計不可靠。'],
  [/did not converge/i, '演算法未收斂，結果可能不可靠。'],
  [/Omega_h|omega/i, ''],
  [/Matrix was not positive definite|smoothing/i, '相關矩陣非正定，已進行平滑處理。'],
];

export function friendlyWarning(w: string): string | null {
  for (const [re, zh] of WARNINGS) if (re.test(w)) return zh || null;
  return w;
}
