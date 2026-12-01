import { useEffect } from 'react';
import { closeDialog, dismissToast, useUi, type Dialog } from '../state/ui';

function DialogView({ d }: { d: Dialog }) {
  const finish = (v: unknown) => {
    closeDialog(d);
    (d.resolve as (x: unknown) => void)(v);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(d.kind === 'confirm' ? false : d.kind === 'alert' ? true : null);
      if (e.key === 'Enter' && d.kind !== 'choose') finish(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return (
    <div className="site-overlay dialog-overlay" onClick={(e) => { if (e.target === e.currentTarget) finish(d.kind === 'confirm' ? false : d.kind === 'alert' ? true : null); }}>
      <div className="site-panel dialog-panel" role="alertdialog" aria-modal="true">
        {d.title && <div className="card-title"><span className="ttl"><span className="chip" />{d.title}</span></div>}
        {d.kind !== 'choose' && <div className="dialog-message">{d.message}</div>}
        {d.kind === 'choose' && d.message && <div className="dialog-message">{d.message}</div>}
        {d.kind === 'confirm' && (
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => finish(false)}>{d.cancel}</button>
            <button type="button" className={`btn btn-sm ${d.danger ? 'btn-stop' : 'btn-save'}`} autoFocus onClick={() => finish(true)}>{d.ok}</button>
          </div>
        )}
        {d.kind === 'alert' && (
          <div className="dialog-actions">
            <button type="button" className="btn btn-save btn-sm" autoFocus onClick={() => finish(true)}>OK</button>
          </div>
        )}
        {d.kind === 'choose' && (
          <>
            <div className="dialog-choices">
              {d.options.map((o, i) => (
                <button key={i} type="button" className="site-row dialog-choice" onClick={() => finish(i)}>
                  <span className="site-row-main">
                    <span className="site-row-name">{o.label}</span>
                    {o.detail && <span className="site-row-meta">{o.detail}</span>}
                  </span>
                </button>
              ))}
            </div>
            <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%', marginTop: 8 }} onClick={() => finish(null)}>Cancel</button>
          </>
        )}
      </div>
    </div>
  );
}

export function Overlays() {
  const dialogs = useUi((s) => s.dialogs);
  const t = useUi((s) => s.toast);
  const busy = useUi((s) => s.busy);
  return (
    <>
      {dialogs.length > 0 && <DialogView key={dialogs.length} d={dialogs[dialogs.length - 1]} />}
      {busy && (
        <div className="site-overlay busy-overlay">
          <div className="busy-box"><span className="busy-spinner" />{busy}</div>
        </div>
      )}
      <div className={`toast${t ? ' show' : ''}${t?.action ? ' with-action' : ''}`} role="status">
        {t && <span>{t.msg}</span>}
        {t?.action && (
          <button type="button" className="toast-action" onClick={() => { const a = t.action!; dismissToast(); a.run(); }}>{t.action.label}</button>
        )}
      </div>
    </>
  );
}
