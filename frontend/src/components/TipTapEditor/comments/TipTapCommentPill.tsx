import React from 'react';
import { Lock, LockOpen, BookMarked } from 'lucide-react';
import type { TipTapCommentSystem } from './useTipTapComments';
import { getSelectionLockSummary } from '../LockedText';
import { toggleSelectionLock } from '../lockActions';
import { getReferenceSummary } from '../ReferenceAnchor';
import { toastAlert } from '../../../utils/alerts';

/**
 * The small column of buttons next to a text selection: Comment, Suggest edit, Lock, Reference.
 * Client (2026-11-20): Lock and Reference stay here; the duplicates were removed from the top toolbar.
 */
const TipTapCommentPill = ({ system }: { system: TipTapCommentSystem }) => {
  const { pillPos, handleAddComment, handleAddSuggestEdit, isDraft, editor, canComment = true, canEditContent = true } = system;
  if (!pillPos.show || !editor || editor.isDestroyed) return null;
  if (!canComment && !canEditContent) return null;

  const lock = getSelectionLockSummary(editor);
  const ref = getReferenceSummary(editor);
  let lockTitle = lock.locked ? 'Unlock text' : 'Lock selected text';
  if (!lock.admin) {
    if (lock.locked) lockTitle = lock.lockedByOther ? 'Locked by another user (cannot unlock)' : 'Unlock your text';
    else lockTitle = 'Lock your text';
  }

  const stop = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      className="selection-pill tt-comment-pill"
      data-ui-element="true"
      contentEditable={false}
      style={{
        top: pillPos.top,
        left: pillPos.left,
        flexDirection: 'column',
        padding: '6px 4px',
        borderRadius: '20px',
        backgroundColor: '#fff',
        border: '1px solid #dee2e6',
        boxShadow: '0 2px 10px rgba(0,0,0,0.1)'
      }}
      onMouseDown={stop}
    >
      {canComment && (
      <button type="button" title="Comment" style={{ padding: '8px', marginBottom: '2px', borderRadius: '50%' }} onClick={(e) => { e.stopPropagation(); handleAddComment(); }}>
        <i className="bi bi-chat-left-text" style={{ fontSize: '16px' }} />
      </button>
      )}
      {!isDraft && canComment && canEditContent && (
        <button type="button" title="Suggest edit" style={{ padding: '8px', borderRadius: '50%' }} onClick={(e) => { e.stopPropagation(); handleAddSuggestEdit(); }}>
          <i className="bi bi-pencil-square" style={{ fontSize: '16px' }} />
        </button>
      )}
      {canEditContent && (
      <>
      <button type="button" title={lockTitle} disabled={lock.lockedByOther} style={{ padding: '8px', marginTop: '2px', borderRadius: '50%' }} onClick={(e) => { e.stopPropagation(); toggleSelectionLock(editor); }}>
        {lock.locked && !lock.lockedByOther ? <LockOpen size={16} /> : <Lock size={16} />}
      </button>
      <button type="button" title={ref.inAnchor ? 'Remove reference' : 'Add reference'} style={{ padding: '8px', marginTop: '2px', borderRadius: '50%' }} onClick={(e) => { e.stopPropagation(); if (!(editor.chain().focus() as any).toggleReferenceAnchor().run()) toastAlert('Select some text to add a reference.', 'info'); }}>
        <BookMarked size={16} />
      </button>
      </>
      )}
    </div>
  );
};

export default TipTapCommentPill;
