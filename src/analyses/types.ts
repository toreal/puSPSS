import type { ChartSpec, Role, RunRequest } from '../engine/types';

export type Measure = 'nominal' | 'ordinal' | 'continuous';
export type VarType = 'numeric' | 'text' | 'date';

/** 對話框中的變數欄位 */
export interface SlotDef {
  name: string;
  label: string;
  multiple: boolean;
  /** 允許放入的測量尺度 */
  accepts: Measure[];
  /** 只接受數值型變數 */
  numericOnly?: boolean;
  /** 傳給 R 時的轉換方式 */
  role: Role;
  /** pairs：成對變數（成對樣本 t 檢定） */
  kind?: 'vars' | 'pairs';
  min?: number;
  optional?: boolean;
  hint?: string;
}

export type OptionDef =
  | { name: string; type: 'bool'; label: string; default: boolean; group: string; enabledIf?: string }
  | {
      name: string;
      type: 'choice';
      label: string;
      default: string;
      choices: { value: string; label: string }[];
      group: string;
      enabledIf?: string;
    }
  | {
      name: string;
      type: 'multi';
      label: string;
      default: string[];
      choices: { value: string; label: string }[];
      group: string;
      enabledIf?: string;
    }
  | {
      name: string;
      type: 'number';
      label: string;
      default: number;
      min?: number;
      max?: number;
      step?: number;
      group: string;
      enabledIf?: string;
    }
  | { name: string; type: 'text'; label: string; default: string; group: string; placeholder?: string; enabledIf?: string };

export type SlotValue = string[] | { i1: string | null; i2: string | null }[];

/** 一個分析的設定：變數欄位 + 選項，存進專案檔 */
export interface AnalysisOptions {
  slots: Record<string, SlotValue>;
  opts: Record<string, boolean | string | number | string[]>;
}

export interface BuildContext {
  /** 變數名稱 -> 相異有效值個數等資訊（目前僅供檢查用） */
  varNames: Set<string>;
}

export type Built =
  | { kind: 'jmv'; req: RunRequest }
  | { kind: 'chart'; spec: ChartSpec }
  | { kind: 'incomplete'; message: string };

/**
 * 宣告式的分析定義。新增一種分析只需新增一份定義（與翻譯對照），不需修改核心程式。
 * 預設行為：slot 名稱與 option 名稱直接對應 jmv 函數的參數。
 */
export interface AnalysisDef {
  id: string;
  /** 選單分組（SPSS 的「分析」選單階層）；圖表為「統計圖」 */
  menu: string;
  /** 選單上顯示的名稱（SPSS 的用語）；未提供時用 title */
  menuLabel?: string;
  title: string;
  titleEn: string;
  /** jmv 函數名稱；圖表為 null */
  fn: string | null;
  /** 'pu'：不是 jmv 的分析，由 runtime.R 的 pu_an_<fn> 計算 */
  pkg?: 'pu';
  /** 對話框標題下顯示的 R 函數名稱；未提供時為 jmv::<fn> */
  rName?: string;
  /** 自訂的 R 語法（非 jmv 的分析） */
  syntax?: (o: AnalysisOptions) => string;
  /** 接在 jmv 語法後面的補充語法（例如 jmv 沒有的事後比較） */
  syntaxExtra?: (o: AnalysisOptions) => string;
  phase: 1 | 2;
  slots: SlotDef[];
  options: OptionDef[];
  /** 自訂參數組裝；未提供時採用預設對應 */
  build?: (o: AnalysisOptions, ctx: BuildContext) => Built;
  /** 教學用說明，顯示在結果下方 */
  explain?: string;
}
