import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorState } from '@tiptap/react';
import { CellSelection } from '@tiptap/pm/tables';
import MakeOptionModal from './MakeOptionModal';
import SplitCellModal from './SplitCellModal';
import { getCellDropdownOptions } from '../TableCells';
import { toastAlert } from '../../../utils/alerts';
import './TableContextMenu.css';
import type { Editor } from '@tiptap/core';

// Same entries and look as the old editor's table menu; "Unmerge cells" is added (the client wants merge and unmerge).
const MENU_ITEMS = [
  {
    section: 'insert',
    items: [
      { id: 'insertRowAbove', label: 'Insert row above', icon: 'bi-plus' },
      { id: 'insertRowBelow', label: 'Insert row below', icon: 'bi-plus' },
      { id: 'insertColumnLeft', label: 'Insert column left', icon: 'bi-plus' },
      { id: 'insertColumnRight', label: 'Insert column right', icon: 'bi-plus' }
    ]
  },
  {
    section: 'delete',
    items: [
      { id: 'deleteRow', label: 'Delete row', icon: 'bi-trash' },
      { id: 'deleteColumn', label: 'Delete column', icon: 'bi-trash' },
      { id: 'deleteTable', label: 'Delete table', icon: 'bi-trash' }
    ]
  },
  {
    section: 'actions',
    items: [
      { id: 'mergeCells', label: 'Merge cells', icon: 'bi-grid-fill' },
      { id: 'splitDialog', label: 'Split cell…', icon: 'bi-layout-split' },
      { id: 'splitCell', label: 'Unmerge cells', icon: 'bi-grid' }
    ]
  },
  { section: 'background', swatches: true },
  {
    section: 'dropdown',
    items: [
      { id: 'makeOption', label: 'Dropdown', icon: 'bi-list-check' },
      { id: 'deleteDropdown', label: 'Delete dropdown', icon: 'bi-trash', danger: true }
    ]
  }
];

// Cell background colours (Google Docs-like light tones); '' removes the colour.
const CELL_COLORS = ['#fce8e6', '#fef7e0', '#e6f4ea', '#e8f0fe', '#f3e8fd', '#e8eaed', '#f4cccc', '#fff2cc', '#d9ead3', '#cfe2f3'];

interface TableContextMenuProps {
  x: number;
  y: number;
  onAction: (action: string, payload?: unknown) => void;
  onClose: () => void;
  /** Which actions are possible for the current cell selection. */
  available: Record<string, boolean>;
}

const TableContextMenu = ({ x, y, onAction, onClose, available }: TableContextMenuProps) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: y, left: x });

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const padding = 8;
    let top = y;
    let left = x;
    if (left + rect.width > window.innerWidth - padding) left = Math.max(padding, window.innerWidth - rect.width - padding);
    if (top + rect.height > window.innerHeight - padding) top = Math.max(padding, window.innerHeight - rect.height - padding);
    setPosition({ top, left });
  }, [x, y]);

  return createPortal(
    <div
      ref={menuRef}
      className="table-context-menu"
      data-ui-element="true"
      style={{ top: position.top, left: position.left }}
      onMouseDown={(e) => e.preventDefault()}
      role="menu"
      aria-label="Table options"
    >
      {MENU_ITEMS.map((group, gi) => {
        if (group.swatches) {
          return (
            <React.Fragment key={group.section}>
              {gi > 0 && <div className="table-context-menu__divider" />}
              <div className="table-context-menu__bg">
                <span className="table-context-menu__bg-title">Cell background</span>
                <div className="table-context-menu__swatches">
                  {CELL_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className="table-context-menu__swatch"
                      style={{ background: color }}
                      title={color}
                      onClick={() => { onAction(`bg:${color}`); onClose(); }}
                    />
                  ))}
                  <button type="button" className="table-context-menu__swatch table-context-menu__swatch--none" title="No colour" onClick={() => { onAction('bg:'); onClose(); }}>
                    &times;
                  </button>
                </div>
              </div>
            </React.Fragment>
          );
        }
        const items = group.items!.filter((item) => available[item.id] !== false);
        if (!items.length) return null;
        return (
          <React.Fragment key={group.section}>
            {gi > 0 && <div className="table-context-menu__divider" />}
            <div className="table-context-menu__section">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`table-context-menu__item${item.danger ? ' table-context-menu__item--danger' : ''}`}
                  role="menuitem"
                  onClick={() => {
                    onAction(item.id);
                    onClose();
                  }}
                >
                  <i className={`bi ${item.icon} table-context-menu__icon`} aria-hidden />
                  <span className="table-context-menu__label">{item.id === 'makeOption' && available.hasDropdown ? 'Update dropdown' : item.label}</span>
                </button>
              ))}
            </div>
          </React.Fragment>
        );
      })}
    </div>,
    document.body
  );
};

/**
 * Right-click menu on table cells, the floating "Merge Cells" button when several cells are selected,
 * and the "Make option" dropdown dialog: the old editor's table tools on TipTap's table commands.
 */
export const useTableTools = ({ editor, readOnly }: { editor: Editor | null; readOnly?: boolean }) => {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [initialOptions, setInitialOptions] = useState<string[]>([]);

  const merge = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || e.isDestroyed) return { show: false };
      const { selection } = e.state;
      if (!(selection instanceof CellSelection) || !e.can().mergeCells()) return { show: false };
      // like the old editor: centred just above the table
      let tablePos: number | null = null;
      for (let d = selection.$anchorCell.depth; d > 0; d -= 1) {
        if (selection.$anchorCell.node(d).type.name === 'table') { tablePos = selection.$anchorCell.before(d); break; }
      }
      const tableDom = tablePos != null ? (e.view.nodeDOM(tablePos) as HTMLElement | null) : null;
      const box = tableDom && tableDom.getBoundingClientRect ? tableDom.getBoundingClientRect() : null;
      if (!box) {
        const rect = e.view.coordsAtPos(selection.$headCell.pos + 1);
        return { show: true, top: rect.top - 40, left: rect.left };
      }
      return { show: true, top: box.top - 38, left: box.left + box.width / 2 - 50 };
    }
  }) || { show: false };

  const closeMenu = useCallback(() => setMenu(null), []);

  // close on outside click / Escape / scroll
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest && (e.target as HTMLElement).closest('.table-context-menu')) return;
      closeMenu();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeMenu(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', closeMenu, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, [menu, closeMenu]);

  useEffect(() => {
    if (!editor || readOnly) return undefined;
    const dom = editor.view.dom;
    const onContext = (e: MouseEvent) => {
      const cell = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('td, th');
      if (!cell || !dom.contains(cell)) return;
      e.preventDefault();
      e.stopPropagation();
      // put the caret in the clicked cell so the commands act on it (keep a multi-cell selection as it is)
      if (!(editor.state.selection instanceof CellSelection)) {
        const pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
        if (pos) editor.commands.setTextSelection(pos.pos);
      }
      setMenu({ x: e.clientX, y: e.clientY });
    };
    dom.addEventListener('contextmenu', onContext);
    return () => dom.removeEventListener('contextmenu', onContext);
  }, [editor, readOnly]);

  const runAction = useCallback((id: string) => {
    if (!editor) return;
    const chain = editor.chain().focus();
    switch (id) {
      case 'insertRowAbove': chain.addRowBefore().run(); break;
      case 'insertRowBelow': chain.addRowAfter().run(); break;
      case 'insertColumnLeft': chain.addColumnBefore().run(); break;
      case 'insertColumnRight': chain.addColumnAfter().run(); break;
      case 'deleteRow': chain.deleteRow().run(); break;
      case 'deleteColumn': chain.deleteColumn().run(); break;
      case 'deleteTable': if (!chain.deleteWholeTable().run()) editor.chain().focus().deleteTable().run(); break;
      case 'mergeCells':
        // always offered, like the old menu; it needs two or more selected cells
        if (!editor.can().mergeCells()) toastAlert('Select two or more cells (drag over them) to merge.', 'info');
        else chain.mergeCellsLikeOld().run();
        break;
      case 'splitCell': chain.splitCell().run(); break;
      case 'splitDialog': setSplitOpen(true); break;
      case 'deleteDropdown': chain.setCellDropdown({ options: null }).run(); break;
      case 'makeOption':
        setInitialOptions(getCellDropdownOptions(editor.state));
        setOptionsOpen(true);
        break;
      default:
        // "bg:<colour>": cell background ('' = none)
        if (id.startsWith('bg:')) chain.setCellAttribute('backgroundColor', id.slice(3) || null).run();
        break;
    }
  }, [editor]);

  // Merge cells is always listed (old menu); Unmerge only when the cell is merged
  const hasDropdown = Boolean(editor && menu && getCellDropdownOptions(editor.state).length);
  const available: Record<string, boolean> = editor && menu ? { splitCell: editor.can().splitCell(), deleteDropdown: Boolean(hasDropdown), hasDropdown: Boolean(hasDropdown) } : {};

  const handleCreateOptions = useCallback((options: string[] | null, applyBelow: boolean) => {
    if (!editor) return;
    editor.chain().focus().setCellDropdown({ options, applyBelow }).run();
  }, [editor]);

  const node = (
    <>
      {menu && !readOnly && <TableContextMenu x={menu.x} y={menu.y} onAction={runAction} onClose={closeMenu} available={available} />}
      {merge.show && !readOnly && createPortal(
        <button
          type="button"
          className="floating-merge-cells-btn"
          style={{ top: merge.top, left: merge.left }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            editor!.chain().focus().mergeCellsLikeOld().run();
          }}
        >
          <i className="bi bi-grid-fill" /> Merge Cells
        </button>,
        document.body
      )}
      <SplitCellModal
        visible={splitOpen}
        onClose={() => setSplitOpen(false)}
        onSplit={({ rows, cols }) => editor!.chain().focus().splitCellInto({ rows, cols }).run()}
      />
      <MakeOptionModal
        visible={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        onCreate={handleCreateOptions}
        initialOptions={initialOptions}
      />
    </>
  );

  return node;
};

export default useTableTools;
