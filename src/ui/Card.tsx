import type { ReactNode } from 'react';

export function Card({ title, right, children, className = '', id, hidden }: {
  title?: ReactNode; right?: ReactNode; children?: ReactNode; className?: string; id?: string; hidden?: boolean;
}) {
  if (hidden) return null;
  return (
    <div className={`card ${className}`} id={id}>
      {title !== undefined && (
        <div className="card-title">
          <span className="ttl"><span className="chip" />{title}</span>
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

export function ExportButtons({ items }: { items: { label: string; onClick: () => void }[] }) {
  return (
    <span className="export-row">
      {items.map((it) => (
        <button key={it.label} type="button" className="export-btn" onClick={it.onClick}>{it.label}</button>
      ))}
    </span>
  );
}

export function Field({ label, children, style }: { label: ReactNode; children: ReactNode; style?: React.CSSProperties }) {
  return (
    <div className="field" style={style}>
      <label>{label}</label>
      {children}
    </div>
  );
}

export function Status({ text, error }: { text: string; error?: boolean }) {
  if (!text) return null;
  return <div className={`status-line${error ? ' err' : ''}`}>{text}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
