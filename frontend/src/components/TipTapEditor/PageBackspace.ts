import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state';

/**
 * Backspace at the very start of a page moves to the page above (client, video of 2026-11-18: "when the cursor is here I
 * cannot backspace to go to the page above"). The document is a list of pages; ProseMirror cannot join blocks of
 * different pages, so Backspace did nothing there.
 *   - the first block of the page is empty: it is removed (the whole page when it was the only block) and the cursor
 *     lands at the end of the page above;
 *   - otherwise the cursor just moves to the end of the page above (no text is joined or lost).
 */
export const PageBackspace = Extension.create({
  name: 'pageBackspace',
  priority: 1100,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('pageBackspace'),
        props: {
          handleKeyDown(view, event) {
            if (!view.editable) return false; // locked / read-only documents are never changed
            if (event.key !== 'Backspace' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
            const { state } = view;
            const { selection } = state;
            if (!selection.empty) return false;
            const $from = selection.$from;
            if (!$from.parent.isTextblock || $from.parentOffset !== 0) return false;

            let pageDepth = -1;
            for (let d = $from.depth; d > 0; d -= 1) {
              if ($from.node(d).type.name === 'page') { pageDepth = d; break; }
            }
            // only a plain block that is the first one of its page (not inside a list, table, ...)
            if (pageDepth < 0 || $from.depth !== pageDepth + 1 || $from.index(pageDepth) !== 0) return false;
            if ($from.index(pageDepth - 1) === 0) return false; // first page: nothing above

            const page = $from.node(pageDepth);
            const pageStart = $from.before(pageDepth);
            const aboveEnd = state.doc.resolve(pageStart - 1); // end of the page above
            const tr = state.tr;

            if ($from.parent.content.size === 0) {
              if (page.childCount > 1) tr.delete($from.before(), $from.after());
              else tr.delete(pageStart, pageStart + page.nodeSize);
            }
            tr.setSelection(Selection.near(tr.doc.resolve(aboveEnd.pos), -1)).scrollIntoView();
            view.dispatch(tr);
            return true;
          }
        }
      })
    ];
  }
});

export default PageBackspace;
