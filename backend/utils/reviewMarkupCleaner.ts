// Removes the review markup from saved editor HTML when an item is published, so a published
// document / template is clean: no comment highlights, no suggestion highlights, no tracked-edit underline.
//
// The text inside those spans is kept; only the wrapper goes. (Spans can be nested, so this repeats until nothing changes.)

// Spans marked by a CSS class: comment / suggestion highlights and the admin / reviewer tracked-edit underline.
const CLASS_MARKED_SPAN =
  /<span\b[^>]*\bclass="[^"]*(?:highlighted-text|temp-comment-highlight|temp-suggestion-highlight|temp-text-highlight|comment-highlight|suggestion-highlight|admin-edit|reviewer-edit)[^"]*"[^>]*>(.*?)<\/span>/gis;
// Spans that carry a comment / suggestion id (this is how the TipTap editor stores them).
const ID_MARKED_SPAN = /<span\b[^>]*\bdata-(?:comment|suggestededit|suggestion|active-comment)-id="[^"]*"[^>]*>(.*?)<\/span>/gis;

/** The HTML without comment / suggestion / tracked-edit wrappers. Anything that is not a string is returned unchanged. */
export function stripReviewMarkup<T>(html: T): T {
  if (typeof html !== "string") return html;
  let current: string = html;
  for (let pass = 0; pass < 6; pass += 1) {
    const next = current.replace(CLASS_MARKED_SPAN, "$1").replace(ID_MARKED_SPAN, "$1");
    if (next === current) break;
    current = next;
  }
  return current as unknown as T;
}

/** Same cleaning for every page of a stored `pagesState` array (pages keep their own copy of the HTML). */
export function stripReviewMarkupFromPages<T>(pages: T): T {
  if (!Array.isArray(pages)) return pages;
  return pages.map((page) =>
    page && typeof page === "object" && typeof (page as { content?: unknown }).content === "string"
      ? { ...page, content: stripReviewMarkup((page as { content: string }).content) }
      : page
  ) as unknown as T;
}
