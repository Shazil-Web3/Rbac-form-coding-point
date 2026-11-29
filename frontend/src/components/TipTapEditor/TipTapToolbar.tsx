import React, { createContext, useContext, useEffect, useState } from 'react';
import { Select, Popover, ColorPicker, Tooltip, Dropdown, Modal } from 'antd';
import type { MenuProps } from 'antd';
import { toastAlert } from '../../utils/alerts';
import { useEditorState } from '@tiptap/react';
import {
  Undo2, Redo2, Bold, Italic, Underline, Strikethrough, Highlighter, Eraser,
  AlignLeft, AlignCenter, AlignRight, AlignJustify, List, ListOrdered, Quote,
  Link as LinkIcon, Image as ImageIcon, Table as TableIcon, Minus, Palette,
  Paintbrush, FileText, ChevronDown, Omega, Film, FileDown, Maximize, Minimize, IndentIncrease, IndentDecrease
} from 'lucide-react';
import SpecialCharactersModal from './SpecialCharactersModal';
import TipTapVideoModal from './TipTapVideoModal';
import type { Editor } from '@tiptap/core';
import type { EditorApprover, EditorLayout } from './editorTypes';
import type { Mark as PMMark } from '@tiptap/pm/model';

const FONT_FAMILIES = ['Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Times New Roman', 'Verdana'];
const FONT_SIZES = ['8', '9', '10', '11', '12', '14', '16', '18', '20', '24', '28', '36', '48', '72'];
const STYLES = [
  { value: 'p', label: 'Normal' },
  { value: 'h1', label: 'Heading 1' },
  { value: 'h2', label: 'Heading 2' },
  { value: 'h3', label: 'Heading 3' },
  { value: 'h4', label: 'Heading 4' },
  { value: 'h5', label: 'Heading 5' },
  { value: 'h6', label: 'Heading 6' }
];
const MARGINS = [
  { key: 96, label: 'Normal margins' }, // 1 inch, like the old editor
  { key: 48, label: 'Narrow margins' },
  { key: 120, label: 'Wide margins' }
];

interface BtnProps {
  title: string;
  active?: boolean;
  disabled?: boolean;
  /** Stays enabled while the toolbar is locked (full screen, PDF). */
  keep?: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  children?: React.ReactNode;
}

/** True while the content is locked: editing buttons are disabled, the buttons marked `keep` (full screen, PDF) still work. */
const ToolbarLockedContext = createContext(false);

const Btn = ({ title, active, disabled, keep, onClick, children }: BtnProps) => {
  const locked = useContext(ToolbarLockedContext);
  return (
  <Tooltip title={title} mouseEnterDelay={0.5}>
    <button
      type="button"
      disabled={disabled || (locked && !keep)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`tt-btn${active ? ' is-active' : ''}`}
      aria-label={title}
    >
      {children}
    </button>
  </Tooltip>
  );
};

const Sep = () => <span className="tt-vsep" />;

/**
 * A toolbar group: ONE button (showing the current choice) that opens a small row of buttons when the mouse is over it
 * (and on click, for touch screens). Used to save space: alignment, lists, formatting extras, "Insert".
 */
const ToolbarGroup = ({ title, icon, active, children }: { title: string; icon: React.ReactNode; active?: boolean; children: React.ReactNode }) => {
  const locked = useContext(ToolbarLockedContext);
  if (locked) {
    // locked: the group button is drawn but switched off, it does not open
    return (
      <span className="tt-btn" title={title} aria-disabled="true" style={{ opacity: 0.4, cursor: 'not-allowed' }}>
        {icon}
        <ChevronDown size={11} />
      </span>
    );
  }
  return (
    <Popover
      trigger={['hover', 'click']}
      placement="bottomLeft"
      mouseEnterDelay={0.05}
      mouseLeaveDelay={0.2}
      overlayClassName="tt-group-pop"
      content={<div className="tt-group">{children}</div>}
    >
      <span className={`tt-btn${active ? ' is-active' : ''}`} title={title} onMouseDown={(e) => e.preventDefault()}>
        {icon}
        <ChevronDown size={11} />
      </span>
    </Popover>
  );
};

// Word-style rows x cols picker.
const TableGrid = ({ onPick }: { onPick: (rows: number, cols: number) => void }) => {
  const [hover, setHover] = useState({ r: 0, c: 0 });
  const SIZE = 8;
  return (
    <div>
      <div className="tt-grid" onMouseLeave={() => setHover({ r: 0, c: 0 })}>
        {Array.from({ length: SIZE * SIZE }, (_, i) => {
          const r = Math.floor(i / SIZE) + 1;
          const c = (i % SIZE) + 1;
          const on = r <= hover.r && c <= hover.c;
          return (
            <span
              key={i}
              className={`tt-cell${on ? ' on' : ''}`}
              onMouseEnter={() => setHover({ r, c })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(r, c)}
            />
          );
        })}
      </div>
      <div className="tt-grid-label">
        {hover.r > 0 ? `${hover.c} × ${hover.r} table` : 'Insert table'}
      </div>
    </div>
  );
};

interface TipTapToolbarProps {
  editor: Editor;
  layout: EditorLayout;
  onLayoutChange: (layout: EditorLayout) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onExportPdf: (options?: { includeApprovers?: boolean }) => void;
  exportingPdf?: boolean;
  approversContent?: React.ReactNode;
  approversList?: EditorApprover[];
  /** The content cannot be edited (approval stage, published, reference view): the toolbar is complete but its editing buttons are switched off. */
  locked?: boolean;
  currentPage?: number;
  /** Asks where an orientation change should apply (this page / the whole document). */
  onRequestOrientation: (orientation: 'portrait' | 'landscape') => void;
}

const TipTapToolbar = ({ editor, layout, onLayoutChange, isFullscreen, onToggleFullscreen, onExportPdf, exportingPdf, approversContent, approversList = [], locked = false, currentPage = 1, onRequestOrientation }: TipTapToolbarProps) => {
  const [tableOpen, setTableOpen] = useState(false);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  // Format painter: marks copied from the selection, applied to the next selection.
  const [painter, setPainter] = useState<readonly PMMark[] | null>(null);
  // "Continue from N / Restart at 1" when a numbered list is started after an earlier numbered list
  const [listPrompt, setListPrompt] = useState<{ startVal: number } | null>(null);

  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const ts = e.getAttributes('textStyle');
      let style = 'p';
      if (e.isActive('heading', { level: 1 })) style = 'h1';
      else if (e.isActive('heading', { level: 2 })) style = 'h2';
      else if (e.isActive('heading', { level: 3 })) style = 'h3';
      else if (e.isActive('heading', { level: 4 })) style = 'h4';
      else if (e.isActive('heading', { level: 5 })) style = 'h5';
      else if (e.isActive('heading', { level: 6 })) style = 'h6';
      return {
        style,
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        strike: e.isActive('strike'),
        left: e.isActive({ textAlign: 'left' }),
        center: e.isActive({ textAlign: 'center' }),
        right: e.isActive({ textAlign: 'right' }),
        justify: e.isActive({ textAlign: 'justify' }),
        bullet: e.isActive('bulletList'),
        ordered: e.isActive('orderedList'),
        quote: e.isActive('blockquote'),
        link: e.isActive('link'),
        inTable: e.isActive('table'),
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
        fontFamily: ts.fontFamily || undefined,
        fontSize: ts.fontSize ? String(parseInt(ts.fontSize, 10)) : undefined,
        color: ts.color || '#000000',
        pageOrientation: ((e.state.doc.maybeChild(Math.max(0, currentPage - 1)) || { attrs: {} }) as { attrs: { orientation?: string } }).attrs.orientation || null,
      };
    }
  });

  const run = () => editor.chain().focus();

  useEffect(() => {
    if (!painter) return undefined;
    const dom = editor.view.dom;
    const apply = () => {
      const { from, to, empty } = editor.state.selection;
      if (empty) return;
      const chain = editor.chain().focus().setTextSelection({ from, to }).unsetAllMarks();
      painter.forEach((m: PMMark) => chain.setMark(m.type.name, m.attrs));
      chain.run();
      setPainter(null);
    };
    dom.addEventListener('mouseup', apply);
    return () => dom.removeEventListener('mouseup', apply);
  }, [painter, editor]);

  const togglePainter = () => {
    if (painter) {
      setPainter(null);
      return;
    }
    const { $from, empty } = editor.state.selection;
    const marks = empty ? (editor.state.storedMarks || $from.marks()) : $from.marks();
    setPainter(marks.length ? marks : []);
  };

  const setStyle = (v: string) => {
    if (v === 'p') run().setParagraph().run();
    else run().setOutlineHeading(Number(v.slice(1))).run();
  };


  // Numbered list: if an earlier numbered list exists before the selection, ask whether to continue its numbering.
  const handleOrderedList = () => {
    if (editor.isActive('orderedList')) {
      run().toggleOrderedList().run();
      return;
    }
    const { from, $from } = editor.state.selection;
    // A new list written right below a numbered list (no line in between) is joined into it by the editor, so its numbers
    // simply go on. Asking "continue from N" there would set a wrong start on the joined list.
    if ($from.depth > 0) {
      const blockIndex = $from.index($from.depth - 1);
      const before = blockIndex > 0 ? $from.node($from.depth - 1).child(blockIndex - 1) : null;
      if (before && before.type.name === 'orderedList') {
        run().toggleOrderedList().run();
        return;
      }
    }
    let prev = null as { start: number; count: number } | null;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'orderedList' && pos + node.nodeSize <= from) prev = { start: node.attrs.start || 1, count: node.childCount };
      return node.type.name !== 'orderedList' && node.type.name !== 'listItem';
    });
    if (!prev) {
      run().toggleOrderedList().run();
      return;
    }
    setListPrompt({ startVal: prev.start + prev.count });
  };

  const setLink = () => {
    const prev = editor.getAttributes('link').href || '';
    const url = window.prompt('Link URL', prev);
    if (url === null) return;
    if (url === '') run().extendMarkRange('link').unsetLink().run();
    else run().extendMarkRange('link').setLink({ href: url }).run();
  };

  const addImage = () => {
    const url = window.prompt('Image URL');
    if (url) run().setImage({ src: url }).run();
  };

  const pageMenu = {
    selectedKeys: [String(layout.margin)],
    items: [
      ...MARGINS.map((m) => ({ key: String(m.key), label: m.label, onClick: () => onLayoutChange({ ...layout, margin: m.key }) }))
    ]
  };

  const tableMenu: MenuProps = {
    items: [
      { key: 'rowb', label: 'Insert row above', onClick: () => run().addRowBefore().run() },
      { key: 'rowa', label: 'Insert row below', onClick: () => run().addRowAfter().run() },
      { key: 'rowd', label: 'Delete row', onClick: () => run().deleteRow().run() },
      { type: 'divider' },
      { key: 'colb', label: 'Insert column left', onClick: () => run().addColumnBefore().run() },
      { key: 'cola', label: 'Insert column right', onClick: () => run().addColumnAfter().run() },
      { key: 'cold', label: 'Delete column', onClick: () => run().deleteColumn().run() },
      { type: 'divider' },
      { key: 'merge', label: 'Merge cells', onClick: () => run().mergeCellsLikeOld().run() },
      { key: 'split', label: 'Split cell', onClick: () => run().splitCell().run() },
      { key: 'head', label: 'Toggle header row', onClick: () => run().toggleHeaderRow().run() },
      { type: 'divider' },
      { key: 'del', label: 'Delete table', danger: true, onClick: () => { if (!run().deleteWholeTable().run()) run().deleteTable().run(); } }
    ]
  };

  // Portrait / Landscape buttons of the old editor: they ask where to apply the change (this page / whole document).
  const activeOrientation = s.pageOrientation || layout.orientation;
  const orientationButtons = (
    <>
      <button type="button" className={`tt-btn tt-btn-text${activeOrientation === 'portrait' ? ' is-active' : ''}`} disabled={locked || activeOrientation === 'portrait'} onMouseDown={(e) => e.preventDefault()} onClick={() => onRequestOrientation('portrait')}>Portrait</button>
      <button type="button" className={`tt-btn tt-btn-text${activeOrientation === 'landscape' ? ' is-active' : ''}`} disabled={locked || activeOrientation === 'landscape'} onMouseDown={(e) => e.preventDefault()} onClick={() => onRequestOrientation('landscape')}>Landscape</button>
    </>
  );

  // Space savers (client: group the buttons, open every group on hover).
  const alignIcon = s.center ? <AlignCenter size={17} /> : s.right ? <AlignRight size={17} /> : s.justify ? <AlignJustify size={17} /> : <AlignLeft size={17} />;
  const alignGroup = (
    <ToolbarGroup title="Alignment" icon={alignIcon}>
      <Btn title="Align left" active={s.left} onClick={() => run().setTextAlign('left').run()}><AlignLeft size={17} /></Btn>
      <Btn title="Center" active={s.center} onClick={() => run().setTextAlign('center').run()}><AlignCenter size={17} /></Btn>
      <Btn title="Align right" active={s.right} onClick={() => run().setTextAlign('right').run()}><AlignRight size={17} /></Btn>
      <Btn title="Justify" active={s.justify} onClick={() => run().setTextAlign('justify').run()}><AlignJustify size={17} /></Btn>
    </ToolbarGroup>
  );
  const listGroup = (
    <ToolbarGroup title="Lists" icon={s.ordered ? <ListOrdered size={17} /> : <List size={17} />} active={s.bullet || s.ordered}>
      <Btn title="Bullets" active={s.bullet} onClick={() => run().toggleBulletList().run()}><List size={17} /></Btn>
      <Btn title="Numbering" active={s.ordered} onClick={handleOrderedList}><ListOrdered size={17} /></Btn>
      <Btn title="Increase list level" onClick={() => run().sinkListItem('listItem').run()}><IndentIncrease size={17} /></Btn>
      <Btn title="Decrease list level" onClick={() => run().liftListItem('listItem').run()}><IndentDecrease size={17} /></Btn>
    </ToolbarGroup>
  );
  const tablePopover = locked ? (
    <span className="tt-btn" title="Insert table" aria-disabled="true" style={{ opacity: 0.4, cursor: 'not-allowed' }}><TableIcon size={17} /></span>
  ) : (
    <Popover
      open={tableOpen}
      onOpenChange={setTableOpen}
      trigger={['hover', 'click']}
      placement="bottomLeft"
      content={
        <TableGrid
          onPick={(r, c) => {
            run().insertTable({ rows: r, cols: c, withHeaderRow: false }).run(); // plain cells, like the old editor's tables
            setTableOpen(false);
          }}
        />
      }
    >
      <span className="tt-btn" title="Insert table"><TableIcon size={17} /></span>
    </Popover>
  );
  // PDF: just the short word with the icon (the old long label "Download PDF" took too much room).
  const pdfButton = approversList.length > 0 ? (
    // same two choices as the old editor when approvers are configured
    <Dropdown
      trigger={['hover', 'click']}
      menu={{
        items: [
          { key: 'without', label: 'Download without Approvers', onClick: () => onExportPdf({ includeApprovers: false }) },
          { key: 'with', label: 'Download with Approvers', onClick: () => onExportPdf({ includeApprovers: true }) }
        ]
      }}
    >
      <span className="tt-btn tt-btn-text" title="Download PDF" style={{ opacity: exportingPdf ? 0.5 : 1 }}><FileDown size={17} />PDF<ChevronDown size={12} /></span>
    </Dropdown>
  ) : (
    <button
      type="button"
      className="tt-btn tt-btn-text"
      title="Download PDF"
      aria-label="Download PDF"
      disabled={exportingPdf}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onExportPdf({ includeApprovers: false })}
    >
      <FileDown size={17} />PDF
    </button>
  );

  return (
    <ToolbarLockedContext.Provider value={locked}>
    <div className="tt-bar" role="toolbar" aria-label="Editor toolbar">
      {orientationButtons}
      <Sep />
      <Btn title="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => run().undo().run()}><Undo2 size={17} /></Btn>
      <Btn title="Redo (Ctrl+Y)" disabled={!s.canRedo} onClick={() => run().redo().run()}><Redo2 size={17} /></Btn>
      <Btn title="Format painter: copy formatting, then select text to apply" active={!!painter} onClick={togglePainter}><Paintbrush size={17} /></Btn>
      <Sep />
      <Select
        size="small"
        disabled={locked}
        style={{ width: 112 }}
        value={s.style}
        onChange={setStyle}
        options={STYLES}
      />
      <Select
        size="small"
        disabled={locked}
        style={{ width: 128 }}
        placeholder="Font"
        value={s.fontFamily}
        allowClear
        onChange={(v) => (v ? run().setFontFamily(v).run() : run().unsetFontFamily().run())}
        options={FONT_FAMILIES.map((f) => ({ value: f, label: <span style={{ fontFamily: f }}>{f}</span> }))}
      />
      <Select
        size="small"
        disabled={locked}
        style={{ width: 62 }}
        placeholder="Size"
        value={s.fontSize}
        allowClear
        onChange={(v) => (v ? run().setFontSize(`${v}px`).run() : run().unsetFontSize().run())}
        options={FONT_SIZES.map((f) => ({ value: f, label: f }))}
      />
      <Sep />
      <Btn title="Bold (Ctrl+B)" active={s.bold} onClick={() => run().toggleBold().run()}><Bold size={17} /></Btn>
      <Btn title="Italic (Ctrl+I)" active={s.italic} onClick={() => run().toggleItalic().run()}><Italic size={17} /></Btn>
      <Btn title="Underline (Ctrl+U)" active={s.underline} onClick={() => run().toggleUnderline().run()}><Underline size={17} /></Btn>
      <ToolbarGroup title="More formatting" icon={<Strikethrough size={17} />} active={s.strike || s.quote}>
        <Btn title="Strikethrough" active={s.strike} onClick={() => run().toggleStrike().run()}><Strikethrough size={17} /></Btn>
        <Btn title="Highlight" onClick={() => run().toggleHighlight({ color: '#fff176' }).run()}><Highlighter size={17} /></Btn>
        <Btn title="Quote" active={s.quote} onClick={() => run().toggleBlockquote().run()}><Quote size={17} /></Btn>
        <Btn title="Clear formatting" onClick={() => run().unsetAllMarks().clearNodes().run()}><Eraser size={17} /></Btn>
      </ToolbarGroup>
      <ColorPicker size="small" disabled={locked} trigger="hover" value={s.color} onChange={(c) => run().setColor(c.toHexString()).run()}>
        <span className="tt-btn" title="Font color"><Palette size={17} color={s.color} /></span>
      </ColorPicker>
      <Sep />
      {listGroup}
      <Sep />
      {alignGroup}
      <Sep />
      <ToolbarGroup title="Insert" icon={<LinkIcon size={17} />} active={s.link}>
        <Btn title="Link" active={s.link} onClick={setLink}><LinkIcon size={17} /></Btn>
        <Btn title="Image (URL)" onClick={addImage}><ImageIcon size={17} /></Btn>
        <Btn title="Horizontal line" onClick={() => run().setHorizontalRule().run()}><Minus size={17} /></Btn>
        <Btn title="Insert video" onClick={() => setVideoOpen(true)}><Film size={17} /></Btn>
        <Btn title="Insert special character" onClick={() => setSymbolsOpen(true)}><Omega size={17} /></Btn>
      </ToolbarGroup>
      {tablePopover}
      <Sep />
      <Dropdown disabled={locked} menu={pageMenu} trigger={['hover', 'click']}>
        <span className="tt-btn tt-btn-text" title="Page setup"><FileText size={17} />Page<ChevronDown size={13} /></span>
      </Dropdown>
      {s.inTable && (
        <Dropdown disabled={locked} menu={tableMenu} trigger={['hover', 'click']}>
          <span className="tt-btn tt-btn-text" title="Table tools"><TableIcon size={17} />Table<ChevronDown size={13} /></span>
        </Dropdown>
      )}
      <span className="tt-spacer" />
      {pdfButton}
      <Btn keep title={isFullscreen ? 'Exit full screen' : 'Full screen'} onClick={onToggleFullscreen}>
        {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
      </Btn>
      {/* Reviewers / approvers list on the right of the toolbar (review and approval pages) */}
      {approversContent && (
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>{approversContent}</div>
      )}
      <SpecialCharactersModal
        visible={symbolsOpen}
        onCancel={() => setSymbolsOpen(false)}
        onInsert={(ch) => {
          run().insertContent(ch).run();
          setSymbolsOpen(false);
        }}
      />
      <Modal
        open={Boolean(listPrompt)}
        onCancel={() => setListPrompt(null)}
        centered
        title="List Numbering Options"
        footer={[
          <button key="cancel" type="button" className="ant-btn" onClick={() => setListPrompt(null)}>Cancel</button>,
          <button key="restart" type="button" className="ant-btn" onClick={() => { setListPrompt(null); run().toggleOrderedList().run(); }}>Restart at 1</button>,
          <button
            key="continue"
            type="button"
            className="ant-btn ant-btn-primary"
            onClick={() => {
              const start = listPrompt!.startVal;
              setListPrompt(null);
              run().toggleOrderedList().updateAttributes('orderedList', { start, continued: true }).run();
            }}
          >
            Continue from {listPrompt && listPrompt.startVal}
          </button>
        ]}
      >
        We detected a previous numbered list in this page. Would you like to continue numbering from that list or start a new list?
      </Modal>
      <TipTapVideoModal
        open={videoOpen}
        onCancel={() => setVideoOpen(false)}
        onInsert={(attrs) => run().setVideo(attrs).run()}
      />
    </div>
    </ToolbarLockedContext.Provider>
  );
};

export default TipTapToolbar;
