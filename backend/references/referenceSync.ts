// Keeps the `item_references` table in step with the documents and templates that mention other documents.
// A reference is a link to another document ("/document/<id>" or data-doc-id="<id>") inside the content,
// or an entry in the item's manual references list.
import type { DatabaseExecutor } from "../types/databasePool";
import type { DocumentRow, TemplateRow } from "../types/databaseRows";

/** What kind of item holds the reference. */
export type ReferenceSourceType = "document" | "template";

/**
 * Extract referenced document IDs from content string/blocks and elements/comments
 * @param content - document content (HTML string or JSON blocks)
 * @param elementsOrComments - the `elements` / `comments` JSON that can hold manual references
 * @returns Array of unique referenced document IDs
 */
export function extractDocReferences(content: unknown, elementsOrComments: unknown): string[] {
  const referencedIds = new Set<string>();

  let contentStr = '';
  if (typeof content === 'string') {
    contentStr = content;
  } else if (content && typeof content === 'object') {
    try {
      contentStr = JSON.stringify(content);
    } catch (_) {
      contentStr = '';
    }
  }

  if (contentStr) {
    // 1. Match /document/<id> anywhere in hrefs, URLs, or paths (handles escaped or unescaped quotes, full URLs or relative paths)
    const docPathRegex = /\/document\/([a-f0-9-]{36}|[a-zA-Z0-9_-]+)/gi;
    let match: RegExpExecArray | null;
    while ((match = docPathRegex.exec(contentStr)) !== null) {
      const id = match[1]?.trim();
      if (id && id !== 'new' && id !== 'reference' && id !== 'published') {
        referencedIds.add(id);
      }
    }

    // 2. Match data-doc-id="<id>" (with or without escaped quotes)
    const dataDocIdRegex = /data-doc-id=[\\]*["']?([a-f0-9-]{36}|[a-zA-Z0-9_-]+)[\\]*["']?/gi;
    while ((match = dataDocIdRegex.exec(contentStr)) !== null) {
      const id = match[1]?.trim();
      if (id && id !== 'new') {
        referencedIds.add(id);
      }
    }
  }

  // 3. Parse elements or comments for references array
  let extraObj: any = elementsOrComments;
  if (typeof extraObj === 'string') {
    try {
      extraObj = JSON.parse(extraObj);
    } catch (_) {
      extraObj = null;
    }
  }

  if (extraObj && typeof extraObj === 'object') {
    const refsList = [
      ...(Array.isArray(extraObj.references) ? extraObj.references : []),
      ...(Array.isArray(extraObj.manualReferences) ? extraObj.manualReferences : [])
    ];

    for (const ref of refsList as any[]) {
      if (!ref) continue;
      const docId = ref.documentId || ref.document_id || ref.docId || ref.targetId;
      if (docId && String(docId).trim() && String(docId).trim() !== 'new') {
        referencedIds.add(String(docId).trim());
      }
    }
  }

  return Array.from(referencedIds);
}

/**
 * Sync references for a single document or template into item_references table
 */
export async function syncItemReferences(
  pool: DatabaseExecutor,
  sourceType: ReferenceSourceType,
  sourceId: string | number,
  content: unknown,
  elementsOrComments: unknown,
  userId?: number | null
): Promise<void> {
  if (!pool || !sourceType || !sourceId) return;

  try {
    const referencedIds = extractDocReferences(content, elementsOrComments);

    // Remove old references for this source item
    await pool.execute(
      'DELETE FROM item_references WHERE source_type = ? AND source_id = ?',
      [sourceType, String(sourceId)]
    );

    if (referencedIds.length === 0) return;

    // Filter to valid existing documents in database
    for (const targetId of referencedIds) {
      // Don't allow an item to reference itself
      if (String(targetId) === String(sourceId)) continue;

      const [targetDoc] = await pool.execute<Pick<DocumentRow, 'document_id'>[]>(
        'SELECT document_id FROM documents WHERE document_id = ? LIMIT 1',
        [targetId]
      );

      if (targetDoc && targetDoc.length > 0) {
        await pool.execute(`
          INSERT INTO item_references (source_type, source_id, target_type, target_id, created_by)
          VALUES (?, ?, 'document', ?, ?)
          ON DUPLICATE KEY UPDATE updated_at = CURRENT_TIMESTAMP
        `, [sourceType, String(sourceId), targetId, userId || 1]);
      }
    }
  } catch (err) {
    console.error(`[References] Error syncing references for ${sourceType} ${sourceId}:`, (err as Error).message);
  }
}

/**
 * Scan all existing documents and templates to populate historical references
 */
export async function syncAllHistoricalReferences(pool: DatabaseExecutor): Promise<void> {
  if (!pool) return;
  try {
    // 1. Scan documents containing /document/ or data-doc-id
    const [docs] = await pool.execute<Pick<DocumentRow, 'document_id' | 'content' | 'elements' | 'created_by'>[]>(
      "SELECT document_id, content, elements, created_by FROM documents WHERE content LIKE '%/document/%' OR content LIKE '%data-doc-id%'"
    );
    for (const doc of docs) {
      await syncItemReferences(pool, 'document', doc.document_id, doc.content, doc.elements, doc.created_by);
    }

    // 2. Scan templates containing /document/ or data-doc-id
    const [temps] = await pool.execute<Pick<TemplateRow, 'id' | 'content' | 'comments' | 'created_by'>[]>(
      "SELECT id, content, comments, created_by FROM templates WHERE content LIKE '%/document/%' OR content LIKE '%data-doc-id%'"
    );
    for (const temp of temps) {
      await syncItemReferences(pool, 'template', temp.id, temp.content, temp.comments, temp.created_by);
    }
  } catch (err) {
    console.warn('Notice scanning historical references:', (err as Error).message);
  }
}
