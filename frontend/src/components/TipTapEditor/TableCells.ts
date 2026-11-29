import { mergeAttributes } from '@tiptap/core';
import { TableCell, TableHeader } from '@tiptap/extension-table';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import type { DOMOutputSpec, Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorState as PMEditorState } from '@tiptap/pm/state';
import type { CommandProps } from '@tiptap/core';
import type { CellSelection } from '@tiptap/pm/tables';

const SELECT_STYLE =
  'width: 100%; border: none; outline: none; background: transparent; padding: 0px; margin: 0px; font-family: inherit; font-size: inherit; color: inherit; cursor: pointer; height: 100%; box-sizing: border-box;';

const parseOptions = (el: HTMLElement) => {
  try {
    const list = JSON.parse(el.getAttribute('data-options') || 'null');
    return Array.isArray(list) && list.length ? list.map(String) : null;
  } catch (e) {
    return null;
  }
};

// Cell content for a dropdown cell saved by the old editor: its <select> is replaced by the chosen value.
const dropdownContentElement = (el: HTMLElement) => {
  const options = parseOptions(el);
  const select = el.querySelector('select');
  const chosen = select ? (select.options[select.selectedIndex] || select.querySelector('option[selected]') || select.options[0]) : null;
  const value = (chosen && chosen.value) || (options && options[0]) || '';
  const holder = document.createElement('div');
  const p = document.createElement('p');
  p.textContent = value;
  holder.appendChild(p);
  return holder;
};

const cellAttributes = (parent: Record<string, unknown> | undefined) => ({
  ...parent,
  // Dropdown ("Make option"): the list of choices; null for a normal cell.
  dropdownOptions: {
    default: null as string[] | null,
    parseHTML: (el: HTMLElement) => (el.getAttribute('data-type') === 'dropdown' ? parseOptions(el) : null),
    rendered: false
  },
  // Cell background colour (Google Docs: "Cell background color"); null = none.
  backgroundColor: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
    renderHTML: (attrs: { backgroundColor?: string | null }) => (attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {})
  },
  // The chosen option (also kept as the cell's text).
  value: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => {
      if (el.getAttribute('data-type') !== 'dropdown') return null;
      const options = parseOptions(el);
      const select = el.querySelector('select');
      const chosen = select ? select.options[select.selectedIndex] : null;
      return (chosen && chosen.value) || (options && options[0]) || null;
    },
    rendered: false
  }
});

const makeRenderHTML = (tag: string) =>
  function renderHTML(this: { options: { HTMLAttributes: Record<string, any> } }, { node, HTMLAttributes }: { node: ProseMirrorNode; HTMLAttributes: Record<string, any> }): DOMOutputSpec {
    const attrs = mergeAttributes(this.options.HTMLAttributes, HTMLAttributes);
    const options = node.attrs.dropdownOptions;
    if (!options || !options.length) return [tag, attrs, 0];
    const value = node.attrs.value && options.includes(node.attrs.value) ? node.attrs.value : options[0];
    // Same markup as the old editor: <td data-type="dropdown" data-options="[...]"><select class="cell-dropdown">…
    // The cell's own content stays in a hidden block; it is dropped from the saved HTML (see cleanHtml).
    return [
      tag,
      { ...attrs, 'data-type': 'dropdown', contenteditable: 'false', 'data-options': JSON.stringify(options) },
      ['select', { class: 'cell-dropdown', style: SELECT_STYLE }, ...options.map((o: string) => ['option', { value: o, ...(o === value ? { selected: 'selected' } : {}) }, o])],
      ['div', { class: 'tt-dd-content' }, 0]
    ];
  };

const dropdownParseRule = (tag: string) => ({
  tag,
  contentElement: (el: HTMLElement) => (el.getAttribute('data-type') === 'dropdown' ? dropdownContentElement(el) : el)
});

// A change in the cell's <select> sets the cell's value (and text).
const dropdownChangePlugin = new Plugin({
  key: new PluginKey('cellDropdown'),
  props: {
    handleDOMEvents: {
      // let the browser open the native list instead of ProseMirror starting a selection
      mousedown: (view, event) => Boolean(event.target && (event.target as HTMLElement).tagName === 'SELECT'),
      change: (view, event) => {
        const select = event.target as HTMLSelectElement | null;
        if (!select || select.tagName !== 'SELECT' || !select.classList.contains('cell-dropdown')) return false;
        const td = select.closest('td, th');
        if (!td) return false;
        const value = select.value;
        const inside = view.posAtDOM(td, 0);
        const $pos = view.state.doc.resolve(inside);
        for (let d = $pos.depth; d > 0; d -= 1) {
          const node = $pos.node(d);
          if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
            const start = $pos.before(d);
            const { schema } = view.state;
            const tr = view.state.tr;
            tr.setNodeMarkup(start, undefined, { ...node.attrs, value });
            // keep the text in the cell equal to the chosen option
            const para = schema.nodes.paragraph.create(null, value ? schema.text(value) : null);
            tr.replaceWith(start + 1, start + node.nodeSize - 1, para);
            view.dispatch(tr.setMeta('cellDropdown', true));
            return true;
          }
        }
        return false;
      }
    }
  }
});

// Narrowest a resized column may get (the table plugin's own default of 25px leaves columns too thin to use).
export const MIN_COLUMN_WIDTH = 60;

/** A top-level block of a page, with where it sits (first / last on its page). */
interface TopBlock {
  node: PMNode;
  pos: number;
  first: boolean;
  last: boolean;
}

const sharedCommands = {
  // Merge like the old editor: the merged cell holds the texts of the selected cells (top-left first, repeats dropped)
  // joined with a space in one line, not one paragraph per cell.
  mergeCellsLikeOld:
    () =>
    ({ state, chain, can, dispatch }: CommandProps) => {
      if (!dispatch) return can().mergeCells();
      const selection = state.selection as CellSelection;
      const texts: string[] = [];
      if (selection.forEachCell) {
        selection.forEachCell((node: PMNode) => {
          const text = node.textContent.trim();
          if (text && !texts.includes(text)) texts.push(text);
        });
      }
      const joined = texts.join(' ');
      return chain()
        .mergeCells()
        .command(({ tr }: CommandProps) => {
          const anchor = (tr.selection as CellSelection).$anchorCell;
          if (!anchor) return true;
          const cell = anchor.nodeAfter;
          if (!cell) return true;
          const para = state.schema.nodes.paragraph;
          tr.replaceWith(anchor.pos + 1, anchor.pos + cell.nodeSize - 1, para.create(null, joined ? state.schema.text(joined) : null));
          return true;
        })
        .run();
    },
  // Delete table: a table that runs over several pages is one table to the user, so all its pieces go.
  deleteWholeTable:
    () =>
    ({ state, tr, dispatch }: CommandProps) => {
      const { $from } = state.selection;
      let depth = -1;
      for (let d = $from.depth; d > 0; d -= 1) {
        if ($from.node(d).type.name === 'table') { depth = d; break; }
      }
      if (depth < 0) return false;
      const here = $from.before(depth);
      // every top-level block of every page, in order
      const blocks: TopBlock[] = [];
      state.doc.forEach((page, pagePos: number) =>
        page.forEach((node: PMNode, offset: number) => blocks.push({ node, pos: pagePos + 1 + offset, first: offset === 0, last: offset + node.nodeSize === page.content.size }))
      );
      let at = blocks.findIndex((b) => b.pos === here);
      if (at === -1) return false; // not directly in a page: let the default command handle it
      let start = at;
      let end = at;
      const isPiece = (b?: TopBlock) => b && b.node.type.name === 'table';
      while (blocks[start].first && blocks[start].node.attrs.ttCont && isPiece(blocks[start - 1]) && blocks[start - 1].last) start -= 1;
      while (blocks[end].last && isPiece(blocks[end + 1]) && blocks[end + 1].first && blocks[end + 1].node.attrs.ttCont) end += 1;
      if (dispatch) {
        for (let i = end; i >= start; i -= 1) tr.delete(blocks[i].pos, blocks[i].pos + blocks[i].node.nodeSize);
      }
      return true;
    },
  // Google Docs "Split cell": cuts the cell into `rows` x `cols`. When the cell is not wide / tall enough the table gets the
  // missing columns / rows, and the cells around stretch over them (so the rest of the table keeps its layout).
  splitCellInto:
    ({ rows = 1, cols = 1 }) =>
    ({ state, tr, dispatch }: CommandProps) => {
      const { $from } = state.selection;
      let depth = -1;
      for (let d = $from.depth; d > 0; d -= 1) {
        const n = $from.node(d).type.name;
        if (n === 'tableCell' || n === 'tableHeader') { depth = d; break; }
      }
      if (depth < 0) return false;
      const R = Math.max(1, Math.floor(rows));
      const C = Math.max(1, Math.floor(cols));
      if (R === 1 && C === 1) return false;
      if (!dispatch) return true;
      const tableDepth = depth - 2;
      const table = $from.node(tableDepth);
      const tableStart = $from.start(tableDepth);
      const map = TableMap.get(table);
      const targetOffset = $from.before(depth) - tableStart;
      const rect = map.findCell(targetOffset);

      // grid[row][col] = id of the cell covering it (an offset in the table, or a text id for new cells)
      const grid: Array<Array<number | string>> = [];
      for (let r = 0; r < map.height; r += 1) grid.push(Array.from({ length: map.width }, (_, c) => map.map[r * map.width + c]));

      const width = rect.right - rect.left;
      const height = rect.bottom - rect.top;
      // column widths (px) the table knows from resized columns; undefined = not set
      const colW = Array(map.width).fill(undefined);
      table.forEach((rowNode, rowOffset) => {
        rowNode.forEach((cellNode, cellOffset) => {
          const cellRect = map.findCell(rowOffset + 1 + cellOffset);
          const widths = cellNode.attrs.colwidth;
          if (Array.isArray(widths)) widths.forEach((w, i) => { if (w) colW[cellRect.left + i] = w; });
        });
      });
      const extraC = Math.max(0, C - width);
      const extraR = Math.max(0, R - height);
      // extra columns after the cell: other rows' cells simply get wider
      if (extraC) {
        grid.forEach((row, r) => {
          const fill = r >= rect.top && r < rect.bottom ? 'new' : row[rect.right - 1];
          row.splice(rect.right, 0, ...Array(extraC).fill(fill));
        });
      }
      // extra rows below it
      if (extraR) {
        const source = grid[rect.bottom - 1];
        for (let i = 0; i < extraR; i += 1) {
          grid.splice(rect.bottom, 0, source.map((id, c) => (c >= rect.left && c < rect.right + extraC ? 'new' : id)));
        }
      }
      const newW = width + extraC;
      const newH = height + extraR;
      // the cut cell keeps its total width: its columns share it equally (so the table does not grow)
      const regionWidths = colW.slice(rect.left, rect.right);
      colW.splice(rect.right, 0, ...Array(extraC).fill(undefined));
      if (extraC && regionWidths.every(Boolean)) {
        const each = Math.max(20, Math.round(regionWidths.reduce((a, b) => a + b, 0) / newW));
        for (let c = rect.left; c < rect.left + newW; c += 1) colW[c] = each;
      }
      for (let r = rect.top; r < rect.top + newH; r += 1) {
        for (let c = rect.left; c < rect.left + newW; c += 1) {
          const pr = Math.floor(((r - rect.top) * R) / newH);
          const pc = Math.floor(((c - rect.left) * C) / newW);
          grid[r][c] = pr === 0 && pc === 0 ? targetOffset : `part-${pr}-${pc}`;
        }
      }

      // build the table again from the grid
      const targetNode = table.nodeAt(targetOffset);
      const rowType = table.child(0).type;
      const newRows = grid.map((row, r) => {
        const cells: PMNode[] = [];
        row.forEach((id, c) => {
          if (c > 0 && row[c - 1] === id) return;
          if (r > 0 && grid[r - 1][c] === id) return;
          let colspan = 1;
          while (row[c + colspan] === id) colspan += 1;
          let rowspan = 1;
          while (grid[r + rowspan] && grid[r + rowspan][c] === id) rowspan += 1;
          const spanWidths = colW.slice(c, c + colspan);
          const colwidth = spanWidths.length === colspan && spanWidths.every(Boolean) ? spanWidths : null;
          const node = typeof id === 'number' ? table.nodeAt(id) : null;
          if (node) {
            cells.push(node.type.create({ ...node.attrs, colspan, rowspan, colwidth }, node.content, node.marks));
          } else {
            cells.push(targetNode!.type.createAndFill({ colspan, rowspan, colwidth })!);
          }
        });
        return rowType.createChecked(null, cells);
      });
      tr.replaceWith(tableStart - 1, tableStart - 1 + table.nodeSize, table.type.create(table.attrs, newRows));
      return true;
    },
  // Turns the selected cell into a dropdown (options = null removes it). applyBelow: same for the cells beneath.
  setCellDropdown:
    ({ options, applyBelow = false }: { options: string[] | null; applyBelow?: boolean }) =>
    ({ state, tr, dispatch }: CommandProps) => {
      const { $from } = state.selection;
      let depth = -1;
      for (let d = $from.depth; d > 0; d -= 1) {
        const n = $from.node(d).type.name;
        if (n === 'tableCell' || n === 'tableHeader') { depth = d; break; }
      }
      if (depth < 0) return false;
      const tableDepth = depth - 2;
      const table = $from.node(tableDepth);
      const tableStart = $from.start(tableDepth);
      const map = TableMap.get(table);
      const cellPos = $from.before(depth) - tableStart;
      const rect = map.findCell(cellPos);
      const rows = applyBelow ? Array.from({ length: map.height - rect.top }, (_, i) => rect.top + i) : [rect.top];
      const { schema } = state;
      const remove = !options || options.length === 0;
      if (dispatch) {
        // collect first, then apply from the end so positions stay valid
        const targets: Array<{ pos: number; node: PMNode }> = [];
        rows.forEach((row) => {
          const offset = map.map[row * map.width + rect.left];
          const node = table.nodeAt(offset);
          if (node) targets.push({ pos: tableStart + offset, node });
        });
        targets.sort((a, b) => b.pos - a.pos);
        const seen = new Set();
        targets.forEach(({ pos, node }) => {
          if (seen.has(pos)) return;
          seen.add(pos);
          const text = node.textContent.trim();
          const value = remove ? null : options.includes(text) ? text : options[0];
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, dropdownOptions: remove ? null : options, value });
          const keep = remove ? text : value;
          tr.replaceWith(pos + 1, pos + node.nodeSize - 1, schema.nodes.paragraph.create(null, keep ? schema.text(keep) : null));
        });
        tr.setMeta('cellDropdown', true);
      }
      return true;
    }
};

export const TableCellPlus = TableCell.extend({
  addAttributes() { return cellAttributes(this.parent?.()); },
  parseHTML() { return [dropdownParseRule('td')]; },
  renderHTML: makeRenderHTML('td'),
  addCommands() { return { ...(this.parent?.() || {}), ...sharedCommands }; },
  addProseMirrorPlugins() { return [...(this.parent?.() || []), dropdownChangePlugin]; }
});

export const TableHeaderPlus = TableHeader.extend({
  addAttributes() { return cellAttributes(this.parent?.()); },
  parseHTML() { return [dropdownParseRule('th')]; },
  renderHTML: makeRenderHTML('th')
});

const sameShell = (a: Element, b: Element) =>
  a.nodeType === 1 && b.nodeType === 1 && a.tagName === b.tagName && (a.cloneNode(false) as Element).outerHTML === (b.cloneNode(false) as Element).outerHTML;

// Append the content of `part` to `before`; a comment / suggestion / format that the page break cut in two becomes one again.
const joinSeam = (before: Element, part: Element) => {
  const left = before.lastChild as Element | null;
  const right = part.firstChild as Element | null;
  if (left && right && left.nodeType === 1 && sameShell(left, right) && ['SPAN', 'DEL', 'INS', 'STRONG', 'EM', 'B', 'I', 'U', 'S', 'A', 'MARK', 'CODE', 'SUB', 'SUP'].includes(left.tagName)) {
    right.remove();
    joinSeam(left, right);
  }
  while (part.firstChild) before.appendChild(part.firstChild);
};

// The saved HTML must look like the old editor's: no hidden cell-content block next to the <select>.
export const cleanHtml = (html: string) => {
  if (!html || (html.indexOf('tt-dd-content') === -1 && html.indexOf('data-tt-page') === -1 && html.indexOf('data-tt-cont') === -1)) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.body.querySelectorAll('.tt-dd-content').forEach((el) => el.remove());
  // our own page layout: the saved HTML stays flat (no page wrappers), the same as before
  doc.body.querySelectorAll('div[data-tt-page]').forEach((page) => page.replaceWith(...Array.from(page.childNodes)));
  // a paragraph that continues on the next page is one paragraph again
  doc.body.querySelectorAll('[data-tt-cont]').forEach((part) => {
    const before = part.previousElementSibling;
    if (before && before.tagName === part.tagName) {
      if (part.tagName === 'TABLE') {
        // the rows of the continued table go into the first table's body (not a second colgroup / tbody)
        const body = before.querySelector('tbody:last-of-type') || before;
        part.querySelectorAll('tr').forEach((row) => body.appendChild(row));
      } else if (['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(part.tagName)) {
        joinSeam(before, part);
      } else {
        before.innerHTML += part.innerHTML;
      }
      part.remove();
    } else {
      part.removeAttribute('data-tt-cont');
    }
  });
  return doc.body.innerHTML;
};

// Dropdown state of the cell the caret is in: used to open "Make option" with its current options.
export const getCellDropdownOptions = (state: PMEditorState) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    const node = $from.node(d);
    if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') return node.attrs.dropdownOptions || [];
  }
  return [];
};
