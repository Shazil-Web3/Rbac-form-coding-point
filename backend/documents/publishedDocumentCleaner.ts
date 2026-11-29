// When a document is published it must be clean: no comments, no suggestions, no comment / suggestion highlights and
// no tracked-edit underline left in it (templates were already cleaned like this; documents were not).
import type { DatabaseExecutor } from "../types/databasePool";
import { stripReviewMarkup, stripReviewMarkupFromPages } from "../utils/reviewMarkupCleaner";

interface DocumentContentRow {
  content: unknown;
  elements: unknown;
}

const parseJson = (value: unknown): any => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export async function cleanPublishedDocument(db: DatabaseExecutor | null | undefined, documentId: string): Promise<void> {
  if (!db || !documentId) return;
  try {
    const [rows] = await db.execute<DocumentContentRow[]>("SELECT content, elements FROM documents WHERE document_id = ?", [documentId]);
    if (!rows || rows.length === 0) return;

    // elements: the comments / suggestions lists and the editor HTML that is stored next to them
    const elements = parseJson(rows[0].elements);
    if (elements && typeof elements === "object") {
      elements.comments = [];
      elements.suggestedEdits = [];
      elements.content = stripReviewMarkup(elements.content);
      elements.pagesState = stripReviewMarkupFromPages(elements.pagesState);
      await db.execute("UPDATE documents SET elements = ? WHERE document_id = ?", [JSON.stringify(elements), documentId]);
    }

    // content column: {"content": "<html>"} (or plain HTML)
    const rawContent = rows[0].content;
    const parsedContent = parseJson(rawContent);
    if (parsedContent && typeof parsedContent === "object" && !Array.isArray(parsedContent) && typeof parsedContent.content === "string") {
      const cleaned = stripReviewMarkup(parsedContent.content);
      if (cleaned !== parsedContent.content) {
        await db.execute("UPDATE documents SET content = ? WHERE document_id = ?", [JSON.stringify({ ...parsedContent, content: cleaned }), documentId]);
      }
    } else if (typeof rawContent === "string" && parsedContent === null) {
      const cleaned = stripReviewMarkup(rawContent);
      if (cleaned !== rawContent) {
        await db.execute("UPDATE documents SET content = ? WHERE document_id = ?", [cleaned, documentId]);
      }
    }
  } catch (error) {
    // A cleaning problem must never stop the publish itself.
    console.error("Error cleaning review markup from the published document:", error);
  }
}
