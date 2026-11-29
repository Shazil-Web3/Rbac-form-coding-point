import { Extension, Node } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Transaction as PMTransaction } from '@tiptap/pm/state';
import type { Editor as TTEditor } from '@tiptap/core';

// The document is a list of pages and each page holds the blocks (paragraphs, tables, ...) that sit on it.
// HTML without pages (what the old editor and the saved documents have) still loads: the parser puts the blocks into pages.
const A4_SHORT = 794;
const A4_LONG = 1123;

export const PageDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'page+'
});

export const Page = Node.create({
  name: 'page',
  content: 'block+',
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-tt-page]' }];
  },

  // "This page only" orientation: null follows the whole document (the Page layout), otherwise this sheet has its own size.
  addAttributes() {
    return {
      orientation: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-orientation') || null,
        rendered: false
      }
    };
  },

  renderHTML({ node }) {
    const attrs: Record<string, string> = { class: 'tt-page-sheet', 'data-tt-page': '' };
    const orientation = node.attrs.orientation;
    if (orientation === 'landscape' || orientation === 'portrait') {
      const [w, h] = orientation === 'landscape' ? [A4_LONG, A4_SHORT] : [A4_SHORT, A4_LONG];
      attrs['data-orientation'] = orientation;
      // the sheet, and the header / footer inside it, read the size from these variables
      attrs.style = `--rm-page-width: ${w}px; --rm-page-height: ${h}px;`;
    }
    return ['div', attrs, 0];
  }
});

const chromeKey = new PluginKey('pageChrome');

/** What the page layout extension keeps in `editor.storage.pageLayout`. */
interface PageLayoutStorage {
  pageWidth: number;
  pageHeight: number;
  margins: { top: number; bottom: number; left: number; right: number };
  headerGap: number;
  header: string;
  footer: string;
  footerRight: string;
  version: number;
}

const setVar = (dom: HTMLElement, name: string, value: string) => dom.style.setProperty(name, value);

// Page size and margins reach the CSS (the sheets and the header/footer strips) as custom properties on the editor.
const applyLayout = (editor: TTEditor, storage: PageLayoutStorage) => {
  let dom: HTMLElement;
  try {
    dom = editor.view.dom;
  } catch (e) {
    return; // the view is not mounted yet
  }
  setVar(dom, '--rm-page-width', `${storage.pageWidth}px`);
  setVar(dom, '--rm-page-height', `${storage.pageHeight}px`);
  setVar(dom, '--rm-margin-left', `${storage.margins.left}px`);
  setVar(dom, '--rm-margin-right', `${storage.margins.right}px`);
};

// Header and footer are repeated on every page; the HTML comes from HeaderFooter.js.
const buildHeader = (storage: PageLayoutStorage) => {
  const el = document.createElement('div');
  el.className = 'tt-flow-header';
  el.setAttribute('contenteditable', 'false');
  el.style.paddingTop = `${storage.margins.top}px`;
  el.style.paddingBottom = `${storage.headerGap}px`;
  el.innerHTML = storage.header;
  return el;
};

const buildFooter = (storage: PageLayoutStorage, pageNumber: number, totalPages: number) => {
  const el = document.createElement('div');
  el.className = 'tt-flow-footer';
  el.setAttribute('contenteditable', 'false');
  el.style.paddingBottom = `${storage.margins.bottom}px`;
  const number = storage.footerRight.replace('{page}', String(pageNumber)).replace('{total}', String(totalPages));
  el.innerHTML = `<div class="tt-flow-footer-left">${storage.footer}</div><div class="tt-flow-footer-right">${number}</div>`;
  return el;
};

/**
 * The page menu and the header/footer talk to the page layout through these commands. The values are kept in the editor's storage; header, footer and page numbers are drawn on every page.
 */
export const PageLayoutCommands = Extension.create({
  name: 'pageLayoutCommands',

  addStorage() {
    return {
      pageWidth: 794,
      pageHeight: 1123,
      margins: { top: 0, bottom: 60, left: 96, right: 96 },
      headerGap: 51.7, // space between the header and the first line of the page, as in the old editor
      header: '',
      footer: '',
      footerRight: '<b>{page}/{total}</b>',
      version: 0
    };
  },

  onCreate() {
    this.editor.view.dom.classList.add('tt-flow');
    applyLayout(this.editor, this.storage);
  },

  addCommands() {
    const touch = (tr: PMTransaction) => {
      this.storage.version += 1;
      applyLayout(this.editor, this.storage);
      tr.setMeta('preventUpdate', true).setMeta(chromeKey, true);
      return true;
    };
    return {
      updatePageWidth: (width) => ({ tr }) => { this.storage.pageWidth = width; return touch(tr); },
      updatePageHeight: (height) => ({ tr }) => { this.storage.pageHeight = height; return touch(tr); },
      updateMargins: (margins) => ({ tr }) => { this.storage.margins = { ...this.storage.margins, ...margins }; return touch(tr); },
      // pageIndex is 0-based; orientation 'portrait' | 'landscape' | null (null = follow the whole document)
      setPageOrientation: (pageIndex, orientation) => ({ tr, state }) => {
        let pos = 0;
        let found = false;
        state.doc.forEach((page, offset, index) => {
          if (index === pageIndex) { pos = offset; found = true; }
        });
        if (!found) return false;
        tr.setNodeMarkup(pos, undefined, { ...state.doc.nodeAt(pos)!.attrs, orientation: orientation || null });
        return touch(tr);
      },
      // whole document: every page follows the document's orientation again
      clearPageOrientations: () => ({ tr, state }) => {
        state.doc.forEach((page, offset) => {
          if (page.attrs.orientation) tr.setNodeMarkup(offset, undefined, { ...page.attrs, orientation: null });
        });
        return touch(tr);
      },
      updateHeaderContent: (left) => ({ tr }) => { this.storage.header = left || ''; return touch(tr); },
      updateFooterContent: (left, right) => ({ tr }) => {
        this.storage.footer = left || '';
        this.storage.footerRight = right || '';
        return touch(tr);
      }
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: chromeKey,
        props: {
          decorations: (state) => {
            const decorations: Decoration[] = [];
            let number = 0;
            const total = state.doc.childCount;
            state.doc.forEach((page, pos) => {
              number += 1;
              const n = number;
              decorations.push(
                Decoration.widget(pos + 1, () => buildHeader(storage), {
                  side: -1,
                  key: `header-${storage.version}`,
                  stopEvent: () => true,
                  ignoreSelection: true
                })
              );
              decorations.push(
                Decoration.widget(pos + page.nodeSize - 1, () => buildFooter(storage, n, total), {
                  side: 1,
                  key: `footer-${n}-${total}-${storage.version}`,
                  stopEvent: () => true,
                  ignoreSelection: true
                })
              );
            });
            return DecorationSet.create(state.doc, decorations);
          }
        },
        // The sheets leave as much room at the top and bottom as the header and the footer take.
        view: (view) => {
          const measure = () => {
            if (view.isDestroyed) return;
            const header = view.dom.querySelector('.tt-flow-header');
            const footer = view.dom.querySelector('.tt-flow-footer');
            const top = header ? (header as HTMLElement).offsetHeight : 0;
            const bottom = footer ? (footer as HTMLElement).offsetHeight : 0;
            if (!top && !bottom) return; // hidden (display: none): nothing to measure yet
            const topPx = `${top}px`;
            const bottomPx = `${bottom}px`;
            if (view.dom.style.getPropertyValue('--tt-pad-top') === topPx && view.dom.style.getPropertyValue('--tt-pad-bottom') === bottomPx) return;
            setVar(view.dom, '--tt-pad-top', topPx);
            setVar(view.dom, '--tt-pad-bottom', bottomPx);
            view.dispatch(view.state.tr.setMeta('preventUpdate', true).setMeta('addToHistory', false)); // lets the page layout run again
          };
          const raf = { id: 0 };
          return {
            update: () => {
              window.cancelAnimationFrame(raf.id);
              raf.id = window.requestAnimationFrame(measure);
            },
            destroy: () => window.cancelAnimationFrame(raf.id)
          };
        }
      })
    ];
  }
});
