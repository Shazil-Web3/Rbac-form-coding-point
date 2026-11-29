import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';

const MAX_PARTS = 20;

// Google Docs "Split cell" dialog: how many rows and columns the cell is cut into.
interface SplitCellModalProps {
  visible: boolean;
  onClose: () => void;
  onSplit: (parts: { rows: number; cols: number }) => void;
}

const SplitCellModal = ({ visible, onClose, onSplit }: SplitCellModalProps) => {
  const [rows, setRows] = useState<number | string>(1);
  const [cols, setCols] = useState<number | string>(2);
  const firstRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!visible) return;
    setRows(1);
    setCols(2);
    if (firstRef.current) firstRef.current.focus();
  }, [visible]);

  if (!visible) return null;

  const clamp = (v: number | string) => Math.min(MAX_PARTS, Math.max(1, Number(v) || 1));
  const canSplit = Number(rows) * Number(cols) > 1;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSplit) return;
    onSplit({ rows: clamp(rows), cols: clamp(cols) });
    onClose();
  };

  return ReactDOM.createPortal(
    <div className="split-cell-overlay" onClick={onClose}>
      <form className="split-cell-card" onClick={(e) => e.stopPropagation()} onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="split-cell-title">
        <div className="split-cell-header">
          <h5 id="split-cell-title">Split cell</h5>
          <button type="button" className="split-cell-x" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <label className="split-cell-field">
          <span>Number of rows</span>
          <input ref={firstRef} type="number" min={1} max={MAX_PARTS} value={rows} onChange={(e) => setRows(e.target.value)} />
        </label>
        <label className="split-cell-field">
          <span>Number of columns</span>
          <input type="number" min={1} max={MAX_PARTS} value={cols} onChange={(e) => setCols(e.target.value)} />
        </label>
        <div className="split-cell-footer">
          <button type="button" className="split-cancel" onClick={onClose}>Cancel</button>
          <button type="submit" className="split-ok" disabled={!canSplit}>Split</button>
        </div>
      </form>
      <style>{`
        .split-cell-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.3); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; z-index: 10100; }
        .split-cell-card { background: #fff; border-radius: 12px; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.05), 0 8px 10px -6px rgba(0,0,0,0.05); width: 100%; max-width: 340px; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
        .split-cell-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; }
        .split-cell-header h5 { margin: 0; font-size: 1.15rem; font-weight: 600; color: #1e293b; }
        .split-cell-x { background: none; border: none; font-size: 1.25rem; line-height: 1; color: #64748b; cursor: pointer; padding: 4px 8px; border-radius: 50%; }
        .split-cell-x:hover { background: #f8fafc; }
        .split-cell-field { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; font-size: 0.9rem; color: #1e293b; }
        .split-cell-field input { width: 90px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; font-family: inherit; font-size: 0.95rem; color: #1e293b; outline: none; }
        .split-cell-field input:focus { border-color: #2563eb; }
        .split-cell-footer { display: flex; justify-content: flex-end; gap: 12px; margin-top: 22px; }
        .split-cancel, .split-ok { padding: 10px 20px; border-radius: 8px; font-family: inherit; font-size: 0.9rem; font-weight: 500; cursor: pointer; transition: all 0.15s ease; }
        .split-cancel { background: #f8fafc; color: #1e293b; border: 1px solid #e2e8f0; }
        .split-cancel:hover { background: #e2e8f0; }
        .split-ok { background: #2563eb; color: #fff; border: none; }
        .split-ok:hover:not(:disabled) { background: #1d4ed8; }
        .split-ok:disabled { opacity: 0.5; cursor: not-allowed; }
      `}</style>
    </div>,
    document.body
  );
};

export default SplitCellModal;
