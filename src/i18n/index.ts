// 介面語系。程式碼裡的字串一律以英文為鍵：tx('English text') 依目前語系查字典，
// 查不到時直接顯示英文鍵，所以漏譯不會出錯。預設語言是繁體中文（zh.ts）。
// 新增語言：加一個字典檔（鍵為英文），並在 LANGS 與 DICT 各加一行；
// tests/i18n.test.ts 會檢查每個字典的鍵與 {0} 之類的代入位置是否齊全。
import id from './id';
import th from './th';
import vi from './vi';
import zh from './zh';

export type Lang = 'zh' | 'en' | 'vi' | 'id' | 'th';

export const LANGS: { code: Lang; name: string; html: string }[] = [
  { code: 'zh', name: '繁體中文', html: 'zh-Hant' },
  { code: 'en', name: 'English', html: 'en' },
  { code: 'vi', name: 'Tiếng Việt', html: 'vi' },
  { code: 'id', name: 'Bahasa Indonesia', html: 'id' },
  { code: 'th', name: 'ไทย', html: 'th' },
];

const DICT: Record<Exclude<Lang, 'en'>, Record<string, string>> = { zh, vi, id, th };
const STORE_KEY = 'pustat.lang';

/** 預設繁體中文；使用者切換過就記在瀏覽器裡 */
function detect(): Lang {
  try {
    const saved = globalThis.localStorage?.getItem(STORE_KEY);
    if (saved && LANGS.some((l) => l.code === saved)) return saved as Lang;
  } catch {
    // 無法存取 localStorage（隱私模式等）時用預設語言
  }
  return 'zh';
}

let lang: Lang = detect();
const listeners = new Set<() => void>();

function applyHtmlLang() {
  if (typeof document !== 'undefined') document.documentElement.lang = LANGS.find((l) => l.code === lang)!.html;
}
applyHtmlLang();

export const getLang = () => lang;

export function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  try {
    globalThis.localStorage?.setItem(STORE_KEY, next);
  } catch {
    // 存不了就只在這次使用期間生效
  }
  applyHtmlLang();
  for (const l of listeners) l();
}

export function subscribeLang(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 翻譯介面字串；{0}、{1}… 依序代入 args */
export function tx(s: string, ...args: unknown[]): string {
  const out = lang === 'en' ? s : (DICT[lang][s] ?? s);
  return args.length ? out.replace(/\{(\d+)\}/g, (m, i) => (Number(i) < args.length ? String(args[Number(i)]) : m)) : out;
}

/** 分析的英文名稱（當副標題用）；英文介面或與主標題相同時不重複顯示 */
export function enTitle(def: { title: string; titleEn: string }): string {
  return lang === 'en' || tx(def.title) === def.titleEn ? '' : def.titleEn;
}

/** 給 R 端用的字典（圖表座標軸等文字）：中文回傳 null（R 內建中文對照），英文為空字典（直接用鍵） */
export function dictFor(l: Lang): Record<string, string> | null {
  return l === 'zh' ? null : l === 'en' ? {} : DICT[l];
}
