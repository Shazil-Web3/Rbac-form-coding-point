import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * "Continue from N" numbering stays LINKED to the list before it (client, video 2 of 2026-11-18, 2:50-3:15: after Shift+Tab made
 * the first list end at 6, the continued list must start at 7, not stay at 6).
 * A continued list has `continued: true`; its `start` is recomputed after every change as
 * (start of the previous top-level numbered list) + (its number of items).
 */
export const ContinueNumbering = Extension.create({
  name: 'continueNumbering',

  addGlobalAttributes() {
    return [
      {
        types: ['orderedList'],
        attributes: {
          continued: {
            default: false,
            parseHTML: (el: HTMLElement) => el.getAttribute('data-continued') === 'true',
            renderHTML: (attrs: Record<string, any>) => (attrs.continued ? { 'data-continued': 'true' } : {})
          }
        }
      }
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('continueNumbering'),
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          const fixes: { pos: number; attrs: Record<string, any> }[] = [];
          let prev: { start: number; count: number } | null = null;
          state.doc.descendants((node, pos) => {
            if (node.type.name !== 'orderedList') return true;
            if (state.doc.resolve(pos).parent.type.name === 'listItem') return false; // nested lists keep their own numbers
            let start = Number(node.attrs.start) || 1;
            if (node.attrs.continued && prev) {
              const expected = prev.start + prev.count;
              if (expected !== start) {
                fixes.push({ pos, attrs: { ...node.attrs, start: expected } });
                start = expected;
              }
            }
            prev = { start, count: node.childCount };
            return false;
          });
          if (!fixes.length) return null;
          const tr = state.tr;
          fixes.forEach((f) => tr.setNodeMarkup(f.pos, undefined, f.attrs));
          return tr;
        }
      })
    ];
  }
});

export default ContinueNumbering;
