import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import type { EditorUser } from './editorTypes';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Mark as PMMark } from '@tiptap/pm/model';
import type { Transaction as PMTransaction } from '@tiptap/pm/state';
import type { Editor as TTEditor } from '@tiptap/core';
import type { MarkType as PMMarkType } from '@tiptap/pm/model';

/*
 * Reviewer / admin edits that are tracked, as in the old editor (non-draft documents):
 *   - text a user types is underlined in that user's colour (`.admin-edit` / `.reviewer-edit`)
 *   - text a user deletes is struck through instead of removed (`.backspace-strike-text`)
 *   - selecting tracked text shows a small popup to reject the change
 * The saved markup is the old editor's, so both editors read each other's documents.
 */

const PALETTE = ['#ff6b6b', '#4dabf7', '#51cf66', '#f59f00', '#845ef7', '#20c997', '#e64980', '#228be6'];

// Same colour for the same person, as in the old editor.
export const getTrackedUnderlineColor = (identity: string | number | null | undefined) => {
  const key = String(identity || '').trim().toLowerCase();
  if (!key) return '#4dabf7';
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
};

const hexToRgba = (hex: string, alpha: number) => {
  const safe = String(hex || '').replace('#', '').trim();
  const full = safe.length === 3 ? safe.split('').map((c) => c + c).join('') : safe;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return `rgba(77, 171, 247, ${alpha})`;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

const isAdminRole = (role: string | undefined) => {
  const r = String(role ?? '').trim().toLowerCase();
  return r === 'admin' || r === '1' || r === 'author';
};

const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const identity = (user: EditorUser | null | undefined) => ({
  id: String((user && (user.id || user._id || user.userId)) || ''),
  email: (user && user.email) || 'Unknown'
});

// Does this mark belong to the current user? (strict: ids / emails must be real values)
/** The attributes of a tracked-change mark. */
interface TrackedAttrs {
  ownerId?: string | number | null;
  email?: string | null;
  role?: string;
  changeId?: string | null;
  [field: string]: unknown;
}

const isMine = (attrs: TrackedAttrs, user: EditorUser | null | undefined) => {
  const me = identity(user);
  const myEmail = me.email.trim().toLowerCase();
  const idMatch = me.id && attrs.ownerId && me.id !== 'undefined' && String(attrs.ownerId) === me.id;
  const emailMatch = myEmail && attrs.email && myEmail !== 'unknown' && String(attrs.email).trim().toLowerCase() === myEmail;
  return Boolean(idMatch || emailMatch);
};

const markAttributes = () => ({
  role: { default: 'reviewer', parseHTML: (el: HTMLElement) => el.getAttribute('data-creator-role') || 'reviewer', rendered: false },
  email: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => el.getAttribute('data-user-email') || el.getAttribute('data-strike-created-by-email'),
    rendered: false
  },
  ownerId: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => el.getAttribute('data-owner-id') || el.getAttribute('data-strike-created-by-id'),
    rendered: false
  },
  changeId: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => el.getAttribute('data-backspace-strike-id') || el.getAttribute('data-edit-id'),
    rendered: false
  },
  color: { default: null as string | null, parseHTML: (el: HTMLElement) => el.style.getPropertyValue('text-decoration-color') || null, rendered: false }
});

// Typed text: underlined in the author's colour.
export const TrackedEdit = Mark.create({
  name: 'trackedEdit',
  inclusive: true, // typing on keeps extending the same edit

  addAttributes() {
    return markAttributes();
  },

  parseHTML() {
    return [{ tag: 'span.admin-edit' }, { tag: 'span.reviewer-edit' }];
  },

  renderHTML({ HTMLAttributes, mark }) {
    const { role, email, ownerId, changeId } = mark.attrs;
    const color = mark.attrs.color || getTrackedUnderlineColor(email || ownerId);
    const attrs: Record<string, string> = {
      class: role === 'admin' ? 'admin-edit' : 'reviewer-edit',
      'data-user-email': email || 'Unknown',
      'data-edit-id': changeId,
      'data-creator-role': role === 'admin' ? 'admin' : 'reviewer',
      title: `Edited by: ${email || 'Unknown'}`,
      style: `text-decoration-line: underline; text-decoration-thickness: 2px; text-decoration-color: ${color} !important; -webkit-text-decoration-color: ${color} !important;`
    };
    if (ownerId) attrs['data-owner-id'] = ownerId;
    return ['span', mergeAttributes(HTMLAttributes, attrs), 0];
  }
});

// Deleted text: kept in the document, struck through, until someone rejects the change.
export const DeletionStrike = Mark.create({
  name: 'deletionStrike',
  inclusive: false,

  addAttributes() {
    return markAttributes();
  },

  parseHTML() {
    return [{ tag: 'span.backspace-strike-text' }, { tag: 'span[data-backspace-strike-id]' }];
  },

  renderHTML({ HTMLAttributes, mark }) {
    const { role, email, ownerId, changeId } = mark.attrs;
    const color = mark.attrs.color || getTrackedUnderlineColor(email || ownerId);
    const attrs: Record<string, string> = {
      class: 'backspace-strike-text',
      'data-backspace-strike-id': changeId,
      'data-user-email': email || 'Unknown',
      'data-strike-created-by-email': email || 'Unknown',
      'data-creator-role': role === 'admin' ? 'admin' : 'reviewer',
      title: `Edited by: ${email || 'Unknown'}`,
      style: `text-decoration-line: line-through; text-decoration-thickness: 1.5px; text-decoration-color: ${color} !important; -webkit-text-decoration-color: ${color} !important; background: ${hexToRgba(color, 0.14)};`
    };
    if (ownerId) {
      attrs['data-strike-created-by-id'] = ownerId;
      attrs['data-owner-id'] = ownerId;
    }
    return ['span', mergeAttributes(HTMLAttributes, attrs), 0];
  }
});

const trackKey = new PluginKey('trackedChanges');

// All text pieces in [from, to] that carry `type`, with their positions.
const markedPieces = (doc: PMNode, from: number, to: number, type: PMMarkType) => {
  const found: Array<{ from: number; to: number; mark: PMMark }> = [];
  doc.nodesBetween(from, to, (node: PMNode, pos: number) => {
    if (!node.isText) return true;
    const mark = node.marks.find((m: PMMark) => m.type === type);
    if (mark) found.push({ from: pos, to: pos + node.nodeSize, mark });
    return true;
  });
  return found;
};

// Every piece of one change, wherever it is (a change can span several text nodes).
const pieceRanges = (doc: PMNode, type: PMMarkType, changeId: string) => {
  const ranges: Array<{ from: number; to: number }> = [];
  doc.descendants((node: PMNode, pos: number) => {
    if (node.isText && node.marks.some((m: PMMark) => m.type === type && m.attrs.changeId === changeId)) {
      ranges.push({ from: pos, to: pos + node.nodeSize });
    }
    return true;
  });
  return ranges;
};

/**
 * Turns the typed / deleted text of the current user into tracked changes while `storage.enabled` is on.
 * `storage.user`, `storage.role`, `storage.onTyping` are kept up to date by the editor component.
 */
export const TrackedChanges = Extension.create({
  name: 'trackedChanges',

  addStorage() {
    return { enabled: false, user: null, role: '', onTyping: null };
  },

  addProseMirrorPlugins() {
    const ext = this;
    const store = () => ext.storage;
    const attrsFor = (extra = {}) => {
      const { user, role } = store();
      const me = identity(user);
      const admin = isAdminRole((role || (user && user.role)) as string | undefined);
      return {
        role: admin ? 'admin' : 'reviewer',
        email: me.email,
        ownerId: me.id || null,
        color: getTrackedUnderlineColor(me.email || me.id),
        ...extra
      };
    };

    return [
      new Plugin({
        key: trackKey,
        props: {
          // Typing: the new text carries the author's edit mark.
          handleTextInput(view, from, to, text) {
            const s = store();
            if (!s.enabled || !text) return false;
            if (s.onTyping) s.onTyping();
            const { state } = view;
            const type = state.schema.marks.trackedEdit;
            if (!type) return false;
            const tr = state.tr.insertText(text, from, to);
            // keep one edit id while the same user keeps typing in the same spot
            const before = state.doc.resolve(from).nodeBefore;
            const prev = before && before.marks.find((m) => m.type === type && isMine(m.attrs, s.user));
            const attrs = prev ? { ...prev.attrs } : attrsFor({ changeId: newId('edit') });
            tr.addMark(from, from + text.length, type.create(attrs));
            tr.removeMark(from, from + text.length, state.schema.marks.deletionStrike);
            tr.setMeta('trackedChange', true);
            view.dispatch(tr);
            return true;
          },

          // Backspace / Delete: strike the text through instead of removing it (or give it back).
          handleKeyDown(view, event) {
            const s = store();
            if (!s.enabled || (event.key !== 'Backspace' && event.key !== 'Delete')) return false;
            if (event.ctrlKey || event.metaKey || event.altKey) return false;
            if (s.onTyping) s.onTyping();
            const { state } = view;
            const { selection } = state;
            if (selection instanceof CellSelection) return false;
            const strike = state.schema.marks.deletionStrike;
            const edit = state.schema.marks.trackedEdit;
            if (!strike || !edit) return false;

            const withMeta = (tr: PMTransaction) => tr.setMeta('trackedChange', true);

            // --- a selection ---
            if (!selection.empty) {
              const { from, to } = selection;
              const pieces = markedPieces(state.doc, from, to, strike);
              const covered = pieces.reduce((n, p) => n + (Math.min(p.to, to) - Math.max(p.from, from)), 0);
              const one = pieces.length > 0 && new Set(pieces.map((p) => p.mark.attrs.changeId)).size === 1;
              if (one && covered === to - from) {
                // the whole selection is one struck piece: give it back
                const tr = state.tr.removeMark(from, to, strike);
                view.dispatch(withMeta(tr));
                return true;
              }
              const edits = markedPieces(state.doc, from, to, edit);
              const own = edits.length > 0 && edits.every((p) => isMine(p.mark.attrs, s.user));
              const editCovered = edits.reduce((n, p) => n + (Math.min(p.to, to) - Math.max(p.from, from)), 0);
              if (own && editCovered === to - from) return false; // my own new text: really delete it
              const tr = state.tr.addMark(from, to, strike.create(attrsFor({ changeId: newId('backspace-strike') })));
              tr.removeMark(from, to, edit);
              tr.setSelection((state.selection.constructor as typeof Selection).near(tr.doc.resolve(from)));
              view.dispatch(withMeta(tr));
              return true;
            }

            // --- one character ---
            const $pos = selection.$from;
            const back = event.key === 'Backspace';
            const neighbour = back ? $pos.nodeBefore : $pos.nodeAfter;
            if (!neighbour || !neighbour.isText) return false; // block boundary: normal behaviour
            const from = back ? $pos.pos - 1 : $pos.pos;
            const to = from + 1;
            const marks = (back ? $pos.nodeBefore : $pos.nodeAfter)!.marks;

            if (marks.some((m) => m.type === strike)) {
              // already struck: give the character back, caret moves on for the next one
              const tr = state.tr.removeMark(from, to, strike);
              tr.setSelection((state.selection.constructor as typeof Selection).near(tr.doc.resolve(back ? from : to)));
              view.dispatch(withMeta(tr));
              return true;
            }
            const mine = marks.find((m) => m.type === edit && isMine(m.attrs, s.user));
            if (mine) return false; // my own new text: really delete it
            const tr = state.tr.addMark(from, to, strike.create(attrsFor({ changeId: newId('backspace-strike') })));
            tr.removeMark(from, to, edit);
            tr.setSelection((state.selection.constructor as typeof Selection).near(tr.doc.resolve(back ? from : to)));
            view.dispatch(withMeta(tr));
            return true;
          }
        }
      })
    ];
  }
});

// Reviewers cannot act on the author's changes, and nobody acts on their own (same rules as the old popup).
export const canActOnChange = (attrs: TrackedAttrs, user: EditorUser | null | undefined, role: string | undefined) => {
  const currentIsAdmin = isAdminRole((role || (user && user.role)) as string | undefined);
  if (attrs.role === 'admin' && !currentIsAdmin) return false;
  const me = identity(user);
  const myEmail = me.email.trim().toLowerCase();
  if (!attrs.ownerId && !attrs.email) return true;
  if (me.id && attrs.ownerId && me.id === String(attrs.ownerId)) return false;
  if (myEmail && myEmail !== 'unknown' && attrs.email && myEmail === String(attrs.email).trim().toLowerCase()) return false;
  return true;
};

// Tracked changes at the current selection, or at the cursor when nothing is selected (client, video of 2026-11-18:
// "if I press on that I don't know who is doing that"). Each one says whether the current user may reject it (never their
// own, never an author's change for a reviewer) and whether it is their own.
const changesInSelection = (editor: TTEditor, user: EditorUser | null | undefined, role: string | undefined) => {
  const { from, to, empty } = editor.state.selection;
  const { trackedEdit, deletionStrike } = editor.state.schema.marks;
  const out = new Map();
  const add = (kind: string, attrs: TrackedAttrs) => {
    if (!attrs || !attrs.changeId) return;
    out.set(`${kind}:${attrs.changeId}`, {
      kind,
      id: attrs.changeId,
      email: attrs.email,
      canAct: canActOnChange(attrs, user, role),
      mine: isMine(attrs, user)
    });
  };
  if (empty) {
    const $from = editor.state.selection.$from;
    const marks = [...$from.marks(), ...(($from.nodeAfter && $from.nodeAfter.marks) || [])];
    marks.forEach((m) => {
      if (trackedEdit && m.type === trackedEdit) add('edit', m.attrs as TrackedAttrs);
      if (deletionStrike && m.type === deletionStrike) add('strike', m.attrs as TrackedAttrs);
    });
    return Array.from(out.values());
  }
  ([['edit', trackedEdit], ['strike', deletionStrike]] as Array<[string, PMMarkType | undefined]>).forEach(([kind, type]) => {
    if (!type) return;
    markedPieces(editor.state.doc, from, to, type).forEach((p) => add(kind, p.mark.attrs as TrackedAttrs));
  });
  return Array.from(out.values());
};

/**
 * The popup that appears when tracked text is selected: "<user> edited this" with a Reject button.
 * Rejecting a deletion gives the text back; rejecting an insertion removes the inserted text.
 */
/** The floating Reject popup: hidden, or shown at top/left (px) for the selected changes. */
interface TrackedChangesPopup {
  show: boolean;
  top?: number;
  left?: number;
  changes?: Array<{ kind: string; id: string; email?: string; canAct?: boolean; mine?: boolean }>;
  email?: string;
  mine?: boolean;
  canReject?: boolean;
}

const NO_POPUP: TrackedChangesPopup = { show: false };

export const useTrackedChangesPopup = ({ editor, enabled, user, role }: { editor: Editor | null; enabled?: boolean; user?: EditorUser | null; role?: string }) => {
  const [dismissed, setDismissed] = useState(false);

  const picked = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || e.isDestroyed || !enabled) return NO_POPUP;
      const changes = changesInSelection(e, user, role);
      if (!changes.length) return NO_POPUP;
      const { from, to } = e.state.selection;
      const a = e.view.coordsAtPos(from);
      const b = e.view.coordsAtPos(to);
      return {
        show: true,
        changes,
        top: Math.min(a.top, b.top) - 56,
        left: Math.max(8, (a.left + b.left) / 2 - 80),
        email: changes[0].email || 'Reviewer',
        mine: Boolean(changes[0].mine),
        canReject: changes.some((c) => c.canAct)
      };
    }
  });
  const state = picked || NO_POPUP;

  useEffect(() => { setDismissed(false); }, [state.show, state.top, state.left]);

  const reject = useCallback(() => {
    if (!editor || !state.show) return;
    const { trackedEdit, deletionStrike } = editor.state.schema.marks;
    const { from, to } = editor.state.selection;
    const tr = editor.state.tr;
    const actable = state.changes!.filter((c) => c.canAct !== false);
    // deletions: remove the strike everywhere it is, so the text comes back whole
    actable.filter((c) => c.kind === 'strike').forEach((c) => {
      pieceRanges(editor.state.doc, deletionStrike, c.id).forEach((r) => tr.removeMark(r.from, r.to, deletionStrike));
    });
    // insertions: remove the inserted text that is inside the selection (from the end so positions stay valid)
    const ids = new Set(actable.filter((c) => c.kind === 'edit').map((c) => c.id));
    const cursorOnly = from === to;
    const removals = (cursorOnly
      ? Array.from(ids).flatMap((id) => pieceRanges(editor.state.doc, trackedEdit, id as string).map((r) => ({ from: r.from, to: r.to })))
      : markedPieces(editor.state.doc, from, to, trackedEdit)
          .filter((p) => ids.has(p.mark.attrs.changeId))
          .map((p) => ({ from: Math.max(p.from, from), to: Math.min(p.to, to) })))
      .sort((x, y) => y.from - x.from);
    removals.forEach((r) => tr.delete(r.from, r.to));
    tr.setMeta('trackedChange', true);
    editor.view.dispatch(tr);
    editor.commands.focus();
    setDismissed(true);
  }, [editor, state]);

  if (!state.show || dismissed) return null;

  return createPortal(
    <div
      className="backspace-strike-popup"
      data-ui-element="true"
      contentEditable={false}
      style={{ position: 'fixed', top: state.top, left: state.left, zIndex: 2000 }}
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <div className="strike-popup-header">
        {state.changes!.length > 1 ? `${state.changes!.length} changes selected` : `${state.mine ? 'You' : state.email} edited this`}
      </div>
      {state.canReject && (
        <div className="strike-popup-actions">
          <button type="button" className="strike-reject" onClick={reject} title="Reject all selected changes">
            <i className="bi bi-x-lg" /> Reject
          </button>
        </div>
      )}
    </div>,
    document.body
  );
};
