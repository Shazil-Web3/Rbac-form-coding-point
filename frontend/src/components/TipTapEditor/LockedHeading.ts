import { mergeAttributes } from '@tiptap/core';
import Heading from '@tiptap/extension-heading';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { AddMarkStep, RemoveMarkStep } from '@tiptap/pm/transform';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction as PMTransaction } from '@tiptap/pm/state';
import type { Editor as TTEditor } from '@tiptap/core';
import type { EditorUser } from './editorTypes';

// Only these heading levels can be locked (client spec: level 1-3).
const MAX_LOCKABLE_LEVEL = 3;

const lockKey = new PluginKey('headingLock');
const ownerKey = new PluginKey('headingOwner');

const isLockedHeading = (node: PMNode) => node.type.name === 'heading' && node.attrs.locked === true;

const isAdmin = (user: EditorUser | null | undefined) => {
  const role = String((user && user.role) || '').trim().toLowerCase();
  return role === 'admin' || role === '1';
};

const userId = (user: EditorUser | null | undefined) => String((user && (user.id || user.userId || user._id)) || '').trim();

const isOwner = (node: PMNode, user: EditorUser | null | undefined) => {
  const me = userId(user);
  return me !== '' && (String(node.attrs.ownerId || '').trim() === me || String(node.attrs.lockedBy || '').trim() === me);
};

// Same rules as the old editor: admins lock/unlock anything; everyone else only their own text.
const canLock = (node: PMNode, user: EditorUser | null | undefined) => isAdmin(user) || String(node.attrs.ownerId || '').trim() === userId(user);
const canUnlock = (node: PMNode, user: EditorUser | null | undefined) => isAdmin(user) || isOwner(node, user);

// Headings touched by the current selection (descends into tables, lists, ...).
export const getSelectedHeadings = (editor: TTEditor) => {
  const { from, to } = editor.state.selection;
  const found: Array<{ node: PMNode; pos: number }> = [];
  editor.state.doc.nodesBetween(from, to, (node: PMNode, pos: number) => {
    if (node.type.name === 'heading') {
      found.push({ node, pos });
      return false;
    }
    return true;
  });
  return found;
};

// Small serialisable summary used by the toolbar button (mirrors the old floating lock button).
export const getLockSummary = (editor: TTEditor) => {
  const user = editor.storage.heading.user;
  const headings = getSelectedHeadings(editor);
  const lockable = headings.filter((h) => h.node.attrs.level <= MAX_LOCKABLE_LEVEL);
  const allLocked = lockable.length > 0 && lockable.every((h) => h.node.attrs.locked);
  return {
    hasHeading: headings.length > 0,
    lockable: lockable.length > 0,
    locked: allLocked,
    admin: isAdmin(user),
    // locked, and none of the selected locked headings can be unlocked by this user
    lockedByOther: allLocked && !lockable.some((h) => canUnlock(h.node, user))
  };
};

// True when any step of the transaction changes content inside a locked heading.
const touchesLockedHeading = (tr: PMTransaction) => {
  for (let i = 0; i < tr.steps.length; i += 1) {
    const step = tr.steps[i];
    const doc = tr.docs[i];
    const ranges: Array<[number, number]> = [];
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
      ranges.push([step.from, step.to]);
    } else {
      step.getMap().forEach((oldStart, oldEnd) => ranges.push([oldStart, oldEnd]));
    }
    for (let r = 0; r < ranges.length; r += 1) {
      const [from, to] = ranges[r];
      let hit = false;
      doc.nodesBetween(from, to, (node: PMNode, pos: number) => {
        if (hit) return false;
        if (!isLockedHeading(node)) return true;
        const end = pos + node.nodeSize;
        // An insertion must be strictly inside; a replacement/deletion only needs to overlap.
        const overlaps = from === to ? pos < from && from < end : from < end && to > pos;
        if (overlaps) hit = true;
        return false;
      });
      if (hit) return true;
    }
  }
  return false;
};

/**
 * Heading with a `locked` attribute. A locked heading cannot be typed in, split, joined, deleted,
 * pasted over or restyled. Markup stays compatible with the old editor
 * (`data-locked="true"` + `locked-text locked`), so the old viewer also treats it as locked.
 */
const LockedHeading = Heading.extend({
  addStorage() {
    return { user: null, lastResult: null };
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      locked: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-locked') === 'true',
        renderHTML: (attrs) => (attrs.locked ? { 'data-locked': 'true', class: 'locked-text locked' } : {})
      },
      // Who created the heading (stamped when it is created); non-admins may only lock their own.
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
        renderHTML: (attrs) => (attrs.lockedByEmail ? { 'data-locked-by-email': attrs.lockedByEmail } : {})
      }
    };
  },

  // The old editor locks text with an inner <span class="locked-text locked" data-locked="true">,
  // and drops data-locked from block tags. A locked heading therefore renders its text inside
  // that same span (so the old editor still sees it as locked) and is parsed back from it.
  parseHTML() {
    return (this.parent?.() || []).map((rule) => ({
      ...rule,
      contentElement: (el) => el.querySelector(':scope > span[data-locked="true"]') || el
    }));
  },

  renderHTML({ node, HTMLAttributes }) {
    const level = this.options.levels.includes(node.attrs.level) ? node.attrs.level : this.options.levels[0];
    const tag = `h${level}`;
    const attrs = mergeAttributes(this.options.HTMLAttributes, HTMLAttributes);
    if (!node.attrs.locked) return [tag, attrs, 0];
    const span: Record<string, string> = { class: 'locked-text locked', 'data-locked': 'true' };
    const owner = node.attrs.ownerId || node.attrs.lockedBy;
    if (owner) span['data-owner-id'] = owner;
    if (node.attrs.lockedBy) {
      span['data-locked-by'] = node.attrs.lockedBy;
    }
    if (node.attrs.lockedByEmail) {
      span['data-locked-by-email'] = node.attrs.lockedByEmail;
      span['data-user-email'] = node.attrs.lockedByEmail;
    }
    return [tag, attrs, ['span', span, 0]];
  },

  addCommands() {
    return {
      ...this.parent?.(),
      // Locks the selected headings, or unlocks them if they are all locked already. `force`
      // ('lock' | 'unlock') makes it follow the toolbar's decision when text is selected too.
      toggleHeadingLock:
        (force) =>
        ({ editor, tr, dispatch }) => {
          const user = editor.storage.heading.user;
          const lockable = getSelectedHeadings(editor).filter((h) => h.node.attrs.level <= MAX_LOCKABLE_LEVEL);
          if (lockable.length === 0) return false;

          const unlocked = lockable.filter((h) => !h.node.attrs.locked);
          const lock = force ? force === 'lock' : unlocked.length > 0;
          const candidates = lock ? unlocked : lockable.filter((h) => h.node.attrs.locked);
          const allowed = candidates.filter((h) => (lock ? canLock(h.node, user) : canUnlock(h.node, user)));
          const targets = allowed;
          editor.storage.heading.lastResult = {
            lock,
            denied: allowed.length === 0,
            partial: allowed.length > 0 && allowed.length < candidates.length
          };
          if (targets.length === 0) return false;

          if (dispatch) {
            const email = String((user && user.email) || '').trim().toLowerCase();
            targets.forEach(({ node, pos }) => {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                locked: lock,
                lockedBy: lock ? userId(user) || null : null,
                lockedByEmail: lock ? email || null : null
              });
            });
            tr.setMeta('headingLockToggle', true);
          }
          return true;
        }
    };
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() || []),
      // A block that has just become a heading belongs to whoever made it.
      new Plugin({
        key: ownerKey,
        appendTransaction: (trs, oldState, newState) => {
          const user = this.editor.storage.heading.user;
          const me = userId(user);
          if (!me || !trs.some((t) => t.docChanged && !t.getMeta('preventUpdate') && !t.getMeta('headingLockToggle'))) return null;
          const $new = newState.selection.$from;
          const $old = oldState.selection.$from;
          const heading = $new.parent;
          if (heading.type.name !== 'heading' || heading.attrs.ownerId || heading.attrs.locked) return null;
          if ($old.parent.type.name === 'heading') return null; // it was already a heading: not created now
          return newState.tr.setNodeMarkup($new.before(), undefined, { ...heading.attrs, ownerId: me });
        }
      }),
      new Plugin({
        key: lockKey,
        filterTransaction: (tr) => {
          if (!tr.docChanged) return true;
          // Lock/unlock itself, undo/redo, and programmatic content loads are allowed through.
          if (tr.getMeta('headingLockToggle') || tr.getMeta('commentThread') || tr.getMeta('history$') || tr.getMeta('preventUpdate')) return true;
          return !touchesLockedHeading(tr);
        },
        props: {
          // Keeps the caret out of locked headings, like contenteditable="false" in the old editor.
          decorations: (state) => {
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (isLockedHeading(node)) {
                decos.push(Decoration.node(pos, pos + node.nodeSize, { contenteditable: 'false' }));
              }
              return true;
            });
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          }
        }
      })
    ];
  }
});

export default LockedHeading;
