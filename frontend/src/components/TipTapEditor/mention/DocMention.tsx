import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import DocumentMentionMenu from './DocumentMentionMenu';
import type { Editor } from '@tiptap/core';
import type { MentionDocument } from '../editorTypes';

const obsoleteKey = new PluginKey('docMentionObsolete');

/**
 * A link to a published document typed with "@". Markup matches the old editor
 * (`<a class="doc-mention-link" data-type="doc-hyperlink" data-doc-id="…">`), so the old editor and the
 * preview pages read it too.
 */
export const DocMention = Node.create({
  name: 'docMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  priority: 1000, // before the Link mark, which would otherwise take every <a href>

  addStorage() {
    return { obsoleteIds: [] };
  },

  addAttributes() {
    return {
      docId: { default: null, parseHTML: (el) => el.getAttribute('data-doc-id') || (String(el.getAttribute('href') || '').match(/\/document\/([^/?#]+)/) || [])[1] || null, rendered: false },
      title: { default: '', parseHTML: (el) => el.getAttribute('data-doc-title') || (el.querySelector('.doc-mention-link-text') || {}).textContent || '', rendered: false },
      version: {
        default: '1.0',
        parseHTML: (el) => String((el.querySelector('.doc-mention-link-version') || {}).textContent || '1.0').replace(/^v/i, ''),
        rendered: false
      }
    };
  },

  parseHTML() {
    return [{ tag: 'a[data-type="doc-hyperlink"]' }, { tag: 'a.doc-mention-link' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const { docId, title, version } = node.attrs;
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        href: `/document/${docId}?view=reference`,
        'data-doc-id': String(docId),
        'data-doc-title': title || '',
        'data-type': 'doc-hyperlink',
        class: 'doc-mention-link',
        contenteditable: 'false',
        title: `Ctrl + Click to view published document: ${title || ''}`
      }),
      ['span', { class: 'doc-mention-link-icon' }, '📄'],
      ' ',
      ['span', { class: 'doc-mention-link-text' }, title || 'Document'],
      ' ',
      ['span', { class: 'doc-mention-link-version' }, `v${version || '1.0'}`]
    ];
  },

  // Links to documents that have become obsolete get the old editor's warning look (display only).
  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: obsoleteKey,
        props: {
          decorations: (state) => {
            const ids = new Set((storage.obsoleteIds || []).map(String));
            if (!ids.size) return DecorationSet.empty;
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name === 'docMention' && ids.has(String(node.attrs.docId))) {
                decos.push(Decoration.node(pos, pos + node.nodeSize, {
                  class: 'doc-mention-obsolete',
                  title: 'Warning: This referenced document has become obsolete. You need to revise your document.'
                }));
              }
              return false;
            });
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          }
        }
      })
    ];
  }
});

/**
 * "@" opens the published-documents list under the caret; choosing one replaces "@query" with the link.
 * Ctrl/Cmd+click on a link (or any click in read-only) opens the document in a new tab.
 */
export const useDocMention = ({ editor, readOnly, obsoleteDocIds }: { editor: Editor | null; readOnly?: boolean; obsoleteDocIds?: Array<string | number> }) => {
  const [state, setState] = useState<{ open: boolean; position: { top: number; left: number } | null; range: { from: number; to: number } | null; query: string }>({ open: false, position: null, range: null, query: '' });
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    if (editor && editor.storage.docMention) {
      editor.storage.docMention.obsoleteIds = obsoleteDocIds || [];
      editor.view.dispatch(editor.state.tr.setMeta('docMentionObsolete', true));
    }
  }, [editor, obsoleteDocIds]);

  // already closed: keep the same state object, so every transaction of the editor does not re-render the page (holding Enter
  // makes dozens per second, and a new object each time ended in "Maximum update depth exceeded")
  const close = useCallback(() => setState((prev) => (prev.open ? { open: false, position: null, range: null, query: '' } : prev)), []);

  // detect "@query" before the caret
  useEffect(() => {
    if (!editor || readOnly) return undefined;
    const check = () => {
      const { selection } = editor.state;
      if (!selection.empty) return close();
      const { $from } = selection;
      if (!$from.parent.isTextblock) return close();
      if ($from.parent.type.name === 'heading' && $from.parent.attrs.locked) return close();
      const text = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
      const at = text.lastIndexOf('@');
      if (at === -1) return close();
      const before = at > 0 ? text[at - 1] : ' ';
      const query = text.slice(at + 1);
      if (!(/\s/.test(before) || at === 0) || /\s/.test(query) || query.length > 40) return close();
      const from = $from.start() + at;
      const to = $from.pos;
      const coords = editor.view.coordsAtPos(to);
      setState({
        open: true,
        position: { top: coords.bottom + window.scrollY + 6, left: coords.left + window.scrollX },
        range: { from, to },
        query
      });
      return undefined;
    };
    editor.on('update', check);
    editor.on('selectionUpdate', check);
    return () => {
      editor.off('update', check);
      editor.off('selectionUpdate', check);
    };
  }, [editor, readOnly, close]);

  // Ctrl/Cmd+click opens the document; a plain click never navigates away from the editor.
  useEffect(() => {
    if (!editor) return undefined;
    const dom = editor.view.dom;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const link = target.closest && target.closest('a.doc-mention-link, a[data-type="doc-hyperlink"]');
      if (!link) return;
      const docId = link.getAttribute('data-doc-id');
      e.preventDefault();
      if (docId && (e.ctrlKey || e.metaKey || readOnly)) window.open(`/document/${docId}?view=reference`, '_blank');
    };
    dom.addEventListener('click', onClick, true);
    return () => dom.removeEventListener('click', onClick, true);
  }, [editor, readOnly]);

  const onSelect = useCallback((doc: MentionDocument) => {
    const range = stateRef.current.range;
    if (!doc || !range || !editor) return;
    editor
      .chain()
      .focus()
      .deleteRange(range)
      .insertContent([
        { type: 'docMention', attrs: { docId: String(doc.document_id), title: doc.title || '', version: String(doc.version || '1.0') } },
        { type: 'text', text: ' ' }
      ])
      .run();
    close();
  }, [editor, close]);

  const menu = state.open && state.position && !readOnly
    ? createPortal(
        <DocumentMentionMenu position={state.position} initialQuery={state.query} onSelect={onSelect} onClose={close} />,
        document.body
      )
    : null;

  return menu;
};
