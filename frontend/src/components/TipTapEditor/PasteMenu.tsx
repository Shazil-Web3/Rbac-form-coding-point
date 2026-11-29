import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toastAlert } from '../../utils/alerts';
import './table/TableContextMenu.css';
import type { Editor } from '@tiptap/core';

// Right-click menu on the page (outside tables): "Paste with formatting" / "Paste without formatting", as in the old editor.
interface PasteContextMenuProps {
  x: number;
  y: number;
  onWith: () => void;
  onWithout: () => void;
  onClose: () => void;
}

const PasteContextMenu = ({ x, y, onWith, onWithout, onClose }: PasteContextMenuProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: y, left: x });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    setPos({
      top: y + r.height > window.innerHeight - pad ? Math.max(pad, window.innerHeight - r.height - pad) : y,
      left: x + r.width > window.innerWidth - pad ? Math.max(pad, window.innerWidth - r.width - pad) : x
    });
  }, [x, y]);

  return createPortal(
    <div
      ref={ref}
      className="table-context-menu editor-paste-context-menu"
      data-ui-element="true"
      style={{ top: pos.top, left: pos.left }}
      onMouseDown={(e) => e.preventDefault()}
      role="menu"
      aria-label="Paste options"
    >
      <div className="table-context-menu__section">
        <button type="button" className="table-context-menu__item" role="menuitem" onClick={() => { onWith(); onClose(); }}>
          <i className="bi bi-clipboard-check table-context-menu__icon" aria-hidden />
          <span className="table-context-menu__label">Paste with formatting</span>
        </button>
        <button type="button" className="table-context-menu__item" role="menuitem" onClick={() => { onWithout(); onClose(); }}>
          <i className="bi bi-clipboard table-context-menu__icon" aria-hidden />
          <span className="table-context-menu__label">Paste without formatting</span>
        </button>
      </div>
    </div>,
    document.body
  );
};

export const usePasteMenu = ({ editor, readOnly }: { editor: Editor | null; readOnly?: boolean }) => {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setMenu(null), []);

  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest && (e.target as HTMLElement).closest('.editor-paste-context-menu')) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu, close]);

  useEffect(() => {
    if (!editor || readOnly) return undefined;
    const dom = editor.view.dom;
    const onContext = (e: MouseEvent) => {
      // inside a table the table menu is used
      if ((e.target as HTMLElement).closest && (e.target as HTMLElement).closest('td, th, .table-context-menu')) return;
      if ((e.target as HTMLElement).closest && (e.target as HTMLElement).closest('.tt-hf-header, .tt-hf-footer')) return;
      const at = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (at) editor.commands.setTextSelection(at.pos);
      else editor.commands.focus('end');
      e.preventDefault();
      e.stopPropagation();
      setMenu({ x: e.clientX, y: e.clientY });
    };
    dom.addEventListener('contextmenu', onContext);
    return () => dom.removeEventListener('contextmenu', onContext);
  }, [editor, readOnly]);

  const readClipboard = useCallback(async () => {
    let html = '';
    let text = '';
    if (navigator.clipboard && navigator.clipboard.read) {
      try {
        // "unsanitized" keeps the <style> block (class colours from Word / Docs); browsers without it ignore the option.
        const read = navigator.clipboard.read.bind(navigator.clipboard) as (options?: { unsanitized: string[] }) => Promise<ClipboardItem[]>;
        const items = await read({ unsanitized: ['text/html'] });
        for (const item of items) {
          if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
          if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
        }
      } catch (e) {
        // fall back to plain text below
      }
    }
    if (!html && !text && navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText();
    return { html, text };
  }, []);

  const pasteWith = useCallback(async () => {
    if (!editor) return;
    try {
      const { html, text } = await readClipboard();
      editor.commands.focus();
      if (html) editor.view.pasteHTML(html);
      else if (text) editor.view.pasteText(text);
    } catch (err) {
      toastAlert('Please use Ctrl+V / Cmd+V to paste.', 'info');
    }
  }, [editor, readClipboard]);

  const pasteWithout = useCallback(async () => {
    if (!editor) return;
    try {
      let text = '';
      if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText();
      else text = (await readClipboard()).text;
      editor.commands.focus();
      if (text) editor.view.pasteText(text);
    } catch (err) {
      toastAlert('Please use Ctrl+Shift+V to paste without formatting.', 'info');
    }
  }, [editor, readClipboard]);

  return menu && !readOnly ? <PasteContextMenu x={menu.x} y={menu.y} onWith={pasteWith} onWithout={pasteWithout} onClose={close} /> : null;
};

export default usePasteMenu;
