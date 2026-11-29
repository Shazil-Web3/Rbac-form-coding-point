import React, { useState } from 'react';
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { useEditorState } from '@tiptap/react';
import { List } from 'lucide-react';
import type { Node as PMNode } from '@tiptap/pm/model';

/**
 * Hierarchical heading numbers down to Heading 6: Heading 1 is "1", "2", ...; Heading 2 is "1.1",
 * Heading 3 is "1.1.1" and so on. A skipped parent level (e.g. Heading 3 straight after Heading 1)
 * counts as 1.
 */
export const calculateTocNumbers = (levels: number[]) => {
  const counters = [0, 0, 0, 0, 0, 0];
  return levels.map((level: number) => {
    const idx = Math.min(Math.max(level || 1, 1), 6) - 1;
    for (let i = 0; i < idx; i += 1) {
      if (counters[i] === 0) counters[i] = 1;
    }
    counters[idx] += 1;
    for (let i = idx + 1; i < counters.length; i += 1) counters[i] = 0;
    return counters.slice(0, idx + 1).join('.');
  });
};

export const collectHeadings = (doc: PMNode) => {
  const found: Array<{ pos: number; size: number; level: number; text: string }> = [];
  doc.descendants((node: PMNode, pos: number) => {
    if (node.type.name === 'heading') {
      found.push({ pos, size: node.nodeSize, level: node.attrs.level || 1, text: node.textContent.trim() });
      return false;
    }
    return true;
  });
  const numbers = calculateTocNumbers(found.map((h) => h.level));
  return found.map((h, i) => ({ ...h, tocNumber: numbers[i] }));
};

// Shows the number in front of each heading (display only, like the old editor's data-toc-number).
export const TocNumbers = Extension.create({
  name: 'tocNumbers',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('tocNumbers'),
        props: {
          decorations: (state) => {
            const heads = collectHeadings(state.doc);
            if (!heads.length) return DecorationSet.empty;
            return DecorationSet.create(
              state.doc,
              heads.map((h) => Decoration.node(h.pos, h.pos + h.size, { 'data-toc-number': h.tocNumber }))
            );
          }
        }
      })
    ];
  }
});

/** Table of contents sidebar: collapsed icon strip (65px) or open list (200px), as in the old editor. */
const TipTapToc = ({ editor }: { editor: Editor }) => {
  const [width, setWidth] = useState(65);
  const toc = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && !e.isDestroyed ? collectHeadings(e.state.doc).map(({ pos, level, text, tocNumber }) => ({ pos, level, text, tocNumber })) : [])
  }) || [];
  const open = width === 200;

  const goTo = (pos: number) => {
    const el = editor.view.nodeDOM(pos) as HTMLElement | null;
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className={`tt-toc${open ? ' is-open' : ''}`} style={{ width }}>
      <div className="tt-toc-head">
        <button type="button" className="tt-toc-toggle" title={open ? 'Collapse sidebar' : 'Expand sidebar'} onClick={() => setWidth(open ? 65 : 200)}>
          {open ? '◀' : '▶'}
        </button>
        {open && <h5 className="tt-toc-title">Table of Contents</h5>}
      </div>
      {open ? (
        <div className="tt-toc-body">
          {toc.length === 0 ? (
            <p className="tt-toc-empty">📜 No headings found</p>
          ) : (
            <ul>
              {toc.map((item, i) => (
                <li key={`${item.pos}-${i}`} style={{ paddingLeft: `${(item.level - 1) * 15}px` }}>
                  <a
                    href={`#heading-${i}`}
                    onClick={(e) => {
                      e.preventDefault();
                      goTo(item.pos);
                    }}
                  >
                    <strong>{item.tocNumber}</strong> {item.text}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="tt-toc-icon"><List size={20} /></div>
      )}
    </div>
  );
};

export default TipTapToc;
