import type { Transaction as PMTransaction } from '@tiptap/pm/state';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import { MIN_COLUMN_WIDTH } from './TableCells';
import type { Node as PMNode } from '@tiptap/pm/model';

// Column widths (px) a table remembers from resized columns; 0 = not set. Returns null when the table is within `avail`.
const scaledWidths = (table: PMNode, map: TableMap, avail: number) => {
  const colW = Array(map.width).fill(0);
  table.forEach((row, rowOffset) =>
    row.forEach((cell, cellOffset) => {
      const { left } = map.findCell(rowOffset + 1 + cellOffset);
      if (Array.isArray(cell.attrs.colwidth)) cell.attrs.colwidth.forEach((w, i: number) => { if (w) colW[left + i] = w; });
    })
  );
  const defined = colW.filter(Boolean);
  if (!defined.length) return null;
  const total = defined.reduce((a, b) => a + b, 0);
  // columns without a width still take their minimum
  const room = avail - (map.width - defined.length) * MIN_COLUMN_WIDTH;
  if (total <= room + 1 || room < defined.length * MIN_COLUMN_WIDTH) return null;
  // shrink in proportion; a column that would drop under the minimum stays at it and the others give up the difference
  const scaled = colW.slice();
  const pinned = new Set();
  for (let pass = 0; pass < defined.length; pass += 1) {
    const free = colW.reduce((sum, w, i) => (w && !pinned.has(i) ? sum + w : sum), 0);
    const left = room - pinned.size * MIN_COLUMN_WIDTH;
    if (!free || left <= 0) break;
    const factor = left / free;
    let again = false;
    colW.forEach((w, i) => {
      if (!w || pinned.has(i)) return;
      const next = Math.floor(w * factor);
      if (next < MIN_COLUMN_WIDTH) { pinned.add(i); scaled[i] = MIN_COLUMN_WIDTH; again = true; } else scaled[i] = next;
    });
    if (!again) break;
  }
  return scaled;
};

/**
 * A table never gets wider than the page: when the column widths add up to more than the room between the margins
 * (a column was dragged wider, a cell was split), all the set widths shrink in proportion. So there is no sideways
 * scrolling and the PDF shows every cell whole.
 */
const TableFit = Extension.create({
  name: 'tableFit',

  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        key: new PluginKey('tableFit'),
        appendTransaction: (transactions, oldState, newState) => {
          if (!transactions.some((t) => t.docChanged) || !editor.view || editor.isDestroyed) return null;
          const wrappers = editor.view.dom.querySelectorAll('.tableWrapper');
          let count = 0;
          newState.doc.descendants((n) => { if (n.type.name === 'table') count += 1; return n.type.name !== 'table'; });
          let tr: PMTransaction | null = null;
          let index = -1;
          newState.doc.descendants((table, tablePos) => {
            if (table.type.name !== 'table') return true;
            index += 1;
            const wrapper = wrappers.length === count ? wrappers[index] : wrappers[0];
            const avail = wrapper ? Math.floor(wrapper.clientWidth) : 0;
            if (!avail) return false; // hidden: nothing to measure
            const map = TableMap.get(table);
            const scaled = scaledWidths(table, map, avail - 2); // 2px for the cell borders, so no 1px scroller
            if (!scaled) return false;
            table.forEach((row, rowOffset) =>
              row.forEach((cell, cellOffset) => {
                if (!Array.isArray(cell.attrs.colwidth)) return;
                const offset = rowOffset + 1 + cellOffset;
                const { left } = map.findCell(offset);
                const colwidth = cell.attrs.colwidth.map((w, i) => (w ? scaled[left + i] : w));
                tr = tr || newState.tr;
                tr.setNodeMarkup(tablePos + 1 + offset, undefined, { ...cell.attrs, colwidth });
              })
            );
            return false;
          });
          return tr;
        }
      })
    ];
  }
});

export default TableFit;
