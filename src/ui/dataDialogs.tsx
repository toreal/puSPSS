// 「資料」選單的對話框：分割檔案、加權觀察值、合併檔案。
import { useMemo, useState } from 'react';
import { uniqueName } from '../data/model';
import { commonKeys, planCases } from '../data/merge';
import type { Dataset } from '../data/model';
import { useStore } from './hooks';
import { MeasureBadge, Modal } from './Modal';
import { tx } from '../i18n';

// ---- 分割檔案 -------------------------------------------------------------

export function SplitDialog(props: { onClose: () => void }) {
  const store = useStore();
  const [mode, setMode] = useState<'off' | 'compare' | 'separate'>(store.split.length ? store.splitMode : 'off');
  const on = mode !== 'off';
  const setOn = (v: boolean) => setMode(v ? (mode === 'off' ? 'compare' : mode) : 'off');
  const [picked, setPicked] = useState<string[]>(store.split);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (on && !picked.length) return setError(tx('Select at least one grouping variable'));
    const err = store.setSplit(on ? picked : [], mode === 'compare' ? 'compare' : 'separate');
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title={tx('Split File')}
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={save}>
            {tx('OK')}
          </button>
        </>
      }
    >
      <label className="check">
        <input type="radio" name="split-mode" checked={!on} onChange={() => setOn(false)} />
        {tx('Analyze all cases, do not create groups')}
      </label>
      <label className="check">
        <input type="radio" name="split-mode" checked={mode === 'compare'} onChange={() => setMode('compare')} />
        {tx('Compare groups (results for all groups are combined in one table for easy comparison)')}
      </label>
      <label className="check">
        <input type="radio" name="split-mode" checked={mode === 'separate'} onChange={() => setMode('separate')} />
        {tx('Organize output by groups (results for each group are listed separately)')}
      </label>
      <div className="field-label">{tx('Groups based on (up to 3, in the order checked)')}</div>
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
        {tx('Once set, every subsequent analysis and chart is run once for each group of the grouping variables until the split is turned off. “Compare groups” combines the tables of all groups into one, with an extra group column at the front; tables whose columns differ between groups (e.g. crosstabs with different categories) and charts are still listed separately. Cases with a missing value on a grouping variable are excluded; no sorting is needed beforehand. Up to 50 groups.')}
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
    if (on && !id) return setError(tx('Select a weight variable'));
    const err = store.setWeight(on ? id : null);
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title={tx('Weight Cases')}
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={save}>
            {tx('OK')}
          </button>
        </>
      }
    >
      <label className="check">
        <input type="radio" name="weight-mode" checked={!on} onChange={() => setOn(false)} />
        {tx('Do not weight cases')}
      </label>
      <label className="check">
        <input type="radio" name="weight-mode" checked={on} disabled={!candidates.length} onChange={() => setOn(true)} />
        {tx('Weight cases by')}
      </label>
      <div className="form-row">
        <label>
          {tx('Frequency variable')}
          <select value={id} disabled={!on} onChange={(e) => setId(e.target.value)}>
            {candidates.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
                {v.label ? tx(' ({0})', v.label) : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">
        {tx('The value of the weight variable is the number of times that row occurs. Typical use: the data are only a summarized frequency table (e.g. how many people there are in each gender × pass/fail combination); after weighting by the “count” column you can run a chi-square test. Once set, the weight applies to every subsequent analysis and chart until weighting is turned off.')}
      </p>
      <p className="hint">{tx('Cases whose weight is missing, 0 or negative are excluded from the analysis; non-integer weights are rounded to integers (a note appears below the results).')}</p>
    </Modal>
  );
}

// ---- 合併檔案 -------------------------------------------------------------

function NameList({ title, names, empty }: { title: string; names: string[]; empty?: string }) {
  if (!names.length && !empty) return null;
  return (
    <p className="hint">
      <strong>
        {title} ({names.length})
      </strong>
      {tx(': ')}{names.length ? names.join(tx(', ')) : empty}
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
    if (mode === 'vars' && how === 'key' && !keys.length) return setError(tx('Select at least one key variable'));
    const err = mode === 'cases' ? store.addCases(other) : store.addVariables(other, useKeys, how === 'key' && keep);
    if (err) setError(err);
    else props.onClose();
  };

  return (
    <Modal
      title={tx('Merge Files: {0}', mode === 'cases' ? tx('Add Cases') : tx('Add Variable'))}
      wide
      onClose={props.onClose}
      footer={
        <>
          <span className="hint grow">
            {tx('Other file “{0}”: ', props.otherName)}{other.nrow.toLocaleString()} {tx('rows, ')}{other.vars.length} {tx('variables')}
          </span>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={save} disabled={mode === 'cases' && plan.conflicts.length > 0}>
            {tx('Merge')}
          </button>
        </>
      }
    >
      {mode === 'cases' ? (
        <>
          <p className="hint">{tx('Appends the cases of the other file after the current data, matching variables by name. For example, combine questionnaire data entered separately for two classes into one file.')}</p>
          <NameList title={tx('Variables with the same name, which will be joined')} names={plan.paired} empty={tx('No variables have the same name; check that the variable names in the two files match')} />
          <NameList title={tx('Variables only in the current data (missing for the added cases)')} names={plan.onlyActive} />
          <NameList title={tx('Variables only in the other file (will be added; missing for the existing cases)')} names={plan.onlyOther} />
          {plan.conflicts.length > 0 && (
            <div className="field-error" role="alert">
              {tx('Variables that cannot be merged because their types differ: ')}{plan.conflicts.join(tx(', '))}{tx('. These variables are numeric in one file and text in the other; make the types match or rename them first.')}
            </div>
          )}
        </>
      ) : (
        <>
          <p className="hint">{tx('Adds the variables of the other file to the right of the current data. For example, merge separately entered posttest scores into the original data by student ID.')}</p>
          <label className="check">
            <input type="radio" name="merge-how" checked={how === 'key'} disabled={!keyCandidates.length} onChange={() => setHow('key')} />
            {tx('Match by key variables (e.g. student ID)')}
          </label>
          {how === 'key' && (
            <>
              <div className="field-label">{tx('Key variables (variables present in both files)')}</div>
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
                {tx('Also add cases that appear only in the other file')}
              </label>
              <p className="hint">
                {tx('Keys in the other file must be unique (one row per value); keys in the current data may repeat, and every repeated row receives the same values (e.g. merging class-level data into student data). No sorting is needed beforehand.')}
              </p>
            </>
          )}
          <label className="check">
            <input type="radio" name="merge-how" checked={how === 'order'} onChange={() => setHow('order')} />
            {tx('Match by row order (row 1 with row 1)')}
          </label>
          {!keyCandidates.length && <p className="hint">{tx('The two files have no variables with the same name and type, so they can only be matched by row order.')}</p>}
          {how === 'order' && other.nrow !== store.ds.nrow && (
            <p className="hint">
              {tx('The two files have different numbers of rows (current data:')} {store.ds.nrow.toLocaleString()} {tx('rows, other file:')} {other.nrow.toLocaleString()} {tx('rows); the shorter one will be padded with missing values.')}
            </p>
          )}
          <NameList title={tx('Variables that will be added')} names={plan.onlyOther} empty={tx('No variables to add')} />
          <NameList title={tx('Variables not added because their names already exist in the current data')} names={duplicated} />
        </>
      )}
      {error && <div className="field-error" role="alert">{error}</div>}
    </Modal>
  );
}

// ---- 聚合 -----------------------------------------------------------------

const AGG_FNS: [string, string, string][] = [
  ['mean', 'Mean value', '_mean'],
  ['sum', 'Sum of values', '_sum'],
  ['median', 'Median value', '_median'],
  ['sd', 'Std. deviation', '_sd'],
  ['min', 'Minimum', '_min'],
  ['max', 'Maximum', '_max'],
  ['n', 'Valid N', '_n'],
  ['nmiss', 'Missing N', '_nmiss'],
  ['first', 'First value', '_first'],
  ['last', 'Last value', '_last'],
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
    if (!by.length) return setError(tx('Select at least one grouping (break) variable'));
    if (!aggs.length && !count) return setError(tx('Add at least one aggregated variable, or check “Number of cases in each group”'));
    setBusy(true);
    const err = await store.aggregate({ op: 'aggregate', by: by.map(nameOf), aggs: aggs.map((a) => ({ src: nameOf(a.src), fn: a.fn, name: a.name.trim() })), count: count ? countName.trim() : null, mode });
    setBusy(false);
    if (err) setError(err);
    else props.onClose();
  };
  return (
    <Modal
      title={tx('Aggregate')}
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={() => void save()} disabled={busy}>
            {busy ? tx('Computing…') : tx('OK')}
          </button>
        </>
      }
    >
      <p className="hint">{tx('Groups cases by the grouping variables and computes summary statistics for each group. For example, compute the mean score of each class and merge it back into each student\'s data.')}</p>
      <div className="field-label">{tx('Grouping (break) variables')}</div>
      <CheckList ids={all.map((v) => v.id)} picked={by} onChange={(ids) => (setBy(ids), setAggs(aggs.filter((a) => !ids.includes(a.src))))} />
      <div className="field-label">{tx('Aggregated variables')}</div>
      {aggs.map((a, i) => (
        <div className="form-row" key={i}>
          <select aria-label={tx('source variables')} value={a.src} onChange={(e) => patch(i, { src: e.target.value })}>
            {candidates.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <select aria-label={tx('Statistics')} value={a.fn} onChange={(e) => patch(i, { fn: e.target.value })}>
            {AGG_FNS.filter((f) => store.variable(a.src)?.type === 'numeric' || f[0] === 'first' || f[0] === 'last').map((f) => (
              <option key={f[0]} value={f[0]}>
                {tx(f[1])}
              </option>
            ))}
          </select>
          <input aria-label={tx('New variable name')} type="text" value={a.name} onChange={(e) => setAggs(aggs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <button className="icon-btn danger" aria-label={tx('Remove')} onClick={() => setAggs(aggs.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <div className="form-row">
        <button onClick={add} disabled={!candidates.length}>
          {tx('+ Add aggregated variable')}
        </button>
      </div>
      <div className="form-row">
        <label className="check">
          <input type="checkbox" checked={count} onChange={(e) => setCount(e.target.checked)} />
          {tx('Number of cases in each group, variable name')}
        </label>
        <input aria-label={tx('Count variable name')} type="text" value={countName} disabled={!count} onChange={(e) => setCountName(e.target.value)} />
      </div>
      <div className="field-label">{tx('How to save')}</div>
      <label className="check">
        <input type="radio" name="agg-mode" checked={mode === 'add'} onChange={() => setMode('add')} />
        {tx('Add aggregated variables to the current data (each case receives the value of its group)')}
      </label>
      <label className="check">
        <input type="radio" name="agg-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
        {tx('Replace the current data with the aggregated data (one row per group)')}
      </label>
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">
        {tx('The filter and user-defined missing values are applied in the calculation')}{store.weight ? tx(', and cases are weighted by “{0}” (as in SPSS: counts are weighted counts)', store.weightName) : ''}{tx('. Missing values of a grouping variable form their own group. The result can be undone.')}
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
  const [indexName, setIndexName] = useState(uniqueName(tx('index'), all.map((v) => v.name)));
  const [valueName, setValueName] = useState(uniqueName(tx('Numeric'), all.map((v) => v.name)));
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
      if (stack.length < 2) return setError(tx('Select at least 2 variables to stack'));
      if (more.some((g) => g.vars.length !== stack.length)) return setError(tx('Every target variable must stack the same number of variables (the first target variable has {0})', stack.length));
      setBusy(true);
      const stacks = [{ name: valueName.trim(), vars: stack.map(nameOf) }, ...more.map((g) => ({ name: g.name.trim(), vars: g.vars.map(nameOf) }))];
      const used = [...stack, ...more.flatMap((g) => g.vars)];
      err = await store.restructure({ op: 'tolong', stacks, keep: ids.filter((id) => !used.includes(id)).map(nameOf), indexName: indexName.trim(), dropMissing });
    } else if (dir === 'transpose') {
      if (!flipVars.length) return setError(tx('Select at least one variable to transpose'));
      setBusy(true);
      err = await store.restructure({ op: 'transpose', vars: flipVars.map(nameOf), names: flipNames ? nameOf(flipNames) : null });
    } else {
      if (!idVars.length) return setError(tx('Select at least one identifier variable'));
      if (!index) return setError(tx('Select an index variable'));
      if (!values.length) return setError(tx('Select at least one variable to spread'));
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
      title={tx('Restructure')}
      wide
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>{tx('Cancel')}</button>
          <button className="primary" onClick={() => void save()} disabled={busy}>
            {busy ? tx('Converting…') : tx('OK')}
          </button>
        </>
      }
    >
      <label className="check">
        <input type="radio" name="rs-dir" checked={dir === 'tolong'} onChange={() => setDir('tolong')} />
        {tx('Wide to long (stack several variables into one variable; one person becomes several rows)')}
      </label>
      <label className="check">
        <input type="radio" name="rs-dir" checked={dir === 'towide'} onChange={() => setDir('towide')} />
        {tx('Long to wide (spread several rows into several variables; one person keeps a single row)')}
      </label>
      <label className="check">
        <input type="radio" name="rs-dir" checked={dir === 'transpose'} onChange={() => setDir('transpose')} />
        {tx('Transpose (variables become cases, cases become variables)')}
      </label>
      {dir === 'transpose' ? (
        <>
          <p className="hint">{tx('Each selected variable becomes a row and each original case becomes a variable. Up to 1,000 cases; values of text variables become missing.')}</p>
          <div className="field-label">{tx('Variables to transpose')}</div>
          <CheckList ids={all.filter((v) => v.type === 'numeric').map((v) => v.id)} picked={flipVars} onChange={setFlipVars} />
          <div className="form-row">
            <label>
              {tx('Name new variables from')}
              <select value={flipNames} onChange={(e) => setFlipNames(e.target.value)}>
                <option value="">{tx('(Automatic names: var001, var002…)')}</option>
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
          <p className="hint">{tx('For example, the three variables pretest, posttest and followup become two variables, “time” and “score”, and each student becomes three rows. Linear mixed models require long format.')}</p>
          <div className="field-label">{tx('Variables to stack (in the order checked)')}</div>
          <CheckList ids={ids.filter((id) => !more.some((g) => g.vars.includes(id)))} picked={stack} onChange={setStack} />
          <div className="form-row">
            <label>
              {tx('Index variable name')}
              <input type="text" value={indexName} onChange={(e) => setIndexName(e.target.value)} />
            </label>
            <label>
              {tx('Value variable name')}
              <input type="text" value={valueName} onChange={(e) => setValueName(e.target.value)} />
            </label>
          </div>
          {more.map((g, i) => (
            <div key={i} className="stack-group">
              <div className="form-row">
                <label>
                  {tx('Name of target variable {0}', i + 2)}
                  <input type="text" value={g.name} onChange={(e) => setMore(more.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                </label>
                <button className="icon-btn danger" aria-label={tx('Remove target variable {0}', i + 2)} onClick={() => setMore(more.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </div>
              <div className="field-label">{tx('Variables to stack (in the order checked; the number must equal that of the first target variable)')}</div>
              <CheckList
                ids={ids.filter((id) => !stack.includes(id) && !more.some((x, j) => j !== i && x.vars.includes(id)))}
                picked={g.vars}
                onChange={(vs) => setMore(more.map((x, j) => (j === i ? { ...x, vars: vs } : x)))}
              />
            </div>
          ))}
          <div className="form-row">
            <button onClick={() => setMore([...more, { name: uniqueName(tx('value{0}', more.length + 2), [...all.map((v) => v.name), valueName, ...more.map((x) => x.name)]), vars: [] }])} title={tx('Also stack another set of variables into a second variable, e.g. when test score and test time were each measured three times')}>
              {tx('+ Add target variable')}
            </button>
          </div>
          <label className="check">
            <input type="checkbox" checked={dropMissing} onChange={(e) => setDropMissing(e.target.checked)} />
            {tx('Do not create rows whose value is missing (with several target variables, only when all of them are missing)')}
          </label>
          <p className="hint">{tx('The other variables are kept, with their original values repeated on every row. The index variable is 1, 2, 3…, with the original variable names as value labels.')}</p>
        </>
      ) : (
        <>
          <p className="hint">{tx('For example, each student has three rows (three time points) that become one row, with the score spread into the three variables “score.1, score.2, score.3”. Repeated measures ANOVA and the paired-samples t test require wide format.')}</p>
          <div className="field-label">{tx('Identifier variables (equal values are treated as the same person)')}</div>
          <CheckList ids={ids.filter((id) => id !== index && !values.includes(id))} picked={idVars} onChange={setIdVars} />
          <div className="form-row">
            <label>
              {tx('Index variable (each of its values becomes a set of new variables)')}
              <select value={index} onChange={(e) => setIndex(e.target.value)}>
                <option value="">{tx('(Select)')}</option>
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
          <div className="field-label">{tx('Variables to spread')}</div>
          <CheckList ids={ids.filter((id) => id !== index && !idVars.includes(id))} picked={values} onChange={setValues} />
          <label className="check">
            <input type="checkbox" checked={keepOthers} onChange={(e) => setKeepOthers(e.target.checked)} />
            {tx('Keep the other variables (using the values from each person\'s first row)')}
          </label>
        </>
      )}
      {error && <div className="field-error" role="alert">{error}</div>}
      <p className="hint">{tx('The conversion replaces the current data and turns off the filter; only cases that pass the filter are converted. Click Undo to return to the original data.')}</p>
    </Modal>
  );
}
