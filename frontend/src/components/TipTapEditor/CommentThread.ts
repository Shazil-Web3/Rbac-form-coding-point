import { Mark, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Mark as PMMark } from '@tiptap/pm/model';

const MARK_NAME = 'commentThread';
const hoverKey = new PluginKey('commentHover');

// Ids of the comments that still have highlighted text in the document.
export const collectCommentIds = (doc: PMNode) => {
  const ids = new Set();
  doc.descendants((node: PMNode) => {
    if (!node.isText) return true;
    node.marks.forEach((m: PMMark) => {
      if (m.type.name === MARK_NAME && m.attrs.commentId) ids.add(m.attrs.commentId);
    });
    return true;
  });
  return ids;
};

/**
 * Text that a comment is attached to. Markup matches the old editor
 * (`<span class="highlighted-text" data-comment-id="…" style="background-color: lightgreen">`),
 * so the old editor, the rail CSS and old saved documents all understand it. The comment itself
 * (author, text, replies) lives in the comments list, not in the document.
 */
const CommentThread = Mark.create({
  name: MARK_NAME,
  inclusive: false,
  excludes: '', // several comments can cover the same words

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-comment-id'),
        renderHTML: (attrs) => (attrs.commentId ? { 'data-comment-id': attrs.commentId } : {})
      },
      status: {
        default: 'open',
        parseHTML: (el) => el.getAttribute('data-comment-status') || 'open',
        renderHTML: (attrs) => (attrs.status === 'resolved' ? { 'data-comment-status': 'resolved', class: 'comment-resolved' } : {})
      }
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-comment-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const classes = ['highlighted-text', HTMLAttributes.class].filter(Boolean).join(' ');
    return ['span', mergeAttributes(HTMLAttributes, { class: classes, style: 'background-color: lightgreen' }), 0];
  },

  addCommands() {
    return {
      // Attaches a comment to [from, to].
      addCommentThread:
        ({ id, from, to }) =>
        ({ tr, state, dispatch }) => {
          if (!id || from >= to) return false;
          if (dispatch) {
            tr.addMark(from, to, state.schema.marks[MARK_NAME].create({ commentId: id, status: 'open' }));
            tr.setMeta('commentThread', true);
          }
          return true;
        },
      // Removes the highlight of one comment everywhere in the document.
      removeCommentThread:
        (id) =>
        ({ tr, state, dispatch }) => {
          if (!id) return false;
          const type = state.schema.marks[MARK_NAME];
          if (dispatch) {
            state.doc.descendants((node, pos) => {
              if (!node.isText) return true;
              node.marks.forEach((m) => {
                if (m.type === type && m.attrs.commentId === id) tr.removeMark(pos, pos + node.nodeSize, m);
              });
              return true;
            });
            tr.setMeta('commentThread', true);
          }
          return true;
        },
      // Marks a comment as resolved (or open again) in the document.
      setCommentThreadStatus:
        ({ id, status }) =>
        ({ tr, state, dispatch }) => {
          if (!id) return false;
          const type = state.schema.marks[MARK_NAME];
          if (dispatch) {
            state.doc.descendants((node, pos) => {
              if (!node.isText) return true;
              node.marks.forEach((m) => {
                if (m.type === type && m.attrs.commentId === id) {
                  tr.removeMark(pos, pos + node.nodeSize, m);
                  tr.addMark(pos, pos + node.nodeSize, type.create({ ...m.attrs, status }));
                }
              });
              return true;
            });
            tr.setMeta('commentThread', true);
          }
          return true;
        },
      // Highlights the text of one comment while its card is hovered (display only).
      hoverCommentThread:
        (id) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(hoverKey, { id: id || null });
          return true;
        }
    };
  },

  addProseMirrorPlugins() {
    const type = this.type;
    return [
      new Plugin({
        key: hoverKey,
        state: {
          init: () => null,
          apply: (tr, value) => {
            const meta = tr.getMeta(hoverKey);
            return meta ? meta.id : value;
          }
        },
        props: {
          decorations: (state) => {
            const id = hoverKey.getState(state);
            if (!id) return DecorationSet.empty;
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isText) return true;
              if (node.marks.some((m) => m.type === type && m.attrs.commentId === id)) {
                decos.push(Decoration.inline(pos, pos + node.nodeSize, { class: 'editor-highlight-hovered' }));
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

export default CommentThread;
