import { useEffect, useRef, useState } from 'react';
import { ANALYSES, ANALYZE_GROUPS, CHART_MENU } from '../analyses/defs';
import {
  PROJECT_EXT,
  datasetFromSav,
  download,
  packProject,
  parseProject,
  projectNotices,
  readWorkbook,
  serializeProject,
  toDelimited,
  toXlsx,
  unpackProject,
} from '../data/io';
import type { Dataset } from '../data/model';
import { writeSavMeasures } from '../data/sav';
import { sampleDataset } from '../data/sample';
import { describeTransform } from '../data/transforms';
import { AnalysisPanel } from './AnalysisPanel';
import { DataGrid } from './DataGrid';
import { AggregateDialog, MergeDialog, RestructureDialog, SplitDialog, WeightDialog } from './dataDialogs';
import { Modal } from './Modal';
import { SyntaxDialog } from './SyntaxDialog';
import { ComputeDialog, FilterDialog, ImportDialog, RecodeDialog, ReverseDialog, SortDialog, type ImportSource } from './dialogs';
import { useKey, useStore } from './hooks';
import { Results } from './Results';
import { VariableView } from './VariableView';

const APP = 'puStat 0.1.0';

type Dialog =
  | { kind: 'import'; source: ImportSource; merge?: MergeMode }
  | { kind: 'merge'; mode: MergeMode; other: Dataset; otherName: string }
  | { kind: 'split' }
  | { kind: 'aggregate' }
  | { kind: 'restructure' }
  | { kind: 'syntax' }
  | { kind: 'weight' }
  | { kind: 'compute'; editId?: string }
  | { kind: 'recode'; editId?: string }
  | { kind: 'reverse' }
  | { kind: 'filter' }
  | { kind: 'sort' }
  | { kind: 'about' }
  | { kind: 'notice'; lines: string[] }
  | null;

type MergeMode = 'cases' | 'vars';

interface MenuItem {
  label: string;
  hint?: string;
  onClick?: () => void;
  disabled?: boolean;
  separator?: boolean;
  tag?: string;
  children?: MenuItem[];
}

function Menu(props: { label: string; items: MenuItem[]; open: boolean; onToggle: (open: boolean) => void; onHover: () => void }) {
  return (
    <div className="menu" onMouseEnter={props.onHover}>
      <button className={`menu-btn${props.open ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={props.open} onClick={() => props.onToggle(!props.open)}>
        {props.label}
      </button>
      {props.open && (
        <ul className="menu-list" role="menu" aria-label={props.label}>
          {props.items.map((it, i) =>
            it.separator ? (
              <li key={i} role="separator" className="sep" />
            ) : it.children ? (
              <li key={i} role="none" className="has-sub">
                <button role="menuitem" aria-haspopup="menu">
                  <span>{it.label}</span>
                  <span className="kbd" aria-hidden="true">
                    ▸
                  </span>
                </button>
                <ul className="menu-list sub" role="menu" aria-label={it.label}>
                  {it.children.map((c, j) => (
                    <li key={j} role="none">
                      <button
                        role="menuitem"
                        disabled={c.disabled}
                        onClick={() => {
                          props.onToggle(false);
                          c.onClick?.();
                        }}
                      >
                        <span>{c.label}</span>
                        {c.tag && <span className="tag">{c.tag}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ) : (
              <li key={i} role="none">
                <button
                  role="menuitem"
                  disabled={it.disabled}
                  onClick={() => {
                    props.onToggle(false);
                    it.onClick?.();
                  }}
                >
                  <span>{it.label}</span>
                  {it.tag && <span className="tag">{it.tag}</span>}
                  {it.hint && <span className="kbd">{it.hint}</span>}
                </button>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function baseName(file: string) {
  return file.replace(/\.[^.]+$/, '');
}

export function App() {
  const store = useStore();
  const [dialog, setDialog] = useState<Dialog>(null);
  // 分析對話框按「貼上語法」時，自動開啟語法視窗
  useEffect(() => {
    if (store.pendingSyntax !== null && dialog?.kind !== 'syntax') setDialog({ kind: 'syntax' });
  });
  const [tab, setTab] = useState<'data' | 'vars'>('data');
  const [focusVar, setFocusVar] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [split, setSplit] = useState(54);
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mergeInput = useRef<HTMLInputElement>(null);
  const mergeMode = useRef<MergeMode>('cases');
  const mainRef = useRef<HTMLDivElement>(null);
  const hasData = store.ds.vars.length > 0;
  const active = store.block(store.activeBlock);
  const es = store.engineStatus;

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.menu')) setOpenMenu(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (store.dirty && store.ds.vars.length) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [store]);

  useEffect(() => {
    document.title = `${store.dirty ? '● ' : ''}${store.fileName} – puStat`;
  });

  const confirmDiscard = () => !store.dirty || !hasData || window.confirm('目前的專案尚未儲存，確定要捨棄變更嗎？');

  const saveProject = async () => {
    const json = serializeProject({ ds: store.ds, filter: store.filter, blocks: store.blocks, settings: store.settings, split: store.split, splitMode: store.splitMode, weight: store.weight }, APP);
    download(await packProject(json), `${store.fileName}${PROJECT_EXT}`, 'application/octet-stream');
    store.markSaved();
    store.notify('專案檔已下載。檔案內含資料、變數定義、轉換規則、分析設定與結果。');
  };

  const openFile = async (file: File) => {
    const ext = file.name.toLowerCase().split('.').pop() ?? '';
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      if (ext === 'pustat') {
        const text = await unpackProject(bytes);
        store.loadProject(parseProject(text), baseName(file.name));
        setTab('data');
        const notices = projectNotices(text);
        if (notices.length) setDialog({ kind: 'notice', lines: notices });
      } else if (ext === 'sav') {
        if (!store.engineRef || es.state !== 'ready') return store.notify('讀取 .sav 需要統計引擎，請等引擎載入完成後再試一次。', 'error');
        setBusy('讀取 SPSS 檔案…');
        const res = datasetFromSav(await store.engineRef.readSav(bytes), bytes);
        finishImport(res.ds, res.warnings, baseName(file.name));
      } else if (ext === 'xlsx' || ext === 'xls') {
        const wb = await readWorkbook(bytes);
        setDialog({ kind: 'import', source: { fileName: file.name, kind: 'excel', sheets: wb.sheets, sheetRows: wb.rows } });
      } else {
        setDialog({ kind: 'import', source: { fileName: file.name, kind: 'text', bytes } });
      }
    } catch (e) {
      store.notify(`無法開啟檔案：${(e as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  /** 合併檔案：讀入第二個檔案（不取代目前的資料），再開啟合併對話框 */
  const openMergeFile = async (file: File, mode: MergeMode) => {
    const ext = file.name.toLowerCase().split('.').pop() ?? '';
    const bytes = new Uint8Array(await file.arrayBuffer());
    const otherName = baseName(file.name);
    try {
      if (ext === 'pustat') {
        setDialog({ kind: 'merge', mode, other: parseProject(await unpackProject(bytes)).ds, otherName });
      } else if (ext === 'sav') {
        if (!store.engineRef || es.state !== 'ready') return store.notify('讀取 .sav 需要統計引擎，請等引擎載入完成後再試一次。', 'error');
        setBusy('讀取 SPSS 檔案…');
        const res = datasetFromSav(await store.engineRef.readSav(bytes), bytes);
        if (res.warnings.length) store.notify(res.warnings.join(' '), 'error');
        setDialog({ kind: 'merge', mode, other: res.ds, otherName });
      } else if (ext === 'xlsx' || ext === 'xls') {
        const wb = await readWorkbook(bytes);
        setDialog({ kind: 'import', merge: mode, source: { fileName: file.name, kind: 'excel', sheets: wb.sheets, sheetRows: wb.rows } });
      } else {
        setDialog({ kind: 'import', merge: mode, source: { fileName: file.name, kind: 'text', bytes } });
      }
    } catch (e) {
      store.notify(`無法開啟檔案：${(e as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const pickMergeFile = (mode: MergeMode) => {
    mergeMode.current = mode;
    mergeInput.current?.click();
  };

  const finishImport = (ds: Dataset, warnings: string[], name: string) => {
    store.replaceDataset(ds, name);
    setDialog(null);
    setTab('vars');
    if (warnings.length) store.notify(warnings.join(' '), 'error');
    else store.notify(`已匯入 ${ds.nrow.toLocaleString()} 列、${ds.vars.length} 個變數。請在變數檢視確認測量尺度、標籤與遺漏值設定。`);
  };

  const exportData = async (kind: 'csv' | 'tsv' | 'xlsx' | 'sav') => {
    try {
      if (kind === 'csv') download('﻿' + toDelimited(store.ds, ','), `${store.fileName}.csv`, 'text/csv');
      else if (kind === 'tsv') download('﻿' + toDelimited(store.ds, '\t'), `${store.fileName}.tsv`, 'text/tab-separated-values');
      else if (kind === 'xlsx') download(await toXlsx(store.ds), `${store.fileName}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else {
        if (!store.engineRef || es.state !== 'ready') return store.notify('匯出 .sav 需要統計引擎，請等引擎載入完成後再試一次。', 'error');
        setBusy('產生 SPSS 檔案…');
        await store.ensureSynced();
        const sav = await store.engineRef.writeSav(store.engineMeta());
        if (!writeSavMeasures(sav, store.ds.vars.map((v) => v.measure))) store.notify('已匯出，但測量尺度無法寫入檔案。', 'error');
        download(sav, `${store.fileName}.sav`, 'application/octet-stream');
      }
    } catch (e) {
      store.notify(`匯出失敗：${(e as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const pickFile = () => {
    if (confirmDiscard()) fileInput.current?.click();
  };

  useKey((e) => {
    const mod = e.ctrlKey || e.metaKey;
    const tag = (e.target as HTMLElement).tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (hasData) void saveProject();
    } else if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      pickFile();
    } else if (mod && e.key.toLowerCase() === 'z' && !typing) {
      e.preventDefault();
      if (e.shiftKey) store.redo();
      else store.undo();
    } else if (mod && e.key.toLowerCase() === 'y' && !typing) {
      e.preventDefault();
      store.redo();
    } else if (e.key === 'Escape' && !dialog) {
      if (openMenu) setOpenMenu(null);
      else if (store.activeBlock && !typing) store.setActive(null);
    }
  });

  const analysisItem = (d: (typeof ANALYSES)[number]): MenuItem => ({
    label: d.menuLabel ?? d.title,
    tag: d.titleEn,
    disabled: !hasData,
    onClick: () => store.addAnalysis(d.id),
  });
  const transforms = store.ds.vars.filter((v) => v.transform);
  const menus: { label: string; items: MenuItem[] }[] = [
    {
      label: '檔案',
      items: [
        { label: '開啟資料或專案檔…', hint: 'Ctrl+O', onClick: pickFile },
        { label: '載入範例資料', onClick: () => confirmDiscard() && (store.replaceDataset(sampleDataset(), '範例_班級問卷'), setTab('data')) },
        { label: '', separator: true },
        { label: '儲存專案檔', hint: 'Ctrl+S', onClick: () => void saveProject(), disabled: !hasData },
        { label: '', separator: true },
        { label: 'SPSS 語法…', onClick: () => setDialog({ kind: 'syntax' }), disabled: !hasData },
        { label: '', separator: true },
        { label: '匯出資料為 CSV', onClick: () => void exportData('csv'), disabled: !hasData },
        { label: '匯出資料為 TSV', onClick: () => void exportData('tsv'), disabled: !hasData },
        { label: '匯出資料為 Excel (.xlsx)', onClick: () => void exportData('xlsx'), disabled: !hasData },
        { label: '匯出資料為 SPSS (.sav)', onClick: () => void exportData('sav'), disabled: !hasData },
        { label: '', separator: true },
        { label: '關於本系統', onClick: () => setDialog({ kind: 'about' }) },
      ],
    },
    {
      label: '編輯',
      items: [
        { label: '復原', hint: 'Ctrl+Z', onClick: () => store.undo(), disabled: !store.canUndo },
        { label: '重做', hint: 'Ctrl+Y', onClick: () => store.redo(), disabled: !store.canRedo },
        { label: '', separator: true },
        { label: '新增變數', onClick: () => void store.addVariable(), disabled: false },
        { label: '在最後新增一列', onClick: () => store.insertRow(store.ds.nrow), disabled: !hasData },
      ],
    },
    {
      label: '資料',
      items: [
        { label: '排序觀察值…', onClick: () => setDialog({ kind: 'sort' }), disabled: !hasData },
        { label: store.filter.enabled ? '篩選觀察值…（已啟用）' : '篩選觀察值…', onClick: () => setDialog({ kind: 'filter' }), disabled: !hasData },
        { label: '', separator: true },
        {
          label: '合併檔案',
          children: [
            { label: '新增觀察值…', onClick: () => pickMergeFile('cases'), disabled: !hasData },
            { label: '新增變數…', onClick: () => pickMergeFile('vars'), disabled: !hasData },
          ],
        },
        { label: '聚合…', onClick: () => setDialog({ kind: 'aggregate' }), disabled: !hasData },
        { label: '重新架構…', onClick: () => setDialog({ kind: 'restructure' }), disabled: !hasData },
        { label: '', separator: true },
        { label: store.split.length ? '分割檔案…（已啟用）' : '分割檔案…', onClick: () => setDialog({ kind: 'split' }), disabled: !hasData },
        { label: store.weight ? '加權觀察值…（已啟用）' : '加權觀察值…', onClick: () => setDialog({ kind: 'weight' }), disabled: !hasData },
        { label: '', separator: true },
        { label: store.settings.showValueLabels ? '資料檢視：顯示原始值' : '資料檢視：顯示值標籤', onClick: () => store.setSettings({ showValueLabels: !store.settings.showValueLabels }), disabled: !hasData },
        { label: '重新計算全部分析', onClick: () => store.rerunAll(), disabled: store.blocks.length === 0 },
      ],
    },
    {
      label: '轉換',
      items: [
        { label: '計算變數…', onClick: () => setDialog({ kind: 'compute' }), disabled: !hasData },
        { label: '重新編碼…', onClick: () => setDialog({ kind: 'recode' }), disabled: !hasData },
        { label: '反向計分…', onClick: () => setDialog({ kind: 'reverse' }), disabled: !hasData },
        ...(transforms.length ? [{ label: '', separator: true } as MenuItem] : []),
        ...transforms
          .filter((v) => v.transform!.kind !== 'reverse')
          .map(
            (v): MenuItem => ({
              label: `修改規則：${v.name}`,
              tag: describeTransform(v.transform!, store.ds).slice(0, 28),
              onClick: () => setDialog(v.transform!.kind === 'compute' ? { kind: 'compute', editId: v.id } : { kind: 'recode', editId: v.id }),
            }),
          ),
      ],
    },
    {
      // SPSS 的「分析」選單階層
      label: '分析',
      items: ANALYZE_GROUPS.map((g): MenuItem => ({ label: g, children: ANALYSES.filter((d) => d.menu === g).map(analysisItem) })),
    },
    { label: CHART_MENU, items: ANALYSES.filter((d) => d.menu === CHART_MENU).map(analysisItem) },
  ];

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => {
      const rect = mainRef.current!.getBoundingClientRect();
      setSplit(Math.max(25, Math.min(75, ((ev.clientX - rect.left) / rect.width) * 100)));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const pct = es.progress?.total ? Math.round(((es.progress.loaded ?? 0) / es.progress.total) * 100) : null;
  const engineText =
    es.state === 'ready'
      ? `統計引擎就緒 · ${es.info?.r.replace(/ \(.*\)/, '')} · jmv ${es.info?.jmv}`
      : es.state === 'error'
        ? `統計引擎無法啟動：${es.error}`
        : es.progress?.stage === 'packages'
          ? `下載統計套件… ${pct ?? 0}%`
          : es.progress?.stage === 'unpack'
            ? '解開統計套件…'
            : es.progress?.stage === 'init'
              ? '啟動 R 與 jmv…'
              : '載入 R 執行環境…';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand" title={APP}>
          puStat
        </div>
        <nav className="menubar" aria-label="主選單">
          {menus.map((m) => (
            <Menu key={m.label} label={m.label} items={m.items} open={openMenu === m.label} onToggle={(o) => setOpenMenu(o ? m.label : null)} onHover={() => openMenu && openMenu !== m.label && setOpenMenu(m.label)} />
          ))}
        </nav>
        <div className="file-name" title="目前的專案名稱">
          {store.dirty && hasData ? '● ' : ''}
          {store.fileName}
        </div>
      </header>

      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".csv,.tsv,.txt,.xlsx,.xls,.sav,.pustat"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void openFile(f);
        }}
      />

      <input
        ref={mergeInput}
        type="file"
        hidden
        accept=".csv,.tsv,.txt,.xlsx,.xls,.sav,.pustat"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void openMergeFile(f, mergeMode.current);
        }}
      />

      <main className="main" ref={mainRef}>
        <div className="left" style={{ width: `${split}%` }}>
          {active && active.kind === 'analysis' ? (
            <AnalysisPanel block={active} key={active.id} />
          ) : !hasData ? (
            <div
              className="welcome"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files[0];
                if (f) void openFile(f);
              }}
            >
              <h1>教學用統計分析</h1>
              <p>在瀏覽器執行，不需安裝軟體。統計計算由 R 與 jmv 套件執行，資料不會離開你的電腦。</p>
              <div className="welcome-actions">
                <button className="primary big" onClick={pickFile}>
                  開啟資料或專案檔
                </button>
                <button className="big" onClick={() => store.replaceDataset(sampleDataset(), '範例_班級問卷')}>
                  載入範例資料
                </button>
                <button className="big" onClick={() => void store.addVariable()}>
                  建立空白資料
                </button>
              </div>
              <p className="hint">支援 CSV、TSV、Excel (.xlsx)、SPSS (.sav) 與專案檔 (.pustat)，也可以把檔案拖曳到這裡。</p>
              <ol className="steps">
                <li>匯入資料檔或開啟專案檔。</li>
                <li>在「變數檢視」確認測量尺度、標籤與遺漏值設定。</li>
                <li>從選單選擇分析，在對話框指定變數，結果即時顯示在右側。</li>
                <li>複製表格與圖表到報告，並儲存專案檔。</li>
              </ol>
            </div>
          ) : (
            <>
              <div className="tabs" role="tablist" aria-label="資料編輯器">
                <button role="tab" aria-selected={tab === 'data'} className={tab === 'data' ? 'on' : ''} onClick={() => setTab('data')}>
                  資料檢視
                </button>
                <button role="tab" aria-selected={tab === 'vars'} className={tab === 'vars' ? 'on' : ''} onClick={() => setTab('vars')}>
                  變數檢視
                </button>
                <span className="spacer" />
                {store.filter.enabled && (
                  <button className="chip" onClick={() => setDialog({ kind: 'filter' })} title={`篩選條件：${store.filter.expr}`}>
                    篩選中：{store.selectedCount.toLocaleString()} / {store.ds.nrow.toLocaleString()}
                  </button>
                )}
                {store.split.length > 0 && (
                  <button className="chip" onClick={() => setDialog({ kind: 'split' })} title="每個分析都依這些變數的組別各做一次；按一下修改或解除">
                    {store.splitMode === 'compare' ? '比較群組' : '分割依據'}：{store.splitNames.join('、')}
                  </button>
                )}
                {store.weight && (
                  <button className="chip" onClick={() => setDialog({ kind: 'weight' })} title="每個分析都以這個變數作為次數加權；按一下修改或解除">
                    加權依據：{store.weightName}
                  </button>
                )}
                {store.filterError && <span className="chip error">篩選條件有誤：{store.filterError}</span>}
                <button className="icon-btn" onClick={() => store.undo()} disabled={!store.canUndo} title="復原 (Ctrl+Z)" aria-label="復原">
                  ↶
                </button>
                <button className="icon-btn" onClick={() => store.redo()} disabled={!store.canRedo} title="重做 (Ctrl+Y)" aria-label="重做">
                  ↷
                </button>
              </div>
              <div className="tabpanel" role="tabpanel">
                {tab === 'data' ? (
                  <DataGrid
                    onEditVariable={(id) => {
                      setFocusVar(id);
                      setTab('vars');
                    }}
                  />
                ) : (
                  <VariableView focusId={focusVar} />
                )}
              </div>
            </>
          )}
        </div>
        <div className="splitter" role="separator" aria-orientation="vertical" aria-label="調整左右寬度" onMouseDown={startDrag} />
        <div className="right" style={{ width: `${100 - split}%` }}>
          <Results />
        </div>
      </main>

      <footer className="statusbar">
        <span className={`engine ${es.state}`} role="status">
          <span className="dot" />
          {engineText}
        </span>
        {es.state === 'loading' && <progress max={100} value={pct ?? undefined} aria-label="統計引擎載入進度" />}
        {store.canRetryEngine && (
          <button className="retry" onClick={() => store.retryEngine()} title="重新下載並啟動統計引擎；資料與分析設定都會保留">
            重試
          </button>
        )}
        <span className="spacer" />
        {hasData && (
          <span>
            {store.ds.nrow.toLocaleString()} 列 × {store.ds.vars.length} 個變數
          </span>
        )}
      </footer>

      {dialog?.kind === 'import' && (
        <ImportDialog
          source={dialog.source}
          onClose={() => setDialog(null)}
          onImport={(ds, w) => {
            const name = baseName(dialog.source.fileName);
            if (!dialog.merge) return finishImport(ds, w, name);
            if (w.length) store.notify(w.join(' '), 'error');
            setDialog({ kind: 'merge', mode: dialog.merge, other: ds, otherName: name });
          }}
        />
      )}
      {dialog?.kind === 'merge' && <MergeDialog mode={dialog.mode} other={dialog.other} otherName={dialog.otherName} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'split' && <SplitDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'aggregate' && <AggregateDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'restructure' && <RestructureDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'syntax' && <SyntaxDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'weight' && <WeightDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'compute' && <ComputeDialog editId={dialog.editId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'recode' && <RecodeDialog editId={dialog.editId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'reverse' && <ReverseDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'filter' && <FilterDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'sort' && <SortDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'notice' && (
        <Modal title="這個專案檔是舊版儲存的" onClose={() => setDialog(null)} footer={<button className="primary" onClick={() => setDialog(null)}>知道了</button>}>
          <p>結果目前維持存檔時的樣子。之後資料或選項變動而重新計算時，下列分析的數字或表格會與原本不同：</p>
          <ul>
            {dialog.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
          <p className="hint">詳細說明見「與 SPSS 的差異清單」。重新儲存後，這個提示不會再出現。</p>
        </Modal>
      )}
      {dialog?.kind === 'about' && <About onClose={() => setDialog(null)} />}

      {busy && (
        <div className="busy" role="status">
          <span className="spinner" /> {busy}
        </div>
      )}
      {store.toast && (
        <div className={`toast ${store.toast.kind}`} role={store.toast.kind === 'error' ? 'alert' : 'status'}>
          {store.toast.text}
        </div>
      )}
    </div>
  );
}

function About({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const info = store.engineStatus.info;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="關於本系統">
        <header className="modal-head">
          <h2>關於 {APP}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="關閉">
            ✕
          </button>
        </header>
        <div className="modal-body about">
          <p>教學用網頁統計分析系統。資料編輯器、分析對話框與結果檢視器為本專案開發；所有統計計算與繪圖都交給 R 與 jmv 套件執行，前端不做任何統計計算。</p>
          <p>R 透過 webR 在你的瀏覽器內執行，資料不會上傳到任何伺服器。</p>
          {info && (
            <ul>
              <li>{info.r}</li>
              <li>jmv {info.jmv}（jmvcore {info.jmvcore}）</li>
              <li>ggplot2 {info.ggplot2}</li>
            </ul>
          )}
          <p className="hint">部分預設值與 SPSS 不同（例如 t 檢定同時列出 Welch 校正、ANOVA 效果量的選項），數字若與教材不同請參考差異清單。jmv 沒有的分析（逐步迴歸、事後比較 LSD／Bonferroni／Scheffé、集群、區別、線性混合模型、存活分析）以 R 內建函數與 MASS、lmerTest、survival 套件計算。</p>
        </div>
      </div>
    </div>
  );
}
