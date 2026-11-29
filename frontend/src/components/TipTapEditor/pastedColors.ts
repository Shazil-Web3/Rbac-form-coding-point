// "Paste with formatting" must keep colours. The editor only reads a text colour written on a <span> and a background
// written on a <mark>, so colours that come from other places (Word / Docs style blocks, <font color>, colours on a
// paragraph or bold tag, background-color on a span) were dropped. This rewrites the pasted HTML into those two forms.

const INLINE_TAGS = new Set(['SPAN', 'FONT', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'A', 'SUB', 'SUP', 'CODE']);

const isNoColor = (value: string) => {
  const v = value.replace(/\s+/g, '').toLowerCase();
  return !v || ['transparent', 'inherit', 'initial', 'unset', 'windowtext', 'auto', 'none'].includes(v) || /^rgba\(.*,0\)$/.test(v);
};
const isPlainBackground = (value: string) => ['white', '#fff', '#ffffff', 'rgb(255,255,255)'].includes(value.replace(/\s+/g, '').toLowerCase());
const isCommentHighlight = (el: Element) => el.hasAttribute('data-comment-id') || el.hasAttribute('data-suggestededit-id') || el.classList.contains('highlighted-text');

/** Copies the colours of <style> rules (class based, as Word does) onto the elements themselves. */
function inlineStyleSheetColors(doc: Document) {
  doc.querySelectorAll('style').forEach((styleEl) => {
    const css = (styleEl.textContent || '').replace(/<!--|-->|\/\*[\s\S]*?\*\//g, '');
    const rule = /([^{}@]+)\{([^{}]*)\}/g;
    let match = rule.exec(css);
    while (match) {
      const probe = doc.createElement('div');
      probe.setAttribute('style', match[2]);
      const { color, backgroundColor } = probe.style;
      if (color || backgroundColor) {
        match[1].split(',').forEach((selector) => {
          try {
            doc.body.querySelectorAll<HTMLElement>(selector.trim()).forEach((el) => {
              if (color && !el.style.color) el.style.color = color;
              if (backgroundColor && !el.style.backgroundColor) el.style.backgroundColor = backgroundColor;
            });
          } catch (e) {
            // a selector the browser cannot parse (Office specific): skip it
          }
        });
      }
      match = rule.exec(css);
    }
  });
}

export function keepPastedColors(html: string): string {
  if (!html || !/color|background/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  inlineStyleSheetColors(doc);

  const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

  // Work out every text's colours first, then wrap: wrapping while looking would change what is being read.
  const wraps = textNodes.map((node) => {
    let color = '';
    let background = '';
    let marked = false;
    for (let el = node.parentElement; el && el !== doc.body; el = el.parentElement) {
      if (isCommentHighlight(el)) continue;
      if (el.tagName === 'MARK') marked = true;
      const ownColor = el.style.color || (el.tagName === 'FONT' ? el.getAttribute('color') || '' : '');
      if (!color && !isNoColor(ownColor)) color = ownColor;
      // Only a background on the words themselves is a highlight; a block background is page / theme colour.
      const ownBackground = el.style.backgroundColor;
      if (!background && INLINE_TAGS.has(el.tagName) && !isNoColor(ownBackground) && !isPlainBackground(ownBackground)) background = ownBackground;
    }
    return { node, color, background: marked ? '' : background };
  });

  wraps.forEach(({ node, color, background }) => {
    if (!node.textContent?.trim() || (!color && !background)) return;
    let current: Node = node;
    const wrap = (el: HTMLElement) => {
      current.parentNode!.insertBefore(el, current);
      el.appendChild(current);
      current = el;
    };
    if (color) {
      const span = doc.createElement('span');
      span.style.color = color;
      wrap(span);
    }
    if (background) {
      const mark = doc.createElement('mark');
      mark.setAttribute('data-color', background);
      mark.style.backgroundColor = background;
      mark.style.color = 'inherit';
      wrap(mark);
    }
  });

  return doc.body.innerHTML;
}
