// 介面語系：字典完整性（每個語言都有全部的鍵、代入位置一致），以及原始碼不再有寫死的中文字串。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANGS, getLang, setLang, tx } from '../src/i18n';
import id from '../src/i18n/id';
import th from '../src/i18n/th';
import vi from '../src/i18n/vi';
import zh from '../src/i18n/zh';

const CJK = /[㐀-鿿]/;
const holes = (s: string) => [...s.matchAll(/\{\d+\}|%(?:\d+\$)?[ds]/g)].map((m) => m[0]).sort().join(' ');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return p.endsWith('i18n') ? [] : sources(p);
    return /\.tsx?$/.test(e.name) && p !== join('src', 'results', 'i18n.ts') ? [p] : [];
  });
}

/** R 端自行產生的文字（pu_tx("…")）也要有翻譯 */
function rKeys(): string[] {
  const out = new Set<string>();
  for (const f of readdirSync('src/r')) for (const m of readFileSync(join('src/r', f), 'utf8').matchAll(/pu_tx\("((?:[^"\\]|\\.)*)"\)/g)) out.add(m[1]);
  return [...out];
}

describe('介面語系字典', () => {
  const keys = Object.keys(zh);

  it('預設語言是繁體中文，可切換並以 {0} 代入', () => {
    expect(getLang()).toBe('zh');
    const key = keys.find((k) => k.includes('{0}') && !k.includes('{1}'))!;
    expect(tx(key, 'X')).toBe(zh[key].replace('{0}', 'X'));
    setLang('en');
    expect(tx(key, 'X')).toBe(key.replace('{0}', 'X'));
    expect(tx('no such key')).toBe('no such key');
    setLang('zh');
  });

  it('語言清單與字典一致', () => {
    expect(LANGS.map((l) => l.code)).toEqual(['zh', 'en', 'vi', 'id', 'th']);
  });

  it.each([
    ['zh', zh],
    ['vi', vi],
    ['id', id],
    ['th', th],
  ] as const)('%s：鍵齊全、代入位置與英文鍵一致', (name, dict) => {
    const want = name === 'zh' ? keys : [...keys, ...rKeys()];
    expect(want.filter((k) => !(k in dict))).toEqual([]);
    expect(Object.keys(dict).filter((k) => !want.includes(k))).toEqual([]);
    expect(Object.entries(dict).filter(([k, v]) => holes(k) !== holes(v)).map(([k]) => k)).toEqual([]);
    expect(Object.entries(dict).filter(([, v]) => !v.trim() && v !== ' ').map(([k]) => k)).toEqual([]);
  });

  it('R 端的中文對照表涵蓋所有 pu_tx() 的鍵', () => {
    const core = readFileSync('src/r/00-core.R', 'utf8');
    const table = core.slice(core.indexOf('.pu$tx_zh <- c('), core.indexOf('.pu$tx <- .pu$tx_zh'));
    expect(rKeys().filter((k) => !table.includes(`"${k}" = `))).toEqual([]);
  });

  it('原始碼的字串都是英文鍵：沒有寫死的中文，tx() 的鍵都在字典裡', () => {
    const hard: string[] = [];
    const unknown: string[] = [];
    for (const file of sources('src')) {
      // 去掉註解後檢查字串
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/([;,{})\]]|\s)\/\/ .*$/gm, '$1');
      code.split('\n').forEach((line, i) => {
        if (CJK.test(line)) hard.push(`${file}:${i + 1}: ${line.trim().slice(0, 80)}`);
      });
      for (const m of code.matchAll(/\btx\('((?:[^'\\]|\\.)*)'/g)) {
        const key = m[1].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
        if (!(key in zh)) unknown.push(`${file}: ${key.slice(0, 60)}`);
      }
    }
    expect(hard).toEqual([]);
    expect(unknown).toEqual([]);
  });
});
