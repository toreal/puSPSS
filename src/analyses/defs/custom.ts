// jmv 沒有、由 R 端自行實作的分析的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { ALL, FAC, NUM, b, ciWidth, defaultBuild, need, rValue, vars } from './common';

export const CUSTOM: AnalysisDef[] = [
  // ------------------------------------------- jmv 沒有的分析（runtime.R 自行實作）
  {
    id: 'stepReg',
    menu: '相關與迴歸',
    title: '線性迴歸（逐步選取）',
    titleEn: 'Stepwise Regression',
    fn: 'stepreg',
    pkg: 'pu',
    rName: 'stats::lm（逐步選取）',
    phase: 2,
    slots: [
      { name: 'dep', label: '依變數', multiple: false, ...NUM },
      { name: 'forced', label: '區塊 1：強迫進入的自變數（選填）', multiple: true, ...NUM, optional: true, hint: '這些變數先以「輸入法」進入模型，之後不會被移除（階層式的逐步迴歸）。' },
      { name: 'covs', label: '逐步選取的候選自變數（連續）', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: '逐步選取的候選自變數（類別）', multiple: true, ...FAC, optional: true, hint: '自動編成虛擬變數（以第一個類別為參照組），每個虛擬變數各自進出模型。' },
    ],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: '選取方法',
        default: 'stepwise',
        choices: [
          { value: 'stepwise', label: '逐步法 Stepwise' },
          { value: 'forward', label: '向前選取法 Forward' },
          { value: 'backward', label: '向後消去法 Backward' },
        ],
        group: '選取方法',
      },
      { name: 'pin', type: 'number', label: '進入的 F 機率 (PIN)', default: 0.05, min: 0.001, max: 0.99, step: 0.01, group: '選取方法', enabledIf: 'method!=backward' },
      { name: 'pout', type: 'number', label: '移除的 F 機率 (POUT)', default: 0.1, min: 0.001, max: 0.99, step: 0.01, group: '選取方法', enabledIf: 'method!=forward' },
      b('excluded', '各步驟未納入的變數', true, '統計量'),
      b('ci', '係數的信賴區間', false, '統計量'),
      ciWidth('統計量'),
      b('collin', '共線性診斷 VIF、允差', false, '統計量'),
    ],
    build(o) {
      const built = defaultBuild(this, o);
      if (built.kind !== 'jmv') return built;
      const pin = Number(o.opts.pin ?? 0.05), pout = Number(o.opts.pout ?? 0.1);
      const dep = vars(o, 'dep')[0];
      const forced = vars(o, 'forced'), cands = [...vars(o, 'covs').filter((v) => !forced.includes(v)), ...vars(o, 'factors')];
      if ([...forced, ...cands].includes(dep)) return { kind: 'incomplete', message: '依變數不能同時是自變數' };
      if (cands.length < 1) return { kind: 'incomplete', message: '請指定至少一個逐步選取的候選自變數' };
      if ((o.opts.method ?? 'stepwise') === 'stepwise' && pin > pout) return { kind: 'incomplete', message: '進入的機率 (PIN) 不可大於移除的機率 (POUT)' };
      return built;
    },
    syntax: (o) => {
      const m = String(o.opts.method ?? 'stepwise');
      const y = vars(o, 'dep')[0];
      const xs = [...vars(o, 'forced'), ...vars(o, 'covs'), ...vars(o, 'factors')];
      return [
        `# SPSS 的逐步選取以 F 的機率為準（PIN = ${o.opts.pin ?? 0.05}、POUT = ${o.opts.pout ?? 0.1}）；`,
        '# R 內建的 step() 以 AIC 為準，兩者選出的模型可能不同。以下用 add1／drop1 的 F 檢定逐步檢視：',
        `d <- na.omit(data[, ${rValue([y, ...xs])}])`,
        `full <- lm(${'`' + y + '`'} ~ ., data = d)`,
        `null <- lm(${'`' + y + '`'} ~ 1, data = d)`,
        m === 'backward' ? 'drop1(full, test = "F")   # 移除 p 值最大且 >= POUT 的變數，重複到沒有可移除的為止' : 'add1(null, scope = formula(full), test = "F")   # 加入 p 值最小且 <= PIN 的變數，重複到沒有可加入的為止',
      ].join('\n');
    },
    explain:
      '由程式依統計標準自動挑選自變數。逐步法每一步加入 p 值最小（且小於進入標準）的變數，再檢查已在模型中的變數是否該移除。「模型摘要」的每一列是一個步驟，R² 改變量表示該步驟新增的解釋力。逐步選取容易挑到偶然顯著的變數，結果宜以理論或另一批資料驗證。',
  },
  {
    id: 'discrim',
    menu: '分類',
    title: '區別分析',
    titleEn: 'Discriminant Analysis',
    fn: 'discrim',
    pkg: 'pu',
    rName: 'MASS::lda（典型區別函數）',
    phase: 2,
    slots: [
      { name: 'group', label: '分組變數', multiple: false, ...FAC },
      { name: 'vars', label: '自變數（區別變數）', multiple: true, ...NUM },
    ],
    options: [
      {
        name: 'method',
        type: 'choice',
        label: '方法',
        default: 'enter',
        choices: [
          { value: 'enter', label: '一起輸入自變數' },
          { value: 'stepwise', label: "逐步法（Wilks' lambda）" },
        ],
        group: '方法',
      },
      { name: 'fin', type: 'number', label: '進入的 F 值', default: 3.84, min: 0.01, max: 100, step: 0.01, group: '方法', enabledIf: 'method=stepwise' },
      { name: 'fout', type: 'number', label: '移除的 F 值', default: 2.71, min: 0, max: 100, step: 0.01, group: '方法', enabledIf: 'method=stepwise' },
      b('means', '各組的平均數與標準差', true, '統計量'),
      b('univ', '各組平均數相等的檢定（單變量 ANOVA）', true, '統計量'),
      b('boxM', "Box's M 共變數矩陣相等性檢定", false, '統計量'),
      b('structure', '結構矩陣', true, '統計量'),
      b('unstd', '未標準化的函數係數', false, '統計量'),
      b('fisher', "Fisher's 線性區別（分類）函數係數", false, '統計量'),
      b('classify', '分類結果', true, '分類'),
      b('loo', '逐一剔除（交叉驗證）的分類結果', false, '分類', 'classify'),
      {
        name: 'prior',
        type: 'choice',
        label: '事前機率',
        default: 'equal',
        choices: [
          { value: 'equal', label: '所有組別相等' },
          { value: 'size', label: '依各組的人數計算' },
        ],
        group: '分類',
        enabledIf: 'classify',
      },
      b('plot', '區別函數分數圖', false, '圖表'),
    ],
    syntax: (o) =>
      [
        `d <- na.omit(data[, ${rValue([vars(o, 'group')[0], ...vars(o, 'vars')])}])`,
        `fit <- MASS::lda(factor(${'`' + vars(o, 'group')[0] + '`'}) ~ ., data = d${(o.opts.prior ?? 'equal') === 'equal' ? ', prior = rep(1 / nlevels(factor(d[[1]])), nlevels(factor(d[[1]])))' : ''})`,
        'fit$scaling                      # 未標準化的典型區別函數係數',
        'table(d[[1]], predict(fit)$class) # 分類結果',
      ].join('\n'),
    explain:
      '找出最能區分各組的變數線性組合（區別函數）。Wilks\' Λ 的卡方檢定顯著，表示區別函數能有效區分組別；標準化係數與結構矩陣的絕對值愈大，該變數對區分各組愈重要；「分類結果」是用區別函數把每個觀察值重新分組後的正確率；用同一批資料建立函數又拿來分類會高估正確率，「逐一剔除」的結果較接近用在新資料時的表現。',
  },
  {
    id: 'mixed',
    menu: '變異數分析',
    title: '線性混合模型',
    titleEn: 'Linear Mixed Model',
    fn: 'mixed',
    pkg: 'pu',
    rName: 'lmerTest::lmer',
    phase: 2,
    slots: [
      { name: 'dep', label: '依變數', multiple: false, ...NUM },
      { name: 'cluster', label: '集群（受試者／群組）變數', multiple: false, accepts: ALL, role: 'factor', hint: '例如學生編號（重複量數）或班級（多層次資料）；每一群有各自的隨機截距。' },
      { name: 'covs', label: '共變數（連續的固定效果）', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: '因子（類別的固定效果）', multiple: true, ...FAC, optional: true },
      { name: 'slopes', label: '隨機斜率（選填）', multiple: true, ...NUM, optional: true, hint: '放入的變數會同時當作共變數，並允許它的斜率隨集群而不同。' },
      { name: 'cluster2', label: '第二個隨機因子（選填）', multiple: false, accepts: ALL, role: 'factor', optional: true, hint: '另一個分群變數的隨機截距，例如學生同時巢套在班級與學校，或交叉於題目。' },
      { name: 'repeated', label: '重複量數的時間變數（選填）', multiple: false, accepts: ALL, role: 'factor', optional: true, hint: '搭配下方的「重複量數的共變數結構」；每位受試者在每個時間點只能有一筆資料。' },
    ],
    options: [
      {
        name: 'inter',
        type: 'choice',
        label: '固定效果的交互作用',
        default: 'none',
        choices: [
          { value: 'none', label: '只有主效果' },
          { value: 'factors', label: '因子之間的所有交互作用' },
          { value: 'all2', label: '所有二因子交互作用（含共變數）' },
        ],
        group: '模型',
      },
      {
        name: 'covtype',
        type: 'choice',
        label: '重複量數的共變數結構',
        default: 'none',
        choices: [
          { value: 'none', label: '不指定（隨機截距模型）' },
          { value: 'cs', label: '複合對稱 CS' },
          { value: 'ar1', label: '一階自我迴歸 AR(1)' },
          { value: 'un', label: '非結構化 UN' },
        ],
        group: '模型',
      },
      b('reml', '以限制最大概似法 (REML) 估計', true, '估計'),
      b('ci', '固定效果的信賴區間', false, '統計量'),
      ciWidth('統計量'),
      b('icc', '組內相關係數 ICC', true, '統計量'),
    ],
    build(o) {
      const dep = vars(o, 'dep'), cluster = vars(o, 'cluster');
      const slopes = vars(o, 'slopes');
      const covs = [...new Set([...vars(o, 'covs'), ...slopes])];
      const factors = vars(o, 'factors');
      const bad = need(dep.length === 1, '請指定「依變數」') ?? need(cluster.length === 1, '請指定「集群（受試者／群組）變數」');
      if (bad) return bad;
      if ([...covs, ...factors].includes(cluster[0])) return { kind: 'incomplete', message: '集群變數不能同時是固定效果' };
      const roles: Record<string, Role> = { [dep[0]]: 'numeric', [cluster[0]]: 'factor' };
      covs.forEach((v) => (roles[v] = 'numeric'));
      factors.forEach((v) => (roles[v] = 'factor'));
      const args: Record<string, unknown> = { dep: dep[0], cluster: cluster[0], reml: o.opts.reml ?? true, ci: o.opts.ci ?? false, ciWidth: o.opts.ciWidth ?? 95, icc: o.opts.icc ?? true, inter: o.opts.inter ?? 'none' };
      if (covs.length) args.covs = covs;
      if (factors.length) args.factors = factors;
      if (slopes.length) args.slopes = slopes;
      const c2 = vars(o, 'cluster2')[0], rep = vars(o, 'repeated')[0], covtype = String(o.opts.covtype ?? 'none');
      if (covtype !== 'none' && !rep) return { kind: 'incomplete', message: '指定共變數結構時，請放入「重複量數的時間變數」' };
      if (rep && covtype !== 'none') {
        if (rep === cluster[0]) return { kind: 'incomplete', message: '時間變數不能與集群變數相同' };
        if (!roles[rep]) roles[rep] = 'factor';
        args.repeated = rep;
        args.covtype = covtype;
      } else if (c2 && c2 !== cluster[0]) {
        if ([...covs, ...factors].includes(c2)) return { kind: 'incomplete', message: '隨機因子不能同時是固定效果' };
        roles[c2] = 'factor';
        args.cluster2 = c2;
      }
      return { kind: 'jmv', req: { fn: 'mixed', args, roles, pkg: 'pu' } };
    },
    syntax: (o) => {
      const slopes = vars(o, 'slopes');
      const bq = (v: string) => '`' + v + '`';
      const cs = [...new Set([...vars(o, 'covs'), ...slopes])].map(bq), fs = vars(o, 'factors').map(bq);
      const inter = String(o.opts.inter ?? 'none');
      const rhs =
        inter === 'all2' && cs.length + fs.length > 1
          ? `(${[...cs, ...fs].join(' + ')})^2`
          : [...cs, ...(inter === 'factors' && fs.length > 1 ? [fs.join(' * ')] : fs)].join(' + ') || '1';
      const cl = bq(vars(o, 'cluster')[0]);
      const y = bq(vars(o, 'dep')[0]);
      const rep = vars(o, 'repeated')[0], covtype = String(o.opts.covtype ?? 'none');
      const method = o.opts.reml === false ? 'ML' : 'REML';
      if (rep && covtype !== 'none') {
        const cor = covtype === 'cs' ? `nlme::corCompSymm(form = ~ 1 | ${cl})` : covtype === 'ar1' ? `nlme::corAR1(form = ~ as.integer(factor(${bq(rep)})) | ${cl})` : `nlme::corSymm(form = ~ as.integer(factor(${bq(rep)})) | ${cl})`;
        return [
          `m <- nlme::gls(${y} ~ ${rhs}, data = data, correlation = ${cor}${covtype === 'un' ? `, weights = nlme::varIdent(form = ~ 1 | ${bq(rep)})` : ''}, method = "${method}", na.action = na.omit)`,
          'summary(m); anova(m, type = "marginal")',
        ].join('\n');
      }
      const c2 = vars(o, 'cluster2')[0];
      return [
        `m <- lmerTest::lmer(${y} ~ ${rhs} + (1${slopes.map((v) => ' + ' + bq(v)).join('')} | ${cl})${c2 ? ` + (1 | ${bq(c2)})` : ''}, data = data, REML = ${method === 'REML' ? 'TRUE' : 'FALSE'})`,
        'summary(m); anova(m, type = 3)',
      ].join('\n');
    },
    explain:
      '資料有巢套結構（同一個人重複測量、學生巢套在班級）時，同一群的觀察值彼此不獨立，一般的迴歸會低估標準誤。混合模型為每一群加入隨機截距來處理這個問題。「固定效果」的解讀與迴歸相同；ICC 表示依變數的變異有多少比例來自群與群之間的差異。',
  },
  {
    id: 'survKM',
    menu: '存活分析',
    title: 'Kaplan-Meier 存活分析',
    titleEn: 'Kaplan-Meier',
    fn: 'km',
    pkg: 'pu',
    rName: 'survival::survfit',
    phase: 2,
    slots: [
      { name: 'time', label: '時間', multiple: false, ...NUM },
      { name: 'status', label: '狀態（事件是否發生）', multiple: false, accepts: ALL, numericOnly: true, role: 'numeric', hint: '數值變數；在下方指定代表「事件發生」的數值，其餘視為設限。' },
      { name: 'group', label: '因子（比較各組）', multiple: false, ...FAC, optional: true },
      { name: 'strata', label: '分層變數（選填）', multiple: false, ...FAC, optional: true, hint: '各組的比較會在每一層內進行，再合併各層的結果。' },
    ],
    options: [
      { name: 'event', type: 'number', label: '代表事件發生的數值', default: 1, step: 1, group: '事件' },
      {
        name: 'tests',
        type: 'multi',
        label: '各組存活分配的比較',
        default: ['logrank'],
        choices: [
          { value: 'logrank', label: 'Log Rank' },
          { value: 'breslow', label: 'Breslow' },
          { value: 'tarone', label: 'Tarone-Ware' },
        ],
        group: '比較因子',
      },
      b('pairwise', '成對比較各組', false, '比較因子'),
      b('table', '存活表', false, '統計量'),
      b('plot', '存活函數圖', true, '圖表'),
      b('ciPlot', '圖上顯示 95% 信賴區間', false, '圖表', 'plot'),
      b('censorMarks', '標示設限的觀察值', true, '圖表', 'plot'),
    ],
    syntax: (o) => {
      const g = vars(o, 'group')[0];
      const surv = `survival::Surv(${'`' + vars(o, 'time')[0] + '`'}, ${'`' + vars(o, 'status')[0] + '`'} == ${Number(o.opts.event ?? 1)})`;
      return [`fit <- survival::survfit(${surv} ~ ${g ? '`' + g + '`' : '1'}, data = data)`, 'summary(fit)$table; plot(fit)', ...(g ? [`survival::survdiff(${surv} ~ ${'`' + g + '`'}, data = data)   # Log Rank`] : [])].join('\n');
    },
    explain:
      '估計「到某個時間點還沒發生事件」的機率。還沒發生事件就結束觀察的個案稱為設限，Kaplan-Meier 法能把這些個案在觀察期間提供的資訊納入計算。存活時間的中位數是累積存活機率降到 50% 的時間；Log Rank 檢定顯著表示各組的存活曲線不同。',
  },
  {
    id: 'survCox',
    menu: '存活分析',
    title: 'Cox 迴歸',
    titleEn: 'Cox Regression',
    fn: 'cox',
    pkg: 'pu',
    rName: 'survival::coxph',
    phase: 2,
    slots: [
      { name: 'time', label: '時間', multiple: false, ...NUM },
      { name: 'status', label: '狀態（事件是否發生）', multiple: false, accepts: ALL, numericOnly: true, role: 'numeric' },
      { name: 'covs', label: '共變數（連續）', multiple: true, ...NUM, optional: true },
      { name: 'factors', label: '共變數（類別）', multiple: true, ...FAC, optional: true },
      { name: 'strata', label: '分層變數（選填）', multiple: false, ...FAC, optional: true, hint: '每一層有各自的基準風險函數。' },
      { name: 'tvars', label: '與時間的交互作用 T_ × 共變數（選填）', multiple: true, ...NUM, optional: true, hint: '時間相依共變數：允許這個變數的效果隨時間改變；也用來檢查等比例風險假設。' },
    ],
    options: [
      { name: 'event', type: 'number', label: '代表事件發生的數值', default: 1, step: 1, group: '事件' },
      {
        name: 'method',
        type: 'choice',
        label: '方法',
        default: 'enter',
        choices: [
          { value: 'enter', label: '輸入法 Enter' },
          { value: 'forward', label: '向前逐步（概似比）Forward: LR' },
          { value: 'backward', label: '向後逐步（概似比）Backward: LR' },
        ],
        group: '方法',
      },
      { name: 'pin', type: 'number', label: '進入的機率', default: 0.05, min: 0.001, max: 0.99, step: 0.01, group: '方法', enabledIf: 'method=forward' },
      { name: 'pout', type: 'number', label: '移除的機率', default: 0.1, min: 0.001, max: 0.99, step: 0.01, group: '方法', enabledIf: 'method!=enter' },
      {
        name: 'ref',
        type: 'choice',
        label: '類別共變數的參照組',
        default: 'last',
        choices: [
          { value: 'last', label: '最後一個類別（SPSS 的預設）' },
          { value: 'first', label: '第一個類別' },
        ],
        group: '類別共變數',
      },
      b('ci', '風險比的信賴區間', true, '統計量'),
      ciWidth('統計量'),
      b('plot', '存活函數圖（共變數取平均數）', false, '圖表'),
    ],
    build(o) {
      const built = defaultBuild(this, o);
      if (built.kind !== 'jmv') return built;
      const st = vars(o, 'strata')[0];
      if (st && [...vars(o, 'covs'), ...vars(o, 'factors')].includes(st)) return { kind: 'incomplete', message: '分層變數不能同時是共變數' };
      return need(vars(o, 'covs').length + vars(o, 'factors').length + vars(o, 'tvars').length > 0, '請指定至少一個共變數') ?? built;
    },
    syntax: (o) =>
      `m <- survival::coxph(survival::Surv(${'`' + vars(o, 'time')[0] + '`'}, ${'`' + vars(o, 'status')[0] + '`'} == ${Number(o.opts.event ?? 1)}) ~ ${[...vars(o, 'covs'), ...vars(o, 'factors').map((v) => `factor(\`${v}\`)`)].map((v) => (v.startsWith('factor(') ? v : '`' + v + '`')).join(' + ')}, data = data, ties = "breslow")\nsummary(m)`,
    explain:
      '分析哪些變數會影響事件發生的快慢。風險比 Exp(B) 大於 1 表示該變數每增加一單位，任一時間點發生事件的風險愈高；小於 1 表示風險愈低。類別變數的每個組別都與參照組比較（預設為最後一個類別，與 SPSS 相同）。逐步法由程式依統計標準挑選共變數；T_ × 共變數的係數顯著，表示該變數的效果會隨時間改變（不符合等比例風險假設）。',
  },
];
