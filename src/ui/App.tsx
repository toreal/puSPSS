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
import { ChooserDialog, GlossaryDialog } from './Help';
import { Results } from './Results';
import { VariableView } from './VariableView';
import { LANGS, enTitle, getLang, setLang, tx, type Lang } from '../i18n';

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
  | { kind: 'chooser' }
  | { kind: 'glossary' }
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

  const confirmDiscard = () => !store.dirty || !hasData || window.confirm(tx('The current project has not been saved. Discard the changes?'));

  const saveProject = async () => {
    const json = serializeProject({ ds: store.ds, filter: store.filter, blocks: store.blocks, settings: store.settings, split: store.split, splitMode: store.splitMode, weight: store.weight }, APP);
    download(await packProject(json), `${store.fileName}${PROJECT_EXT}`, 'application/octet-stream');
    store.markSaved();
    store.notify(tx('Project file downloaded. It contains the data, variable definitions, transformation rules, analysis settings and results.'));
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
        if (!store.engineRef || es.state !== 'ready') return store.notify(tx('Reading .sav files requires the statistics engine. Please wait until it has finished loading and try again.'), 'error');
        setBusy(tx('Reading SPSS file…'));
        const res = datasetFromSav(await store.engineRef.readSav(bytes), bytes);
        finishImport(res.ds, res.warnings, baseName(file.name));
      } else if (ext === 'xlsx' || ext === 'xls') {
        const wb = await readWorkbook(bytes);
        setDialog({ kind: 'import', source: { fileName: file.name, kind: 'excel', sheets: wb.sheets, sheetRows: wb.rows } });
      } else {
        setDialog({ kind: 'import', source: { fileName: file.name, kind: 'text', bytes } });
      }
    } catch (e) {
      store.notify(tx('Cannot open file: {0}', (e as Error).message), 'error');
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
        if (!store.engineRef || es.state !== 'ready') return store.notify(tx('Reading .sav files requires the statistics engine. Please wait until it has finished loading and try again.'), 'error');
        setBusy(tx('Reading SPSS file…'));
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
      store.notify(tx('Cannot open file: {0}', (e as Error).message), 'error');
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
    else store.notify(tx('Imported {0} rows and {1} variables. Check the measurement levels, labels and missing values in Variable View.', ds.nrow.toLocaleString(), ds.vars.length));
  };

  const exportData = async (kind: 'csv' | 'tsv' | 'xlsx' | 'sav') => {
    try {
      if (kind === 'csv') download('﻿' + toDelimited(store.ds, ','), `${store.fileName}.csv`, 'text/csv');
      else if (kind === 'tsv') download('﻿' + toDelimited(store.ds, '\t'), `${store.fileName}.tsv`, 'text/tab-separated-values');
      else if (kind === 'xlsx') download(await toXlsx(store.ds), `${store.fileName}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else {
        if (!store.engineRef || es.state !== 'ready') return store.notify(tx('Exporting .sav files requires the statistics engine. Please wait until it has finished loading and try again.'), 'error');
        setBusy(tx('Creating SPSS file…'));
        await store.ensureSynced();
        const sav = await store.engineRef.writeSav(store.engineMeta());
        if (!writeSavMeasures(sav, store.ds.vars.map((v) => v.measure))) store.notify(tx('Exported, but the measurement levels could not be written to the file.'), 'error');
        download(sav, `${store.fileName}.sav`, 'application/octet-stream');
      }
    } catch (e) {
      store.notify(tx('Export failed: {0}', (e as Error).message), 'error');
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
    label: tx(d.menuLabel ?? d.title),
    tag: enTitle(d) || undefined,
    disabled: !hasData,
    onClick: () => store.addAnalysis(d.id),
  });
  const transforms = store.ds.vars.filter((v) => v.transform);
  const menus: { label: string; items: MenuItem[] }[] = [
    {
      label: tx('File'),
      items: [
        { label: tx('Open Data or Project File…'), hint: 'Ctrl+O', onClick: pickFile },
        { label: tx('Load Sample Data'), onClick: () => confirmDiscard() && (store.replaceDataset(sampleDataset(), tx('Sample_class_survey')), setTab('data')) },
        { label: '', separator: true },
        { label: tx('Save Project File'), hint: 'Ctrl+S', onClick: () => void saveProject(), disabled: !hasData },
        { label: '', separator: true },
        { label: tx('SPSS Syntax…'), onClick: () => setDialog({ kind: 'syntax' }), disabled: !hasData },
        { label: '', separator: true },
        { label: tx('Export Data as CSV'), onClick: () => void exportData('csv'), disabled: !hasData },
        { label: tx('Export Data as TSV'), onClick: () => void exportData('tsv'), disabled: !hasData },
        { label: tx('Export Data as Excel (.xlsx)'), onClick: () => void exportData('xlsx'), disabled: !hasData },
        { label: tx('Export Data as SPSS (.sav)'), onClick: () => void exportData('sav'), disabled: !hasData },
      ],
    },
    {
      label: tx('Edit'),
      items: [
        { label: tx('Undo'), hint: 'Ctrl+Z', onClick: () => store.undo(), disabled: !store.canUndo },
        { label: tx('Redo'), hint: 'Ctrl+Y', onClick: () => store.redo(), disabled: !store.canRedo },
        { label: '', separator: true },
        { label: tx('Add Variable'), onClick: () => void store.addVariable(), disabled: false },
        { label: tx('Add Row at End'), onClick: () => store.insertRow(store.ds.nrow), disabled: !hasData },
      ],
    },
    {
      label: tx('Data'),
      items: [
        { label: tx('Sort Cases…'), onClick: () => setDialog({ kind: 'sort' }), disabled: !hasData },
        { label: store.filter.enabled ? tx('Select Cases… (On)') : tx('Select Cases…'), onClick: () => setDialog({ kind: 'filter' }), disabled: !hasData },
        { label: '', separator: true },
        {
          label: tx('Merge Files'),
          children: [
            { label: tx('Add Cases…'), onClick: () => pickMergeFile('cases'), disabled: !hasData },
            { label: tx('Add Variables…'), onClick: () => pickMergeFile('vars'), disabled: !hasData },
          ],
        },
        { label: tx('Aggregate…'), onClick: () => setDialog({ kind: 'aggregate' }), disabled: !hasData },
        { label: tx('Restructure…'), onClick: () => setDialog({ kind: 'restructure' }), disabled: !hasData },
        { label: '', separator: true },
        { label: store.split.length ? tx('Split File… (On)') : tx('Split File…'), onClick: () => setDialog({ kind: 'split' }), disabled: !hasData },
        { label: store.weight ? tx('Weight Cases… (On)') : tx('Weight Cases…'), onClick: () => setDialog({ kind: 'weight' }), disabled: !hasData },
        { label: '', separator: true },
        { label: store.settings.showValueLabels ? tx('Data View: Show Raw Values') : tx('Data View: Show Value Labels'), onClick: () => store.setSettings({ showValueLabels: !store.settings.showValueLabels }), disabled: !hasData },
        { label: tx('Recompute All Analyses'), onClick: () => store.rerunAll(), disabled: store.blocks.length === 0 },
      ],
    },
    {
      label: tx('Transform'),
      items: [
        { label: tx('Compute Variable…'), onClick: () => setDialog({ kind: 'compute' }), disabled: !hasData },
        { label: tx('Recode…'), onClick: () => setDialog({ kind: 'recode' }), disabled: !hasData },
        { label: tx('Reverse Scoring…'), onClick: () => setDialog({ kind: 'reverse' }), disabled: !hasData },
        ...(transforms.length ? [{ label: '', separator: true } as MenuItem] : []),
        ...transforms
          .filter((v) => v.transform!.kind !== 'reverse')
          .map(
            (v): MenuItem => ({
              label: tx('Edit Rule: {0}', v.name),
              tag: describeTransform(v.transform!, store.ds).slice(0, 28),
              onClick: () => setDialog(v.transform!.kind === 'compute' ? { kind: 'compute', editId: v.id } : { kind: 'recode', editId: v.id }),
            }),
          ),
      ],
    },
    {
      // SPSS 的「分析」選單階層
      label: tx('Analyze'),
      items: ANALYZE_GROUPS.map((g): MenuItem => ({ label: tx(g), children: ANALYSES.filter((d) => d.menu === g).map(analysisItem) })),
    },
    { label: tx(CHART_MENU), items: ANALYSES.filter((d) => d.menu === CHART_MENU).map(analysisItem) },
    {
      label: tx('Help'),
      items: [
        { label: tx('Which Analysis Should I Use?…'), onClick: () => setDialog({ kind: 'chooser' }) },
        { label: tx('Glossary of Statistical Terms…'), onClick: () => setDialog({ kind: 'glossary' }) },
        { label: '', separator: true },
        { label: tx('About This App'), onClick: () => setDialog({ kind: 'about' }) },
      ],
    },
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
      ? tx('Statistics engine ready · {0} · jmv {1}', es.info?.r.replace(/ \(.*\)/, ''), es.info?.jmv)
      : es.state === 'error'
        ? tx('The statistics engine failed to start: {0}', es.error)
        : es.progress?.stage === 'packages'
          ? tx('Downloading statistics packages… {0}%', pct ?? 0)
          : es.progress?.stage === 'unpack'
            ? tx('Unpacking statistics packages…')
            : es.progress?.stage === 'init'
              ? tx('Starting R and jmv…')
              : tx('Loading the R runtime…');

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand" title={APP}>
          puStat
        </div>
        <nav className="menubar" aria-label={tx('Main menu')}>
          {menus.map((m) => (
            <Menu key={m.label} label={m.label} items={m.items} open={openMenu === m.label} onToggle={(o) => setOpenMenu(o ? m.label : null)} onHover={() => openMenu && openMenu !== m.label && setOpenMenu(m.label)} />
          ))}
        </nav>
        <div className="file-name" title={tx('Current project name')}>
          {store.dirty && hasData ? '● ' : ''}
          {store.fileName}
        </div>
        <label className="lang-switch" title="Language">
          <span aria-hidden="true">🌐</span>
          <select aria-label="Language" value={getLang()} onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGS.map((l) => (
              <option key={l.code} value={l.code} lang={l.html}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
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
              <h1>{tx('Statistical analysis for teaching')}</h1>
              <p>{tx('Runs in your browser with nothing to install. Statistics are computed by R and the jmv package, and your data never leaves your computer.')}</p>
              <div className="welcome-actions">
                <button className="primary big" onClick={pickFile}>
                  {tx('Open data or project file')}
                </button>
                <button className="big" onClick={() => store.replaceDataset(sampleDataset(), tx('Sample_class_survey'))}>
                  {tx('Load Sample Data')}
                </button>
                <button className="big" onClick={() => void store.addVariable()}>
                  {tx('Create blank dataset')}
                </button>
              </div>
              <p className="hint">{tx('Supports CSV, TSV, Excel (.xlsx), SPSS (.sav) and project files (.pustat). You can also drag a file here.')}</p>
              <ol className="steps">
                <li>{tx('Import a data file or open a project file.')}</li>
                <li>{tx('Check the measurement levels, labels and missing values in “Variable View”.')}</li>
                <li>{tx('Choose an analysis from the menu and assign variables in the dialog; results appear on the right immediately.')}</li>
                <li>{tx('Copy tables and charts into your report, and save the project file.')}</li>
              </ol>
            </div>
          ) : (
            <>
              <div className="tabs" role="tablist" aria-label={tx('Data editor')}>
                <button role="tab" aria-selected={tab === 'data'} className={tab === 'data' ? 'on' : ''} onClick={() => setTab('data')}>
                  {tx('Data View')}
                </button>
                <button role="tab" aria-selected={tab === 'vars'} className={tab === 'vars' ? 'on' : ''} onClick={() => setTab('vars')}>
                  {tx('Variable View')}
                </button>
                <span className="spacer" />
                {store.filter.enabled && (
                  <button className="chip" onClick={() => setDialog({ kind: 'filter' })} title={tx('Filter condition: {0}', store.filter.expr)}>
                    {tx('Filtered: ')}{store.selectedCount.toLocaleString()} / {store.ds.nrow.toLocaleString()}
                  </button>
                )}
                {store.split.length > 0 && (
                  <button className="chip" onClick={() => setDialog({ kind: 'split' })} title={tx('Every analysis is run once for each group of these variables; click to change or turn off')}>
                    {store.splitMode === 'compare' ? tx('Compare groups') : tx('Split by')}{tx(': ')}{store.splitNames.join(tx(', '))}
                  </button>
                )}
                {store.weight && (
                  <button className="chip" onClick={() => setDialog({ kind: 'weight' })} title={tx('Every analysis uses this variable as frequency weights; click to change or turn off')}>
                    {tx('Weight by: ')}{store.weightName}
                  </button>
                )}
                {store.filterError && <span className="chip error">{tx('Filter error: ')}{store.filterError}</span>}
                <button className="icon-btn" onClick={() => store.undo()} disabled={!store.canUndo} title={tx('Undo (Ctrl+Z)')} aria-label={tx('Undo')}>
                  ↶
                </button>
                <button className="icon-btn" onClick={() => store.redo()} disabled={!store.canRedo} title={tx('Redo (Ctrl+Y)')} aria-label={tx('Redo')}>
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
        <div className="splitter" role="separator" aria-orientation="vertical" aria-label={tx('Resize panels')} onMouseDown={startDrag} />
        <div className="right" style={{ width: `${100 - split}%` }}>
          <Results />
        </div>
      </main>

      <footer className="statusbar">
        <span className={`engine ${es.state}`} role="status">
          <span className="dot" />
          {engineText}
        </span>
        {es.state === 'loading' && <progress max={100} value={pct ?? undefined} aria-label={tx('Statistics engine loading progress')} />}
        {store.canRetryEngine && (
          <button className="retry" onClick={() => store.retryEngine()} title={tx('Download and start the statistics engine again; your data and analysis settings are kept')}>
            {tx('Retry')}
          </button>
        )}
        <span className="spacer" />
        {hasData && (
          <span>
            {store.ds.nrow.toLocaleString()} {tx('rows ×')} {store.ds.vars.length} {tx('variables')}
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
        <Modal title={tx('This Project File Was Saved by an Older Version')} onClose={() => setDialog(null)} footer={<button className="primary" onClick={() => setDialog(null)}>{tx('Got it')}</button>}>
          <p>{tx('The results are shown as they were saved. When they are recomputed after the data or options change, the numbers or tables of the following analyses will differ from the originals: ')}</p>
          <ul>
            {dialog.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
          <p className="hint">{tx('See “Differences from SPSS” for details. This notice will not appear again once you save the project.')}</p>
        </Modal>
      )}
      {dialog?.kind === 'about' && <About onClose={() => setDialog(null)} />}
      {dialog?.kind === 'chooser' && <ChooserDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'glossary' && <GlossaryDialog onClose={() => setDialog(null)} />}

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
      <div className="modal" role="dialog" aria-modal="true" aria-label={tx('About This App')}>
        <header className="modal-head">
          <h2>{tx('About')} {APP}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={tx('Close')}>
            ✕
          </button>
        </header>
        <div className="modal-body about">
          <p>{tx('A web-based statistical analysis system for teaching. The data editor, analysis dialogs and results viewer were developed for this project; all statistical computation and plotting is done by R and the jmv package, and the front end performs no statistical calculations.')}</p>
          <p>{tx('R runs inside your browser through webR; your data is not uploaded to any server.')}</p>
          {info && (
            <ul>
              <li>{info.r}</li>
              <li>jmv {info.jmv} (jmvcore {info.jmvcore})</li>
              <li>ggplot2 {info.ggplot2}</li>
            </ul>
          )}
          <p className="hint">{tx('Some defaults differ from SPSS (for example, t tests also report the Welch correction, and the ANOVA effect size options); if numbers differ from your textbook, see the list of differences. Analyses that jmv does not provide (stepwise regression, LSD/Bonferroni/Scheffé post hoc tests, cluster, discriminant, linear mixed models, survival analysis) are computed with base R functions and the MASS, lmerTest and survival packages.')}</p>
        </div>
      </div>
    </div>
  );
}
