import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction as PMTransaction } from '@tiptap/pm/state';
import type { EditorView as PMEditorView } from '@tiptap/pm/view';

const flowKey = new PluginKey('pageFlow');
const SPLITTABLE = ['paragraph', 'heading']; // blocks that may continue on the next page, line by line
const CONTAINERS = ['bulletList', 'orderedList', 'blockquote', 'table']; // blocks that continue on the next page, item (row) by item
const MAX_PASSES = 400; // safety net: one edit may move content over many pages, but never forever
const SYNC_PASSES_PER_FRAME = 60; // moves made in one go before the browser gets to paint (the rest follows on the next frame)
const CYCLE_MEMORY = 8; // how many earlier layouts of the current burst of moves are remembered to spot a back-and-forth

/** A node together with its position in the document. */
interface PlacedNode {
  node: PMNode;
  pos: number;
}

const px = (value: string) => parseFloat(value) || 0;

// Bottom of the text area of a sheet: the sheet's height minus the room left for the footer (both come from the CSS).
const textLimit = (sheet: Element) => {
  const style = window.getComputedStyle(sheet);
  return sheet.getBoundingClientRect().top + px(style.height) - px(style.paddingBottom);
};

let dispatchingFlow = false; // true while the layout itself is dispatching, so the plugin can tell its own moves from edits
let afterUserEdit = false; // the moves that follow a real edit join that edit's undo step; the first layout of a document does not

const measure = (view: PMEditorView, pos: number) => {
  const dom = view.nodeDOM(pos) as HTMLElement | null;
  if (!dom || dom.nodeType !== 1) return null;
  const rect = dom.getBoundingClientRect();
  const style = window.getComputedStyle(dom);
  return {
    top: rect.top,
    bottom: rect.bottom,
    height: rect.height,
    marginTop: px(style.marginTop),
    marginBottom: px(style.marginBottom),
    lineHeight: px(style.lineHeight) || px(style.fontSize) * 1.15,
    // padding and border above / below the text (a heading with an underline): they belong to the block's first / last line
    chromeTop: px(style.paddingTop) + px(style.borderTopWidth),
    chromeBottom: px(style.paddingBottom) + px(style.borderBottomWidth)
  };
};

// A table may only be cut between two rows that no cell reaches over (a merged cell going down keeps its rows together).
const rowSplitOk = (table: PMNode, j: number) => {
  const map = TableMap.get(table);
  for (let c = 0; c < map.width; c += 1) if (map.map[j * map.width + c] === map.map[(j - 1) * map.width + c]) return false;
  return true;
};

// Column widths of a table, one per grid column (null where no cell says).
const gridWidths = (table: PMNode) => {
  const map = TableMap.get(table);
  const widths = new Array(map.width).fill(null);
  for (let r = 0; r < map.height; r += 1) {
    for (let c = 0; c < map.width; c += 1) {
      const offset = map.map[r * map.width + c];
      const cell = table.nodeAt(offset);
      const w = cell && cell.attrs.colwidth;
      if (w && widths[c] === null) widths[c] = w[c - map.findCell(offset).left] || null;
    }
  }
  return widths;
};

// The pieces of one table that runs over several pages: [{ pos, node }, ...] for every such table, in document order.
const tableChains = (doc: PMNode) => {
  const chains: PlacedNode[][] = [];
  let before: PlacedNode[] | null = null; // the chain whose last piece ends the previous page
  doc.forEach((page, pagePos: number) => {
    const last = page.lastChild;
    const first = page.firstChild;
    let continued: PlacedNode[] | null = null;
    page.forEach((node: PMNode, offset: number) => {
      if (node.type.name !== 'table') return;
      const piece = { pos: pagePos + 1 + offset, node };
      if (before && node === first && node.attrs.ttCont) {
        before.push(piece);
        continued = before;
      } else {
        const chain = [piece];
        chains.push(chain);
        if (node === last) continued = chain;
      }
    });
    before = last && last.type.name === 'table' ? continued || chains[chains.length - 1] : null;
  });
  return chains.filter((chain) => chain.length > 1);
};

const pagesOf = (doc: PMNode) => {
  const pages: PlacedNode[] = [];
  doc.forEach((node: PMNode, pos: number) => pages.push({ node, pos }));
  return pages;
};

const childrenOf = (page: PlacedNode) => {
  const list: PlacedNode[] = [];
  page.node.forEach((node: PMNode, offset: number) => list.push({ node, pos: page.pos + 1 + offset }));
  return list;
};

// First position inside a text block whose line no longer fits above `limit`, i.e. where the block has to continue.
const findSplitPos = (view: PMEditorView, blockPos: number, block: PMNode, limit: number) => {
  let lo = blockPos + 1;
  let hi = blockPos + block.nodeSize - 1;
  const overflows = (pos: number) => {
    try {
      return view.coordsAtPos(pos, 1).bottom > limit + 0.5;
    } catch (e) {
      return false;
    }
  };
  if (!overflows(hi)) return null;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (overflows(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
};

const finish = (view: PMEditorView, tr: PMTransaction) => {
  tr.setMeta('preventUpdate', true).setMeta(flowKey, true);
  // Moving content deletes and re-inserts it, which would make the undo history lose the edit that made it move. So the
  // moves become part of the edit's own undo step ("appendedTransaction"): undo takes back the edit and its moves together.
  if (afterUserEdit) tr.setMeta('appendedTransaction', view.state.tr);
  else tr.setMeta('addToHistory', false);
  dispatchingFlow = true;
  try {
    view.dispatch(tr);
  } finally {
    dispatchingFlow = false;
  }
  return true;
};

// Move the blocks of a page from `from` to its end to the start of the next page (a new page when it is the last one).
const moveToNextPage = (view: PMEditorView, tr: PMTransaction, pagePos: number, from: number) => {
  const { schema } = view.state;
  const { anchor, head } = tr.selection;
  const page = tr.doc.nodeAt(pagePos);
  const to = pagePos + page!.nodeSize - 1;
  const content = tr.doc.slice(from, to).content;
  tr.delete(from, to);
  const nextPos = pagePos + tr.doc.nodeAt(pagePos)!.nodeSize;
  const next = tr.doc.nodeAt(nextPos);
  let base;
  if (next && next.type.name === 'page') {
    base = nextPos + 1;
    tr.insert(base, content);
  } else {
    tr.insert(nextPos, schema.nodes.page.create(page!.attrs, content)); // a new page keeps the orientation of the page it grows from
    base = nextPos + 1;
  }
  if (anchor >= from && anchor <= to && head >= from && head <= to) {
    tr.setSelection(TextSelection.create(tr.doc, base + (anchor - from), base + (head - from)));
    tr.scrollIntoView(); // the caret went to the next page with its text: the screen has to follow it
  }
  return tr;
};

// A page whose blocks reach below the text area: split the block that crosses the line, push the rest to the next page.
const fixOverflow = (view: PMEditorView, pages: PlacedNode[], index: number) => {
  const page = pages[index];
  const sheet = view.nodeDOM(page.pos) as HTMLElement;
  if (!sheet || sheet.nodeType !== 1) return false;
  const limit = textLimit(sheet);
  const children = childrenOf(page);
  // A manual page break (Ctrl+Enter): everything after it starts the next page.
  const breakAt = children.findIndex((c, i) => c.node.type.name === 'pageBreak' && i < children.length - 1);
  if (breakAt >= 0) {
    const tr = view.state.tr;
    const pageNode = tr.doc.nodeAt(page.pos);
    let from = page.pos + 1;
    for (let i = 0; i <= breakAt; i += 1) from += pageNode!.child(i).nodeSize;
    moveToNextPage(view, tr, page.pos, from);
    return finish(view, tr);
  }
  let k = -1;
  let info: ReturnType<typeof measure> | null = null;
  for (let i = 0; i < children.length; i += 1) {
    const m = measure(view, children[i].pos);
    if (m && m.bottom > limit + 1) {
      // A text block whose box reaches a pixel or two below the line (margin / padding / rounding) but whose lines all fit is not
      // overflowing. Treating it as overflowing moved the whole block to the next page, fixUnderflow pulled it straight back,
      // and the layout flipped forever, resetting the caret on every click so a long paragraph could not be clicked or selected.
      const c = children[i];
      const allLinesFit = SPLITTABLE.includes(c.node.type.name)
        && c.node.content.size > 1
        && m.top + m.lineHeight <= limit
        && findSplitPos(view, c.pos, c.node, limit) === null;
      if (allLinesFit) continue;
      k = i; info = m; break;
    }
  }
  if (k < 0) return false;
  const child = children[k];
  const tr = view.state.tr;
  let moveFrom = k;
  const canSplit = SPLITTABLE.includes(child.node.type.name) && child.node.content.size > 1 && info!.top + info!.lineHeight <= limit;
  if (canSplit) {
    const splitPos = findSplitPos(view, child.pos, child.node, limit);
    if (splitPos && splitPos > child.pos + 1 && splitPos < child.pos + child.node.nodeSize - 1) {
      tr.split(splitPos, 1, [{ type: child.node.type, attrs: { ...child.node.attrs, ttCont: true } }]);
      moveFrom = k + 1;
    }
  }
  if (!canSplit && CONTAINERS.includes(child.node.type.name) && child.node.childCount > 1) {
    // a list (or quote) crossing the line: the items that no longer fit go on, the item that crosses goes with them
    let offset = 0;
    for (let j = 0; j < child.node.childCount; j += 1) {
      const item = child.node.child(j);
      const m = measure(view, child.pos + 1 + offset);
      if (m && m.bottom > limit + 1) {
        let cut = j;
        if (child.node.type.name === 'table') while (cut > 0 && !rowSplitOk(child.node, cut)) cut -= 1;
        if (cut < j) {
          offset = 0;
          for (let i = 0; i < cut; i += 1) offset += child.node.child(i).nodeSize;
        }
        if (cut > 0) {
          const attrs: Record<string, unknown> = { ...child.node.attrs, ttCont: true };
          if (child.node.type.name === 'orderedList') attrs.start = (child.node.attrs.start || 1) + cut;
          tr.split(child.pos + 1 + offset, 1, [{ type: child.node.type, attrs }]);
          moveFrom = k + 1;
        }
        break;
      }
      offset += item.nodeSize;
    }
  }
  if (moveFrom === 0) return false; // the first block of a page does not fit on it: nothing to move
  const pageNode = tr.doc.nodeAt(page.pos);
  let from = page.pos + 1;
  for (let i = 0; i < moveFrom; i += 1) from += pageNode!.child(i).nodeSize;
  moveToNextPage(view, tr, page.pos, from);
  return finish(view, tr);
};

// Room left at the bottom of a page and the next page starts with a block that fits (or at least one line of it): pull it back.
const fixUnderflow = (view: PMEditorView, pages: PlacedNode[], index: number) => {
  const page = pages[index];
  const nextPage = pages[index + 1];
  const sheet = view.nodeDOM(page.pos) as HTMLElement;
  if (!sheet || sheet.nodeType !== 1 || !nextPage) return false;
  const limit = textLimit(sheet);
  const children = childrenOf(page);
  const last = children[children.length - 1];
  const first = childrenOf(nextPage)[0];
  const lastInfo = measure(view, last.pos);
  const firstInfo = measure(view, first.pos);
  if (!lastInfo || !firstInfo) return false;
  if (last.node.type.name === 'pageBreak') return false; // the next page starts on purpose
  const room = limit - lastInfo.bottom;
  if (CONTAINERS.includes(first.node.type.name) && first.node.childCount > 0 && !(first.node.childCount > 0 && room >= firstInfo.height + Math.max(lastInfo.marginBottom, firstInfo.marginTop) + 1 && !first.node.attrs.ttCont)) {
    return pullItem(view, nextPage, first, last, lastInfo, room);
  }
  const textBlock = SPLITTABLE.includes(first.node.type.name);
  // a text block of several lines can come back one line at a time; a single line comes back whole, with its padding and border
  const oneLine = firstInfo.height <= firstInfo.lineHeight + firstInfo.chromeTop + firstInfo.chromeBottom + 1;
  const firstPart = oneLine ? firstInfo.height : firstInfo.lineHeight + firstInfo.chromeTop;
  const need = (textBlock ? firstPart : firstInfo.height) + Math.max(lastInfo.marginBottom, firstInfo.marginTop);
  if (room < need + 1) return false;

  const tr = view.state.tr;
  const { anchor, head } = tr.selection;
  const removeFrom = nextPage.node.childCount === 1 ? nextPage.pos : first.pos;
  const removeTo = nextPage.node.childCount === 1 ? nextPage.pos + nextPage.node.nodeSize : first.pos + first.node.nodeSize;
  const joins = first.node.attrs.ttCont && last.node.type === first.node.type;
  const insertAt = last.pos + last.node.nodeSize - (joins ? 1 : 0);
  tr.delete(removeFrom, removeTo);
  if (joins) tr.insert(insertAt, first.node.content);
  else tr.insert(insertAt, first.node);
  const innerStart = first.pos + (joins ? 1 : 0);
  const innerEnd = first.pos + first.node.nodeSize - (joins ? 1 : 0);
  if (anchor >= innerStart && anchor <= innerEnd && head >= innerStart && head <= innerEnd) {
    tr.setSelection(TextSelection.create(tr.doc, insertAt + (anchor - innerStart), insertAt + (head - innerStart)));
    tr.scrollIntoView(); // the caret went back to the previous page with its text: the screen has to follow it
  }
  return finish(view, tr);
};

// Pull the first item of a list (or quote) that continues on the next page back to the end of this page.
const pullItem = (view: PMEditorView, nextPage: PlacedNode, first: PlacedNode, last: PlacedNode, lastInfo: NonNullable<ReturnType<typeof measure>>, room: number) => {
  const item = first.node.firstChild;
  const itemPos = first.pos + 1;
  const itemInfo = measure(view, itemPos);
  if (!itemInfo) return false;
  // the first row of a table with a merged cell going down cannot leave the rows below it
  if (first.node.type.name === 'table' && first.node.childCount > 1) {
    let spans = false;
    item!.forEach((cell) => { if ((cell.attrs.rowspan || 1) > 1) spans = true; });
    if (spans) return false;
  }
  const joins = first.node.attrs.ttCont && last.node.type === first.node.type;
  const need = itemInfo.height + (joins ? 0 : Math.max(lastInfo.marginBottom, itemInfo.marginTop));
  if (room < need + 1) return false;
  const tr = view.state.tr;
  const { anchor, head } = tr.selection;
  const only = first.node.childCount === 1;
  if (only) tr.delete(nextPage.node.childCount === 1 ? nextPage.pos : first.pos, nextPage.node.childCount === 1 ? nextPage.pos + nextPage.node.nodeSize : first.pos + first.node.nodeSize);
  else {
    tr.delete(itemPos, itemPos + item!.nodeSize);
    const attrs: Record<string, unknown> = { ...first.node.attrs, ttCont: true };
    if (first.node.type.name === 'orderedList') attrs.start = (first.node.attrs.start || 1) + 1;
    tr.setNodeMarkup(first.pos, undefined, attrs);
  }
  let base;
  if (joins) {
    base = last.pos + last.node.nodeSize - 1;
    tr.insert(base, item!);
  } else {
    base = last.pos + last.node.nodeSize + 1;
    const attrs: Record<string, unknown> = { ...first.node.attrs, ttCont: false };
    tr.insert(last.pos + last.node.nodeSize, first.node.type.create(attrs, item));
  }
  if (anchor >= itemPos && anchor <= itemPos + item!.nodeSize && head >= itemPos && head <= itemPos + item!.nodeSize) {
    tr.setSelection(TextSelection.create(tr.doc, base + (anchor - itemPos), base + (head - itemPos)));
    tr.scrollIntoView(); // the caret moved to the previous page with its list item / row: the screen has to follow it
  }
  return finish(view, tr);
};

// A numbered list that continues on the next page counts on from the items before it (they may have been added or deleted).
const fixNumbering = (view: PMEditorView, pages: PlacedNode[]) => {
  for (let i = 1; i < pages.length; i += 1) {
    const first = childrenOf(pages[i])[0];
    const before = childrenOf(pages[i - 1]).pop();
    if (!first || !before || first.node.type.name !== 'orderedList' || !first.node.attrs.ttCont || before.node.type !== first.node.type) continue;
    const start = (before.node.attrs.start || 1) + before.node.childCount;
    if ((first.node.attrs.start || 1) !== start) {
      const tr = view.state.tr.setNodeMarkup(first.pos, undefined, { ...first.node.attrs, start });
      return finish(view, tr);
    }
  }
  return false;
};

// `from`: the first page worth checking. Pages before it cannot have changed, and measuring a page costs a layout read, so a
// long document is only measured from where the last edit was (everything else passes `from = 0`).
const runPass = (view: PMEditorView, from = 0) => {
  const pages = pagesOf(view.state.doc);
  for (let i = from; i < pages.length; i += 1) if (fixOverflow(view, pages, i)) return true;
  for (let i = from; i < pages.length - 1; i += 1) if (fixUnderflow(view, pages, i)) return true;
  return fixNumbering(view, pages);
};

// Index of the page that holds `pos`.
const pageIndexAt = (doc: PMNode, pos: number) => {
  let index = doc.childCount - 1;
  let found = false;
  doc.forEach((page, offset: number, i: number) => {
    if (!found && pos < offset + page.nodeSize) {
      index = i;
      found = true;
    }
  });
  return index;
};

/**
 * Lays the blocks out on pages: when a page is full the rest goes to the next page (a paragraph continues there, line
 * by line) and when there is room again it comes back. The moves are not edits: they are kept out of the undo history,
 * do not count as a change of the document and carry the `ttCont` mark that lets the saved HTML join the pieces again.
 */
export const PageFlow = Extension.create({
  name: 'pageFlow',
  priority: 1000, // its Enter has to be asked before the editor's own Enter (below)

  addKeyboardShortcuts() {
    return {
      // Enter on an empty line: the editor's own Enter "lifts" an empty block out of its parent (that is how you leave a
      // list or a quote). Here the parent of a line is the page, so every Enter on an empty line cut the page in two: a held
      // Enter made a page for every line, and the layout had to glue them together again while the screen jumped around.
      // On an empty line directly inside a page, Enter just starts another line.
      Enter: () => {
        const { selection } = this.editor.state;
        const { $from } = selection;
        const onEmptyLineOfPage = selection.empty
          && $from.parent.isTextblock
          && $from.parent.content.size === 0
          && $from.depth >= 1
          && $from.node($from.depth - 1).type.name === 'page';
        if (!onEmptyLineOfPage) return false;
        return this.editor.commands.splitBlock();
      }
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'table'],
        attributes: {
          ttCont: {
            default: false,
            parseHTML: (el) => el.hasAttribute('data-tt-cont'),
            renderHTML: (attrs) => (attrs.ttCont ? { 'data-tt-cont': 'true' } : {})
          }
        }
      }
    ];
  },

  addProseMirrorPlugins() {
    return [
      // There is always an empty paragraph at the very end, so there is room to type after a table or a locked heading.
      new Plugin({
        key: new PluginKey('pageTrailingParagraph'),
        appendTransaction: (transactions, oldState, newState) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          const lastPage = newState.doc.lastChild;
          const last = lastPage && lastPage.lastChild;
          if (!last || last.type.name === 'paragraph') return null;
          return newState.tr.insert(newState.doc.content.size - 1, newState.schema.nodes.paragraph.create()).setMeta('addToHistory', false);
        }
      }),
      // Resizing a column in one piece of a table that runs over several pages resizes it in all pieces.
      new Plugin({
        key: new PluginKey('pageTableColumns'),
        appendTransaction: (transactions, oldState, newState) => {
          if (!transactions.some((t) => t.docChanged) || transactions.some((t) => t.getMeta(flowKey))) return null;
          const after = tableChains(newState.doc);
          if (!after.length) return null;
          const before = tableChains(oldState.doc);
          if (before.length !== after.length) return null;
          let tr: PMTransaction | null = null;
          after.forEach((chain, c) => {
            if (before[c].length !== chain.length) return;
            const now = chain.map((piece) => gridWidths(piece.node));
            const was = before[c].map((piece) => gridWidths(piece.node));
            const changed = now.map((w, i: number) => i).filter((i: number) => JSON.stringify(now[i]) !== JSON.stringify(was[i]));
            if (changed.length !== 1) return;
            const target = now[changed[0]];
            chain.forEach((piece, i: number) => {
              if (i === changed[0] || JSON.stringify(now[i]) === JSON.stringify(target)) return;
              const map = TableMap.get(piece.node);
              const start = piece.pos + 1;
              const seen = new Set();
              if (!tr) tr = newState.tr;
              for (let r = 0; r < map.height; r += 1) {
                for (let col = 0; col < map.width; col += 1) {
                  const offset = map.map[r * map.width + col];
                  if (seen.has(offset)) continue;
                  seen.add(offset);
                  const cell = piece.node.nodeAt(offset);
                  const rect = map.findCell(offset);
                  const span = target.slice(rect.left, rect.right);
                  if (span.some((w) => w === null)) continue;
                  tr.setNodeMarkup(start + offset, undefined, { ...cell!.attrs, colwidth: span });
                }
              }
            });
          });
          return tr;
        }
      }),
      new Plugin({
        key: flowKey,
        view: (view) => {
          let raf = 0;
          let passes = 0;
          let observer: ResizeObserver | null = null;
          let from = 0; // first page the next pass has to look at (Infinity: none, 0: all)
          // The layouts this burst of moves has already been through. A move that brings back one of them means the content
          // is jumping between two pages forever (it fits after one move, overflows after the other): that shows as a blinking
          // page, so the moves stop there and the page stays as it is.
          let seenLayouts: PMNode[] = [];
          // One pass of the layout. true: something moved, so another pass is needed; false: the layout is settled
          // (or it has to stop, see the cycle check).
          const step = () => {
            const start = from === Infinity ? 0 : from;
            from = Infinity;
            let moved = false;
            const layoutBefore = view.state.doc;
            try {
              moved = runPass(view, start);
            } catch (e) {
              console.warn('Page layout pass failed', e);
              return false;
            }
            if (!moved) {
              passes = 0;
              afterUserEdit = false;
              return false;
            }
            seenLayouts.push(layoutBefore);
            if (seenLayouts.length > CYCLE_MEMORY) seenLayouts.shift();
            if (seenLayouts.some((layout) => layout.eq(view.state.doc))) {
              seenLayouts = [];
              passes = 0;
              afterUserEdit = false;
              return false;
            }
            passes += 1;
            if (passes >= MAX_PASSES) {
              console.warn('Page layout stopped: the content kept moving between pages.');
              return false;
            }
            return true;
          };
          const run = () => {
            raf = 0;
            if (view.isDestroyed || view.composing) return;
            // a picture that is still loading has no height yet: lay out when it has arrived (its load event comes back here)
            if (Array.from(view.dom.querySelectorAll('img')).some((img) => !img.complete)) return;
            // One edit can push a line over several pages. Every move is measured straight after it is made (the browser
            // lays the page out when it is asked), so all the moves are done now, before anything is painted. One move per
            // frame would show every half-finished layout in between: the page blinks while the line travels.
            let again = true;
            for (let i = 0; i < SYNC_PASSES_PER_FRAME && again; i += 1) again = step();
            if (again) schedule();
          };
          const schedule = () => {
            if (!raf) raf = window.requestAnimationFrame(run);
          };
          // size changes and pictures can change any page: look at all of them
          const scheduleAll = () => {
            from = 0;
            schedule();
          };
          scheduleAll();
          if (window.ResizeObserver) {
            observer = new ResizeObserver(scheduleAll);
            observer.observe(view.dom);
          }
          // a picture that finishes loading changes the height of its page
          view.dom.addEventListener('load', scheduleAll, true);
          view.dom.addEventListener('error', scheduleAll, true);
          return {
            update: (v, prevState) => {
              if (v.state.doc !== prevState.doc) {
                if (!dispatchingFlow) {
                  passes = 0;
                  seenLayouts = [];
                  afterUserEdit = true;
                }
                // an edit only changes the page it is on (and what flows on from there); the page before may take blocks back
                const diff = prevState.doc.content.findDiffStart(v.state.doc.content);
                from = Math.min(from, diff == null ? 0 : Math.max(0, pageIndexAt(v.state.doc, diff) - 1));
              } else {
                from = 0; // not an edit (layout settings, decorations): look at all pages
              }
              schedule();
            },
            destroy: () => {
              window.cancelAnimationFrame(raf);
              view.dom.removeEventListener('load', scheduleAll, true);
              view.dom.removeEventListener('error', scheduleAll, true);
              if (observer) observer.disconnect();
            }
          };
        }
      })
    ];
  }
});
