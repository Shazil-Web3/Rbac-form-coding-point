/**
 * EDITOR BODY CONTENT GUARDS
 *
 * Do not casually change this file or the GET/PUT content flow that calls it when adding editor
 * features. A small change can wipe stored HTML and leave a blank canvas while the comments still
 * appear in the sidebar.
 *
 * Why: an empty editor canvas is real HTML (for example `<p data-block-id><br></p>`), not "no content".
 * Comments live in a separate JSON array, not in the canvas HTML, so they survive when the body is lost.
 *
 * Rules (keep them even when the editor is restyled or extended):
 *  1. HTML without any visible text counts as "skeleton". Never treat a skeleton as a loaded body.
 *  2. Never save skeleton HTML over known-good HTML (template content update, document content update).
 *  3. When loading, prefer whichever of `comments.content` / the `content` column has visible text
 *     (`preferNonSkeletonEditorContent`).
 *
 * Used by: templates/templateRoutes.ts and documents/documentRoutes.ts.
 */

/** Stored editor content: an HTML string, or an array of blocks (older documents). */
export type StoredEditorContent = string | Array<{ content?: unknown }> | null | undefined;

/**
 * Content can be stored wrapped several times, e.g. `{"content":"<p>..</p>"}` or a JSON-encoded string.
 * Unwrap until the real HTML string / block array is reached ('' if nothing usable is inside).
 */
export function unwrapStoredEditorContent(value: unknown, maxDepth = 6): string | Array<{ content?: unknown }> {
  let current: unknown = value;
  for (let depth = 0; depth < maxDepth; depth += 1) {
    if (current == null) return "";
    if (Array.isArray(current)) return current;
    if (typeof current === "object") {
      if (Object.prototype.hasOwnProperty.call(current, "content")) {
        current = (current as { content: unknown }).content;
        continue;
      }
      return "";
    }
    if (typeof current === "string") {
      const originalText: string = current;
      const trimmed = originalText.trim();
      if (!trimmed) return "";
      if (trimmed.startsWith("<")) return originalText;
      const looksLikeJson =
        (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
        (trimmed.startsWith('"') && trimmed.endsWith('"'));
      if (looksLikeJson) {
        try {
          current = JSON.parse(trimmed);
          continue;
        } catch {
          return originalText;
        }
      }
      return originalText;
    }
    return "";
  }
  if (typeof current === "string" || Array.isArray(current)) return current;
  return "";
}

/** Remove tags and invisible spaces so only the text a reader would see is left. */
function toVisibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/[\s ​]+/g, " ")
    .trim();
}

/** The visible text of stored editor content ('' when there is none). */
export function editorContentPlainText(value: unknown): string {
  const unwrapped = unwrapStoredEditorContent(value);
  if (Array.isArray(unwrapped)) {
    return toVisibleText(unwrapped.map((block) => (typeof block?.content === "string" ? block.content : "")).join(" "));
  }
  return typeof unwrapped === "string" ? toVisibleText(unwrapped) : "";
}

/** True when the content has no visible text (empty, or only an empty paragraph skeleton). */
export function isSkeletonEditorContent(value: unknown): boolean {
  return editorContentPlainText(value).length === 0;
}

/**
 * Pick the content worth keeping: `candidate` if it has visible text, otherwise `fallback` if that has,
 * otherwise whatever `candidate` was (so callers can still tell "empty" from "missing").
 */
export function preferNonSkeletonEditorContent(candidate: unknown, fallback: unknown): string | Array<{ content?: unknown }> {
  if (!isSkeletonEditorContent(candidate)) return unwrapStoredEditorContent(candidate);
  if (!isSkeletonEditorContent(fallback)) return unwrapStoredEditorContent(fallback);
  const unwrapped = unwrapStoredEditorContent(candidate);
  return unwrapped == null ? "" : unwrapped;
}
