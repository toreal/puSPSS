// 「資料」選單的對話框：分割檔案、加權觀察值、合併檔案。
import { useMemo, useState } from 'react';
import { commonKeys, planCases } from '../data/merge';
import type { Dataset } from '../data/model';
import { useStore } from './hooks';
import { MeasureBadge, Modal } from './Modal';

// ---- 分割檔案 -------------------------------------------------------------

export function SplitDialog(props: { onClose: () => void }) {
  const store = useStore();
  const [on, setOn] = useState(store.split.length > 0);
  const [picked, setPicked] = useState<string[]>(store.split);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (on && !picked.length) return setError('請至少選擇一個分組變數');
    const err = store.setSplit(on ? picked : []);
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
        <input type="radio" name="split-mode" checked={on} onChange={() => setOn(true)} />
        依群組組織輸出（每一組各做一次分析）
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
        設定後，之後的每個分析與圖表都會依分組變數的每一個組別各做一次，結果依組別分開列出，直到解除分割為止。分組變數為遺漏值的觀察值不納入；不需要先排序。組別最多 50 個。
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
