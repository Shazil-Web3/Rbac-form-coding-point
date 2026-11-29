import { Mark, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Mark as PMMark } from '@tiptap/pm/model';
import type { EditorState as PMEditorState } from '@tiptap/pm/state';
import type { CommandProps } from '@tiptap/core';

const MARK_NAME = 'suggestedEdit';
const hoverKey = new PluginKey('suggestionHover');

// Ids of the suggestions that still have their text in the document (pending ones).
export const collectSuggestionIds = (doc: PMNode) => {
  const ids = new Set<string>();
  doc.descendants((node: PMNode) => {
    if (!node.isText) return true;
    node.marks.forEach((m: PMMark) => {
      if (m.type.name === MARK_NAME && m.attrs.suggestionId) ids.add(m.attrs.suggestionId);
    });
    return true;
  });
  return ids;
};

// Saved markup is the old editor's: one wrapper per suggestion holding <del>original</del><ins>suggested</ins>.
// The editor keeps the two parts as marks, so the wrapper is added when the HTML is saved.
export const serializeSuggestions = (html: string) => {
  if (!html || html.indexOf('data-suggestededit-id') === -1) return html;
  const box = document.createElement('div');
  box.innerHTML = html;
  const ids = new Set<string>();
  box.querySelectorAll('del[data-suggestededit-id], ins[data-suggestededit-id]').forEach((el) => ids.add(el.getAttribute('data-suggestededit-id') as string));
  ids.forEach((id) => {
    const parts = Array.from(box.querySelectorAll(`del[data-suggestededit-id="${id}"], ins[data-suggestededit-id="${id}"]`));
    if (!parts.length) return;
    const wrapper = document.createElement('span');
    wrapper.className = 'highlighted-text';
    wrapper.setAttribute('style', 'background-color: lightblue');
    wrapper.setAttribute('data-suggestededit-id', id);
    parts[0].parentNode!.insertBefore(wrapper, parts[0]);
    parts.forEach((part) => {
      part.removeAttribute('data-suggestededit-id');
      part.removeAttribute('class');
      part.removeAttribute('style');
      wrapper.appendChild(part);
    });
  });
  return box.innerHTML;
};

const inWrapper = (el: HTMLElement) => {
  const wrapper = el.closest && el.closest('[data-suggestededit-id]');
  return wrapper ? wrapper.getAttribute('data-suggestededit-id') : null;
};

/**
 * A suggested edit: the original words carry kind "del" (shown struck through) and the suggested words
 * carry kind "ins", both with the suggestion's id. Accepting keeps the "ins" text and drops the "del" text,
 * declining does the opposite (same as the old editor's <del> / <ins> wrapper).
 */
const SuggestedEdit = Mark.create({
  name: MARK_NAME,
  inclusive: false,
  excludes: '',

  addAttributes() {
    return {
      suggestionId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-suggestededit-id') || inWrapper(el),
        renderHTML: (attrs) => (attrs.suggestionId ? { 'data-suggestededit-id': attrs.suggestionId } : {})
      },
      kind: {
        default: 'del',
        parseHTML: (el) => (String(el.tagName).toLowerCase() === 'ins' ? 'ins' : 'del'),
        renderHTML: () => ({})
      }
    };
  },

  parseHTML() {
    // A <del> / <ins> outside a suggestion wrapper is ordinary content (strike-through), so it is left to the other marks.
    return [
      { tag: 'del', priority: 100, getAttrs: (el) => (inWrapper(el) ? null : false) },
      { tag: 'ins', priority: 100, getAttrs: (el) => (inWrapper(el) ? null : false) }
    ];
  },

  renderHTML({ mark, HTMLAttributes }) {
    const tag = mark.attrs.kind === 'ins' ? 'ins' : 'del';
    return [tag, mergeAttributes(HTMLAttributes, { class: 'highlighted-text', style: 'background-color: lightblue' }), 0];
  },

  addCommands() {
    const type = this.type;
    const forEachMarked = (state: PMEditorState, id: string, fn: (found: { from: number; to: number; mark: PMMark }) => void) => {
      const found: Array<{ from: number; to: number; mark: PMMark }> = [];
      state.doc.descendants((node: PMNode, pos: number) => {
        if (!node.isText) return true;
        node.marks.forEach((m: PMMark) => {
          if (m.type === type && m.attrs.suggestionId === id) found.push({ from: pos, to: pos + node.nodeSize, mark: m });
        });
        return true;
      });
      found.forEach(fn);
      return found;
    };
    // keep = 'ins' (accept) or 'del' (decline): the other part is deleted, the kept part loses its mark.
    const settle = (id: string, keep: string) => ({ tr, state, dispatch }: CommandProps) => {
      if (!id) return false;
      const found = forEachMarked(state, id, () => {});
      if (!found.length) return true;
      if (dispatch) {
        // deleting from the end keeps earlier positions valid
        found
          .slice()
          .sort((a, b) => b.from - a.from)
          .forEach(({ from, to, mark }) => {
            if (mark.attrs.kind === keep) tr.removeMark(from, to, mark);
            else tr.delete(from, to);
          });
        tr.setMeta('suggestedEdit', true);
      }
      return true;
    };
    return {
      // Suggests `text` in place of [from, to]: the old words stay (struck through) with the new words after them.
      addSuggestedEdit:
        ({ id, from, to, text }) =>
        ({ tr, state, dispatch }) => {
          if (!id || !text || from >= to) return false;
          if (dispatch) {
            tr.addMark(from, to, type.create({ suggestionId: id, kind: 'del' }));
            tr.insert(to, state.schema.text(text, [type.create({ suggestionId: id, kind: 'ins' })]));
            tr.setMeta('suggestedEdit', true);
          }
          return true;
        },
      acceptSuggestedEdit: (id) => settle(id, 'ins'),
      declineSuggestedEdit: (id) => settle(id, 'del'),
      // The suggestion's text, for rebuilding a card from the document.
      hoverSuggestedEdit:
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
              if (node.marks.some((m) => m.type === type && m.attrs.suggestionId === id)) {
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

export default SuggestedEdit;
