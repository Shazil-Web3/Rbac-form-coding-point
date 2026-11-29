import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';

// Limits: logo text up to 4 lines, header up to 2 lines (as in the old editor), footer up to 3 lines (the old editor had one).
const MAX_LINES = { logoText: 4, header: 2, footer: 3 };
const LOGO_MAX_HEIGHT = 40;

const escapeHtml = (s: string) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '<br>');

const editable = (field: string, text: string, style: string, placeholder: string) =>
  `<div class="tt-hf-editable" data-hf="${field}" contenteditable="false" style="${style}">${
    text ? escapeHtml(text) : `<span class="tt-hf-placeholder">${placeholder}</span>`
  }</div>`;

/**
 * Header and footer shared by every page (the page layout repeats them), laid out like the old
 * editor: a strip with the logo and the logo text, then the header text; the footer text and page number.
 * Double-click a text to edit it, same as the old editor.
 */
interface HeaderHtmlInput {
  logo?: { preview?: string | null; width?: number | null; height?: number | null } | null;
  logoText?: string;
  logoTextRight?: string;
  headerText?: string;
  isDocument?: boolean;
  readOnly?: boolean;
}

export const buildHeaderHtml = ({ logo, logoText, logoTextRight, headerText, isDocument, readOnly }: HeaderHtmlInput) => {
  const img = logo && logo.preview
    ? `<img class="tt-hf-logo-img" alt="Logo" src="${escapeHtml(logo.preview)}" style="max-height:60px;object-fit:contain;${
        logo.width ? `width:${logo.width}px;` : ''
      }${logo.height ? `height:${logo.height}px;` : ''}" />`
    : '';
  // Same small stacked button as the old editor (icon, "Upload Logo" / "Remove Logo").
  const button = readOnly
    ? ''
    : img
      ? '<button type="button" class="tt-hf-btn" data-hf-action="remove-logo" title="Remove Logo"><i class="bi bi-x-circle"></i><span>Remove</span><span>Logo</span></button>'
      : '<button type="button" class="tt-hf-btn" data-hf-action="upload-logo" title="Upload Logo"><i class="bi bi-image"></i><span>Upload</span><span>Logo</span></button>';
  const left = editable(
    'logoText',
    logoText!,
    'flex:1;height:62px;padding:3px 8px;border:1px dashed #d9d9d9;border-radius:4px;box-sizing:border-box;white-space:pre-wrap;word-break:break-word;overflow:hidden;line-height:14px;color:#333;background:#fff;cursor:text;font-size:12px;',
    ''
  );
  const right = isDocument
    ? `<div class="tt-hf-logo-text-right" contenteditable="false" style="flex:1;height:62px;padding:3px 8px;border:1px solid #f0f0f0;border-radius:4px;box-sizing:border-box;white-space:pre-wrap;word-break:break-word;overflow:hidden;font-size:16px;font-weight:bold;line-height:20px;color:#111827;background:#fafafa;cursor:not-allowed;display:flex;align-items:center;justify-content:center;text-align:center;">${escapeHtml(logoTextRight!)}</div>`
    : '';
  // order as in the old editor: logo image | logo text boxes | upload/remove button
  return `<div class="tt-hf-header" contenteditable="false">
    <div class="tt-hf-strip" style="min-height:64px;padding:6px 8px;display:flex;align-items:center;justify-content:space-between;gap:8px;box-sizing:border-box;">
      <div class="tt-hf-logo" style="display:flex;align-items:center;">${img}</div>
      <div class="tt-hf-logo-center" style="flex:1;margin:0 15px;height:62px;display:flex;gap:12px;align-items:center;justify-content:space-between;">${left}${right}</div>
      <div class="tt-hf-logo-right" contenteditable="false">${button}</div>
    </div>
    <div class="tt-hf-line tt-hf-line-bottom">${editable('header', headerText!, 'padding:3.78px 21px;min-height:30.24px;line-height:1.2;font-size:14px;white-space:pre-wrap;word-break:break-word;cursor:text;', 'Click to add header/footer')}</div>
  </div>`;
};

export const buildFooterLeftHtml = ({ footerText }: { footerText?: string }) =>
  `<div class="tt-hf-footer" contenteditable="false"><div class="tt-hf-line tt-hf-line-top">${editable(
    'footer',
    footerText!,
    'padding:15.12px 21px;line-height:1.2;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere;cursor:text;',
    'Click to add header/footer'
  )}</div></div>`;

const clampLines = (value: unknown, max: number) => String(value || '').replace(/\r/g, '').split('\n').slice(0, max).join('\n');

const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

/**
 * Keeps header/footer/logo state, pushes it into the page layout, and handles double-click
 * editing and logo upload. `onChange` receives { headerHTML, footerHTML, logo, logoText, logoTextRight }.
 */
interface UseHeaderFooterOptions {
  editor: Editor | null;
  initialContent?: Record<string, any> | null;
  documentTitle?: string;
  isDocument?: boolean;
  readOnly?: boolean;
  syncTitleToHeader?: boolean;
  refreshPagination?: (editor: Editor) => void;
  /** Receives { headerHTML, footerHTML, logo, logoText, logoTextRight }. */
  onChange?: (content: Record<string, any>) => void;
  /** Documents: the header text IS the document title, so a change made in the editor goes back to Basic Info. */
  onHeaderTitleChange?: (title: string) => void;
}

export const useHeaderFooter = ({ editor, initialContent, documentTitle, isDocument, readOnly, syncTitleToHeader = false, refreshPagination, onChange, onHeaderTitleChange }: UseHeaderFooterOptions) => {
  const initial = initialContent || {};
  const title = String(documentTitle || '').trim();

  const [headerText, setHeaderText] = useState(() => (initial.headerHTML !== undefined && initial.headerHTML !== '' ? initial.headerHTML : title));
  const [footerText, setFooterText] = useState(() => initial.footerHTML || '');
  const [logoText, setLogoText] = useState(() => initial.logoText || (initial.logo && initial.logo.text) || '');
  const [logoTextRight, setLogoTextRight] = useState(() => initial.logoTextRight || (initial.logo && initial.logo.textRight) || '');
  const [logo, setLogo] = useState(() => (initial.logo && initial.logo.preview ? initial.logo : null));
  const [edit, setEdit] = useState<HeaderFooterEdit | null>(null); // { field, rect, value }
  const fileRef = useRef<HTMLInputElement>(null);
  const touchedRef = useRef(false); // the user changed something: saved content no longer overwrites it
  const headerCustomRef = useRef(false); // the user typed their own header text instead of the title
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  const onHeaderTitleChangeRef = useRef(onHeaderTitleChange);
  useEffect(() => { onHeaderTitleChangeRef.current = onHeaderTitleChange; }, [onHeaderTitleChange]);

  const emit = useCallback((next: { logo?: { preview?: string | null; width?: number | null; height?: number | null } | null; logoText?: string; logoTextRight?: string; headerText?: string; footerText?: string }) => {
    if (!onChangeRef.current) return;
    const hasLogo = next.logo && next.logo.preview;
    const text = next.logoText || '';
    const textRight = next.logoTextRight || '';
    onChangeRef.current({
      headerHTML: next.headerText,
      footerHTML: next.footerText,
      logoText: text,
      logoTextRight: textRight,
      // same shape as the old editor's logo object; null when there is nothing to keep
      logo: hasLogo ? { ...next.logo, text, textRight } : (text || textRight ? { preview: null, width: null, height: null, text, textRight } : null)
    });
  }, []);

  // Saved values arrive after mount (fetched from the API): take them until the user edits.
  useEffect(() => {
    if (touchedRef.current) return;
    if (initial.headerHTML !== undefined && initial.headerHTML !== '') setHeaderText(initial.headerHTML);
    if (initial.footerHTML !== undefined) setFooterText(initial.footerHTML || '');
    const lt = initial.logoText || (initial.logo && initial.logo.text) || '';
    const lr = initial.logoTextRight || (initial.logo && initial.logo.textRight) || '';
    setLogoText(lt);
    setLogoTextRight(lr);
    setLogo(initial.logo && initial.logo.preview ? initial.logo : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.headerHTML, initial.footerHTML, initial.logoText, initial.logoTextRight, initial.logo && initial.logo.preview]);

  // The header follows the document title until the user writes their own (old editor behaviour).
  // A REAL change of the title (edited in the Overview tab) always wins and is also handed to the saved content, so the
  // title shown at the top of the pages and the name in Overview stay connected (client, video of 2026-11-18).
  const prevTitleRef = useRef(title);
  const latestRef = useRef({ footerText, logoText, logoTextRight, logo });
  latestRef.current = { footerText, logoText, logoTextRight, logo };
  useEffect(() => {
    const titleChanged = prevTitleRef.current !== title;
    prevTitleRef.current = title;
    if (!title) return;
    if (titleChanged && !readOnly) {
      headerCustomRef.current = false;
      setHeaderText(title);
      emit({ headerText: title, ...latestRef.current });
      return;
    }
    if (headerCustomRef.current && !syncTitleToHeader) return;
    setHeaderText(title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, syncTitleToHeader]);

  // Push to the page layout.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const header = buildHeaderHtml({ logo, logoText, logoTextRight, headerText, isDocument, readOnly });
    const footerLeft = buildFooterLeftHtml({ footerText });
    editor.commands.updateHeaderContent(header, '');
    editor.commands.updateFooterContent(footerLeft, '<b>{page}/{total}</b>');
    refreshPagination!(editor);
  }, [editor, logo, logoText, logoTextRight, headerText, footerText, isDocument, readOnly, refreshPagination]);

  const commit = useCallback((field: string, value: string) => {
    touchedRef.current = true;
    const next = { headerText, footerText, logoText, logoTextRight, logo };
    if (field === 'header') {
      const v = clampLines(value, MAX_LINES.header);
      next.headerText = v;
      setHeaderText(v);
      // Document: the header text is the document title. Hand the new title back to Basic Info (one line), and keep the
      // header following the title instead of treating it as a separate custom text.
      const newTitle = v.split(/\r?\n|<br\s*\/?>/i).map((line) => line.trim()).filter(Boolean).join(' ');
      if (isDocument && onHeaderTitleChangeRef.current && newTitle) {
        headerCustomRef.current = false;
        onHeaderTitleChangeRef.current(newTitle);
      } else {
        headerCustomRef.current = v.trim() !== '' && v.trim() !== title;
      }
    } else if (field === 'footer') {
      next.footerText = clampLines(value, MAX_LINES.footer);
      setFooterText(next.footerText);
    } else if (field === 'logoText') {
      next.logoText = clampLines(value, MAX_LINES.logoText);
      setLogoText(next.logoText);
    }
    emit(next);
  }, [headerText, footerText, logoText, logoTextRight, logo, title, isDocument, emit]);

  const onFile = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const preview = await readFileAsDataUrl(file);
      const img = await loadImage(preview);
      const scale = LOGO_MAX_HEIGHT / (img.height || LOGO_MAX_HEIGHT);
      const next = { preview, width: (img.width || 100) * scale, height: LOGO_MAX_HEIGHT };
      touchedRef.current = true;
      setLogo(next);
      emit({ headerText, footerText, logoText, logoTextRight, logo: next });
    } catch (err) {
      console.error('Logo upload failed', err);
    }
  }, [headerText, footerText, logoText, logoTextRight, emit]);

  const removeLogo = useCallback(() => {
    touchedRef.current = true;
    setLogo(null);
    emit({ headerText, footerText, logoText, logoTextRight, logo: null });
  }, [headerText, footerText, logoText, logoTextRight, emit]);

  // Double-click a header/footer text to edit it; the logo buttons act on click.
  useEffect(() => {
    if (!editor || readOnly) return undefined;
    const dom = editor.view.dom;
    const onDouble = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('.tt-hf-editable');
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const field = el.getAttribute('data-hf');
      const value = field === 'header' ? headerText : field === 'footer' ? footerText : logoText;
      const cs = window.getComputedStyle(el);
      // the editor sits exactly over the text it edits, with the same font and padding
      setEdit({
        field: field as string,
        rect: el.getBoundingClientRect(),
        value,
        look: { fontSize: cs.fontSize, lineHeight: cs.lineHeight, fontFamily: cs.fontFamily, padding: cs.padding, color: cs.color, textAlign: cs.textAlign as React.CSSProperties['textAlign'] }
      });
    };
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('[data-hf-action]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (btn.getAttribute('data-hf-action') === 'upload-logo' && fileRef.current) fileRef.current.click();
      if (btn.getAttribute('data-hf-action') === 'remove-logo') removeLogo();
    };
    dom.addEventListener('dblclick', onDouble);
    dom.addEventListener('click', onClick);
    return () => {
      dom.removeEventListener('dblclick', onDouble);
      dom.removeEventListener('click', onClick);
    };
  }, [editor, readOnly, headerText, footerText, logoText, removeLogo]);

  const overlay = (
    <>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} />
      {edit && (
        <HeaderFooterTextEditor
          edit={edit}
          onDone={(value: string) => {
            commit(edit.field, value);
            setEdit(null);
          }}
          onCancel={() => setEdit(null)}
        />
      )}
    </>
  );

  return { headerText, footerText, logo, logoText, logoTextRight, overlay };
};

// Text box over the header/footer text while it is being edited (the plugin's own markup is rebuilt on
// every change, so it cannot be edited in place).
/** The text box that is open over the header / footer text: which part, where it sits and how it looks. */
interface HeaderFooterEdit {
  field: string;
  value: string;
  rect: DOMRect;
  look: React.CSSProperties;
}

interface HeaderFooterTextEditorProps {
  /** Which part is edited (`field`) and its current text (`value`). */
  edit: HeaderFooterEdit;
  onDone: (value: string) => void;
  onCancel: () => void;
}

const HeaderFooterTextEditor = ({ edit, onDone, onCancel }: HeaderFooterTextEditorProps) => {
  const [value, setValue] = useState(edit.value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef(false);
  const max = (MAX_LINES as Record<string, number>)[edit.field] || 1;

  useEffect(() => {
    if (!ref.current) return;
    ref.current.focus();
    ref.current.setSelectionRange(ref.current.value.length, ref.current.value.length);
    ref.current.scrollTop = ref.current.scrollHeight; // the caret is at the end
  }, []);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(value);
  };

  return (
    <textarea
      ref={ref}
      className="tt-hf-textarea"
      value={value}
      style={{
        position: 'fixed',
        top: edit.rect.top,
        left: edit.rect.left,
        width: edit.rect.width,
        height: edit.rect.height,
        boxSizing: 'border-box',
        zIndex: 1500,
        ...edit.look
      }}
      onChange={(e) => setValue(clampLines(e.target.value, max))}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          doneRef.current = true;
          onCancel();
        } else if (e.key === 'Enter' && (max === 1 || (!e.shiftKey && value.split('\n').length >= max))) {
          e.preventDefault();
          finish();
        }
      }}
    />
  );
};
