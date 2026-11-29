import { Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor as TTEditor } from '@tiptap/core';

const STATIC_STYLE = 'height:0px;margin:0;padding:0;line-height:0;overflow:hidden;';

/**
 * Manual page break (Ctrl/Cmd+Enter), same markup as the old editor
 * (`<div data-page-break="true" class="page-break-marker" contenteditable="false" style="height:0px;…">`).
 * In the editor the page layout (flow/PageFlow.js) starts what follows on the next page.
 */
// The page layout moves what follows the break to the next page right after it is typed, and the browser can put the caret
// back where it was while the text moves under it: the caret then stays on the old page until you click somewhere. So
// the caret is set once more, in the first block after the break, when the layout has settled (unless the user typed).
const keepCaretAfterBreak = (editor: TTEditor) => {
  const breaks: number[] = [];
  editor.state.doc.descendants((node: PMNode, pos: number) => {
    if (node.type.name === 'pageBreak') breaks.push(pos);
    return node.type.name !== 'paragraph';
  });
  const index = breaks.filter((pos) => pos < editor.state.selection.from).length - 1;
  if (index < 0) return;
  const length = editor.state.doc.textContent.length;
  const check = () => {
    if (editor.isDestroyed || editor.state.doc.textContent.length !== length) return;
    let seen = -1;
    let target: number | null = null;
    editor.state.doc.descendants((node: PMNode, pos: number) => {
      if (target !== null) return false;
      if (node.type.name === 'pageBreak') seen += 1;
      else if (seen === index && node.isTextblock) target = pos + 1;
      return target === null;
    });
    if (target === null) return;
    const { $from } = editor.state.selection;
    if ($from.start() !== target) editor.commands.setTextSelection(target);
    // the new page can be below the screen: follow the caret there
    const caret = editor.view.coordsAtPos(editor.state.selection.from);
    if (caret.bottom > window.innerHeight || caret.top < 0) editor.commands.scrollIntoView();
  };
  [80, 250, 600].forEach((ms) => setTimeout(check, ms));
};

const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,

  parseHTML() {
    return [{ tag: 'div[data-page-break="true"]' }, { tag: 'div.page-break-marker' }];
  },

  // saved HTML: a zero-height marker, like the old editor
  renderHTML() {
    return ['div', { 'data-page-break': 'true', class: 'page-break-marker', contenteditable: 'false', style: STATIC_STYLE }];
  },

  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ chain, state }) => {
          if (!state.selection.empty) chain().deleteSelection().run();
          return chain().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).run();
        }
    };
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Enter': () => {
        const { editor } = this;
        const done = editor.commands.insertPageBreak();
        if (done) keepCaretAfterBreak(editor);
        return true;
      }
    };
  }
});

export default PageBreak;
