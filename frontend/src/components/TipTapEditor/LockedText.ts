import { Mark, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { AddMarkStep, RemoveMarkStep } from '@tiptap/pm/transform';
import { getSelectedHeadings } from './LockedHeading';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Mark as PMMark } from '@tiptap/pm/model';
import type { Transaction as PMTransaction } from '@tiptap/pm/state';
import type { EditorState as PMEditorState } from '@tiptap/pm/state';
import type { Editor as TTEditor } from '@tiptap/core';
import type { MarkType as PMMarkType } from '@tiptap/pm/model';
import type { EditorUser } from './editorTypes';

const MARK_NAME = 'lockedText';
const filterKey = new PluginKey('textLock');

const isAdmin = (user: EditorUser | null | undefined) => {
  const role = String((user && user.role) || '').trim().toLowerCase();
  return role === 'admin' || role === '1';
};

const userId = (user: EditorUser | null | undefined) => String((user && (user.id || user.userId || user._id)) || '').trim();

// Admins unlock anything; everyone else only the locks they made themselves.
const canUnlock = (mark: PMMark, user: EditorUser | null | undefined) => isAdmin(user) || (userId(user) !== '' && String(mark.attrs.lockedBy || mark.attrs.ownerId || '').trim() === userId(user));

const isLockedHeadingNode = (node: PMNode) => node.type.name === 'heading' && node.attrs.locked === true;

/**
 * Splits the text blocks touched by [from, to] into runs of equal lock state:
 *   locked   - whole runs of one lock mark that the selection touches (a lock is unlocked as a whole)
 *   unlocked - the parts of the selection that are not locked yet (what a new lock would cover)
 * Text inside locked headings is skipped: the heading carries its own lock.
 */
/** A run of text with one lock state: `mark` is the lock mark, null for text that is not locked. */
interface TextLockRun {
  from: number;
  to: number;
  mark: PMMark | null;
}

export const getTextLockState = (state: PMEditorState) => {
  const { from, to, empty } = state.selection;
  const type = state.schema.marks[MARK_NAME];
  const locked: TextLockRun[] = [];
  const unlocked: Array<{ from: number; to: number; mark?: PMMark }> = [];
  state.doc.nodesBetween(from, to, (node: PMNode, pos: number) => {
    if (isLockedHeadingNode(node)) return false;
    if (!node.isTextblock) return true;
    let group: TextLockRun | null = null;
    const flush = () => {
      if (!group) return;
      const touches = empty ? group.from <= from && group.to >= from : group.from < to && group.to > from;
      if (group.mark) {
        if (touches) locked.push(group);
      } else if (!empty) {
        const a = Math.max(group.from, from);
        const b = Math.min(group.to, to);
        if (b > a) unlocked.push({ from: a, to: b });
      }
      group = null;
    };
    node.forEach((child, offset: number) => {
      if (!child.isText) {
        flush();
        return;
      }
      const start = pos + 1 + offset;
      const mark = child.marks.find((m: PMMark) => m.type === type) || null;
      if (group && ((group.mark && mark && group.mark.eq(mark)) || (!group.mark && !mark))) {
        group.to = start + child.nodeSize;
      } else {
        flush();
        group = { from: start, to: start + child.nodeSize, mark };
      }
    });
    flush();
    return false;
  });
  return { locked, unlocked };
};

// Toolbar state for the one lock button: covers locked headings and locked text together.
export const getSelectionLockSummary = (editor: TTEditor) => {
  const user = editor.storage.heading.user;
  const headings = getSelectedHeadings(editor).filter((h) => h.node.attrs.level <= 3);
  const lockedHeadings = headings.filter((h) => h.node.attrs.locked);
  const text = getTextLockState(editor.state);
  const unlockedItems = headings.length - lockedHeadings.length + text.unlocked.length;
  const lockedItems = lockedHeadings.length + text.locked.length;
  const anything = unlockedItems + lockedItems > 0;
  const allLocked = anything && unlockedItems === 0;
  const canUnlockAny =
    lockedHeadings.some((h) => isAdmin(user) || String(h.node.attrs.lockedBy || '').trim() === userId(user) || String(h.node.attrs.ownerId || '').trim() === userId(user)) ||
    text.locked.some((r) => canUnlock(r.mark!, user));
  return {
    anything,
    locked: allLocked,
    admin: isAdmin(user),
    lockedByOther: allLocked && !canUnlockAny,
    mode: (unlockedItems > 0 ? 'lock' : 'unlock') as 'lock' | 'unlock'
  };
};

// True when a step changes (or formats) text that carries a lock mark.
const touchesLockedText = (tr: PMTransaction, type: PMMarkType) => {
  const hasLock = (node: PMNode) => node.isText && node.marks.some((m: PMMark) => m.type === type);
  for (let i = 0; i < tr.steps.length; i += 1) {
    const step = tr.steps[i];
    const doc = tr.docs[i];
    const ranges: Array<[number, number]> = [];
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) ranges.push([step.from, step.to]);
    else step.getMap().forEach((oldStart, oldEnd) => ranges.push([oldStart, oldEnd]));
    for (let r = 0; r < ranges.length; r += 1) {
      const [from, to] = ranges[r];
      if (from === to) {
        // typing: only blocked strictly inside a locked run (its edges are open)
        const $pos = doc.resolve(from);
        const before = $pos.nodeBefore;
        const after = $pos.nodeAfter;
        if (before && after && hasLock(before) && hasLock(after)) {
          const a = before.marks.find((m: PMMark) => m.type === type);
          if (after.marks.some((m: PMMark) => m.eq(a!))) return true;
        }
      } else {
        let hit = false;
        doc.nodesBetween(from, to, (node: PMNode) => {
          if (hit) return false;
          if (hasLock(node)) hit = true;
          return !hit;
        });
        if (hit) return true;
      }
    }
  }
  return false;
};

/**
 * Lock on any selected text (not only headings). Markup is the old editor's:
 * `<span class="locked-text locked" data-locked="true" data-owner-id data-locked-by ...>`.
 * Locked text cannot be typed in, deleted, pasted over or restyled. Admins unlock anything; other
 * users only their own locks.
 */
const LockedText = Mark.create({
  name: MARK_NAME,
  inclusive: false,
  excludes: MARK_NAME, // two different locks never overlap

  addAttributes() {
    return {
      ownerId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-owner-id'),
        renderHTML: (attrs) => (attrs.ownerId ? { 'data-owner-id': attrs.ownerId } : {})
      },
      lockedBy: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-locked-by'),
        renderHTML: (attrs) => (attrs.lockedBy ? { 'data-locked-by': attrs.lockedBy } : {})
      },
      lockedByEmail: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-locked-by-email'),
        renderHTML: (attrs) => (attrs.lockedByEmail ? { 'data-locked-by-email': attrs.lockedByEmail, 'data-user-email': attrs.lockedByEmail } : {})
      }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-locked="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'locked-text locked', 'data-locked': 'true' }), 0];
  },

  addCommands() {
    return {
      // Locks the selected text, or unlocks the locks it touches. `force` ('lock' | 'unlock') makes it
      // follow the toolbar's decision when headings are selected too.
      toggleTextLock:
        (force) =>
        ({ editor, state, tr, dispatch }) => {
          const user = editor.storage.heading.user;
          const type = state.schema.marks[MARK_NAME];
          const { locked, unlocked } = getTextLockState(state);
          const lock = force ? force === 'lock' : unlocked.length > 0;
          const candidates = lock ? unlocked : locked;
          const targets = lock ? candidates : (candidates as TextLockRun[]).filter((r) => canUnlock(r.mark!, user));
          editor.storage.heading.textResult = {
            lock,
            denied: candidates.length > 0 && targets.length === 0,
            partial: targets.length > 0 && targets.length < candidates.length,
            none: candidates.length === 0
          };
          if (targets.length === 0) return false;
          if (dispatch) {
            const email = String((user && user.email) || '').trim().toLowerCase();
            targets.forEach((t) => {
              if (lock) {
                tr.addMark(t.from, t.to, type.create({ ownerId: userId(user) || null, lockedBy: userId(user) || null, lockedByEmail: email || null }));
              } else {
                tr.removeMark(t.from, t.to, t.mark);
              }
            });
            tr.setMeta('textLockToggle', true);
          }
          return true;
        }
    };
  },

  addProseMirrorPlugins() {
    const type = this.type;
    return [
      new Plugin({
        key: filterKey,
        filterTransaction: (tr) => {
          if (!tr.docChanged) return true;
          // Lock/unlock itself, undo/redo, and programmatic content loads are allowed through.
          if (tr.getMeta('textLockToggle') || tr.getMeta('headingLockToggle') || tr.getMeta('commentThread') || tr.getMeta('suggestedEdit') || tr.getMeta('history$') || tr.getMeta('preventUpdate')) return true;
          return !touchesLockedText(tr, type);
        }
      })
    ];
  }
});

export default LockedText;
