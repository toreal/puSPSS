// 「資料」選單的對話框：分割檔案、加權觀察值、合併檔案。
import { useMemo, useState } from 'react';
import { uniqueName } from '../data/model';
import { commonKeys, planCases } from '../data/merge';
import type { Dataset } from '../data/model';
import { useStore } from './hooks';
import { MeasureBadge, Modal } from './Modal';

// ---- 分割檔案 -------------------------------------------------------------

export function SplitDialog(props: { onClose: () => void }) {
  const store = useStore();
  const [mode, setMode] = useState<'off' | 'compare' | 'separate'>(store.split.length ? store.splitMode : 'off');
  const on = mode !== 'off';
  const setOn = (v: boolean) => setMode(v ? (mode === 'off' ? 'compare' : mode) : 'off');
  const [picked, setPicked] = useState<string[]>(store.split);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (on && !picked.length) return setError('請至少選擇一個分組變數');
    const err = store.setSplit(on ? picked : [], mode === 'compare' ? 'compare' : 'separate');
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title="分割檔案"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save}>
            確定
          </button>
        </>
      }
    >
      <label className="check">
        <input type="radio" name="split-mode" checked={!on} onChange={() => setOn(false)} />
        分析所有觀察值，不建立群組
      </label>
      <label className="check">
        <input type="radio" name="split-mode" checked={mode === 'compare'} onChange={() => setMode('compare')} />
        比較群組（各組的結果併在同一張表，方便對照）
      </label>
      <label className="check">
        <input type="radio" name="split-mode" checked={mode === 'separate'} onChange={() => setMode('separate')} />
        依群組組織輸出（每一組的結果分開列出）
      </label>
      <div className="field-label">分組依據（最多 3 個，依勾選順序）</div>
      <ul className="varlist check-list">
        {store.ds.vars.map((v) => (
          <li key={v.id}>
            <label className="check">
              <input
                type="checkbox"
                disabled={!picked.includes(v.id) && picked.length >= 3}
                checked={picked.includes(v.id)}
                onChange={(e) => {
                  setPicked(e.target.checked ? [...picked, v.id] : picked.filter((x) => x !== v.id));
                  if (e.target.checked) setOn(true);
                }}
              />
              <MeasureBadge measure={v.measure} />
              <span className="vn">{v.name}</span>
              {v.label && <span className="vl">{v.label}</span>}
            </label>
          </li>
        ))}
      </ul>
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">
        設定後，之後的每個分析與圖表都會依分組變數的每一個組別各做一次，直到解除分割為止。「比較群組」把各組的表格併成一張，最前面多一欄組別；各組欄位不同的表格（例如類別不同的交叉表）與圖表仍會分開列出。分組變數為遺漏值的觀察值不納入；不需要先排序。組別最多 50 個。
      </p>
    </Modal>
  );
}

// ---- 加權觀察值 -----------------------------------------------------------

export function WeightDialog(props: { onClose: () => void }) {
  const store = useStore();
  const candidates = store.ds.vars.filter((v) => v.type === 'numeric');
  const [on, setOn] = useState(store.weight !== null);
  const [id, setId] = useState(store.weight ?? candidates[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (on && !id) return setError('請選擇加權變數');
    const err = store.setWeight(on ? id : null);
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title="加權觀察值"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save}>
            確定
          </button>
        </>
      }
    >
      <label className="check">
        <input type="radio" name="weight-mode" checked={!on} onChange={() => setOn(false)} />
        觀察值不加權
      </label>
      <label className="check">
        <input type="radio" name="weight-mode" checked={on} disabled={!candidates.length} onChange={() => setOn(true)} />
        依據下列變數加權觀察值
      </label>
      <div className="form-row">
        <label>
          次數變數
          <select value={id} disabled={!on} onChange={(e) => setId(e.target.value)}>
            {candidates.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
                {v.label ? `（${v.label}）` : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">
        加權變數的值代表這一列資料出現的次數。常見用途：資料只有彙總後的次數表（例如性別 × 及格與否各有幾人），以「人數」欄加權後就能做卡方檢定。
        設定後，之後的每個分析與圖表都會套用，直到解除加權為止。
      </p>
      <p className="hint">加權值為遺漏值、0 或負數的觀察值不納入分析；加權值不是整數時會四捨五入成整數（結果下方會提示）。</p>
    </Modal>
  );
}

// ---- 合併檔案 -------------------------------------------------------------

function NameList({ title, names, empty }: { title: string; names: string[]; empty?: string }) {
  if (!names.length && !empty) return null;
  return (
    <p className="hint">
      <strong>
        {title}（{names.length}）
      </strong>
      ：{names.length ? names.join('、') : empty}
    </p>
  );
}

export function MergeDialog(props: { mode: 'cases' | 'vars'; other: Dataset; otherName: string; onClose: () => void }) {
  const store = useStore();
  const { mode, other } = props;
  const plan = useMemo(() => planCases(store.ds, other), [store.ds, other]);
  const keyCandidates = useMemo(() => commonKeys(store.ds, other), [store.ds, other]);
  const [how, setHow] = useState<'key' | 'order'>(keyCandidates.length ? 'key' : 'order');
  const [keys, setKeys] = useState<string[]>(keyCandidates.slice(0, 1));
  const [keep, setKeep] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const useKeys = how === 'key' ? keys : [];
  const duplicated = [...plan.paired, ...plan.conflicts].filter((n) => !useKeys.includes(n));

  const save = () => {
    if (mode === 'vars' && how === 'key' && !keys.length) return setError('請至少選擇一個索引鍵變數');
    const err = mode === 'cases' ? store.addCases(other) : store.addVariables(other, useKeys, how === 'key' && keep);
    if (err) setError(err);
    else props.onClose();
  };

  return (
    <Modal
      title={`合併檔案：${mode === 'cases' ? '新增觀察值' : '新增變數'}`}
      wide
      onClose={props.onClose}
      footer={
        <>
          <span className="hint grow">
            另一個檔案「{props.otherName}」：{other.nrow.toLocaleString()} 列、{other.vars.length} 個變數
          </span>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={save} disabled={mode === 'cases' && plan.conflicts.length > 0}>
            合併
          </button>
        </>
      }
    >
      {mode === 'cases' ? (
        <>
          <p className="hint">把另一個檔案的觀察值接在目前資料的後面，以變數名稱配對。例如把兩個班級各自輸入的問卷資料合成一份。</p>
          <NameList title="名稱相同、會接在一起的變數" names={plan.paired} empty="沒有名稱相同的變數，請確認兩個檔案的變數名稱是否一致" />
          <NameList title="只在目前資料的變數（新增的觀察值為遺漏值）" names={plan.onlyActive} />
          <NameList title="只在另一個檔案的變數（會新增；原有觀察值為遺漏值）" names={plan.onlyOther} />
          {plan.conflicts.length > 0 && (
            <div className="field-error" role="alert">
              類型不一致、無法合併的變數：{plan.conflicts.join('、')}。這些變數在一個檔案是數值、在另一個檔案是文字，請先把類型改成一致或更改名稱。
            </div>
          )}
        </>
      ) : (
        <>
          <p className="hint">把另一個檔案的變數加到目前資料的右邊。例如把另外輸入的後測成績，依學號併入原本的資料。</p>
          <label className="check">
            <input type="radio" name="merge-how" checked={how === 'key'} disabled={!keyCandidates.length} onChange={() => setHow('key')} />
            依索引鍵變數配對（例如學號）
          </label>
          {how === 'key' && (
            <>
              <div className="field-label">索引鍵變數（兩個檔案都有的變數）</div>
              <ul className="varlist check-list">
                {keyCandidates.map((n) => (
                  <li key={n}>
                    <label className="check">
                      <input type="checkbox" checked={keys.includes(n)} onChange={(e) => setKeys(e.target.checked ? [...keys, n] : keys.filter((x) => x !== n))} />
                      <span className="vn">{n}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <label className="check">
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                也加入只出現在另一個檔案的觀察值
              </label>
              <p className="hint">
                另一個檔案的索引鍵不可重複（每個值只能有一列）；目前資料的索引鍵可以重複，重複的每一列都會帶入相同的值（例如把班級層級的資料併入學生資料）。不需要先排序。
              </p>
            </>
          )}
          <label className="check">
            <input type="radio" name="merge-how" checked={how === 'order'} onChange={() => setHow('order')} />
            依列的順序配對（第 1 列對第 1 列）
          </label>
          {!keyCandidates.length && <p className="hint">兩個檔案沒有名稱相同且類型一致的變數，只能依列的順序配對。</p>}
          {how === 'order' && other.nrow !== store.ds.nrow && (
            <p className="hint">
              兩個檔案的列數不同（目前 {store.ds.nrow.toLocaleString()} 列、另一個檔案 {other.nrow.toLocaleString()} 列），較短的一邊會補上遺漏值。
            </p>
          )}
          <NameList title="會新增的變數" names={plan.onlyOther} empty="沒有可新增的變數" />
          <NameList title="名稱與目前資料重複、不會加入的變數" names={duplicated} />
        </>
      )}
      {error && <div className="field-error" role="alert">{error}</div>}
    </Modal>
  );
}

// ---- 聚合 -----------------------------------------------------------------

const AGG_FNS: [string, string, string][] = [
  ['mean', '平均數', '_mean'],
  ['sum', '總和', '_sum'],
  ['median', '中位數', '_median'],
  ['sd', '標準差', '_sd'],
  ['min', '最小值', '_min'],
  ['max', '最大值', '_max'],
  ['n', '有效個數', '_n'],
  ['nmiss', '遺漏個數', '_nmiss'],
  ['first', '第一個值', '_first'],
  ['last', '最後一個值', '_last'],
];

function CheckList(props: { ids: string[]; picked: string[]; onChange: (ids: string[]) => void; disabled?: (id: string) => boolean }) {
  const store = useStore();
  return (
    <ul className="varlist check-list">
      {props.ids.map((id) => {
        const v = store.variable(id)!;
        return (
          <li key={id}>
            <label className="check">
              <input
                type="checkbox"
                disabled={props.disabled?.(id)}
                checked={props.picked.includes(id)}
                onChange={(e) => props.onChange(e.target.checked ? [...props.picked, id] : props.picked.filter((x) => x !== id))}
              />
              <MeasureBadge measure={v.measure} />
              <span className="vn">{v.name}</span>
              {v.label && <span className="vl">{v.label}</span>}
            </label>
          </li>
        );
      })}
    </ul>
  );
}

export function AggregateDialog(props: { onClose: () => void }) {
  const store = useStore();
  const all = store.ds.vars;
  const [by, setBy] = useState<string[]>([]);
  const [aggs, setAggs] = useState<{ src: string; fn: string; name: string }[]>([]);
  const [count, setCount] = useState(true);
  const [countName, setCountName] = useState('N_BREAK');
  const [mode, setMode] = useState<'add' | 'replace'>('add');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) => store.variable(id)?.name ?? '';
  const autoName = (src: string, fn: string, others: string[]) => uniqueName(nameOf(src) + (AGG_FNS.find((f) => f[0] === fn)?.[2] ?? ''), [...all.map((v) => v.name), ...others]);
  const candidates = all.filter((v) => !by.includes(v.id));
  const add = () => {
    const src = candidates.find((v) => v.type === 'numeric') ?? candidates[0];
    if (src) setAggs([...aggs, { src: src.id, fn: src.type === 'numeric' ? 'mean' : 'first', name: autoName(src.id, src.type === 'numeric' ? 'mean' : 'first', aggs.map((a) => a.name)) }]);
  };
  const patch = (i: number, p: Partial<{ src: string; fn: string }>) =>
    setAggs(
      aggs.map((a, j) => {
        if (j !== i) return a;
        const next = { ...a, ...p };
        if (store.variable(next.src)?.type !== 'numeric' && !['first', 'last'].includes(next.fn)) next.fn = 'first';
        return { ...next, name: autoName(next.src, next.fn, aggs.filter((_, k) => k !== i).map((x) => x.name)) };
      }),
    );
  const save = async () => {
    if (!by.length) return setError('請至少選擇一個分組（分段）變數');
    if (!aggs.length && !count) return setError('請新增至少一個聚合變數，或勾選「各組的觀察值個數」');
    setBusy(true);
    const err = await store.aggregate({ op: 'aggregate', by: by.map(nameOf), aggs: aggs.map((a) => ({ src: nameOf(a.src), fn: a.fn, name: a.name.trim() })), count: count ? countName.trim() : null, mode });
    setBusy(false);
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title="聚合"
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={() => void save()} disabled={busy}>
            {busy ? '計算中…' : '確定'}
          </button>
        </>
      }
    >
      <p className="hint">依分組變數把觀察值分組，計算每一組的摘要統計量。例如算出每個班級的平均成績，再併回每位學生的資料。</p>
      <div className="field-label">分組（分段）變數</div>
      <CheckList ids={all.map((v) => v.id)} picked={by} onChange={(ids) => (setBy(ids), setAggs(aggs.filter((a) => !ids.includes(a.src))))} />
      <div className="field-label">聚合變數</div>
      {aggs.map((a, i) => (
        <div className="form-row" key={i}>
          <select aria-label="來源變數" value={a.src} onChange={(e) => patch(i, { src: e.target.value })}>
            {candidates.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <select aria-label="統計量" value={a.fn} onChange={(e) => patch(i, { fn: e.target.value })}>
            {AGG_FNS.filter((f) => store.variable(a.src)?.type === 'numeric' || f[0] === 'first' || f[0] === 'last').map((f) => (
              <option key={f[0]} value={f[0]}>
                {f[1]}
              </option>
            ))}
          </select>
          <input aria-label="新變數名稱" type="text" value={a.name} onChange={(e) => setAggs(aggs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <button className="icon-btn danger" aria-label="移除" onClick={() => setAggs(aggs.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <div className="form-row">
        <button onClick={add} disabled={!candidates.length}>
          ＋ 新增聚合變數
        </button>
      </div>
      <div className="form-row">
        <label className="check">
          <input type="checkbox" checked={count} onChange={(e) => setCount(e.target.checked)} />
          各組的觀察值個數，變數名稱
        </label>
        <input aria-label="個數變數名稱" type="text" value={countName} disabled={!count} onChange={(e) => setCountName(e.target.value)} />
      </div>
      <div className="field-label">儲存方式</div>
      <label className="check">
        <input type="radio" name="agg-mode" checked={mode === 'add'} onChange={() => setMode('add')} />
        把聚合變數加到目前的資料（每個觀察值帶入所屬組別的值）
      </label>
      <label className="check">
        <input type="radio" name="agg-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
        以聚合後的資料取代目前的資料（每一組一列）
      </label>
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">
        計算時會套用篩選條件與使用者定義的遺漏值{store.weight ? `，並以「${store.weightName}」加權（與 SPSS 相同：個數為加權後的個數）` : ''}。分組變數的遺漏值自成一組。結果可以復原。
      </p>
    </Modal>
  );
}

// ---- 重新架構 -------------------------------------------------------------

export function RestructureDialog(props: { onClose: () => void }) {
  const store = useStore();
  const all = store.ds.vars;
  const ids = all.map((v) => v.id);
  const nameOf = (id: string) => store.variable(id)?.name ?? '';
  const [dir, setDir] = useState<'tolong' | 'towide' | 'transpose'>('tolong');
  // 寬轉長時額外的目標變數（第一個目標變數沿用 stack、valueName）
  const [more, setMore] = useState<{ name: string; vars: string[] }[]>([]);
  const [flipVars, setFlipVars] = useState<string[]>([]);
  const [flipNames, setFlipNames] = useState('');
  const [stack, setStack] = useState<string[]>([]);
  const [indexName, setIndexName] = useState(uniqueName('索引', all.map((v) => v.name)));
  const [valueName, setValueName] = useState(uniqueName('數值', all.map((v) => v.name)));
  const [dropMissing, setDropMissing] = useState(false);
  const [idVars, setIdVars] = useState<string[]>([]);
  const [index, setIndex] = useState('');
  const [values, setValues] = useState<string[]>([]);
  const [keepOthers, setKeepOthers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    let err: string | null;
    setError(null);
    if (dir === 'tolong') {
      if (stack.length < 2) return setError('請選擇至少 2 個要堆疊的變數');
      if (more.some((g) => g.vars.length !== stack.length)) return setError(`每一個目標變數要堆疊的變數個數必須相同（第一個目標變數有 ${stack.length} 個）`);
      setBusy(true);
      const stacks = [{ name: valueName.trim(), vars: stack.map(nameOf) }, ...more.map((g) => ({ name: g.name.trim(), vars: g.vars.map(nameOf) }))];
      const used = [...stack, ...more.flatMap((g) => g.vars)];
      err = await store.restructure({ op: 'tolong', stacks, keep: ids.filter((id) => !used.includes(id)).map(nameOf), indexName: indexName.trim(), dropMissing });
    } else if (dir === 'transpose') {
      if (!flipVars.length) return setError('請選擇至少一個要轉置的變數');
      setBusy(true);
      err = await store.restructure({ op: 'transpose', vars: flipVars.map(nameOf), names: flipNames ? nameOf(flipNames) : null });
    } else {
      if (!idVars.length) return setError('請選擇至少一個識別變數');
      if (!index) return setError('請選擇索引變數');
      if (!values.length) return setError('請選擇至少一個要展開的變數');
      setBusy(true);
      const used = [...idVars, index, ...values];
      err = await store.restructure({ op: 'towide', id: idVars.map(nameOf), index: nameOf(index), values: values.map(nameOf), keep: keepOthers ? ids.filter((id) => !used.includes(id)).map(nameOf) : [] });
    }
    setBusy(false);
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title="重新架構"
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>取消</button>
          <button className="primary" onClick={() => void save()} disabled={busy}>
            {busy ? '轉換中…' : '確定'}
          </button>
        </>
      }
    >
      <label className="check">
        <input type="radio" name="rs-dir" checked={dir === 'tolong'} onChange={() => setDir('tolong')} />
        寬格式轉長格式（把多個變數疊成一個變數，一個人變成多列）
      </label>
      <label className="check">
        <input type="radio" name="rs-dir" checked={dir === 'towide'} onChange={() => setDir('towide')} />
        長格式轉寬格式（把多列展開成多個變數，一個人只留一列）
      </label>
      <label className="check">
        <input type="radio" name="rs-dir" checked={dir === 'transpose'} onChange={() => setDir('transpose')} />
        轉置（變數變成觀察值，觀察值變成變數）
      </label>
      {dir === 'transpose' ? (
        <>
          <p className="hint">每個選取的變數變成一列，原本的每個觀察值變成一個變數。最多 1,000 個觀察值；文字變數的值會變成遺漏值。</p>
          <div className="field-label">要轉置的變數</div>
          <CheckList ids={all.filter((v) => v.type === 'numeric').map((v) => v.id)} picked={flipVars} onChange={setFlipVars} />
          <div className="form-row">
            <label>
              新變數的名稱取自
              <select value={flipNames} onChange={(e) => setFlipNames(e.target.value)}>
                <option value="">（自動命名 var001、var002…）</option>
                {all
                  .filter((v) => !flipVars.includes(v.id))
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
        </>
      ) : dir === 'tolong' ? (
        <>
          <p className="hint">例如前測、後測、追蹤三個變數，轉成「時間點」與「分數」兩個變數，每位學生變成三列。線性混合模型需要長格式。</p>
          <div className="field-label">要堆疊的變數（依勾選順序）</div>
          <CheckList ids={ids.filter((id) => !more.some((g) => g.vars.includes(id)))} picked={stack} onChange={setStack} />
          <div className="form-row">
            <label>
              索引變數名稱
              <input type="text" value={indexName} onChange={(e) => setIndexName(e.target.value)} />
            </label>
            <label>
              數值變數名稱
              <input type="text" value={valueName} onChange={(e) => setValueName(e.target.value)} />
            </label>
          </div>
          {more.map((g, i) => (
            <div key={i} className="stack-group">
              <div className="form-row">
                <label>
                  第 {i + 2} 個目標變數的名稱
                  <input type="text" value={g.name} onChange={(e) => setMore(more.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                </label>
                <button className="icon-btn danger" aria-label={`移除第 ${i + 2} 個目標變數`} onClick={() => setMore(more.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </div>
              <div className="field-label">要堆疊的變數（依勾選順序，個數須與第一個目標變數相同）</div>
              <CheckList
                ids={ids.filter((id) => !stack.includes(id) && !more.some((x, j) => j !== i && x.vars.includes(id)))}
                picked={g.vars}
                onChange={(vs) => setMore(more.map((x, j) => (j === i ? { ...x, vars: vs } : x)))}
              />
            </div>
          ))}
          <div className="form-row">
            <button onClick={() => setMore([...more, { name: uniqueName(`數值${more.length + 2}`, [...all.map((v) => v.name), valueName, ...more.map((x) => x.name)]), vars: [] }])} title="同時把另一組變數疊成第二個變數，例如前測分數與前測時間各有三次測量">
              ＋ 新增目標變數
            </button>
          </div>
          <label className="check">
            <input type="checkbox" checked={dropMissing} onChange={(e) => setDropMissing(e.target.checked)} />
            數值為遺漏值的列不產生（有多個目標變數時，全部都是遺漏值才不產生）
          </label>
          <p className="hint">其餘變數會保留，每一列重複原本的值。索引變數為 1、2、3…，值標籤是原本的變數名稱。</p>
        </>
      ) : (
        <>
          <p className="hint">例如每位學生有三列（三個時間點），轉成一列，分數展開成「分數.1、分數.2、分數.3」三個變數。重複量數變異數分析與成對樣本 t 檢定需要寬格式。</p>
          <div className="field-label">識別變數（相同的值視為同一個人）</div>
          <CheckList ids={ids.filter((id) => id !== index && !values.includes(id))} picked={idVars} onChange={setIdVars} />
          <div className="form-row">
            <label>
              索引變數（它的每個值各變成一組新變數）
              <select value={index} onChange={(e) => setIndex(e.target.value)}>
                <option value="">（請選擇）</option>
                {all
                  .filter((v) => !idVars.includes(v.id) && !values.includes(v.id))
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="field-label">要展開的變數</div>
          <CheckList ids={ids.filter((id) => id !== index && !idVars.includes(id))} picked={values} onChange={setValues} />
          <label className="check">
            <input type="checkbox" checked={keepOthers} onChange={(e) => setKeepOthers(e.target.checked)} />
            保留其餘變數（取每個人第一列的值）
          </label>
        </>
      )}
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">轉換會取代目前的資料並解除篩選；只轉換通過篩選條件的觀察值。可按復原回到原本的資料。</p>
    </Modal>
  );
}
