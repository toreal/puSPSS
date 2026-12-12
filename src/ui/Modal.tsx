import { useEffect, useRef, type ReactNode } from 'react';
import { tx } from '../i18n';

export function Modal(props: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal-close)');
    (first ?? ref.current)?.focus();
    return () => prev?.focus?.();
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        className={`modal${props.wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        ref={ref}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            props.onClose();
          }
        }}
      >
        <header className="modal-head">
          <h2>{props.title}</h2>
          <button className="icon-btn modal-close" onClick={props.onClose} aria-label={tx('Close')}>
            ✕
          </button>
        </header>
        <div className="modal-body">{props.children}</div>
        {props.footer && <footer className="modal-foot">{props.footer}</footer>}
      </div>
    </div>
  );
}

export function MeasureBadge({ measure }: { measure: 'nominal' | 'ordinal' | 'continuous' }) {
  const text = measure === 'nominal' ? tx('N') : measure === 'ordinal' ? tx('O') : tx('C');
  const full = measure === 'nominal' ? tx('Nominal') : measure === 'ordinal' ? tx('Ordinal') : tx('Continuous');
  return (
    <span className={`badge badge-${measure}`} title={full} aria-label={full}>
      {text}
    </span>
  );
}
