import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor as TTEditor } from '@tiptap/core';
import type { ResolvedPos as PMResolvedPos } from '@tiptap/pm/model';

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

// Same rules as the client's outline demo: Tab / Shift+Tab move a heading or a list item one level.
const MAX_HEADING_LEVEL = 3; // client spec: 3 tiers (H1 - H3)
const MAX_ORDERED_DEPTH = 3;
const MAX_LIST_DEPTH = 4; // 1.  ->  1.1.  ->  o  ->  i.

const insideAny = ($pos: PMResolvedPos, names: string[]) => {
  for (let d = $pos.depth; d > 0; d -= 1) {
    if (names.includes($pos.node(d).type.name)) return true;
  }
  return false;
};

// Headings (level <= 3) in document order; deeper ones are left alone.
const outlineHeadings = (doc: PMNode) => {
  const found: Array<{ node: PMNode; pos: number }> = [];
  doc.descendants((node: PMNode, pos: number) => {
    if (node.type.name === 'heading') {
      if (node.attrs.level <= MAX_HEADING_LEVEL) found.push({ node, pos });
      return false;
    }
    return true;
  });
  return found;
};

/**
 * Heading: Tab = one level deeper (at most one below the heading before it, at most H3), Shift+Tab = one level up.
 * After a Shift+Tab, the headings that follow are pulled back so none is more than one level below the one before it
 * (the client's `sanitizeStructure`). Locked headings are never changed.
 * List: Tab / Shift+Tab sink / lift the item, up to 4 levels. Both keys are swallowed so focus never leaves the page.
 */
const OutlineKeys = Extension.create({
  name: 'outlineKeys',
  priority: 1000,

  addCommands() {
    return {
      // Toolbar "Heading 1-3": same rule as Tab - a heading is at most one level below the one before it (the first is H1).
      // Headings after it are pulled back too. Paragraph and H4-H6 are not limited.
      setOutlineHeading: (level) => ({ chain, state }) => {
        if (level > MAX_HEADING_LEVEL) return chain().setHeading({ level: level as HeadingLevel }).run();
        const { $from } = state.selection;
        const before = $from.depth ? $from.before() : 0; // start of the block the cursor is in
        const prev = outlineHeadings(state.doc).filter((h) => h.pos < before).pop();
        const allowed = prev ? Math.min(prev.node.attrs.level + 1, MAX_HEADING_LEVEL) : 1;
        const target = Math.min(level, allowed);
        const pos = $from.pos;
        return chain()
          .setHeading({ level: target as HeadingLevel })
          .command(({ tr }) => {
            let last = target;
            outlineHeadings(tr.doc)
              .filter((h) => h.pos > pos)
              .forEach((h) => {
                const max = last + 1;
                if (h.node.attrs.level > max && !h.node.attrs.locked) {
                  tr.setNodeMarkup(h.pos, undefined, { ...h.node.attrs, level: max });
                  last = max;
                } else {
                  last = h.node.attrs.level;
                }
              });
            return true;
          })
          .run();
      }
    };
  },

  addKeyboardShortcuts() {
    const headingShift = (shift: boolean) => ({ editor }: { editor: TTEditor }) => {
      const { state } = editor;
      const { $from } = state.selection;
      const current = $from.parent;
      if (current.type.name !== 'heading' || insideAny($from, ['tableCell', 'tableHeader', 'listItem'])) return false;
      if (current.attrs.locked || current.attrs.level > MAX_HEADING_LEVEL) return true;

      const headings = outlineHeadings(state.doc);
      const at = headings.findIndex((h) => h.pos === $from.before());
      if (at === -1) return true;

      let level = current.attrs.level;
      if (shift) {
        if (level <= 1) return true;
        level -= 1;
      } else {
        const prev = headings[at - 1];
        const max = prev ? Math.min(prev.node.attrs.level + 1, MAX_HEADING_LEVEL) : 1;
        if (level >= max) return true;
        level += 1;
      }

      const levels = headings.map((h, i) => (i === at ? level : h.node.attrs.level));
      const tr = state.tr;
      tr.setNodeMarkup(headings[at].pos, undefined, { ...current.attrs, level });
      if (shift) {
        for (let i = at + 1; i < headings.length; i += 1) {
          const allowed = levels[i - 1] + 1;
          if (levels[i] > allowed && !headings[i].node.attrs.locked) {
            levels[i] = allowed;
            tr.setNodeMarkup(headings[i].pos, undefined, { ...headings[i].node.attrs, level: allowed });
          }
        }
      }
      editor.view.dispatch(tr);
      return true;
    };

    const listShift = (shift: boolean) => ({ editor }: { editor: TTEditor }) => {
      const { $from } = editor.state.selection;
      if (!insideAny($from, ['listItem']) || insideAny($from, ['tableCell', 'tableHeader'])) return false;
      if (shift) {
        editor.commands.liftListItem('listItem');
        return true;
      }
      let depth = 0;
      let innermost = '';
      for (let d = $from.depth; d > 0; d -= 1) {
        const name = $from.node(d).type.name;
        if (['orderedList', 'bulletList'].includes(name)) {
          depth += 1;
          if (!innermost) innermost = name;
        }
      }
      // Client: a numbered list goes 1. -> 1.1. -> 1.1.1. (Tab, then Tab again); a 4th level is not allowed.
      const max = innermost === 'orderedList' ? MAX_ORDERED_DEPTH : MAX_LIST_DEPTH;
      if (depth < max) editor.commands.sinkListItem('listItem');
      return true;
    };

    return {
      Tab: (ctx) => headingShift(false)(ctx) || listShift(false)(ctx),
      'Shift-Tab': (ctx) => headingShift(true)(ctx) || listShift(true)(ctx)
    };
  }
});

export default OutlineKeys;
