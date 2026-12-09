// 變異數分析的分析定義。
import type { Role } from '../../engine/types';
import type { AnalysisDef } from '../types';
import { FAC, NUM, b, defaultBuild, need, q, vars } from './common';

export const ANOVA: AnalysisDef[] = [
  // -------------------------------------------------------------- 變異數分析
  {
    id: 'anovaOneW',
    menu: '變異數分析',
    title: '單因子變異數分析',
    titleEn: 'One-Way ANOVA',
    fn: 'anovaOneW',
    phase: 1,
    slots: [
      { name: 'deps', label: '依變數', multiple: true, ...NUM },
      { name: 'group', label: '分組變數（因子）', multiple: false, ...FAC },
    ],
    options: [
      b('fishers', "Fisher's F（假設變異數相等）", true, '檢定'),
      b('welchs', "Welch's F（不假設變異數相等）", true, '檢定'),
      b('desc', '組別描述統計', true, '附加統計量'),
      b('descPlot', '平均數圖', false, '附加統計量'),
      b('eqv', '變異數同質性檢定 Levene', true, '假設檢查'),
      b('norm', '常態性檢定 Shapiro-Wilk', false, '假設檢查'),
      b('qq', 'Q-Q 圖', false, '假設檢查'),
      {
        name: 'phMethod',
        type: 'choice',
        label: '事後比較',
        default: 'none',
        choices: [
          { value: 'none', label: '不做' },
          { value: 'tukey', label: 'Tukey（變異數相等）' },
          { value: 'gamesHowell', label: 'Games-Howell（變異數不等）' },
        ],
        group: '事後比較',
      },
      b('phMeanDif', '平均差', true, '事後比較', 'phMethod!=none'),
      b('phSig', '顯著性 p 值', true, '事後比較', 'phMethod!=none'),
      b('phTest', '檢定統計量與自由度', false, '事後比較', 'phMethod!=none'),
      b('phFlag', '標示顯著的比較', false, '事後比較', 'phMethod!=none'),
      {
        name: 'phExtra',
        type: 'multi',
        label: '其他事後比較（假設變異數相等）',
        default: [],
        choices: [
          { value: 'lsd', label: 'LSD（不校正）' },
          { value: 'bonferroni', label: 'Bonferroni' },
          { value: 'sidak', label: 'Sidak' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'snk', label: 'S-N-K（同質子集）' },
          { value: 'duncan', label: 'Duncan（同質子集）' },
          { value: 'dunnett', label: 'Dunnett（各組與控制組比較）' },
        ],
        group: '事後比較',
      },
      {
        name: 'dunnettRef',
        type: 'choice',
        label: 'Dunnett 的控制組',
        default: 'last',
        choices: [
          { value: 'last', label: '最後一組' },
          { value: 'first', label: '第一組' },
        ],
        group: '事後比較',
      },
    ],
    build(o) {
      const built = defaultBuild(this, o, {}, ['phExtra', 'dunnettRef']);
      const extra = (o.opts.phExtra as string[] | undefined) ?? [];
      if (built.kind === 'jmv' && extra.length)
        built.req.extra = [{ fn: 'posthoc', args: { deps: vars(o, 'deps'), group: vars(o, 'group')[0], methods: extra, dunnettRef: o.opts.dunnettRef ?? 'last' } }];
      return built;
    },
    syntaxExtra: (o) => {
      const extra = (o.opts.phExtra as string[] | undefined) ?? [];
      const g = vars(o, 'group')[0];
      return vars(o, 'deps')
        .flatMap((y) =>
          extra.map((m) =>
            m === 'snk' || m === 'duncan'
              ? `# ${m === 'snk' ? 'S-N-K' : 'Duncan'} 同質子集：R 沒有內建函數，本系統以 ptukey() 依 SPSS 的定義計算（調和平均數樣本數）`
              : m === 'dunnett'
                ? `local({ d <- data.frame(y = data[[${q(y)}]], g = factor(data[[${q(g)}]])); summary(multcomp::glht(aov(y ~ g, d), linfct = multcomp::mcp(g = "Dunnett"))) })  # Dunnett（multcomp 以第一組為控制組）`
                : m === 'lsd' || m === 'bonferroni'
              ? `pairwise.t.test(data[[${q(y)}]], data[[${q(g)}]], p.adjust.method = "${m === 'lsd' ? 'none' : 'bonferroni'}")  # ${m === 'lsd' ? 'LSD' : 'Bonferroni'}`
              : m === 'scheffe'
                ? `local({ d <- data.frame(y = data[[${q(y)}]], g = factor(data[[${q(g)}]])); pairs(emmeans::emmeans(aov(y ~ g, d), "g"), adjust = "scheffe") })  # Scheffé`
                : `local({ d <- data.frame(y = data[[${q(y)}]], g = factor(data[[${q(g)}]])); pairs(emmeans::emmeans(aov(y ~ g, d), "g"), adjust = "sidak") })  # Sidak`,
          ),
        )
        .join('\n');
    },
    explain:
      '比較三組以上的平均數。F 檢定顯著（p < .05）只表示至少有一組不同，需再用事後比較找出哪幾組之間有差異。LSD 不校正多重比較，最容易顯著；Bonferroni 與 Scheffé 較保守。S-N-K 與 Duncan 以「同質子集」呈現：列在同一欄的組別彼此沒有顯著差異。Dunnett 只比較各組與控制組。',
  },
  {
    id: 'anova',
    menu: '變異數分析',
    title: '多因子變異數分析／共變數分析',
    titleEn: 'ANOVA / ANCOVA',
    fn: 'ANOVA',
    phase: 2,
    slots: [
      { name: 'dep', label: '依變數', multiple: false, ...NUM },
      { name: 'factors', label: '固定因子', multiple: true, ...FAC },
      { name: 'covs', label: '共變數（放入即為 ANCOVA）', multiple: true, ...NUM, optional: true },
    ],
    options: [
      b('interactions', '包含因子間的交互作用', true, '模型'),
      {
        name: 'ss',
        type: 'choice',
        label: '平方和類型',
        default: '3',
        choices: [
          { value: '1', label: '型 I' },
          { value: '2', label: '型 II' },
          { value: '3', label: '型 III（與 SPSS 預設相同）' },
        ],
        group: '模型',
      },
      b('modelTest', '整體模型檢定', false, '模型'),
      {
        name: 'effectSize',
        type: 'multi',
        label: '效果量',
        default: ['partEta'],
        choices: [
          { value: 'eta', label: 'η²' },
          { value: 'partEta', label: '偏 η²' },
          { value: 'omega', label: 'ω²' },
        ],
        group: '效果量',
      },
      b('homo', '變異數同質性檢定 Levene', false, '假設檢查'),
      b('norm', '殘差常態性檢定', false, '假設檢查'),
      b('qq', '殘差 Q-Q 圖', false, '假設檢查'),
      b('postHoc', '對每個因子做事後比較', false, '事後比較'),
      {
        name: 'postHocCorr',
        type: 'multi',
        label: '校正方法',
        default: ['tukey'],
        choices: [
          { value: 'none', label: '不校正' },
          { value: 'tukey', label: 'Tukey' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'bonf', label: 'Bonferroni' },
          { value: 'holm', label: 'Holm' },
        ],
        group: '事後比較',
        enabledIf: 'postHoc',
      },
      b('emm', '估計邊際平均數', false, '估計邊際平均數'),
      b('emmInteraction', '包含因子組合（交互作用）的邊際平均數', false, '估計邊際平均數', 'emm'),
      b('emmPlots', '邊際平均數圖', true, '估計邊際平均數', 'emm'),
      b('emmTables', '邊際平均數表', true, '估計邊際平均數', 'emm'),
    ],
    build(o) {
      const dep = vars(o, 'dep');
      const factors = vars(o, 'factors');
      const covs = vars(o, 'covs');
      const bad = need(dep.length === 1, '請指定「依變數」') ?? need(factors.length >= 1, '請指定至少一個「固定因子」');
      if (bad) return bad;
      const roles: Record<string, Role> = { [dep[0]]: 'numeric' };
      factors.forEach((f) => (roles[f] = 'factor'));
      covs.forEach((c) => (roles[c] = 'numeric'));
      const g = <T,>(k: string, d: T): T => (o.opts[k] as T) ?? d;
      const args: Record<string, unknown> = {
        dep: dep[0],
        factors,
        ss: g('ss', '3'),
        modelTest: g('modelTest', false),
        effectSize: g('effectSize', ['partEta']),
        homo: g('homo', false),
        norm: g('norm', false),
        qq: g('qq', false),
      };
      if (covs.length) args.covs = covs;
      if (!g('interactions', true)) args.modelTerms = [...factors, ...covs].map((t) => [t]);
      if (g('postHoc', false)) {
        args.postHoc = factors.map((f) => [f]);
        const corr = g('postHocCorr', ['tukey']);
        args.postHocCorr = corr.length ? corr : ['tukey'];
      }
      if (g('emm', false)) {
        args.emMeans = factors.map((f) => [f]);
        if (g('emmInteraction', false) && factors.length >= 2) (args.emMeans as string[][]).push(factors.slice(0, 3));
        args.emmPlots = g('emmPlots', true);
        args.emmTables = g('emmTables', true);
      } else {
        args.emmPlots = false;
      }
      return { kind: 'jmv', req: { fn: covs.length ? 'ancova' : 'ANOVA', args, roles } };
    },
    explain:
      '同時檢驗多個因子的主要效果與交互作用。交互作用顯著時，主要效果的解釋須保留，應進一步檢視單純主要效果。放入共變數即為共變數分析 (ANCOVA)。',
  },
  {
    id: 'anovaRM',
    menu: '變異數分析',
    title: '重複量數變異數分析',
    titleEn: 'Repeated Measures ANOVA',
    fn: 'anovaRM',
    phase: 2,
    slots: [
      { name: 'rmVars', label: '重複量數（依測量順序放入）', multiple: true, ...NUM, min: 2 },
      { name: 'bs', label: '受試者間因子', multiple: true, ...FAC, optional: true },
    ],
    options: [
      { name: 'rmLabel', type: 'text', label: '受試者內因子名稱', default: '測量', group: '模型' },
      {
        name: 'effectSize',
        type: 'multi',
        label: '效果量',
        default: ['partEta'],
        choices: [
          { value: 'eta', label: 'η²' },
          { value: 'partEta', label: '偏 η²' },
          { value: 'ges', label: '廣義 η²' },
          { value: 'omega', label: 'ω²' },
        ],
        group: '效果量',
      },
      b('spherTests', 'Mauchly 球形檢定', true, '假設檢查'),
      {
        name: 'spherCorr',
        type: 'multi',
        label: '球形校正',
        default: ['none', 'GG', 'HF'],
        choices: [
          { value: 'none', label: '不校正' },
          { value: 'GG', label: 'Greenhouse-Geisser' },
          { value: 'HF', label: 'Huynh-Feldt' },
        ],
        group: '假設檢查',
      },
      b('leveneTest', '變異數同質性檢定 Levene', false, '假設檢查'),
      b('postHoc', '受試者內因子的事後比較', false, '事後比較'),
      {
        name: 'postHocCorr',
        type: 'multi',
        label: '校正方法',
        default: ['bonf'],
        choices: [
          { value: 'none', label: '不校正' },
          { value: 'tukey', label: 'Tukey' },
          { value: 'scheffe', label: 'Scheffé' },
          { value: 'bonf', label: 'Bonferroni' },
          { value: 'holm', label: 'Holm' },
        ],
        group: '事後比較',
        enabledIf: 'postHoc',
      },
      b('emm', '估計邊際平均數', false, '估計邊際平均數'),
      b('emmPlots', '邊際平均數圖', true, '估計邊際平均數', 'emm'),
      b('emmTables', '邊際平均數表', true, '估計邊際平均數', 'emm'),
      b('groupSumm', '樣本數摘要', false, '附加統計量'),
    ],
    build(o) {
      const rmVars = vars(o, 'rmVars');
      const bs = vars(o, 'bs');
      const bad = need(rmVars.length >= 2, '「重複量數」至少需要 2 個變數');
      if (bad) return bad;
      const g = <T,>(k: string, d: T): T => (o.opts[k] as T) ?? d;
      const label = String(g('rmLabel', '測量')).trim() || '測量';
      const roles: Record<string, Role> = {};
      rmVars.forEach((v) => (roles[v] = 'numeric'));
      bs.forEach((v) => (roles[v] = 'factor'));
      const corr = g('spherCorr', ['none', 'GG', 'HF']);
      const args: Record<string, unknown> = {
        rm: [{ label, levels: rmVars }],
        rmCells: rmVars.map((v) => ({ measure: v, cell: [v] })),
        // rmTerms 只列受試者內的項；與受試者間因子的交互作用由 jmv 自動加入
        rmTerms: [[label]],
        effectSize: g('effectSize', ['partEta']),
        spherTests: g('spherTests', true),
        spherCorr: corr.length ? corr : ['none'],
        leveneTest: g('leveneTest', false) && bs.length > 0,
        groupSumm: g('groupSumm', false),
      };
      if (bs.length) {
        args.bs = bs;
        // 完整因子設計：受試者間因子的所有主要效果與交互作用
        const combos: string[][] = [];
        const n = bs.length;
        for (let mask = 1; mask < 1 << n; mask++) combos.push(bs.filter((_, i) => mask & (1 << i)));
        combos.sort((a, c) => a.length - c.length);
        args.bsTerms = combos;
      }
      if (g('postHoc', false)) {
        args.postHoc = [[label]];
        const pc = g('postHocCorr', ['bonf']);
        args.postHocCorr = pc.length ? pc : ['bonf'];
      }
      if (g('emm', false)) {
        args.emMeans = [[label]];
        args.emmPlots = g('emmPlots', true);
        args.emmTables = g('emmTables', true);
      } else {
        args.emmPlots = false;
      }
      return { kind: 'jmv', req: { fn: 'anovaRM', args, roles } };
    },
    explain:
      '比較同一批受試者在三次以上測量的平均數。Mauchly 檢定顯著（p < .05）表示違反球形假設，應改看 Greenhouse-Geisser 或 Huynh-Feldt 校正後的結果。',
  },
];
