/**
 * Related Documents routes (client's feature "Related Documents / synchronized publishing").
 *
 * Rules (from the client):
 *  - Published documents CANNOT be selected as related documents. Documents in draft, review or approval can.
 *  - Synchronized publishing gate: a document cannot be published until every related document (is_sync_required = 1)
 *    is published too (see relatedDocumentsHelpers.checkRelatedDocumentsPublishGate).
 *  - Group publish: an admin publishes all documents of a linked group together, in ONE transaction.
 *
 * Routes:
 *  1. GET  /api/documents-for-related            documents that can be picked (also two older alias URLs)
 *  2. GET  /api/documents/:id/related            the related documents of a document, with their status
 *  3. PUT  /api/documents/:id/related            replace the whole related list of a document
 *  4. GET  /api/documents/:id/publish-readiness  can the document (and its group) be published now?
 *  5. POST /api/documents/publish-group          admin only: publish a whole group at once
 */
import type { Request, Response } from "express";
import type { ServerDependencies } from "../types/serverDependencies";
import { assertUserDocumentAccess } from "./resourceAccessChecks";
import { retireParentDocumentsToArchived } from "./workflowStatusHelpers";
import { cleanPublishedDocument } from "./publishedDocumentCleaner";
import { BLOCKING_STATUSES, NOT_SELECTABLE_STATUSES, collectPublishingGroup } from "./relatedDocumentsHelpers";
import { userHasPermission } from "../access/accessControl";

export function registerRelatedDocumentsRoutes({
  app,
  pool,
  authenticateToken,
  logAuditEvent
}: Pick<ServerDependencies, "app" | "pool" | "authenticateToken" | "logAuditEvent">): void {
  // Scoped title filter: Temporary View (Auditor) and Consultant users may only see
  // titles/departments/statuses of documents they have access to (Auditor: only the
  // bound published document; Consultant: only the bound in-review document).
  // Returns null when the user holds no scoped role (no filtering).
  async function getScopedVisibleDocIds(userId: any, authUser?: Request["user"]): Promise<Set<string> | null> {
    let keys: string[];
    if (authUser?.activeRoleKeys && String(authUser.id) === String(userId)) {
      keys = authUser.activeRoleKeys;
    } else {
      const { rows: grants }: any = await pool.raw.query(
        `SELECT DISTINCT r.role_key FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
        [userId]
      );
      keys = grants.map((row: any) => row.role_key);
    }
    if (!keys.includes('temporary_view') && !keys.includes('consultant')) return null;
    const { rows: [binding] }: any = await pool.raw.query(
      'SELECT organization_id, temp_view_document_id, temp_view_expires_at, consultant_document_id FROM users WHERE id = $1',
      [userId]
    );
    if (!binding) return new Set();
    if (keys.includes('temporary_view')) {
      const expiresAt = binding.temp_view_expires_at ? new Date(binding.temp_view_expires_at).getTime() : NaN;
      if (!binding.temp_view_document_id || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return new Set();
      const [trows] = await pool.execute('SELECT status FROM documents WHERE document_id = ?', [binding.temp_view_document_id]);
      if (String(trows[0]?.status || '').toLowerCase() !== 'published') return new Set();
      return new Set([String(binding.temp_view_document_id)]);
    }
    if (!binding.consultant_document_id) return new Set();
    const [crows] = await pool.execute('SELECT status FROM documents WHERE document_id = ?', [binding.consultant_document_id]);
    if (!['pending_review', 'reviewed', 'pending_approval', 'pending_revision'].includes(String(crows[0]?.status || '').toLowerCase())) return new Set();
    return new Set([String(binding.consultant_document_id)]);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // GET /api/documents/:id/related
  // ---------------------------------------------------------------------------------------------------------------
  app.get('/api/documents/:id/related', authenticateToken, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const userId = req.user!.userId;

      const ok = await assertUserDocumentAccess(id, userId, pool, 'read');
      if (!ok) return res.status(403).json({ success: false, message: 'Access denied' });

      const [rows] = await pool.execute(
        `SELECT
           dr.id,
           CASE WHEN dr.document_id = ? THEN dr.related_document_id ELSE dr.document_id END AS related_document_id,
           dr.relationship_type,
           dr.is_sync_required,
           dr.created_at,
           d.document_id,
           d.title,
           d.status,
           d.version,
           d.document_number,
           d.department,
           CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name
         FROM document_related dr
         JOIN documents d ON (
           CASE WHEN dr.document_id = ? THEN dr.related_document_id ELSE dr.document_id END = d.document_id
         )
         LEFT JOIN users u ON d.created_by = u.id
         WHERE dr.document_id = ? OR dr.related_document_id = ?
         ORDER BY dr.created_at ASC`,
        [id, id, id, id]
      );

      // one entry per document, also when links exist in both directions
      const seen = new Set<string>();
      const uniqueDocs: Array<Record<string, any>> = [];
      for (const row of rows) {
        const docKey = String(row.document_id || row.related_document_id);
        if (!seen.has(docKey)) {
          seen.add(docKey);
          uniqueDocs.push({ ...row, related_document_id: docKey });
        }
      }

      // Never return unfiltered related titles/departments/statuses to scoped roles.
      const visibleIds = await getScopedVisibleDocIds(userId);
      const filteredDocs = visibleIds
        ? uniqueDocs.filter((row) => visibleIds.has(String(row.document_id || row.related_document_id)))
        : uniqueDocs;

      res.json({ success: true, relatedDocuments: filteredDocs });
    } catch (err) {
      console.error('[GET /api/documents/:id/related]', err);
      res.status(500).json({ success: false, message: 'Failed to fetch related documents' });
    }
  });

  // ---------------------------------------------------------------------------------------------------------------
  // PUT /api/documents/:id/related   body: { relatedDocumentIds: string[], relationshipType?: string }
  // Strict rules: no published documents, no link to itself, same organization, no circular dependency.
  // ---------------------------------------------------------------------------------------------------------------
  app.put('/api/documents/:id/related', authenticateToken, async (req: Request, res: Response) => {
    const { id } = req.params;
    const userId = req.user!.userId;
    const { relatedDocumentIds = [], relationshipType = 'pending_dependency' } = req.body;

    if (!Array.isArray(relatedDocumentIds)) {
      return res.status(400).json({ success: false, message: 'relatedDocumentIds must be an array' });
    }

    try {
      const ok = await assertUserDocumentAccess(id, userId, pool, 'write');
      if (!ok) return res.status(403).json({ success: false, message: 'Access denied' });

      const uniqueIds = Array.from(new Set(relatedDocumentIds.map((rid: unknown) => String(rid)).filter((rid: string) => rid !== String(id))));

      const [docInfo] = await pool.execute('SELECT organization_id FROM documents WHERE document_id = ?', [id]);
      if (!docInfo.length) return res.status(404).json({ success: false, message: 'Document not found' });
      const orgId = docInfo[0].organization_id;

      const invalidIds: string[] = [];
      const publishedDocuments: Array<{ id: string; status: string; title: string }> = [];

      for (const rid of uniqueIds) {
        const [target] = await pool.execute('SELECT document_id, title, status, organization_id FROM documents WHERE document_id = ?', [rid]);
        if (!target.length || String(target[0].organization_id) !== String(orgId)) {
          invalidIds.push(rid);
          continue;
        }
        if (NOT_SELECTABLE_STATUSES.includes(target[0].status)) {
          publishedDocuments.push({ id: rid, status: target[0].status, title: target[0].title });
        }
      }

      if (invalidIds.length > 0) {
        return res.status(400).json({
          success: false,
          message: `One or more related document IDs are invalid or belong to a different organization: ${invalidIds.join(', ')}`
        });
      }

      if (publishedDocuments.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Published documents cannot be selected in the related documents. Only documents in review, approval, or draft can be selected.',
          publishedDocuments
        });
      }

      // adding these links must not make a cycle: none of the new targets may already lead back to this document
      for (const rid of uniqueIds) {
        const existingGroup = await collectPublishingGroup(pool, rid);
        if (existingGroup.has(String(id))) {
          return res.status(409).json({
            success: false,
            message: `Adding related document ${rid} would create a circular publishing dependency. Circular dependencies are not allowed.`
          });
        }
      }

      // atomic replace
      const connection = await pool.getConnection();
      await connection.beginTransaction();
      try {
        await connection.execute('DELETE FROM document_related WHERE document_id = ?', [id]);

        for (const rid of uniqueIds) {
          await connection.execute(
            `INSERT INTO document_related (document_id, related_document_id, relationship_type, is_sync_required, created_by)
             VALUES (?, ?, ?, 1, ?)`,
            [id, rid, relationshipType || 'pending_dependency', userId]
          );
        }

        if (logAuditEvent) {
          const [docMeta] = await connection.execute('SELECT title, organization_id FROM documents WHERE document_id = ?', [id]);
          await logAuditEvent(connection, {
            orgId: docMeta[0]?.organization_id || orgId,
            userId,
            actionType: 'DOCUMENT_RELATED_UPDATED',
            resourceType: 'document',
            resourceId: id,
            documentId: id,
            details: { title: docMeta[0]?.title, relatedDocumentIds: uniqueIds, relationshipType, count: uniqueIds.length }
          }, true).catch(() => {});
        }

        await connection.commit();
        connection.release();

        res.json({ success: true, message: `Related documents updated (${uniqueIds.length} links)`, relatedDocumentIds: uniqueIds });
      } catch (txErr) {
        await connection.rollback();
        connection.release();
        throw txErr;
      }
    } catch (err) {
      console.error('[PUT /api/documents/:id/related]', err);
      res.status(500).json({ success: false, message: 'Failed to update related documents' });
    }
  });

  // ---------------------------------------------------------------------------------------------------------------
  // GET /api/documents-for-related   (?excludeId=<documentId> leaves the current document out)
  // Documents in draft, review or approval can be picked; published, revised, archived and disabled ones cannot.
  // ---------------------------------------------------------------------------------------------------------------
  // Scoped roles never get the org-wide candidate list: the Auditor sees only the
  // bound published document and the Consultant only the bound in-review document
  // (each only when per-document access also allows it).
  async function getScopedRelatedDocs(userId: any, orgId: any, authUser?: Request["user"]): Promise<any[] | null> {
    let keys: string[];
    if (authUser?.activeRoleKeys && String(authUser.id) === String(userId)) {
      keys = authUser.activeRoleKeys;
    } else {
      const { rows: grants }: any = await pool.raw.query(
        `SELECT DISTINCT r.role_key FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
        [userId]
      );
      keys = grants.map((row: any) => row.role_key);
    }
    if (!keys.includes('temporary_view') && !keys.includes('consultant')) return null;
    const { rows: [binding] }: any = await pool.raw.query(
      'SELECT organization_id, temp_view_document_id, temp_view_expires_at, consultant_document_id FROM users WHERE id = $1',
      [userId]
    );
    if (!binding) return [];
    let boundId: string | null = null;
    let allowedStatuses: string[];
    if (keys.includes('temporary_view')) {
      // Auditor: the related-documents picker only lists selectable (unpublished)
      // documents, so the published bound document never appears here: always [].
      // (Direct and list visibility of the bound published document is unchanged.)
      return [];
    } else {
      if (!binding.consultant_document_id) return [];
      boundId = String(binding.consultant_document_id);
      allowedStatuses = ['pending_review', 'reviewed', 'pending_approval', 'pending_revision'];
    }
    const [rows] = await pool.execute(
      `SELECT d.document_id, d.title, d.status, d.version, d.document_number, d.department,
              CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name
       FROM documents d
       LEFT JOIN users u ON d.created_by = u.id
       WHERE d.document_id = ? AND d.organization_id = ?`,
      [boundId, binding.organization_id || orgId]
    );
    const doc = rows[0];
    if (!doc || !allowedStatuses.includes(String(doc.status || '').toLowerCase())) return [];
    if (!(await assertUserDocumentAccess(boundId, userId, pool, 'read'))) return [];
    return [doc];
  }

  const handleDocumentsForRelated = async (req: Request, res: Response) => {
    try {
      const userId = req.user!.userId;
      const orgId = req.user?.organization_id || req.user?.orgId;
      const { excludeId } = req.query;

      const scoped = await getScopedRelatedDocs(userId, orgId, req.user);
      if (scoped) {
        return res.json(scoped.filter((doc: any) => !(excludeId && String(doc.document_id) === String(excludeId))));
      }

      const [rows] = await pool.execute(
        `SELECT
           d.document_id,
           d.title,
           d.status,
           d.version,
           d.document_number,
           d.department,
           CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name
         FROM documents d
         LEFT JOIN users u ON d.created_by = u.id
         WHERE d.status IN ('draft', 'pending_review', 'reviewed', 'pending_approval', 'approved', 'pending_revision')
           AND (
             d.organization_id = ?
             OR EXISTS (
               SELECT 1 FROM documentpermissions dp
               WHERE dp.document_id = d.document_id
                 AND dp.user_id = ?
                 AND dp.status = 'active'
             )
           )
         ORDER BY d.title ASC, d.updated_at DESC`,
        [orgId || 1, userId]
      );

      const filtered = rows.filter((doc: any) => !(excludeId && String(doc.document_id) === String(excludeId)));
      res.json(filtered);
    } catch (err) {
      console.error('[GET documents-for-related]', err);
      res.status(500).json({ error: 'Failed to fetch candidate documents for related selection' });
    }
  };

  app.get('/api/documents-for-related', authenticateToken, handleDocumentsForRelated);
  app.get('/api/unpublished-documents-for-related', authenticateToken, handleDocumentsForRelated);
  app.get('/api/published-documents-for-related', authenticateToken, handleDocumentsForRelated); // older alias

  // ---------------------------------------------------------------------------------------------------------------
  // GET /api/documents/:id/publish-readiness
  // Whether a document and its whole group are ready. Changes nothing.
  // ---------------------------------------------------------------------------------------------------------------
  app.get('/api/documents/:id/publish-readiness', authenticateToken, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const userId = req.user!.userId;

      const ok = await assertUserDocumentAccess(id, userId, pool, 'read');
      if (!ok) return res.status(403).json({ success: false, message: 'Access denied' });

      const [docRows] = await pool.execute('SELECT document_id, title, status FROM documents WHERE document_id = ?', [id]);
      if (!docRows.length) return res.status(404).json({ success: false, message: 'Document not found' });

      const group = await collectPublishingGroup(pool, id);

      const blockedBy: Array<Record<string, any>> = [];
      const groupDetails: Array<Record<string, any>> = [];

      for (const docId of group) {
        const [rows] = await pool.execute('SELECT document_id, title, status FROM documents WHERE document_id = ?', [docId]);
        if (!rows.length) continue;
        const doc = rows[0];
        groupDetails.push({ document_id: doc.document_id, title: doc.title, status: doc.status });
        if (BLOCKING_STATUSES.includes(doc.status)) {
          blockedBy.push({ document_id: doc.document_id, title: doc.title, status: doc.status });
        }
      }

      // Never return unfiltered group titles/statuses to scoped roles.
      const visibleIds = await getScopedVisibleDocIds(userId);
      const visibleDetails = visibleIds ? groupDetails.filter((d) => visibleIds.has(String(d.document_id))) : groupDetails;
      const visibleBlockedBy = visibleIds ? blockedBy.filter((b) => visibleIds.has(String(b.document_id))) : blockedBy;

      const canPublish = blockedBy.length === 0;

      // Scoped-safe counts: scoped roles only ever see their own visible slice,
      // so groupSize counts visible docs (not the full group) and canPublish is
      // always false for them (scoped roles never publish-group). Admin and
      // internal roles keep the full-group values unchanged.
      const scopedGroupSize = visibleDetails.length;
      const scopedCanPublish = false;

      res.json({
        success: true,
        canPublish: visibleIds ? scopedCanPublish : canPublish,
        groupSize: visibleIds ? scopedGroupSize : group.size,
        groupDetails: visibleDetails,
        blockedBy: visibleBlockedBy,
        message: visibleIds
          ? 'Publishing is blocked.'
          : canPublish
            ? group.size > 1
              ? `All ${group.size} documents in the publishing group are ready. You may publish together.`
              : 'Document is ready to publish.'
            : `Publishing is blocked. The following document(s) in the group are not yet publish-ready: ${blockedBy.map((b) => `"${b.title}" (${b.status})`).join(', ')}`
      });
    } catch (err) {
      console.error('[GET /api/documents/:id/publish-readiness]', err);
      res.status(500).json({ success: false, message: 'Failed to check publish readiness' });
    }
  });

  // ---------------------------------------------------------------------------------------------------------------
  // POST /api/documents/publish-group   body: { documentIds: string[] }   (admin only)
  // Publishes every document of a linked group in one transaction.
  // ---------------------------------------------------------------------------------------------------------------
  app.post('/api/documents/publish-group', authenticateToken, async (req: Request, res: Response) => {
    // Old check: only role 'admin' could publish. Now publishing needs the documents.approve permission (RBAC).
    // if (req.user?.role !== 'admin') {
    if (!userHasPermission(req.user, 'documents.approve')) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: your role does not have the documents.approve permission needed to publish documents.'
      });
    }

    const { documentIds } = req.body;
    if (!Array.isArray(documentIds) || documentIds.length === 0) {
      return res.status(400).json({ success: false, message: 'documentIds must be a non-empty array' });
    }

    const userId = req.user!.userId;
    const uniqueDocIds: string[] = Array.from(new Set(documentIds.map(String)));

    // Group publishing is Admin only: Temporary View users are read-only and
    // Consultants NEVER publish through this route (they approve only through
    // document_approve on the bound in-review document).
    const { rows: scopeGrants }: any = await pool.raw.query(
      `SELECT DISTINCT r.role_key FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
      [userId]
    );
    const scopeKeys: string[] = scopeGrants.map((row: any) => row.role_key);
    if (scopeKeys.includes('temporary_view') || scopeKeys.includes('consultant')) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      // 1. lock all the rows so nobody else publishes them at the same time
      const placeholders = uniqueDocIds.map(() => '?').join(',');
      const [lockedDocs] = await connection.execute(
        `SELECT document_id, title, status, organization_id FROM documents
         WHERE document_id IN (${placeholders}) FOR UPDATE`,
        uniqueDocIds
      );

      if (lockedDocs.length !== uniqueDocIds.length) {
        const foundIds = new Set(lockedDocs.map((d: any) => d.document_id));
        const missing = uniqueDocIds.filter((docId) => !foundIds.has(docId));
        throw new Error(`Document(s) not found: ${missing.join(', ')}`);
      }

      // 2. every one of them must be approved
      const notApproved = lockedDocs.filter((d: any) => d.status !== 'approved');
      if (notApproved.length > 0) {
        throw new Error(
          `Not all documents have completed their approval workflow. ` +
          `The following must reach the Approved state first: ` +
          notApproved.map((d: any) => `"${d.title}" (${d.status})`).join(', ')
        );
      }

      // 3. the list sent must be the complete group of EACH document
      for (const docId of uniqueDocIds) {
        const fullGroup = await collectPublishingGroup(connection, docId);
        const unpublishedGroupMembers: string[] = [];
        for (const gid of fullGroup) {
          const found = lockedDocs.find((d: any) => d.document_id === gid);
          if (!found) {
            const [statusCheck] = await connection.execute('SELECT status FROM documents WHERE document_id = ?', [gid]);
            if (!statusCheck.length || statusCheck[0].status !== 'published') {
              unpublishedGroupMembers.push(gid);
            }
          }
        }
        if (unpublishedGroupMembers.length > 0) {
          throw new Error(
            `Document "${lockedDocs.find((d: any) => d.document_id === docId)?.title}" is part of a publishing group. ` +
            `The following related documents are not included in this publish request and are not yet published: ` +
            unpublishedGroupMembers.join(', ')
          );
        }
      }

      // 4. publish each one inside the transaction (same clean-up as a normal publish)
      const publishedAt = new Date();
      for (const doc of lockedDocs) {
        await connection.execute(
          `UPDATE documents SET status = 'published', updated_at = CURRENT_TIMESTAMP WHERE document_id = ?`,
          [doc.document_id]
        );

        await retireParentDocumentsToArchived(connection, doc.document_id);
        await cleanPublishedDocument(connection, doc.document_id);

        if (logAuditEvent) {
          await logAuditEvent(connection, {
            orgId: doc.organization_id,
            userId,
            actionType: 'DOCUMENT_GROUP_PUBLISHED',
            resourceType: 'document',
            resourceId: doc.document_id,
            documentId: doc.document_id,
            details: {
              title: doc.title,
              groupSize: uniqueDocIds.length,
              groupDocumentIds: uniqueDocIds,
              publishedAt: publishedAt.toISOString()
            }
          }, true).catch(() => {});
        }
      }

      await connection.commit();
      connection.release();

      res.json({
        success: true,
        message: `Successfully published ${uniqueDocIds.length} document(s) as a group.`,
        publishedDocumentIds: uniqueDocIds
      });
    } catch (err) {
      await connection.rollback();
      connection.release();
      console.error('[POST /api/documents/publish-group]', err);
      const message = (err as Error).message || 'Failed to publish document group';
      res.status(message.includes('Access denied') ? 403 : 400).json({ success: false, message });
    }
  });
}
