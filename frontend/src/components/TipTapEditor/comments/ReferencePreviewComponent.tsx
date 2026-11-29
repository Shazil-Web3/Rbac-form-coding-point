import React from 'react';
import { BookOpen } from 'lucide-react';

// Card that appears when hovering a reference's [n] marker (the old editor's reference preview).
// Same content as the old card; a plain text reference has no title/snippet, so its own text is shown.
interface ReferencePreviewComponentProps {
  /** Where the card floats (px) and the reference it shows. */
  preview?: { show: boolean; top: number; left: number; ref?: Record<string, any> | null } | null;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

const ReferencePreviewComponent = ({ preview, onMouseEnter, onMouseLeave }: ReferencePreviewComponentProps) => {
  if (!preview || !preview.show || !preview.ref) return null;
  const ref = preview.ref;
  const snippet = ref.metadata?.snippet || ref.refContent || '';
  return (
    <div
      className="reference-preview-card"
      style={{
        position: 'fixed',
        top: preview.top,
        left: preview.left,
        zIndex: 1050,
        backgroundColor: '#fff',
        border: '1px solid #dee2e6',
        borderRadius: '6px',
        boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
        padding: '12px',
        maxWidth: '320px',
        minWidth: '220px',
        pointerEvents: 'auto'
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px', borderBottom: '1px solid #eee', paddingBottom: '6px' }}>
        <BookOpen size={16} style={{ color: '#0d6efd', marginRight: '8px', flexShrink: 0 }} />
        <span style={{ fontWeight: 600, fontSize: '0.9rem', color: '#212529', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {ref.metadata?.title || ref.refText || 'Document Reference'}
        </span>
      </div>
      <div style={{ fontSize: '0.85rem', color: '#6c757d', marginBottom: '8px', maxHeight: '80px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {snippet ? `"${snippet}"` : 'Referenced template/document snippet.'}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', fontSize: '0.75rem', color: '#adb5bd' }}>
        Double-click to open in References
      </div>
    </div>
  );
};

export default ReferencePreviewComponent;
