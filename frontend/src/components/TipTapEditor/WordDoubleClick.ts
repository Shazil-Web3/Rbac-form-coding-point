import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';

/**
 * Double-click selects the WORD only. On some systems (Windows) the browser also selects the space after the word
 * (client, video of 2026-11-18: "if I double click it should highlight only the word, not the space as well").
 * The word is found around the clicked position; letters, digits, "_" and the apostrophe / hyphen inside a word count.
 */
const WORD_CHAR = /[\p{L}\p{N}_'’-]/u;

export const WordDoubleClick = Extension.create({
  name: 'wordDoubleClick',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('wordDoubleClick'),
        props: {
          handleDoubleClick: (view, pos) => {
            const { state } = view;
            const $pos = state.doc.resolve(pos);
            const parent = $pos.parent;
            if (!parent.isTextblock) return false;
            // one character per child so that string offsets equal document offsets (inline atoms become a placeholder)
            const text = parent.textBetween(0, parent.content.size, undefined, '￼');
            const offset = $pos.parentOffset;
            const at = (i: number) => (i >= 0 && i < text.length ? text[i] : '');
            // the click lands on a character (or right after one): take the word that contains it
            let anchor = offset;
            if (!WORD_CHAR.test(at(anchor)) && WORD_CHAR.test(at(anchor - 1))) anchor -= 1;
            if (!WORD_CHAR.test(at(anchor))) return false; // clicked on a space or punctuation: leave the default behaviour
            let start = anchor;
            let end = anchor + 1;
            while (start > 0 && WORD_CHAR.test(at(start - 1))) start -= 1;
            while (end < text.length && WORD_CHAR.test(at(end))) end += 1;
            const base = $pos.start();
            const selection = TextSelection.create(state.doc, base + start, base + end);
            view.dispatch(state.tr.setSelection(selection));
            return true;
          }
        }
      })
    ];
  }
});

export default WordDoubleClick;
