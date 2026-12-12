// 「該用哪一種分析？」的引導：幾個問題導向建議的分析。文字都是英文鍵，顯示時再以 tx() 翻譯。
export interface ChooserOption {
  label: string;
  hint?: string;
  /** 下一個問題 */
  next?: ChooserNode;
  /** 建議的分析（分析定義的 id），第一個是主要建議 */
  pick?: string[];
  /** 建議旁的補充說明 */
  note?: string;
}

export interface ChooserNode {
  question: string;
  options: ChooserOption[];
}

export const CHOOSER: ChooserNode = {
  question: 'What do you want to find out?',
  options: [
    {
      label: 'Describe a variable',
      hint: 'What does its distribution look like?',
      next: {
        question: 'What kind of variable is it?',
        options: [
          { label: 'Continuous (scores, measurements)', pick: ['descriptives', 'chartHist'], note: 'Look at the mean, the standard deviation and the shape of the histogram.' },
          { label: 'Categorical (groups, yes/no, ratings)', pick: ['frequencies', 'chartBar'], note: 'Look at the count and percent of each category.' },
        ],
      },
    },
    {
      label: 'Compare means',
      hint: 'Do groups or occasions differ on a continuous variable?',
      next: {
        question: 'What are you comparing?',
        options: [
          { label: 'One group against a known value', pick: ['ttestOneS'] },
          {
            label: 'Two separate groups of people',
            pick: ['ttestIS'],
            note: 'If the dependent variable is ordinal or clearly not normal, tick the Mann-Whitney U test in the dialog.',
          },
          {
            label: 'The same people measured twice',
            hint: 'For example a pretest and a posttest',
            pick: ['ttestPS'],
            note: 'If the differences are clearly not normal, tick the Wilcoxon signed-rank test in the dialog.',
          },
          {
            label: 'Three or more separate groups',
            pick: ['anovaOneW', 'anovaNP'],
            note: 'Use the Kruskal-Wallis test if the dependent variable is ordinal or clearly not normal.',
          },
          {
            label: 'The same people measured three or more times',
            pick: ['anovaRM', 'anovaRMNP'],
            note: 'Use the Friedman test if the dependent variable is ordinal or clearly not normal.',
          },
          { label: 'Groups formed by two or more factors', hint: 'For example gender × region', pick: ['anova'], note: 'This also tests whether the factors interact.' },
        ],
      },
    },
    {
      label: 'Examine a relationship',
      hint: 'Do two variables go together? Can one predict the other?',
      next: {
        question: 'Which variables are involved?',
        options: [
          { label: 'Two continuous variables', pick: ['corrMatrix', 'chartScatter'], note: 'Draw a scatterplot first to see whether the relationship is a straight line.' },
          { label: 'Two categorical variables', pick: ['contTables'] },
          { label: 'Predict a continuous outcome', hint: 'From one or more predictors', pick: ['linReg'] },
          { label: 'Predict a yes/no outcome', hint: 'From one or more predictors', pick: ['logRegBin'] },
        ],
      },
    },
    {
      label: 'Evaluate a questionnaire',
      hint: 'Several items that are meant to measure the same thing',
      next: {
        question: 'What do you want to know about the items?',
        options: [
          { label: 'Whether the items are consistent with each other', pick: ['reliability'] },
          { label: 'Which items belong together', pick: ['efa'], note: 'Exploratory factor analysis groups items that are answered in a similar way.' },
        ],
      },
    },
  ],
};

/** 引導裡出現的所有文字與分析 id（測試用） */
export function chooserStrings(node: ChooserNode = CHOOSER): { texts: string[]; picks: string[] } {
  const texts = [node.question];
  const picks: string[] = [];
  for (const o of node.options) {
    texts.push(o.label);
    if (o.hint) texts.push(o.hint);
    if (o.note) texts.push(o.note);
    if (o.pick) picks.push(...o.pick);
    if (o.next) {
      const sub = chooserStrings(o.next);
      texts.push(...sub.texts);
      picks.push(...sub.picks);
    }
  }
  return { texts, picks };
}
