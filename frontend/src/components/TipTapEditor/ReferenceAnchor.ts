import { Mark, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Mark as PMMark } from '@tiptap/pm/model';
import type { Editor as TTEditor } from '@tiptap/core';
import type { EditorUser } from './editorTypes';
import type { ReferenceEntry } from '../../utils/referenceUtils';

// Same look as the old editor's reference highlight, so both editors render it identically.
const ANCHOR_STYLE = 'background-color: rgba(255, 247, 230, 0.8); border-bottom: 1px dashed #ffa940';

export const newReferenceId = () => `ref-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const MARK_NAME = 'referenceAnchor';
const markerKey = new PluginKey('referenceMarkers');

// Ordered list of anchors in the document: [{ id, text }]. The text is what the anchor covers now.
export const collectAnchors = (doc: PMNode) => {
  const order: Array<{ id: string; text: string }> = [];
  const byId = new Map<string, { id: string; text: string }>();
  doc.descendants((node: PMNode) => {
    if (!node.isText) return true;
    node.marks.forEach((m: PMMark) => {
      if (m.type.name !== MARK_NAME || !m.attrs.refId) return;
      let entry = byId.get(m.attrs.refId);
      if (!entry) {
        entry = { id: m.attrs.refId, text: '' };
        byId.set(entry.id, entry);
        order.push(entry);
      }
      entry.text += node.text;
    });
    return true;
  });
  return order;
};

// Ids of the anchors touched by [from, to] (or at the caret when the selection is empty).
const anchorIdsInRange = (doc: PMNode, from: number, to: number) => {
  const ids = new Set();
  if (from === to) {
    doc.resolve(from).marks().forEach((m: PMMark) => {
      if (m.type.name === MARK_NAME && m.attrs.refId) ids.add(m.attrs.refId);
    });
    return ids;
  }
  doc.nodesBetween(from, to, (node: PMNode) => {
    if (node.isText) {
      node.marks.forEach((m: PMMark) => {
        if (m.type.name === MARK_NAME && m.attrs.refId) ids.add(m.attrs.refId);
      });
    }
    return true;
  });
  return ids;
};

// Toolbar state: is the selection on an anchor (button removes it) or on plain text (button adds one).
export const getReferenceSummary = (editor: TTEditor) => {
  const { from, to, empty } = editor.state.selection;
  const inAnchor = anchorIdsInRange(editor.state.doc, from, to).size > 0;
  return { inAnchor, canAdd: !empty };
};

const displayName = (user: EditorUser | null | undefined) => {
  if (!user) return 'User';
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return full || user.name || user.email || 'User';
};

/**
 * Reference records for the References tab, in the shape the old editor produced
 * ({ id, refAnchor, refText, refContent, refNumber, ... }). Records for anchors that still exist
 * keep what was edited in the tab (refContent); records for deleted anchors disappear; manual
 * references are passed through untouched.
 */
export const buildReferences = (anchors: Array<{ id: string; text: string }>, existing: ReferenceEntry[], user: EditorUser | null | undefined) => {
  const list = Array.isArray(existing) ? existing : [];
  const prevById = new Map(list.filter((r) => r && !r.isManual && r.refAnchor).map((r) => [String(r.refAnchor), r]));
  const manual = list.filter((r) => r && (r.isManual || !r.refAnchor));
  const name = displayName(user);
  const anchored = anchors.map((a, i: number) => {
    const prev = prevById.get(String(a.id));
    const base = prev || {
      id: a.id,
      refAnchor: a.id,
      refContent: '',
      user: name,
      author: name,
      email: (user && user.email) || null,
      userId: (user && (user.id || user.userId)) || null,
      creatorRole: (user && user.role) || '',
      timestamp: new Date().toISOString(),
      type: 'reference',
      status: 'active',
      fragmentId: `fragment-${a.id}`
    };
    return { ...base, refText: a.text, refNumber: i + 1 };
  });
  return [...anchored, ...manual];
};

/**
 * Bookmark over a range of text that moves with the text. Markup matches the old editor
 * (`<span class="reference-citation-wrapper" data-reference-id="…">`), so the References tab and
 * the old viewer understand it.
 */
const ReferenceAnchor = Mark.create({
  name: MARK_NAME,
  inclusive: false, // typing right after the anchor does not extend it

  addAttributes() {
    return {
      refId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-reference-id'),
        renderHTML: (attrs) => (attrs.refId ? { 'data-reference-id': attrs.refId } : {})
      }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-reference-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'reference-citation-wrapper', style: ANCHOR_STYLE }), 0];
  },

  // Shows the citation number [n] after each anchor, like the old editor. Display only: not part of the saved HTML.
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: markerKey,
        props: {
          decorations: (state) => {
            const ends = new Map(); // refId -> position just after its last text
            const order: string[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isText) return true;
              node.marks.forEach((m) => {
                if (m.type.name !== MARK_NAME || !m.attrs.refId) return;
                if (!ends.has(m.attrs.refId)) order.push(m.attrs.refId);
                ends.set(m.attrs.refId, pos + node.nodeSize);
              });
              return true;
            });
            if (!order.length) return DecorationSet.empty;
            const decos = order.map((id, i) =>
              Decoration.widget(
                ends.get(id),
                () => {
                  const el = document.createElement('sup');
                  el.className = 'reference-citation-marker';
                  el.setAttribute('data-reference-id', id);
                  el.contentEditable = 'false';
                  el.textContent = `[${i + 1}]`;
                  return el;
                },
                { side: 1, marks: [], key: `ref-marker-${id}-${i}` }
              )
            );
            return DecorationSet.create(state.doc, decos);
          }
        }
      })
    ];
  },

  addCommands() {
    return {
      // Adds an anchor on the selection, or removes the anchor(s) the selection touches (same toggle as the old button).
      toggleReferenceAnchor:
        () =>
        ({ state, tr, dispatch }) => {
          const { from, to, empty } = state.selection;
          const type = state.schema.marks[MARK_NAME];
          const ids = anchorIdsInRange(state.doc, from, to);

          if (ids.size > 0) {
            if (dispatch) {
              state.doc.descendants((node, pos) => {
                if (!node.isText) return true;
                node.marks.forEach((m) => {
                  if (m.type === type && ids.has(m.attrs.refId)) tr.removeMark(pos, pos + node.nodeSize, m);
                });
                return true;
              });
            }
            return true;
          }

          if (empty) return false;
          if (dispatch) tr.addMark(from, to, type.create({ refId: newReferenceId() }));
          return true;
        }
    };
  }
});

export default ReferenceAnchor;
