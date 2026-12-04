// Document CRUD and everyday document routes:
//   list (all / mine), create, open, update (whole / content only), revise (new version), remove + restore,
//   name-conflict check, pin, progress, notes, impact comments, activity logs, dashboard summary,
//   CSV export and the "trending" list with favorites.
import { CLIENT_AUDIT_ACTIONS, checkLifecycleSequence, clientActionOf, lifecycleStepOf } from "../config/auditClientActions";
import { logDocumentStatusChange } from "./documentStatusAudit";
import { isArchivedStatus, isContentLocked, isNotesOnly, lockViolation, lockedMessage } from "./contentLock";
import { isStatusTransitionAllowed, transitionDeniedMessage, canReviseInStatus, canDeleteInStatus } from "./workflowTransitionGuard";
import { findMissingMandatoryDepartments } from "./mandatoryApprovers";
import type { NextFunction, Request, Response } from "express";
import type { ServerDependencies } from "../types/serverDependencies";
import { normalizeDocumentRowForClient } from "./documentClientFormatting";
import { syncDocumentApproversWithTemplate } from "./documentApproverSync";
import { assertUserDocumentAccess } from "./resourceAccessChecks";
import { resetWorkflowState, retireParentDocumentsToArchived } from "./workflowStatusHelpers";
import { allocateNextDocumentNumber, allocateNextProjectNumber, allocateNextCostCenterNumber, assignDocumentNumberIfMissing } from "../auth/numberAllocation";
import { syncItemReferences } from "../references/referenceSync";
import { editorContentPlainText, preferNonSkeletonEditorContent } from "../utils/editorContentGuards";
import { canChangeContentInReview, commentActivitySignature, isAssignedReviewer } from "./reviewStageGuards";
import { NOT_SELECTABLE_STATUSES, checkRelatedDocumentsPublishGate, publishGateMessage } from "./relatedDocumentsHelpers";
import { cleanPublishedDocument } from "./publishedDocumentCleaner";
import { userHasPermission } from "../access/accessControl";
import { checkStatusTransitionPermission, enforceDeleteOrWithdrawOrder, requiredResourceActionForTransition } from "../access/statusTransitionPermissions";
import { validateDocumentWorkflowAssignees } from "./workflowAssigneeGuard";


export function registerCoreDocumentRoutes({
  app,
  pool,
  authenticateToken,
  dbOps,
  io,
  safeJsonStringify,
  uploadsDir,
  uuidv4,
  fs,
  path,
  uploadLimiter,
  exportLimiter,
  logAuditEvent
}: Pick<ServerDependencies, "app" | "pool" | "authenticateToken" | "dbOps" | "io" | "safeJsonStringify" | "uploadsDir" | "uuidv4" | "fs" | "path" | "uploadLimiter" | "exportLimiter" | "logAuditEvent">): void {
// Temporary View (Auditor) and Consultant users never get org-wide lists: they may see at most the single
// document bound to them (Auditor: users.temp_view_document_id inside its window; Consultant:
// users.consultant_document_id while the document is still in-review). The binding applies whenever the
// user holds the role, even alongside a second role (role-union bypass).
type RestrictedDocScope =
  | { kind: 'temporary_view'; documentId: string | null }
  | { kind: 'consultant'; documentId: string | null };
async function getRestrictedDocScope(userId: any, authUser?: Request["user"]): Promise<RestrictedDocScope | null> {
  if (!userId) return null;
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
    'SELECT temp_view_document_id, temp_view_expires_at, consultant_document_id FROM users WHERE id = $1',
    [userId]
  );
  // A scoped role with no usable binding sees nothing (never the org-wide list).
  if (!binding) {
    return { kind: keys.includes('temporary_view') ? 'temporary_view' : 'consultant', documentId: null };
  }
  if (keys.includes('temporary_view')) {
    const expiresAt = binding.temp_view_expires_at ? new Date(binding.temp_view_expires_at).getTime() : NaN;
    if (!binding.temp_view_document_id || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      return { kind: 'temporary_view', documentId: null };
    }
    return { kind: 'temporary_view', documentId: String(binding.temp_view_document_id) };
  }
  if (!binding.consultant_document_id) return { kind: 'consultant', documentId: null };
  return { kind: 'consultant', documentId: String(binding.consultant_document_id) };
}
// Every document bound to a scoped user: the primary binding plus admin-bound extra
// documents. Each candidate passes through assertUserDocumentAccess, which enforces
// the full rule set per document (Auditor: bound + published-only + inside window;
// Consultant: bound + in-review + Author workflow invite). Returns [] when unbound,
// expired, or when every bound document left its visible state.
async function getScopedBoundDocuments(scope: RestrictedDocScope, orgId: any, userId: any): Promise<any[]> {
  if (!scope.documentId) return [];
  const [permRows] = await pool.execute(
    `SELECT document_id FROM documentpermissions WHERE user_id = ? AND status = 'active'`,
    [userId]
  );
  const candidateIds = [...new Set([scope.documentId, ...permRows.map((row: any) => String(row.document_id))])];
  const docs: any[] = [];
  for (const documentId of candidateIds) {
    if (!(await assertUserDocumentAccess(documentId, userId, pool, 'read'))) continue;
    const [rows] = await pool.execute(
      `SELECT d.document_id, d.organization_id, d.title, d.status, d.version,
              d.current_revision, d.revision_parent_id, d.created_at, d.updated_at, d.document_number,
              d.project_number, d.cost_center_number, d.department, d.created_by,
              CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name
       FROM documents d
       LEFT JOIN users u ON d.created_by = u.id
       WHERE d.document_id = ? AND d.organization_id = ?`,
      [documentId, orgId]
    );
    if (rows[0]) docs.push(rows[0]);
  }
  return docs;
}
// Approved documents of the caller's organization. Account Management lists them when a member is given
// Temporary View access (that role may open exactly one approved document).
app.get('/api/documents/approved', authenticateToken, async (req: Request, res: Response) => {
  try {
    const orgId = req.user!.organization_id || req.user!.orgId;
    if (!orgId) {
      return res.status(400).json({ error: 'Organization context is required' });
    }
    const userId = req.user!.userId || req.user!.id;
    const scope = await getRestrictedDocScope(userId, req.user);
    if (scope?.kind === 'consultant') {
      // Consultants never see approved / published documents.
      return res.status(403).json({ error: 'Access denied' });
    }
    const canReadApproved =
      userHasPermission(req.user, 'documents.view') ||
      (scope?.kind === 'temporary_view' && userHasPermission(req.user, 'documents.file_access'));
    if (!canReadApproved) {
      return res.status(403).json({ error: 'Access denied: Missing document view permission' });
    }
    if (scope?.kind === 'temporary_view') {
      const docs = await getScopedBoundDocuments(scope, orgId, userId);
      return res.json(docs.map((doc) => ({
        document_id: doc.document_id,
        title: doc.title,
        document_number: doc.document_number,
        status: doc.status,
        updated_at: doc.updated_at
      })));
    }
    const [rows] = await pool.execute(
      `SELECT document_id, title, document_number, status, updated_at
       FROM documents
       WHERE organization_id = ? AND status = 'approved'
       ORDER BY title`,
      [orgId]
    );
    res.json(rows);
  } catch (error) {
    console.error('Failed to list approved documents:', error);
    res.status(500).json({ error: 'Failed to load approved documents' });
  }
});

// Check title/name conflict across documents and templates in real-time
app.get('/api/check-name-conflict', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { name, excludeId, type } = req.query;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.json({ available: true });
    }
    const cleanName = name.trim();
    const orgId = req.user!.organization_id || req.user!.orgId || 1;

    let excludeDocIds = [];
    let excludeTemplateIds = [];

    if (excludeId) {
      if (type === 'template') {
        excludeTemplateIds.push(String(excludeId));
        // Find revision family if any
        try {
          const [tplRows] = await pool.execute('SELECT id, revision_parent_id FROM templates WHERE id = ?', [excludeId]);
          if (tplRows.length > 0) {
            const rootId = tplRows[0].revision_parent_id || tplRows[0].id;
            excludeTemplateIds.push(String(rootId));
            const [famRows] = await pool.execute('SELECT id FROM templates WHERE revision_parent_id = ? OR id = ?', [rootId, rootId]);
            famRows.forEach((r: any) => excludeTemplateIds.push(String(r.id)));
          }
        } catch (_) {}
      } else {
        excludeDocIds.push(String(excludeId));
        // Find revision family if any
        try {
          const [docRows] = await pool.execute('SELECT document_id, revision_parent_id FROM documents WHERE document_id = ?', [excludeId]);
          if (docRows.length > 0) {
            const rootId = docRows[0].revision_parent_id || docRows[0].document_id;
            excludeDocIds.push(String(rootId));
            const [famRows] = await pool.execute('SELECT document_id FROM documents WHERE revision_parent_id = ? OR document_id = ?', [rootId, rootId]);
            famRows.forEach((r: any) => excludeDocIds.push(String(r.document_id)));
          }
        } catch (_) {}
      }
    }

    excludeTemplateIds = Array.from(new Set(excludeTemplateIds));
    excludeDocIds = Array.from(new Set(excludeDocIds));

    let templateQuery = `SELECT 'template' as type, id, name as title FROM templates WHERE LOWER(TRIM(name)) = LOWER(?) AND organization_id = ?`;
    let templateParams = [cleanName, orgId];
    if (excludeTemplateIds.length > 0) {
      templateQuery += ` AND id NOT IN (${excludeTemplateIds.map(() => '?').join(',')})`;
      templateParams.push(...excludeTemplateIds);
    }

    let docQuery = `SELECT 'document' as type, document_id as id, title FROM documents WHERE LOWER(TRIM(title)) = LOWER(?) AND organization_id = ?`;
    let docParams = [cleanName, orgId];
    if (excludeDocIds.length > 0) {
      docQuery += ` AND document_id NOT IN (${excludeDocIds.map(() => '?').join(',')})`;
      docParams.push(...excludeDocIds);
    }

    const [conflicts] = await pool.execute(
      `${templateQuery} UNION ALL ${docQuery} LIMIT 1`,
      [...templateParams, ...docParams]
    );

    if (conflicts.length > 0) {
      return res.json({
        available: false,
        conflictType: conflicts[0].type,
        message: `A ${conflicts[0].type} with this name already exists in your organization.`
      });
    }

    return res.json({ available: true });
  } catch (error) {
    console.error('Error checking name conflict:', error);
    res.status(500).json({ error: 'Failed to check name conflict' });
  }
});

//Route Get Documents
app.get('/api/all-docs', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const scope = await getRestrictedDocScope(userId, req.user);
    const canReadDocs =
      userHasPermission(req.user, 'documents.view') ||
      (scope?.kind === 'temporary_view' && userHasPermission(req.user, 'documents.file_access'));
    if (!canReadDocs) {
      return res.status(403).json({ error: 'Access denied: Missing documents.view permission' });
    }
    const docs = await dbOps.getUserAccessibleDocuments(userId, req.user);
    res.json(docs);
  } catch (error) {
    console.error('Error fetching documents:', error);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

app.get('/api/my-docs/:userId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const scope = await getRestrictedDocScope(userId, req.user);
    const canReadDocs =
      userHasPermission(req.user, 'documents.view') ||
      (scope?.kind === 'temporary_view' && userHasPermission(req.user, 'documents.file_access'));
    if (!canReadDocs) {
      return res.status(403).json({ error: 'Access denied: Missing documents.view permission' });
    }
    const docs = await dbOps.getUserAccessibleDocuments(userId, req.user);
    res.json(docs);
  } catch (error) {
    console.error('Error fetching documents:', error);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

// Route to get all published/revised documents for Hyperlink / @-mention system
app.get(['/api/published-documents', '/api/published-docs'], authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId || req.user!.id;
    const orgId = req.user!.organization_id || req.user!.orgId;
    const scope = await getRestrictedDocScope(userId, req.user);
    if (scope?.kind === 'consultant') {
      return res.status(403).json({ error: 'Access denied' });
    }
    const canReadPublished =
      userHasPermission(req.user, 'documents.view') ||
      (scope?.kind === 'temporary_view' && userHasPermission(req.user, 'documents.file_access'));
    if (!canReadPublished) {
      return res.status(403).json({ error: 'Access denied: Missing documents.view permission' });
    }
    if (scope) {
      // Auditor sees at most the assigned published documents (never Templates);
      const docs = await getScopedBoundDocuments(scope, orgId, userId);
      return res.json(docs.map((doc) => ({
        document_id: doc.document_id,
        organization_id: doc.organization_id,
        title: doc.title,
        status: doc.status,
        version: doc.version,
        current_revision: doc.current_revision,
        revision_parent_id: doc.revision_parent_id,
        created_at: doc.created_at,
        updated_at: doc.updated_at,
        document_number: doc.document_number,
        project_number: doc.project_number,
        cost_center_number: doc.cost_center_number,
        department: doc.department,
        created_by_name: doc.created_by_name
      })));
    }

    const [docs] = await pool.execute(
      `SELECT d.document_id, d.organization_id, d.title, d.status, d.version, 
              d.current_revision, d.revision_parent_id, d.created_at, d.updated_at, d.document_number,
              d.project_number, d.cost_center_number, d.department,
              CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name
       FROM documents d
       LEFT JOIN users u ON d.created_by = u.id
       WHERE (d.status = 'published' OR d.status = 'revised')
         AND (d.organization_id = ? OR d.created_by = ? OR EXISTS (
           SELECT 1 FROM documentpermissions dp 
           WHERE dp.document_id = d.document_id AND dp.user_id = ? AND dp.status = 'active'
         ))
       ORDER BY d.title ASC, d.version DESC, d.updated_at DESC`,
      [orgId || null, userId, userId]
    );

    // Deduplicate: Keep only the single latest published version per title / document revision chain
    const dedupedMap = new Map();
    for (const doc of docs) {
      const normKey = (doc.title || '').trim().toLowerCase();
      if (!dedupedMap.has(normKey)) {
        dedupedMap.set(normKey, doc);
      } else {
        const existing = dedupedMap.get(normKey);
        // Prefer 'published' over 'revised', and higher version
        if (existing.status !== 'published' && doc.status === 'published') {
          dedupedMap.set(normKey, doc);
        } else if (existing.status === doc.status && Number(doc.version || 1) > Number(existing.version || 1)) {
          dedupedMap.set(normKey, doc);
        }
      }
    }

    res.json(Array.from(dedupedMap.values()));
  } catch (error) {
    console.error('Error fetching published documents:', error);
    res.status(500).json({ error: 'Failed to fetch published documents' });
  }
});

// Route to revise a published document (creates a new version as Draft without touching Version 1)
app.post('/api/documents/:documentId/revise', authenticateToken, async (req: Request, res: Response) => {
  const { documentId } = req.params;
  const userId = req.user!.userId || req.user!.id;
  const orgId = req.user!.organization_id || req.user!.orgId;

  try {
    // Scoped deny wins even when a second role grants documents.create: Temporary View
    // users are read-only and Consultants never create revisions.
    if (await getRestrictedDocScope(userId)) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    const isAuthorized = await assertUserDocumentAccess(documentId, userId, pool, 'write');
    if (!isAuthorized) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    // 1. Fetch parent document
    const [parentDocs] = await pool.execute(
      `SELECT * FROM documents WHERE document_id = ?`,
      [documentId]
    );

    if (parentDocs.length === 0) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    const parent = parentDocs[0];
    const parentOrgId = parent.organization_id || orgId;
    // State rule (same as the UI Revise button): only a published document can be revised.
    if (!canReviseInStatus(parent.status)) {
      return res.status(403).json({ success: false, message: `Not allowed: a document in "${parent.status}" status cannot be revised.` });
    }

    // 2. Check if an active in-progress revision draft already exists for this parent document
    const [existingDrafts] = await pool.execute(
      `SELECT document_id, version, status, title FROM documents 
       WHERE revision_parent_id = ? AND organization_id = ? AND status IN ('draft', 'pending_revision', 'pending_review', 'pending_approval')
       ORDER BY created_at DESC LIMIT 1`,
      [documentId, parentOrgId]
    );

    if (existingDrafts.length > 0) {
      console.log(`ℹ️ [POST /api/documents/${documentId}/revise] Active revision draft ${existingDrafts[0].document_id} already exists. Returning existing draft.`);
      return res.status(200).json({
        success: true,
        document_id: existingDrafts[0].document_id,
        documentId: existingDrafts[0].document_id,
        version: existingDrafts[0].version,
        status: existingDrafts[0].status,
        message: 'An in-progress revision draft already exists for this document. Loaded existing draft.',
        resumed: true
      });
    }

    // 3. Start transaction to create Version 2 as a separate draft
    const connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      const newDocId = uuidv4();
      const parentVersion = parseInt(parent.version, 10) || 1;
      const docVersion = parentVersion + 1;
      const currentRevision = `${docVersion}.0`;
      const docStatus = 'draft';

      // Clean comments & suggestions from content and elements for new revision
      let parsedContent : Record<string, any> = {};
      try {
        parsedContent = typeof parent.content === 'string' ? JSON.parse(parent.content) : (parent.content || {});
        if (typeof parsedContent === 'string') parsedContent = JSON.parse(parsedContent);
      } catch (_) {}
      
      let parsedElements : Record<string, any> = {};
      try {
        parsedElements = typeof parent.elements === 'string' ? JSON.parse(parent.elements) : (parent.elements || {});
        if (typeof parsedElements === 'string') parsedElements = JSON.parse(parsedElements);
      } catch (_) {}

      // Strip comment highlights from HTML content - handle both { content: '...' } and { html: '...' } storage formats
      let cleanContentHtml = parsedContent.content || parsedContent.html || '';
      if (typeof cleanContentHtml === 'string') {
        cleanContentHtml = cleanContentHtml.replace(/<mark[^>]*data-comment-id="[^"]*"[^>]*>(.*?)<\/mark>/gi, '$1');
      }

      const contentObj = {
        ...parsedContent,
        content: cleanContentHtml,
        comments: [] as any[],
        suggestions: [] as any[]
      };

      const elementsObj = {
        ...parsedElements,
        comments: [] as any[],
        suggestedEdits: [] as any[]
      };

      // Reset workflow approvers to pending
      let cleanApprovers = parent.approvers;
      if (cleanApprovers) {
        cleanApprovers = JSON.stringify(resetWorkflowState(cleanApprovers, 'draft'));
      }

      await connection.execute(
        `INSERT INTO documents 
        (document_id, organization_id, title, template_id, created_by, status, content, elements, approvers, required_approvers, version, current_revision, revision_parent_id, impact, notes, document_number, project_number, cost_center_number, department, progress_value) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          newDocId,
          parentOrgId,
          parent.title,
          parent.template_id || null,
          userId,
          docStatus,
          JSON.stringify(contentObj),
          JSON.stringify(elementsObj),
          cleanApprovers,
          parent.required_approvers || null,
          docVersion,
          currentRevision,
          documentId,
          null, // Impact assessment resets on revision so the user fills it anew
          parent.notes || null,
          parent.document_number || null,
          parent.project_number || null,
          parent.cost_center_number || null,
          parent.department || null
        ]
      );

      // Create author permission for the revision creator
      await connection.execute(
        `INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status)
         VALUES (?, ?, 'author', ?, 'active')`,
        [newDocId, userId, userId]
      );

      // Clone other active permissions from parent document
      const [parentPerms] = await connection.execute(
        `SELECT user_id, permission_type FROM documentpermissions WHERE document_id = ? AND status = 'active' AND user_id != ?`,
        [documentId, userId]
      );
      for (const perm of parentPerms) {
        await connection.execute(
          `INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status)
           VALUES (?, ?, ?, ?, 'active')`,
          [newDocId, perm.user_id, perm.permission_type, userId]
        ).catch(() => {});
      }

      // Clone tasks from parent if any
      const [parentTasks] = await connection.execute(
        `SELECT title, description, due_date FROM tasks WHERE document_id = ?`,
        [documentId]
      );
      for (const t of parentTasks) {
        const [taskRes] = await connection.execute(
          `INSERT INTO tasks (organization_id, document_id, title, description, created_by, due_date, status)
           VALUES (?, ?, ?, ?, ?, ?, 'not_started')`,
          [parentOrgId, newDocId, t.title, t.description, userId, t.due_date]
        );
        await connection.execute(
          `INSERT INTO taskassignments (task_id, assigned_to, assigned_by, status) VALUES (?, ?, ?, 'pending')`,
          [taskRes.insertId, userId, userId]
        ).catch(() => {});
      }

      // Clone attachments from parent
      const [parentAttachments] = await connection.execute(
        'SELECT * FROM attachments WHERE association_type = "document" AND association_id = ?',
        [documentId]
      );
      for (const attachment of parentAttachments) {
        const resolvedBase = path.resolve(uploadsDir);
        const resolvedTarget = path.resolve(resolvedBase, attachment.file_path);
        const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
        if (resolvedTarget.startsWith(baseWithSep) && fs.existsSync(resolvedTarget)) {
          const uniqueId = uuidv4();
          const newServerFileName = `${uniqueId}-${attachment.file_name.replace(/[^a-zA-Z0-9.\-_]/g, '_')}`;
          const newFilePath = path.join(uploadsDir, newServerFileName);
          fs.copyFileSync(resolvedTarget, newFilePath);
          await connection.execute(
            'INSERT INTO attachments (association_type, association_id, file_name, file_path, file_type, file_size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
            ['document', newDocId, attachment.file_name, newServerFileName, attachment.file_type, attachment.file_size, userId]
          );
        }
      }

      // In-transaction audit record: a failed audit rolls the whole revision back.
      if (logAuditEvent) {
        await logAuditEvent(connection, {
          orgId: parentOrgId,
          userId,
          actionType: 'DOCUMENT_REVISION_CREATED',
          resourceType: 'document',
          resourceId: newDocId,
          documentId: newDocId,
          details: { parentDocumentId: documentId, version: docVersion, title: parent.title },
          req
        }, true);
      }

      await connection.commit();
      connection.release();

      console.log(`✅ Created document revision draft ${newDocId} (v${docVersion}) for parent ${documentId}`);

      res.status(201).json({
        success: true,
        document_id: newDocId,
        documentId: newDocId,
        version: docVersion,
        status: docStatus,
        message: `Version ${docVersion} draft created successfully`
      });
    } catch (err) {
      await connection.rollback();
      connection.release();
      throw err;
    }
  } catch (error) {
    console.error('Error creating document revision:', error);
    res.status(500).json({ success: false, message: 'Failed to create document revision' });
  }
});

// Check if a newer published version of the document's template is available

app.post('/api/create-document', authenticateToken, async (req: Request, res: Response) => {
  const {
    title,
    template_id,
    content,
    tasks: tasksRaw,
    participants: participantsRaw,
    comments,
    suggestedEdits,
    headerHTML,
    footerHTML,
    notes,
    status: statusRaw,
    approvers: approversBody,
    required_approvers: requiredApproversBody,
    version: versionRaw,
    revision_parent_id,
    tempAttachments,
    impact
  } = req.body;
  let docVersion = parseInt(versionRaw, 10) || 1;
  const tasks = tasksRaw || [];
  const participants = participantsRaw || [];
  console.log(content);

  const userId = req.user!.userId;
  if (!userHasPermission(req.user, 'documents.create') || await getRestrictedDocScope(userId, req.user)) {
    return res.status(403).json({ success: false, error: 'Forbidden: Missing documents.create permission' });
  }
  const allowedStatuses = ['draft', 'pending_review', 'pending_approval'];
  let docStatus = typeof statusRaw === 'string' ? statusRaw.trim() : 'draft';
  if (!allowedStatuses.includes(docStatus)) {
    docStatus = 'draft';
  }

  let workflowJson = null;
  if (approversBody) {
    const assigneeCheck = await validateDocumentWorkflowAssignees(pool, approversBody, null);
    if (!assigneeCheck.allowed) {
      return res.status(403).json({ success: false, error: assigneeCheck.error, message: assigneeCheck.error });
    }
  }
  if (approversBody && (docStatus === 'pending_review' || docStatus === 'pending_approval')) {
    try {
      workflowJson =
        typeof approversBody === 'string' ? approversBody : JSON.stringify(approversBody);
    } catch (e) {
      workflowJson = null;
    }
  }

  let finalRequiredApprovers = requiredApproversBody || null;

  try {
    // Start transaction
    const connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      // 1. Get user's organization
      const [orgResults] = await connection.execute(
        'SELECT organization_id FROM users WHERE id = ?',
        [userId]
      );

      if (orgResults.length === 0) {
        throw new Error('User not found');
      }

      const orgId = orgResults[0].organization_id;

      // Check if an active draft/in-progress revision already exists for this parent document
      if (revision_parent_id) {
        const [existingDrafts] = await connection.execute(
          `SELECT document_id, version, status FROM documents 
           WHERE revision_parent_id = ? AND organization_id = ? AND status IN ('draft', 'pending_revision', 'pending_review', 'pending_approval')
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [revision_parent_id, orgId]
        );
        if (existingDrafts.length > 0) {
          await connection.rollback();
          connection.release();
          console.log(`ℹ️ [POST /api/newdocument] Active revision draft ${existingDrafts[0].document_id} already exists for parent ${revision_parent_id}. Returning existing draft.`);
          return res.status(200).json({
            success: true,
            document_id: existingDrafts[0].document_id,
            documentId: existingDrafts[0].document_id,
            id: existingDrafts[0].document_id,
            message: 'An in-progress revision draft already exists for this document. Loaded existing draft.',
            resumed: true
          });
        }
      }

      // Auto-compute the correct version from the parent when the caller did not increment it properly
      if (revision_parent_id) {
        try {
          const [parentRows] = await connection.execute(
            'SELECT version FROM documents WHERE document_id = ?',
            [revision_parent_id]
          );
          if (parentRows.length > 0) {
            const parentVersion = parseInt(parentRows[0].version, 10) || 1;
            if (docVersion <= parentVersion) {
              docVersion = parentVersion + 1;
            }
          }
        } catch (versionError) {
          console.warn('[create-document] Could not auto-compute revision version from parent:', (versionError as Error).message);
        }
      }

      // Check title uniqueness across templates and documents in the organization
      if (title) {
        const cleanTitle = title.trim();
        if (revision_parent_id) {
          let rootDocId = revision_parent_id;
          let curr = revision_parent_id;
          const visited = new Set([curr]);
          while (curr) {
            const [pRows] = await connection.execute('SELECT revision_parent_id FROM documents WHERE document_id = ?', [curr]);
            if (pRows && pRows.length > 0 && pRows[0].revision_parent_id && !visited.has(pRows[0].revision_parent_id)) {
              curr = pRows[0].revision_parent_id;
              rootDocId = curr;
              visited.add(curr);
            } else {
              break;
            }
          }
          const [familyRows] = await connection.execute(
            'SELECT document_id FROM documents WHERE document_id = ? OR revision_parent_id = ?',
            [rootDocId, rootDocId]
          );
          const familyIds = Array.from(new Set([rootDocId, revision_parent_id, ...(familyRows || []).map((r: any) => r.document_id)]));
          const placeholders = familyIds.map(() => '?').join(',');
          const [unrelatedConflict] = await connection.execute(
            `SELECT 'template' as type FROM templates WHERE LOWER(TRIM(name)) = LOWER(?) AND organization_id = ?
             UNION ALL
             SELECT 'document' as type FROM documents WHERE LOWER(TRIM(title)) = LOWER(?) AND organization_id = ? AND document_id NOT IN (${placeholders})`,
            [cleanTitle, orgId, cleanTitle, orgId, ...familyIds]
          );
          if (unrelatedConflict.length > 0) {
            await connection.rollback();
            connection.release();
            return res.status(409).json({
              success: false,
              message: 'A document or template with this exact name already exists in your organization. Please choose a unique name.'
            });
          }
        } else {
          // Double-click defense: if current user created an identical draft in this org within 15 seconds, return it
          const [recentDrafts] = await connection.execute(
            `SELECT document_id FROM documents 
             WHERE LOWER(TRIM(title)) = LOWER(?) AND organization_id = ? AND created_by = ? AND status = 'draft' AND created_at >= NOW() - INTERVAL 15 SECOND
             ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
            [cleanTitle, orgId, userId]
          );
          if (recentDrafts.length > 0) {
            await connection.rollback();
            connection.release();
            return res.status(200).json({
              success: true,
              document_id: recentDrafts[0].document_id,
              documentId: recentDrafts[0].document_id,
              id: recentDrafts[0].document_id,
              message: 'Loaded existing document draft.',
              resumed: true
            });
          }

          // For brand new documents (not a revision), verify uniqueness across templates and documents
          const [unrelatedConflict] = await connection.execute(
            `SELECT 'template' as type FROM templates WHERE LOWER(TRIM(name)) = LOWER(?) AND organization_id = ?
             UNION ALL
             SELECT 'document' as type FROM documents WHERE LOWER(TRIM(title)) = LOWER(?) AND organization_id = ?`,
            [cleanTitle, orgId, cleanTitle, orgId]
          );
          if (unrelatedConflict.length > 0) {
            await connection.rollback();
            connection.release();
            return res.status(409).json({
              success: false,
              message: 'A document or template with this exact name already exists in your organization. Please choose a unique name.'
            });
          }
        }
      }

      // 2. Fetch template data if template_id is provided
      let finalWorkflowJson = workflowJson;
      let tplOrientation = 'portrait';
      let tplPaperSize = 'A4';
      let tplPagesState = null;
      if (template_id) {
        const [templateRows] = await connection.execute(
          'SELECT required_approvers, template_approvers, custom_document_approvers, comments FROM templates WHERE id = ?',
          [template_id]
        );
        if (templateRows.length > 0) {
          const tplRow = templateRows[0];
          if (tplRow.comments) {
            try {
              const parsedTplComments = typeof tplRow.comments === 'string' ? JSON.parse(tplRow.comments) : tplRow.comments;
              if (parsedTplComments?.orientation) tplOrientation = parsedTplComments.orientation;
              if (parsedTplComments?.paperSize) tplPaperSize = parsedTplComments.paperSize;
              if (parsedTplComments?.pagesState) tplPagesState = parsedTplComments.pagesState;
            } catch (e) {}
          }

          // Check if custom_document_approvers is set by admin
          if (tplRow.custom_document_approvers) {
            try {
              const parsedCustom = typeof tplRow.custom_document_approvers === 'string'
                ? JSON.parse(tplRow.custom_document_approvers)
                : tplRow.custom_document_approvers;

              if (Array.isArray(parsedCustom) && parsedCustom.length > 0) {
                let customApproversList = [];
                let selectedSet = null;
                
                // If it's the new format (array of sets)
                if (parsedCustom[0].name !== undefined) {
                  let selectedSetId = null;
                  if (finalWorkflowJson) {
                    try {
                      const wfObj = typeof finalWorkflowJson === 'string' ? JSON.parse(finalWorkflowJson) : finalWorkflowJson;
                      selectedSetId = wfObj?.selectedSetId;
                    } catch (e) {}
                  }
                  selectedSet = parsedCustom.find(s => s.id === selectedSetId) || parsedCustom[0];
                  customApproversList = selectedSet.departments || [];
                } else {
                  customApproversList = parsedCustom;
                }

                // Set required departments
                if (!finalRequiredApprovers) {
                  const customDepts = customApproversList.map((item: any, idx: any) => ({
                    key: idx,
                    department: item.department,
                    mandatory: true,
                    stage: item.stage || 1
                  }));
                  finalRequiredApprovers = JSON.stringify(customDepts);
                }

                // Set workflow reviewers and approvers
                if (!finalWorkflowJson) {
                  const customReviewers: any[] = [];
                  const customApprovers: any[] = [];
                  customApproversList.forEach((item: any) => {
                    if (Array.isArray(item.users)) {
                      item.users.forEach((u: any) => {
                        customReviewers.push({
                          userId: u.id,
                          name: u.name || `${u.first_name} ${u.last_name}`,
                          email: u.email,
                          department: u.department || item.department || '',
                          role: 'document_reviewer',
                          status: 'pending'
                        });
                        customApprovers.push({
                          userId: u.id,
                          name: u.name || `${u.first_name} ${u.last_name}`,
                          email: u.email,
                          department: u.department || item.department || '',
                          role: 'document_approver',
                          status: 'pending',
                          comment: ''
                        });
                      });
                    }
                  });

                  finalWorkflowJson = JSON.stringify({
                    reviewers: customReviewers,
                    approvers: customApprovers,
                    selectedSetId: selectedSet ? selectedSet.id : 'default',
                    selectedSetName: selectedSet ? selectedSet.name : 'Default Set',
                    selectedSetComment: selectedSet ? selectedSet.comment : ''
                  });
                }
              }
            } catch (e) {
              console.error('Error parsing custom_document_approvers in create-document endpoint:', e);
            }
          }
          // If custom_document_approvers was not configured for this template in Account Management,
          // do NOT inherit the template's internal reviewers/approvers (template_approvers).
          // Documents default to an empty approver workflow unless explicitly configured in Account Management.
        }
      }

      // 3. Create the document
      const docId = uuidv4();

      // Allocate or inherit document number, project number, and cost center number
      let docNumber = null;
      let deptName = req.body.department || req.body.logoTextRight || (content && content.logoTextRight) || null;
      let projNumber = null;
      let costNumber = null;

      // REVISION: When revising an existing document, the numbering MUST remain identical across all versions
      if (revision_parent_id) {
        try {
          let currId = revision_parent_id;
          const visited = new Set([currId]);
          while (currId) {
            const [pRows] = await connection.execute(
              'SELECT document_number, project_number, cost_center_number, department, revision_parent_id FROM documents WHERE document_id = ?',
              [currId]
            );
            if (pRows && pRows.length > 0) {
              const parent = pRows[0];
              if (!docNumber && parent.document_number) {
                docNumber = parent.document_number;
              }
              if (!projNumber && parent.project_number) {
                projNumber = parent.project_number;
              }
              if (!costNumber && parent.cost_center_number) {
                costNumber = parent.cost_center_number;
              }
              if (!deptName && parent.department) {
                deptName = parent.department;
              }
              if (docNumber) break;
              currId = parent.revision_parent_id && !visited.has(parent.revision_parent_id) ? parent.revision_parent_id : null;
              if (currId) visited.add(currId);
            } else {
              break;
            }
          }
        } catch (e) {
          console.warn('Error fetching parent document metadata for revision:', e);
        }
      }

      // NEW DOCUMENT: If not a revision (or parent had no number), allocate fresh sequential numbers
      if (!docNumber && deptName) {
        try {
          docNumber = await allocateNextDocumentNumber(connection, orgId, deptName);
        } catch (e) {
          console.warn('Notice allocating document number:', (e as Error).message);
        }
      }

      // Final fallback (e.g. if no rule yet for department), but NEVER reuse an existing document number for a new document!
      if (!docNumber && req.body.document_number) {
        const [existing] = await connection.execute(
          'SELECT document_id FROM documents WHERE organization_id = ? AND document_number = ? LIMIT 1',
          [orgId, req.body.document_number]
        );
        if (!existing || existing.length === 0) {
          docNumber = req.body.document_number;
        }
      }

      // Allocate fresh sequential project number if not inherited from revision
      if (!projNumber) {
        try {
          projNumber = await allocateNextProjectNumber(connection, orgId, title);
        } catch (e) {
          console.warn('Notice allocating project number:', (e as Error).message);
        }
        // Fallback to submitted project number if sequence allocation is unavailable
        if (!projNumber && req.body.project_number) {
          projNumber = req.body.project_number;
        }
      }

      // Allocate fresh sequential cost center number if not inherited from revision
      if (!costNumber) {
        try {
          costNumber = await allocateNextCostCenterNumber(connection, orgId, deptName);
        } catch (e) {
          console.warn('Notice allocating cost center number:', (e as Error).message);
        }
        // Fallback to submitted cost center number if sequence allocation is unavailable
        if (!costNumber && req.body.cost_center_number) {
          costNumber = req.body.cost_center_number;
        }
      }

      await connection.execute(
        `INSERT INTO documents 
        (document_id, organization_id, title, template_id, created_by, status, content, elements, approvers, required_approvers, version, revision_parent_id, impact, notes, document_number, project_number, cost_center_number, department) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          docId,
          orgId,
          title,
          template_id || null,
          userId,
          docStatus,
          JSON.stringify(content || {}),
          JSON.stringify({
            comments: comments || [],
            suggestedEdits: suggestedEdits || [],
            headerHTML: headerHTML || '',
            footerHTML: footerHTML || '',
            logo: req.body.logo || null,
            logoText: req.body.logoText || '',
            logoTextRight: req.body.logoTextRight || '',
            orientation: req.body.orientation || tplOrientation || 'portrait',
            paperSize: req.body.paperSize || tplPaperSize || 'A4',
            pagesState: req.body.pagesState || tplPagesState || null
          }),
          finalWorkflowJson,
          finalRequiredApprovers ? (typeof finalRequiredApprovers === 'string' ? finalRequiredApprovers : JSON.stringify(finalRequiredApprovers)) : null,
          docVersion,
          (revision_parent_id && String(revision_parent_id) !== String(docId)) ? revision_parent_id : null, // a document can never be its own parent
          impact ? JSON.stringify(impact) : null,
          notes || null,
          docNumber || null,
          projNumber || null,
          costNumber || null,
          deptName || null
        ]
      );

      // 3. Handle permissions - CRITICAL FIX HERE
      // First remove any duplicate creator entries from participants
      const filteredParticipants = participants.filter((p: any) => p.user_id !== userId);

      // Then create permissions in one batch
      const permissionRecords = [
        [docId, userId, 'author', userId, 'active'], // Creator permission
        ...filteredParticipants.map((p: any) => [
          docId, p.user_id, p.role, userId, 'active'
        ])
      ];

      const grantedUserIds = new Set([userId, ...filteredParticipants.map((p: any) => p.user_id)]);

      // 4. Grant permissions to specific reviewers/approvers
      if (approversBody && (docStatus === 'pending_review' || docStatus === 'pending_approval')) {
        try {
          const wf = typeof approversBody === 'string' ? JSON.parse(approversBody) : approversBody;
          for (const row of wf.reviewers || []) {
            const uid = row.userId ?? row.id;
            if (uid == null || grantedUserIds.has(uid)) continue;
            permissionRecords.push([docId, uid, 'reviewer', userId, 'active']);
            grantedUserIds.add(uid);
          }
          for (const row of wf.approvers || []) {
            const uid = row.userId ?? row.id;
            if (uid == null || grantedUserIds.has(uid)) continue;
            permissionRecords.push([docId, uid, 'approver', userId, 'active']);
            grantedUserIds.add(uid);
          }
        } catch (e) {
          console.warn('create-document workflow permissions', e);
        }
      }

      // 5. Grant permissions to all users in departments listed in required_approvers (from finalWorkflowJson)
      if (finalWorkflowJson) {
        try {
          const parsedWorkflow = typeof finalWorkflowJson === 'string' ? JSON.parse(finalWorkflowJson) : finalWorkflowJson;
          
          // If it's an array, it's the required_approvers format [{department, stage, mandatory}]
          if (Array.isArray(parsedWorkflow)) {
            const deptNames = parsedWorkflow.map(item => item.department).filter(Boolean);
            if (deptNames.length > 0) {
              const [deptUsers] = await connection.query(
                'SELECT id FROM users WHERE organization_id = ? AND department IN (?) AND status = "active"',
                [orgId, deptNames]
              );
              
              for (const u of deptUsers) {
                if (!grantedUserIds.has(u.id)) {
                  permissionRecords.push([docId, u.id, 'viewer', userId, 'active']);
                  grantedUserIds.add(u.id);
                }
              }
            }
          }
        } catch (e) {
          console.warn('Error granting departmental permissions:', e);
        }
      }

      await connection.query(
        `INSERT INTO documentpermissions 
        (document_id, user_id, permission_type, assigned_by, status) 
        VALUES ?`,
        [permissionRecords]
      );

      if (permissionRecords.length > 1 && logAuditEvent) {
        for (let i = 1; i < permissionRecords.length; i++) {
          const rec = permissionRecords[i];
          await logAuditEvent(connection, {
            orgId,
            userId,
            actionType: 'PERMISSION_GRANTED',
            resourceType: 'document',
            resourceId: docId,
            documentId: docId,
            details: {
              title,
              targetUserId: rec[1],
              permissionType: rec[2],
              assignedBy: rec[3]
            },
            req
          }, true).catch(() => {});
        }
      }

      // 6. Create tasks if any
      if (tasks && tasks.length > 0) {
        for (const task of tasks) {
          const [taskResult] = await connection.execute(
            `INSERT INTO tasks 
            (organization_id, document_id, title, description, created_by, due_date, status) 
            VALUES (?, ?, ?, ?, ?, ?, 'not_started')`,
            [orgId, docId, task.title, task.description, task.created_by, task.due_date]
          );
          const taskId = taskResult.insertId;

          // Assign task to creator by default (can be reassigned later)
          await connection.execute(
            `INSERT INTO taskassignments 
            (task_id, assigned_to, assigned_by, status) 
            VALUES (?, ?, ?, 'pending')`,
            [taskId, userId, userId]
          );
        }
      }

function getSafeUploadPath(baseUploadsDir: any, targetPath: any) {
  if (!targetPath || typeof targetPath !== 'string') return null;
  if (targetPath.indexOf('\0') !== -1) return null;
  const resolvedBase = path.resolve(baseUploadsDir);
  const resolvedTarget = path.resolve(resolvedBase, targetPath);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  if (!resolvedTarget.startsWith(baseWithSep)) return null;
  return resolvedTarget;
}

      // 5. Clone attachments if this is a revision or created from template
      if (revision_parent_id) {
        try {
          const [parentAttachments] = await connection.execute(
            'SELECT * FROM attachments WHERE association_type = "document" AND association_id = ?',
            [revision_parent_id]
          );
          for (const attachment of parentAttachments) {
            const oldFilePath = getSafeUploadPath(uploadsDir, attachment.file_path);
            if (oldFilePath && fs.existsSync(oldFilePath)) {
              const uniqueId = uuidv4();
              const newServerFileName = `${uniqueId}-${attachment.file_name.replace(/[^a-zA-Z0-9.\-_]/g, '_')}`;
              const newFilePath = path.join(uploadsDir, newServerFileName);
              fs.copyFileSync(oldFilePath, newFilePath);

              await connection.execute(
                'INSERT INTO attachments (association_type, association_id, file_name, file_path, file_type, file_size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
                ['document', docId, attachment.file_name, newServerFileName, attachment.file_type, attachment.file_size, userId]
              );
            }
          }
          console.log(`✅ Copied attachments from parent document ${revision_parent_id} to new revised document ${docId}`);
        } catch (copyErr) {
          console.error('Error copying parent document attachments:', copyErr);
        }
      } else if (template_id) {
        try {
          const [templateAttachments] = await connection.execute(
            'SELECT * FROM attachments WHERE association_type = "template" AND association_id = ?',
            [template_id]
          );
          for (const attachment of templateAttachments) {
            const oldFilePath = getSafeUploadPath(uploadsDir, attachment.file_path);
            if (oldFilePath && fs.existsSync(oldFilePath)) {
              const uniqueId = uuidv4();
              const newServerFileName = `${uniqueId}-${attachment.file_name.replace(/[^a-zA-Z0-9.\-_]/g, '_')}`;
              const newFilePath = path.join(uploadsDir, newServerFileName);
              fs.copyFileSync(oldFilePath, newFilePath);

              await connection.execute(
                'INSERT INTO attachments (association_type, association_id, file_name, file_path, file_type, file_size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
                ['document', docId, attachment.file_name, newServerFileName, attachment.file_type, attachment.file_size, userId]
              );
            }
          }
          console.log(`✅ Copied attachments from template ${template_id} to new document ${docId}`);
        } catch (copyErr) {
          console.error('Error copying template attachments:', copyErr);
        }
      }

      // 6. Process new uploaded attachments if provided
      if (Array.isArray(tempAttachments) && tempAttachments.length > 0) {
        try {
          const ids = tempAttachments
            .map(t => (typeof t === 'object' && t !== null) ? t.id : t)
            .filter(id => id && !String(id).startsWith('temp-'));

          if (ids.length > 0) {
            await connection.execute(
              `UPDATE attachments SET association_type = 'document', association_id = ? WHERE id IN (${ids.map(() => '?').join(',')})`,
              [docId, ...ids]
            );
            console.log(`✅ Associated ${ids.length} temp attachments to new document ${docId}`);
          }
        } catch (attachErr) {
          console.error('Error saving temp document attachments:', attachErr);
        }
      }

      // 6b. Related documents (optional): link the new document to the in-progress documents picked on the form.
      // Published documents cannot be selected. A SAVEPOINT keeps a failure here from aborting the whole creation.
      const relatedDocumentIdsInput = req.body.related_document_ids || req.body.relatedDocumentIds;
      if (Array.isArray(relatedDocumentIdsInput) && relatedDocumentIdsInput.length > 0) {
        await connection.execute('SAVEPOINT related_documents');
        try {
          const uniqueRelated = Array.from(new Set(relatedDocumentIdsInput.map(String).filter((rid: string) => rid !== String(docId))));
          for (const rid of uniqueRelated) {
            const [targetCheck] = await connection.execute('SELECT status FROM documents WHERE document_id = ?', [rid]);
            if (targetCheck.length && NOT_SELECTABLE_STATUSES.includes(targetCheck[0].status)) {
              console.warn(`[create-document] Skipping related doc ${rid}: published documents cannot be selected as related.`);
              continue;
            }
            await connection.execute(
              `INSERT INTO document_related (document_id, related_document_id, relationship_type, is_sync_required, created_by)
               VALUES (?, ?, 'pending_dependency', 1, ?)
               ON CONFLICT (document_id, related_document_id) DO UPDATE SET relationship_type = 'pending_dependency', is_sync_required = 1`,
              [docId, rid, userId]
            );
          }
          await connection.execute('RELEASE SAVEPOINT related_documents');
        } catch (relErr) {
          await connection.execute('ROLLBACK TO SAVEPOINT related_documents');
          console.warn('[create-document] Could not save related documents:', (relErr as Error).message);
        }
      }

      // 7. Transactional audit record: Log document creation on same connection
      if (logAuditEvent) {
        await logAuditEvent(connection, {
          orgId,
          userId,
          actionType: 'DOCUMENT_CREATED',
          resourceType: 'document',
          resourceId: docId,
          documentId: docId,
          details: {
            title,
            template_id: template_id || null,
            status: docStatus,
            version: docVersion,
            revision_parent_id: revision_parent_id || null,
            participantsCount: participants.length
          },
          req
        }, true);
      }

      // Commit transaction
      await connection.commit();
      connection.release();

      res.status(201).json({
        success: true,
        document_id: docId,
        documentId: docId,
        id: docId,
        document_number: docNumber,
        message: 'Document created successfully'
      });

    } catch (error) {
      // Rollback transaction on error
      await connection.rollback();
      connection.release();
      throw error;
    }

  } catch (error) {
    console.error('Error creating document:', error);
    res.status(500).json({
      success: false,
      message: (error as Error).message || 'Failed to create document'
    });
  }
});


app.get('/api/documents/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    const docId = req.params.id;
    const userId = req.user!.userId;
    let isAuthorized = await assertUserDocumentAccess(docId, userId);
    let document = await dbOps.getDocumentById(docId);

    if (!isAuthorized && document) {
      const scope = await getRestrictedDocScope(userId, req.user);
      const isStudent = Array.isArray(req.user?.activeRoleKeys) && req.user.activeRoleKeys.includes('student');
      if (!scope && !isStudent) {
        const orgId = req.user!.organization_id || req.user!.orgId;
        const status = String(document.status || '').toLowerCase();
        isAuthorized = String(document.organization_id) === String(orgId) && ['published', 'revised', 'active'].includes(status);
      }
    }

    if (!isAuthorized) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }

    document = await syncDocumentApproversWithTemplate(document);
    res.json(normalizeDocumentRowForClient(document));
  } catch (error) {
    console.error('Document fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch document' });
  }
});

// ==================== Document workflow (parallel to templates; uses documents.approvers JSON) ====================

async function grantDocumentWorkflowPermissions(documentId: any, workflowInput: any, assignedByUserId: any) {
  if (workflowInput === undefined || workflowInput === null) return;
  let wf = workflowInput;
  if (typeof wf === 'string') {
    try {
      wf = JSON.parse(wf);
    } catch (e) {
      return;
    }
  }
  if (!wf || typeof wf !== 'object') return;
  const [docRows] = await pool.execute('SELECT created_by, organization_id, title FROM documents WHERE document_id = ?', [
    documentId
  ]);
  if (!docRows || docRows.length === 0) return;
  const creatorId = docRows[0]?.created_by;
  const orgId = docRows[0]?.organization_id || 1;
  const docTitle = docRows[0]?.title;

  const activeUserIds = new Set();

  const grant = async (userIds: any, permissionType: any) => {
    for (const uid of userIds) {
      if (uid == null || Number(uid) === Number(creatorId)) continue;
      const numUid = Number(uid);
      activeUserIds.add(numUid);

      await pool.execute(
        `INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status)
         VALUES (?, ?, ?, ?, 'active')
         ON DUPLICATE KEY UPDATE permission_type = VALUES(permission_type), assigned_by = VALUES(assigned_by), status = 'active'`,
        [documentId, numUid, permissionType, assignedByUserId || creatorId]
      );

      if (logAuditEvent) {
        await logAuditEvent(pool, {
          orgId,
          userId: assignedByUserId || creatorId,
          actionType: 'PERMISSION_GRANTED',
          resourceType: 'document',
          resourceId: documentId,
          documentId,
          details: {
            title: docTitle,
            targetUserId: numUid,
            permissionType,
            assignedBy: assignedByUserId || creatorId
          }
        }).catch(() => {});
      }
    }
  };

  const reviewerIds = (wf.reviewers || []).map((r: any) => r.userId ?? r.id).filter((id: any) => id != null);
  const approverIds = (wf.approvers || []).map((a: any) => a.userId ?? a.id).filter((id: any) => id != null);
  await grant(reviewerIds, 'reviewer');
  await grant(approverIds, 'approver');

  // Deactivate non-author permissions for users removed from workflow.
  // Admin-created scoped bindings (Temporary View / Consultant rows) are never
  // deactivated here: only an explicit member edit or role change removes them.
  const { rows: scopedRows }: any = await pool.raw.query(
    `SELECT DISTINCT ur.user_id FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE r.role_key IN ('temporary_view', 'consultant')
       AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`
  );
  const scopedUserIds = new Set(scopedRows.map((row: any) => Number(row.user_id)));
  const [existingPerms] = await pool.execute(
    `SELECT user_id, permission_type FROM documentpermissions WHERE document_id = ? AND status = 'active' AND permission_type != 'author'`,
    [documentId]
  );

  for (const p of existingPerms) {
    if (scopedUserIds.has(Number(p.user_id))) continue;
    if (Number(p.user_id) !== Number(creatorId) && !activeUserIds.has(Number(p.user_id))) {
      await pool.execute(
        `UPDATE documentpermissions SET status = 'inactive' WHERE document_id = ? AND user_id = ? AND permission_type != 'author'`,
        [documentId, p.user_id]
      );
      if (logAuditEvent) {
        await logAuditEvent(pool, {
          orgId,
          userId: assignedByUserId || creatorId,
          actionType: 'PERMISSION_REVOKED',
          resourceType: 'document',
          resourceId: documentId,
          documentId,
          details: {
            title: docTitle,
            targetUserId: p.user_id,
            permissionType: p.permission_type,
            assignedBy: assignedByUserId || creatorId
          }
        }).catch(() => {});
      }
    }
  }
}

app.get('/api/get_document/:documentId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const documentId = req.params.documentId;
    const userId = req.user!.userId;
    const [initialOk, initialRow] = await Promise.all([
      assertUserDocumentAccess(documentId, userId),
      dbOps.getDocumentById(documentId),
    ]);
    let ok = initialOk;
    if (!ok) {
      // Not in the document's own workflow (author/reviewer/approver) — but a published/
      // revised document is the org's official current record, so any org member may still
      // read it. This only widens this one read route (e.g. a Training class linking to a
      // document as reading material); it does not touch assertUserDocumentAccess itself,
      // which several write routes (revise/pin/progress/notes) also rely on.
      // Temporary View (Auditor) and Consultant users are never widened here: the Auditor
      // sees only the assigned approved document and the Consultant only the bound
      // in-review document, both enforced by assertUserDocumentAccess above.
      const scope = await getRestrictedDocScope(userId, req.user);
      if (!scope) {
        const orgId = req.user!.organization_id || req.user!.orgId;
        const status = String(initialRow?.status || '').toLowerCase();
        ok = Boolean(initialRow) && String(initialRow.organization_id) === String(orgId) && ['published', 'revised', 'active'].includes(status);
      }
    }
    if (!ok) return res.status(403).json({ error: 'Access denied' });
    let row = initialRow;
    if (!row) return res.status(404).json({ error: 'Document not found' });
    row = await syncDocumentApproversWithTemplate(row);
    res.json(normalizeDocumentRowForClient(row));
  } catch (error) {
    console.error('get_document error:', error);
    res.status(500).json({ error: 'Failed to fetch document' });
  }
});


app.put('/api/update_document/:documentId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const documentId = req.params.documentId;
    const userId = req.user!.userId;
    // Content edits are an edit action: Temporary View users are read-only and
    // Consultants (external, never same-dept) may never edit.
    // Notes are not editing: everybody who may see the document may save them (Temporary View stays read-only).
    const canCommentDoc = userHasPermission(req.user, 'documents.comment') || userHasPermission(req.user, 'documents.review');
    const canEditDoc = userHasPermission(req.user, 'documents.edit');
    const notesOnly = isNotesOnly(req.body) && req.user!.accessLevel?.key !== 'temporary_view';
    if (notesOnly && !canCommentDoc) {
      return res.status(403).json({ success: false, error: 'Forbidden: Missing documents.comment permission' });
    }
    const [existingDocRows] = await pool.execute(
      'SELECT status, title, organization_id, revision_parent_id, approvers, department, document_number, version, notes FROM documents WHERE document_id = ?',
      [documentId]
    );
    const existingDoc = existingDocRows?.[0] || null;
    const requestedStatus = req.body?.status;
    const requestedStatusLowerCheck = String(requestedStatus ?? '').trim().toLowerCase();
    const existingStatusLowerCheck = String(existingDoc?.status ?? '').trim().toLowerCase();
    const isStatusChangingCheck = Boolean(requestedStatus !== undefined && existingDoc?.status && existingStatusLowerCheck !== requestedStatusLowerCheck);
    const requiredAccess = notesOnly
      ? 'comment'
      : requestedStatus !== undefined
        ? requiredResourceActionForTransition(existingDoc?.status, requestedStatus, 'edit')
        : 'edit';
    const isWithdrawTransition = !notesOnly && (
      requiredAccess === 'delete' ||
      (isStatusChangingCheck && requestedStatusLowerCheck === 'draft')
    );
    if (isWithdrawTransition && existingDoc) {
      const withdrawOrder = await enforceDeleteOrWithdrawOrder({
        user: req.user,
        entityKind: 'document',
        mode: 'withdraw',
        currentStatus: existingDoc.status,
        nextStatus: requestedStatus,
        isStatusAllowed: isStatusTransitionAllowed,
        transitionBlockedMessage: transitionDeniedMessage(existingDoc.status, requestedStatus),
        checkOwnership: () => assertUserDocumentAccess(documentId, userId, pool, 'delete'),
      });
      if (!withdrawOrder.allowed) {
        return res.status(403).json({ success: false, error: withdrawOrder.message, message: withdrawOrder.message });
      }
    } else {
      const ok = await assertUserDocumentAccess(documentId, userId, pool, requiredAccess);
      if (!ok) return res.status(403).json({ success: false, error: 'Access denied', message: 'Access denied' });
    }

    // Finished items are locked on the server too (client: locked in the front AND in the back).
    const lockReason = lockViolation(existingDoc?.status, req.body);
    if (lockReason) return res.status(403).json({ success: false, error: lockReason, message: lockReason });

    const {
      title,
      content,
      elements,
      approvers,
      required_approvers,
      status,
      cover_page_data,
      version,
      revision_parent_id,
      impact,
      notes
    } = req.body;

    if (notes !== undefined && !canCommentDoc && String(notes ?? '') !== String(existingDoc?.notes ?? '')) {
      const msg = 'Forbidden: Missing documents.comment permission';
      return res.status(403).json({ success: false, error: msg, message: msg });
    }

    if (approvers !== undefined) {
      const assigneeCheck = await validateDocumentWorkflowAssignees(pool, approvers, documentId);
      if (!assigneeCheck.allowed) {
        return res.status(403).json({ success: false, error: assigneeCheck.error, message: assigneeCheck.error });
      }
    }

    const canObsoleteDoc = userHasPermission(req.user, 'documents.obsolete');
    const ARCHIVE_PREPARATION_STATUSES = new Set([
      'archive_draft',
      'pending_archive_review',
      'archive_reviewed',
      'pending_archive_approval',
      'archived',
    ]);
    const requestedStatusLower = String(status ?? '').trim().toLowerCase();
    const existingStatusLower = String(existingDoc?.status ?? '').trim().toLowerCase();
    const isStatusChanging = Boolean(status !== undefined && existingDoc?.status && existingStatusLower !== requestedStatusLower);
    const isArchiveWorkflowSave =
      ARCHIVE_PREPARATION_STATUSES.has(requestedStatusLower) ||
      (status === undefined && ARCHIVE_PREPARATION_STATUSES.has(existingStatusLower));
    const allowedViaObsolete = isArchiveWorkflowSave && canObsoleteDoc;
    const allowDocContentMetadataEdits = !allowedViaObsolete || canEditDoc;

    const hasNonStatusEditFields =
      title !== undefined || content !== undefined || elements !== undefined ||
      cover_page_data !== undefined || impact !== undefined || required_approvers !== undefined;
    if (!notesOnly && hasNonStatusEditFields && !canEditDoc && !allowedViaObsolete) {
      const msg = 'Forbidden: Missing documents.edit permission';
      return res.status(403).json({ success: false, error: msg, message: msg });
    }
    if (isStatusChanging) {
      const permCheck = checkStatusTransitionPermission(req.user, 'document', existingDoc.status, status);
      if (!permCheck.allowed) {
        return res.status(403).json({ success: false, message: permCheck.message, error: permCheck.message });
      }
    } else if (!notesOnly && !canEditDoc && !allowedViaObsolete) {
      const msg = 'Forbidden: Missing documents.edit permission';
      return res.status(403).json({ success: false, error: msg, message: msg });
    }

    // State rule (same as the UI): publish only from approved, archive only from published, etc.
    const titleBeforeUpdate: string | null = title !== undefined ? (existingDoc?.title ?? null) : null;
    let statusBeforeUpdate: string | null = null;
    if (status !== undefined) {
      const currentGuardStatus = existingDoc?.status;
      statusBeforeUpdate = currentGuardStatus || null;
      if (currentGuardStatus && String(currentGuardStatus).toLowerCase() !== String(status).toLowerCase()
        && !isStatusTransitionAllowed(currentGuardStatus, status)) {
        return res.status(403).json({ success: false, error: transitionDeniedMessage(currentGuardStatus, status) });
      }
    }

    // Mandatory departments (same rule as the UI popup): sending for approval needs an approver from each of them.
    if (status === 'pending_approval') {
      const missing = await findMissingMandatoryDepartments(pool, documentId, approvers, required_approvers);
      if (missing.length > 0) {
        return res.status(400).json({ success: false, error: `Mandatory approvers missing: select an approver from ${missing.join(', ')}.`, missingDepartments: missing });
      }
    }

    // Related-documents publish gate: block when a related document is not published yet
    if (status === 'published') {
      const gate = await checkRelatedDocumentsPublishGate(pool, documentId);
      if (gate) {
        return res.status(409).json({ success: false, message: publishGateMessage(gate.blockedBy), blockedBy: gate.blockedBy });
      }
    }


    // Check if status is transitioning to an archive status - block if actively referenced
    const archiveStatuses = ['archive_draft', 'pending_archive_review', 'pending_archive_approval', 'archived'];
    if (status && archiveStatuses.includes(status)) {
      const currentDocStatus = (existingDoc?.status || '').toLowerCase();
      // Only block if we are transitioning FROM a non-archive status (e.g. published) into an archive status
      const isTransitioningToArchive = !archiveStatuses.includes(currentDocStatus);

      if (isTransitioningToArchive) {
        const [inboundRows] = await pool.query(
          `SELECT 
             r.source_type, r.source_id,
             sd.title AS doc_title, sd.status AS doc_status, sd.document_number AS doc_number,
             st.name AS temp_name, st.status AS temp_status
           FROM item_references r
           LEFT JOIN documents sd ON (r.source_type = 'document' AND r.source_id = sd.document_id)
           LEFT JOIN templates st ON (r.source_type = 'template' AND r.source_id = st.id)
           WHERE r.target_id = ?`,
          [String(documentId)]
        );

      const activeReferencing = [];
      for (const row of inboundRows) {
        if (String(row.source_id) === String(documentId)) continue;
        if (row.source_type === 'document' && row.doc_title) {
          const s = (row.doc_status || '').toLowerCase();
          if (!['archived', 'old'].includes(s)) {
            activeReferencing.push({ id: row.source_id, type: 'document', title: row.doc_title, number: row.doc_number });
          }
        } else if (row.source_type === 'template' && row.temp_name) {
          const s = (row.temp_status || '').toLowerCase();
          if (!['archived', 'old'].includes(s)) {
            activeReferencing.push({ id: row.source_id, type: 'template', title: row.temp_name, number: row.source_id });
          }
        }
      }

      if (activeReferencing.length > 0) {
        return res.status(409).json({
          success: false,
          blockedByReferences: true,
          error: 'This document cannot be archived because it is actively referenced by other documents or templates.',
          referencingItems: activeReferencing
        });
      }

      // Archive entry is blocked while a live revision of this document exists:
      // archiving the parent under an open draft would orphan it and split the chain.
      const [revChildren] = await pool.query(
        `SELECT document_id FROM documents WHERE revision_parent_id = ? AND status IN ('draft','pending_revision','pending_review','reviewed','pending_approval','approved','archive_draft','pending_archive_review','archive_reviewed','pending_archive_approval') LIMIT 1`,
        [documentId]
      );
      if (revChildren && revChildren.length > 0) {
        return res.status(409).json({
          success: false,
          message: 'Cannot archive: this document has a newer revision draft. Resolve the draft first (publish / discard / complete it) before archiving.'
        });
      }
    }
  }

    const updateParts = [];
    const params = [];

    if (title !== undefined && allowDocContentMetadataEdits) {
      const cleanTitle = typeof title === 'string' ? title.trim() : title;
      if (cleanTitle && existingDoc) {
        const orgId = existingDoc.organization_id || 1;
        const currTitle = (existingDoc.title || '').trim();
        if (cleanTitle.toLowerCase() !== currTitle.toLowerCase()) {
          let familyIds = [String(documentId)];
          const rootId = existingDoc.revision_parent_id || documentId;
          familyIds.push(String(rootId));
          try {
            const [famRows] = await pool.execute('SELECT document_id FROM documents WHERE revision_parent_id = ? OR document_id = ?', [rootId, rootId]);
            famRows.forEach((r: any) => familyIds.push(String(r.document_id)));
          } catch (_) {}
          familyIds = Array.from(new Set(familyIds));

          const placeholders = familyIds.map(() => '?').join(',');
          const [conflictRows] = await pool.execute(
            `SELECT 'template' as type FROM templates WHERE LOWER(TRIM(name)) = LOWER(?) AND organization_id = ?
             UNION ALL
             SELECT 'document' as type FROM documents WHERE LOWER(TRIM(title)) = LOWER(?) AND organization_id = ? AND document_id NOT IN (${placeholders})`,
            [cleanTitle, orgId, cleanTitle, orgId, ...familyIds]
          );
          if (conflictRows && conflictRows.length > 0) {
            return res.status(409).json({
              success: false,
              message: 'A document or template with this exact name already exists in your organization. Please choose a unique name.'
            });
          }
        }
      }
      updateParts.push('title = ?');
      params.push(title);
    }
    if (content !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('content = ?');
      params.push(safeJsonStringify(content));
    }
    if (elements !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('elements = ?');
      params.push(safeJsonStringify(elements));
    }
    let effectiveApprovers = approvers;
    if (status !== undefined && ['draft', 'pending_revision', 'pending_review', 'pending_approval', 'pending_archive_approval', 'pending_archive_review', 'archive_draft', 'archive_reviewed'].includes(status)) {
      if (effectiveApprovers === undefined && existingDoc?.approvers) {
        effectiveApprovers = existingDoc.approvers;
      }
      if (effectiveApprovers) {
        effectiveApprovers = resetWorkflowState(effectiveApprovers, status);
      }
      if (status === 'draft' || status === 'pending_revision' || status === 'archive_draft') {
        updateParts.push('progress_value = ?');
        params.push(0);
      }
    }

    if (effectiveApprovers !== undefined) {
      updateParts.push('approvers = ?');
      params.push(safeJsonStringify(effectiveApprovers));
    }
    if (required_approvers !== undefined) {
      updateParts.push('required_approvers = ?');
      params.push(safeJsonStringify(required_approvers));
    }
    if (status !== undefined) {
      updateParts.push('status = ?');
      params.push(status);
    }
    if (cover_page_data !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('cover_page_data = ?');
      params.push(safeJsonStringify(cover_page_data));
    }
    if (version !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('version = ?');
      params.push(parseInt(version, 10) || 1);
    }
    if (revision_parent_id !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('revision_parent_id = ?');
      // a document can never be its own parent
      params.push((revision_parent_id && String(revision_parent_id) !== String(documentId)) ? revision_parent_id : null);
    }
    if (impact !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('impact = ?');
      params.push(safeJsonStringify(impact));
    }
    if (notes !== undefined && (allowDocContentMetadataEdits || (canCommentDoc && String(notes ?? '') !== String(existingDoc?.notes ?? '')))) {
      updateParts.push('notes = ?');
      params.push(notes);
    }
    if (req.body.template_id !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('template_id = ?');
      params.push(req.body.template_id || null);
    }
    if (req.body.project_number !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('project_number = ?');
      params.push(req.body.project_number || null);
    }
    if (req.body.cost_center_number !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('cost_center_number = ?');
      params.push(req.body.cost_center_number || null);
    }
    if (req.body.department !== undefined && allowDocContentMetadataEdits) {
      updateParts.push('department = ?');
      params.push(req.body.department || null);
    }

    if (updateParts.length === 0) {
      return res.status(400).json({ success: false, error: 'No fields to update' });
    }

    updateParts.push('updated_at = CURRENT_TIMESTAMP');
    params.push(documentId);

    const [result] = await pool.execute(
      `UPDATE documents SET ${updateParts.join(', ')} WHERE document_id = ?`,
      params
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }
    // The document may have been created before its department was chosen: number it now when missing and a department exists.
    const effectiveDepartment = req.body.department !== undefined ? req.body.department : existingDoc?.department;
    if (!existingDoc?.document_number && effectiveDepartment) {
      await assignDocumentNumberIfMissing(pool, documentId);
    }
    if (approvers !== undefined) {
      await grantDocumentWorkflowPermissions(documentId, approvers, userId);
    }
    // Related documents (optional): replace the links of this document when the form sent a new list.
    // Published documents cannot be selected.
    const updatedRelatedDocIds = req.body.related_document_ids || req.body.relatedDocumentIds;
    if (Array.isArray(updatedRelatedDocIds)) {
      try {
        await pool.execute('DELETE FROM document_related WHERE document_id = ?', [documentId]);
        const uniqueRelated = Array.from(new Set(updatedRelatedDocIds.map(String).filter((rid: string) => rid !== String(documentId))));
        if (uniqueRelated.length > 0) {
          const placeholders = uniqueRelated.map(() => '?').join(',');
          const [targetChecks] = await pool.execute(
            `SELECT document_id, status FROM documents WHERE document_id IN (${placeholders})`,
            uniqueRelated
          );
          const statusById = new Map<string, string>(
            (targetChecks || []).map((row: any) => [String(row.document_id), String(row.status || '')])
          );
          const insertRows: any[][] = [];
          for (const rid of uniqueRelated) {
            const targetStatus = statusById.get(rid);
            if (targetStatus !== undefined && NOT_SELECTABLE_STATUSES.includes(targetStatus)) {
              console.warn(`[update_document] Skipping related doc ${rid}: published documents cannot be selected as related.`);
              continue;
            }
            insertRows.push([documentId, rid, 'pending_dependency', 1, userId]);
          }
          if (insertRows.length > 0) {
            await pool.query(
              `INSERT INTO document_related (document_id, related_document_id, relationship_type, is_sync_required, created_by)
               VALUES ?
               ON CONFLICT (document_id, related_document_id) DO UPDATE SET relationship_type = 'pending_dependency', is_sync_required = 1`,
              [insertRows]
            );
          }
        }
      } catch (relErr) {
        console.warn('[update_document] Notice updating related docs:', (relErr as Error).message);
      }
    }

    if (status === 'published') {
      await retireParentDocumentsToArchived(pool, documentId);
      await cleanPublishedDocument(pool, documentId);
    }
    if (status !== undefined) {
      await logDocumentStatusChange(logAuditEvent, pool, req, documentId, statusBeforeUpdate, status);
    }

    // A status transition already wrote its own lifecycle row above: DOCUMENT_UPDATED
    // is only for real content edits, never for lifecycle moves.
    const documentStatusChanged = status !== undefined
      && String(statusBeforeUpdate || '').toLowerCase() !== String(status || '').toLowerCase();

    if (logAuditEvent && !documentStatusChanged) {
      const finalDocTitle = title !== undefined ? title : (existingDoc?.title ?? null);
      const finalDocVersion = version !== undefined ? (parseInt(version, 10) || 1) : (existingDoc?.version ?? null);
      await logAuditEvent(pool, {
        orgId: existingDoc?.organization_id || req.user?.organization_id || req.user?.orgId,
        userId,
        actionType: 'DOCUMENT_UPDATED',
        resourceType: 'document',
        resourceId: documentId,
        documentId,
        recordTitle: finalDocTitle,
        recordVersion: finalDocVersion,
        beforeValue: title !== undefined && titleBeforeUpdate !== title ? `Title: ${titleBeforeUpdate ?? '(empty)'}` : null,
        afterValue: title !== undefined ? `Title: ${title}` : null,
        details: {
          title: title !== undefined ? title : undefined,
          status: status !== undefined ? status : undefined,
          version: version !== undefined ? version : undefined,
          updatedFields: Object.keys(req.body).filter(k => k !== 'content' && k !== 'elements')
        },
        req
      });
    }

    // Sync references asynchronously if content or elements were updated
    if (content !== undefined || elements !== undefined) {
      try {
        if (typeof syncItemReferences === 'function') {
          syncItemReferences(pool, 'document', documentId, content, elements, userId).catch(e => console.warn('Ref sync error in update_document:', e.message));
        }
      } catch (_) {}
    }

    res.json({ success: true, message: 'Document updated', documentId });
  } catch (error) {
    console.error('update_document error:', error);
    res.status(500).json({ success: false, error: 'Failed to update document' });
  }
});

app.put('/api/update_document_content/:documentId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const documentId = req.params.documentId;
    const userId = req.user!.userId;
    const { content, comments: commentsInput } = req.body;

    console.log(`[DocumentSave] Request received:`, {
      documentId,
      userId,
      hasContent: !!content,
      hasComments: !!commentsInput
    });

    // Content saves are an edit action: Temporary View users are read-only and
    // Consultants (external, never same-dept) may never edit.
    // A Consultant may only add comments: the access check asks for "comment" instead of "edit", and below only their
    // comments are kept (see isConsultantSaver).
    const isConsultantSaver = req.user!.accessLevel?.key === 'consultant';
    const canEditDoc = !isConsultantSaver && userHasPermission(req.user, 'documents.edit');
    const canCommentDoc = userHasPermission(req.user, 'documents.comment') || userHasPermission(req.user, 'documents.review');
    const isCommentOnlyMode = isConsultantSaver || (!canEditDoc && canCommentDoc);
    if (!isConsultantSaver && !canEditDoc && !canCommentDoc) {
      return res.status(403).json({ success: false, error: 'Forbidden: Missing documents.edit or documents.comment permission' });
    }
    const ok = await assertUserDocumentAccess(documentId, userId, pool, isCommentOnlyMode ? 'comment' : 'edit');
    if (!ok) return res.status(403).json({ success: false, error: 'Access denied' });

    const [rows] = await pool.execute(
      'SELECT content, elements, approvers, status, created_by FROM documents WHERE document_id = ?',
      [documentId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }
    if (isContentLocked(rows[0].status)) {
      return res.status(403).json({ success: false, error: lockedMessage(rows[0].status) });
    }

    let finalCommentsData : Record<string, any> = {};
    if (commentsInput) {
      try {
        finalCommentsData =
          typeof commentsInput === 'string' ? JSON.parse(commentsInput) : commentsInput;
      } catch (e) {
        console.error('parse commentsInput', e);
      }
    }
    // Consultant: keep ONLY the comments. Suggestions, header / footer, logo, layout and the body come from the stored
    // document, whatever the browser sent.
    if (isConsultantSaver) {
      finalCommentsData = { comments: finalCommentsData.comments };
    }

    // Parse existing DB elements for deep fallback
    let dbElements : Record<string, any> = {};
    try {
      if (rows[0].elements) {
        dbElements = typeof rows[0].elements === 'string'
          ? JSON.parse(rows[0].elements)
          : rows[0].elements;
      }
    } catch (e) {
      console.warn('Could not parse existing elements from DB:', (e as Error).message);
    }

    // Guard: Prevent saving empty content over existing non-empty content to prevent data loss
    let incomingBlocks = '';
    if (content) {
      try {
        incomingBlocks = typeof content === 'string' ? JSON.parse(content) : content;
      } catch (e) {
        incomingBlocks = content;
      }
    } else if (finalCommentsData.content) {
      incomingBlocks = finalCommentsData.content;
    }
    if (!Array.isArray(incomingBlocks) && typeof incomingBlocks !== 'string') incomingBlocks = '';

    let existingDbContent = '';
    if (rows[0].content) {
      try {
        const parsedObj = JSON.parse(rows[0].content);
        existingDbContent = parsedObj.content;
      } catch (e) {
        existingDbContent = rows[0].content;
      }
    }
    if (!existingDbContent && dbElements.content) {
      existingDbContent = dbElements.content;
    }

    if (isConsultantSaver) {
      incomingBlocks = existingDbContent; // the stored body, never the browser's copy
    }

    // Skeleton guard: an editor that has not finished loading sends an empty paragraph (`<p><br></p>`), which is
    // not "empty" for the check below. If the stored body has visible text, keep it instead of the skeleton
    // (comments and other fields in this save are still stored). See utils/editorContentGuards.ts.
    if (editorContentPlainText(incomingBlocks).length === 0 && editorContentPlainText(existingDbContent).length > 0) {
      console.warn(`[DocumentSave] Incoming body of document ${documentId} has no visible text; keeping the stored body.`);
      incomingBlocks = preferNonSkeletonEditorContent(incomingBlocks, existingDbContent) as string;
    }

    const hasDbContent = existingDbContent && (existingDbContent.length > 0 || (Array.isArray(existingDbContent) && existingDbContent.length > 0));
    const hasIncomingContent = incomingBlocks && (incomingBlocks.length > 0 || (Array.isArray(incomingBlocks) && incomingBlocks.length > 0));

    if (hasDbContent && !hasIncomingContent) {
      console.warn(`[DocumentSave] Rejecting empty save payload for document ${documentId} to prevent data loss.`);
      return res.status(400).json({ success: false, error: 'Rejecting empty save payload to prevent data loss' });
    }

    // Merge logic: use incoming data if present and not "empty", otherwise fall back to DB
    const updatedCommentsData = {
      content: hasIncomingContent ? incomingBlocks : (existingDbContent || ''),
      comments: finalCommentsData.comments || dbElements.comments || [],
      suggestions: finalCommentsData.suggestions || dbElements.suggestedEdits || [],
      references: finalCommentsData.references || dbElements.references || [],
      manualReferences: finalCommentsData.manualReferences || dbElements.manualReferences || [],
      headerHTML: (finalCommentsData.headerHTML && finalCommentsData.headerHTML.trim()) ? finalCommentsData.headerHTML : (dbElements.headerHTML || ''),
      footerHTML: (finalCommentsData.footerHTML && finalCommentsData.footerHTML.trim()) ? finalCommentsData.footerHTML : (dbElements.footerHTML || ''),
      logo: finalCommentsData.logo ? finalCommentsData.logo : (dbElements.logo || null),
      logoText: (finalCommentsData.logoText && finalCommentsData.logoText.trim()) ? finalCommentsData.logoText : (dbElements.logoText || ''),
      logoTextRight: (finalCommentsData.logoTextRight && finalCommentsData.logoTextRight.trim()) ? finalCommentsData.logoTextRight : (dbElements.logoTextRight || ''),
      orientation: finalCommentsData.orientation || dbElements.orientation || 'portrait',
      paperSize: finalCommentsData.paperSize || dbElements.paperSize || 'A4',
      pagesState: finalCommentsData.pagesState || dbElements.pagesState || null,
      lastModified: new Date().toISOString(),
      lastModifiedBy: userId
    };

    const newElements = {
      ...dbElements,
      comments: updatedCommentsData.comments,
      suggestedEdits: updatedCommentsData.suggestions,
      references: updatedCommentsData.references,
      manualReferences: updatedCommentsData.manualReferences,
      headerHTML: updatedCommentsData.headerHTML,
      footerHTML: updatedCommentsData.footerHTML,
      logo: updatedCommentsData.logo,
      logoText: updatedCommentsData.logoText,
      logoTextRight: updatedCommentsData.logoTextRight,
      orientation: updatedCommentsData.orientation || dbElements.orientation || 'portrait',
      paperSize: updatedCommentsData.paperSize || dbElements.paperSize || 'A4',
      pagesState: updatedCommentsData.pagesState || dbElements.pagesState || null,
      content: updatedCommentsData.content
    };

    const contentJsonString = JSON.stringify({ content: incomingBlocks.length > 0 ? incomingBlocks : updatedCommentsData.content });

    let dbApprovers = rows[0].approvers;
    let dbStatus = rows[0].status;
    let shouldUpdateApprovers = false;

    const stripHtml = (html: any) => {
      if (!html) return '';
      return html
        .replace(/<\/?[p|div|br|tr|td|li][^>]*>/gi, ' ')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    };

    let dbContent = '';
    if (rows[0].content) {
      try {
        const parsed = JSON.parse(rows[0].content);
        dbContent = typeof parsed.content === 'string' ? parsed.content : JSON.stringify(parsed.content || '');
      } catch (e) {
        dbContent = typeof rows[0].content === 'string' ? rows[0].content : JSON.stringify(rows[0].content || '');
      }
    }
    const incomingContent = content || updatedCommentsData.content || '';
    const incomingContentStr = typeof incomingContent === 'string' ? incomingContent : JSON.stringify(incomingContent);
    const isContentModified = stripHtml(incomingContentStr) !== stripHtml(dbContent);

    if (isCommentOnlyMode && !isConsultantSaver && isContentModified) {
      return res.status(403).json({ success: false, error: 'Forbidden: Editing document content requires documents.edit permission' });
    }
    if (isCommentOnlyMode && !isConsultantSaver) {
      updatedCommentsData.headerHTML = dbElements.headerHTML || '';
      updatedCommentsData.footerHTML = dbElements.footerHTML || '';
      updatedCommentsData.logo = dbElements.logo || null;
      updatedCommentsData.logoText = dbElements.logoText || '';
      updatedCommentsData.logoTextRight = dbElements.logoTextRight || '';
      updatedCommentsData.orientation = dbElements.orientation || 'portrait';
      updatedCommentsData.paperSize = dbElements.paperSize || 'A4';
      updatedCommentsData.pagesState = dbElements.pagesState || null;
      updatedCommentsData.references = dbElements.references || [];
      updatedCommentsData.manualReferences = dbElements.manualReferences || [];
      newElements.headerHTML = updatedCommentsData.headerHTML;
      newElements.footerHTML = updatedCommentsData.footerHTML;
      newElements.logo = updatedCommentsData.logo;
      newElements.logoText = updatedCommentsData.logoText;
      newElements.logoTextRight = updatedCommentsData.logoTextRight;
      newElements.orientation = updatedCommentsData.orientation;
      newElements.paperSize = updatedCommentsData.paperSize;
      newElements.pagesState = updatedCommentsData.pagesState;
      newElements.references = updatedCommentsData.references;
      newElements.manualReferences = updatedCommentsData.manualReferences;
    }

    const commentsOrSuggestionsModified =
      commentActivitySignature(dbElements.comments, dbElements.suggestedEdits) !==
      commentActivitySignature(updatedCommentsData.comments, updatedCommentsData.suggestions);
    if (!canCommentDoc && commentsOrSuggestionsModified) {
      return res.status(403).json({ success: false, error: 'Forbidden: Modifying comments or suggestions requires documents.comment permission' });
    }

    // Review stage (client sheet rows 27 and 28): who saved, and is that person an assigned reviewer of this document?
    let saverEmail: string | null = null;
    try {
      const [saverRows] = await pool.execute('SELECT email FROM users WHERE id = ?', [userId]);
      if (saverRows && saverRows.length > 0) saverEmail = saverRows[0].email;
    } catch (err) {
      console.error('email fetch', err);
    }

    // Row 28: while the document is in review only an assigned reviewer may change its content.
    if (isContentModified && !canChangeContentInReview({
      status: dbStatus,
      workflowRaw: dbApprovers,
      userId,
      email: saverEmail,
      isAuthor: String(rows[0].created_by) === String(userId)
    })) {
      return res.status(403).json({ success: false, error: 'Only an assigned reviewer can edit this document while it is in review' });
    }

    // Row 27: an assigned reviewer who comments, replies, resolves or suggests after "reviewed" must review again,
    // just like when the content changes.
    const reviewerChangedComments =
      isAssignedReviewer(dbApprovers, userId, saverEmail) &&
      commentsOrSuggestionsModified;

    // Auto-revert reviewers (client's updated code): only when the content really changed (or a reviewer commented, see
    // above) AND the document is already "reviewed". Then EVERY reviewer who had marked it reviewed goes back to pending (no matter who edited), and the
    // document goes back to "pending_review" so it is reviewed again. Approval statuses are never touched here.
    if (dbApprovers && (isContentModified || reviewerChangedComments) && dbStatus === 'reviewed') {
      try {
        let parsedApprovers = typeof dbApprovers === 'string' ? JSON.parse(dbApprovers) : dbApprovers;
        let modified = false;

        if (parsedApprovers.reviewers && Array.isArray(parsedApprovers.reviewers)) {
          parsedApprovers.reviewers = parsedApprovers.reviewers.map((reviewer: any) => {
            const isReviewed = reviewer.status && reviewer.status.toLowerCase() === 'reviewed';
            if (isReviewed) {
              console.log(`[DocumentSave] REVERTING status for reviewer ${reviewer.email || reviewer.name} from 'reviewed' to 'pending' due to content modification`);
              modified = true;
              return { ...reviewer, status: 'pending' };
            }
            return reviewer;
          });
        }

        if (modified) {
          dbApprovers = JSON.stringify(parsedApprovers);
          shouldUpdateApprovers = true;
          console.log(`[DocumentSave] REVERTING overall status from 'reviewed' to 'pending_review' due to content modification`);
          dbStatus = 'pending_review';
        }
      } catch (e) {
        console.warn('approvers parse', e);
      }
    }

    console.log(`[DocumentSave] Final state to save:`, {
      shouldUpdateApprovers,
      dbStatus,
      modified: !!shouldUpdateApprovers
    });

    let result;
    if (shouldUpdateApprovers) {
      [result] = await pool.execute(
        'UPDATE documents SET content = ?, elements = ?, approvers = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?',
        [contentJsonString, JSON.stringify(newElements), dbApprovers, dbStatus, documentId]
      );
    } else {
      [result] = await pool.execute(
        'UPDATE documents SET content = ?, elements = ?, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?',
        [contentJsonString, JSON.stringify(newElements), documentId]
      );
    }

    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }

    // Sync references asynchronously
    try {
      if (typeof syncItemReferences === 'function') {
        syncItemReferences(pool, 'document', documentId, contentJsonString, newElements, userId).catch(e => console.warn('Ref sync error:', e.message));
      }
    } catch (_) {}

    if (logAuditEvent) {
      await logAuditEvent(pool, {
        orgId: req.user?.organization_id || req.user?.orgId,
        userId,
        actionType: 'DOCUMENT_UPDATED',
        resourceType: 'document',
        resourceId: documentId,
        documentId,
        details: {
          action: 'content_saved',
          status: dbStatus,
          isContentModified,
          approversUpdated: shouldUpdateApprovers
        },
        req
      });
    }

    res.json({
      success: true,
      message: 'Document content updated',
      documentId,
      status: dbStatus,
      template_approvers: typeof dbApprovers === 'string' ? JSON.parse(dbApprovers) : dbApprovers,
      savedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('update_document_content error:', error);
    res.status(500).json({ success: false, error: 'Failed to update document content' });
  }
});


// ============================================================================
// INTEGRATED NEW FRONTEND UI API ENDPOINTS (PART 4 CONTROLLED INTEGRATION)
// ============================================================================

// PHASE 2: Document & Template Pinning
app.patch('/api/documents/:id/pin', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    const itemId = req.params.id;

    // Scoped users get an explicit 403 (for consistency with favorite): pinning
    // is not a scoped action, even on the bound document.
    if (await getRestrictedDocScope(userId)) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const isAuthorized = await assertUserDocumentAccess(itemId, userId);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    // user_pins.item_id is an integer column while document ids are UUID text:
    // compare as text (same as the trending fix) and only write back numeric ids,
    // so a UUID item answers 400 instead of crashing with a 500.
    const pinId = String(itemId);
    const [existing] = await pool.execute(
      'SELECT id FROM user_pins WHERE user_id = ? AND item_type = ? AND item_id::TEXT = ?',
      [userId, 'document', pinId]
    );

    let is_pinned = false;
    if (existing.length > 0) {
      await pool.execute(
        'DELETE FROM user_pins WHERE user_id = ? AND item_type = ? AND item_id::TEXT = ?',
        [userId, 'document', pinId]
      );
      is_pinned = false;
    } else {
      if (!/^\d+$/.test(pinId)) {
        return res.status(400).json({ success: false, error: 'Only items with numeric ids can be pinned' });
      }
      await pool.execute(
        'INSERT IGNORE INTO user_pins (user_id, item_type, item_id) VALUES (?, ?, ?)',
        [userId, 'document', pinId]
      );
      is_pinned = true;
    }
    res.json({ success: true, is_pinned });
  } catch (error) {
    console.error('Error toggling document pin:', error);
    res.status(500).json({ success: false, error: 'Failed to toggle pin' });
  }
});

// PHASE 3: Document & Template Progress Sliders
app.patch('/api/documents/:id/progress', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId || req.user?.id;

    // Progress is an edit action, not a read: scoped roles (Temporary View
    // read-only, Consultant never-edits) are denied here and the deny wins even
    // when a second role would otherwise grant access.
    const isAuthorized = await assertUserDocumentAccess(id, userId, pool, 'edit');
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const rawVal = req.body?.progress_value !== undefined ? req.body.progress_value : req.body?.progress;
    const val = Math.min(100, Math.max(0, parseInt(rawVal, 10) || 0));

    console.log(`📥 [PATCH /api/documents/${id}/progress] Setting progress_value to ${val}% (raw body:`, req.body, `)`);
    await pool.execute('UPDATE documents SET progress_value = ? WHERE document_id = ?', [val, id]);
    res.json({ success: true, progress_value: val });
  } catch (error) {
    console.error('❌ Error updating document progress:', error);
    res.status(500).json({ success: false, error: 'Failed to update progress' });
  }
});

// Remove / Delete Document (Soft delete if active/draft, or hard delete if draft)
app.delete('/api/remove_document/:documentId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { documentId } = req.params;
    const userId = req.user?.userId || req.user?.id;

    const [docs] = await pool.execute('SELECT organization_id, title, status FROM documents WHERE document_id = ?', [documentId]);
    if (!docs || docs.length === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }

    const doc = docs[0];
    // Order: 1) Non-published? 2) Ownership? 3) Permission (documents.delete)?
    const deleteOrder = await enforceDeleteOrWithdrawOrder({
      user: req.user,
      entityKind: 'document',
      mode: 'delete',
      currentStatus: doc.status,
      checkOwnership: () => assertUserDocumentAccess(documentId, userId, pool, 'delete'),
    });
    if (!deleteOrder.allowed) {
      return res.status(403).json({ success: false, error: deleteOrder.message, message: deleteOrder.message });
    }

    // "Delete" only archives: the item leaves the Draft/In Progress lists and shows in the Archived tab.
    await pool.execute('UPDATE documents SET status = "archived", updated_at = CURRENT_TIMESTAMP WHERE document_id = ?', [documentId]);

    if (logAuditEvent) {
      await logAuditEvent(pool, {
        orgId: doc.organization_id || req.user?.organization_id || 1,
        userId,
        actionType: 'DOCUMENT_DELETED',
        resourceType: 'document',
        resourceId: documentId,
        documentId,
        details: {
          title: doc.title,
          previousStatus: doc.status,
          newStatus: 'archived'
        },
        req
      });
    }

    res.json({ success: true, message: 'Document removed successfully', documentId });
  } catch (error) {
    console.error('Error removing document:', error);
    res.status(500).json({ success: false, error: 'Failed to remove document' });
  }
});

// Restore Document
app.put('/api/restore_document/:documentId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { documentId } = req.params;
    const userId = req.user?.userId || req.user?.id;

    const isAuthorized = await assertUserDocumentAccess(documentId, userId, pool, 'write');
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied to restore document' });
    }

    const [docs] = await pool.execute('SELECT organization_id, title, status, approvers FROM documents WHERE document_id = ?', [documentId]);
    if (!docs || docs.length === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }

    const doc = docs[0];
    const docStatusLower = String(doc.status || '').toLowerCase();
    const canRestoreStatus =
      docStatusLower === 'archived' || docStatusLower === 'old'
        ? userHasPermission(req.user, 'documents.obsolete') || userHasPermission(req.user, 'documents.edit')
        : userHasPermission(req.user, 'documents.delete') || userHasPermission(req.user, 'documents.edit');
    if (!canRestoreStatus) {
      return res.status(403).json({ success: false, error: 'Forbidden: Missing permission to restore document' });
    }
    const cleanedApprovers = doc.approvers ? JSON.stringify(resetWorkflowState(doc.approvers, 'draft')) : null;
    if (cleanedApprovers) {
      await pool.execute('UPDATE documents SET status = "draft", approvers = ?, progress_value = 0, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?', [cleanedApprovers, documentId]);
    } else {
      await pool.execute('UPDATE documents SET status = "draft", progress_value = 0, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?', [documentId]);
    }

    if (logAuditEvent) {
      await logAuditEvent(pool, {
        orgId: doc.organization_id || req.user?.organization_id || 1,
        userId,
        actionType: 'DOCUMENT_RESTORED',
        resourceType: 'document',
        resourceId: documentId,
        documentId,
        details: {
          title: doc.title,
          previousStatus: doc.status,
          newStatus: 'draft'
        },
        req
      });
    }

    res.json({ success: true, message: 'Document restored successfully', documentId });
  } catch (error) {
    console.error('Error restoring document:', error);
    res.status(500).json({ success: false, error: 'Failed to restore document' });
  }
});

// PHASE 4: Document & Template Notes REST Endpoints
app.get('/api/documents/:id/notes', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId || req.user?.id;

    const isAuthorized = await assertUserDocumentAccess(id, userId);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const [rows] = await pool.execute(
      `SELECT n.*, CONCAT(u.first_name, ' ', u.last_name) AS user_name, u.email AS user_email
       FROM notes n 
       LEFT JOIN users u ON n.user_id = u.id 
       WHERE n.document_id = ? 
       ORDER BY n.created_at ASC`,
      [id]
    );
    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Error fetching document notes:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch notes' });
  }
});

app.post('/api/documents/:id/notes', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId || req.user?.id;
    const { content, isPrivate } = req.body || {};

    const canCommentDoc = userHasPermission(req.user, 'documents.comment') || userHasPermission(req.user, 'documents.review');
    if (!canCommentDoc || req.user?.accessLevel?.key === 'temporary_view') {
      return res.status(403).json({ success: false, error: 'Forbidden: Missing documents.comment permission' });
    }

    // Notes are open to everybody who may see the document and holds documents.comment permission.
    const isAuthorized = await assertUserDocumentAccess(id, userId, pool, 'comment');
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const [lockRows] = await pool.execute('SELECT status FROM documents WHERE document_id = ?', [id]);
    if (isArchivedStatus(lockRows?.[0]?.status)) return res.status(403).json({ success: false, error: lockedMessage(lockRows[0].status) });

    if (!content) {
      return res.status(400).json({ success: false, error: 'Note content is required' });
    }

    const [result] = await pool.execute(
      'INSERT INTO notes (user_id, document_id, content, is_private) VALUES (?, ?, ?, ?)',
      [userId, id, content, isPrivate ? 1 : 0]
    );

    res.json({ success: true, noteId: result.insertId });
  } catch (error) {
    console.error('Error adding document note:', error);
    res.status(500).json({ success: false, error: 'Failed to add note' });
  }
});

// PHASE 5: Task Filters & Task Comments (from Intern taskModel.js)
// PHASE 6: Audit Trail Endpoints
app.get('/api/logs', authenticateToken, async (req: Request, res: Response) => {
  try {
    if (!userHasPermission(req.user, 'audit.view')) {
      return res.status(403).json({ success: false, error: 'Forbidden: Missing audit.view permission' });
    }
    const orgId = req.user?.organization_id || req.user?.orgId;
    if (!orgId) {
      return res.json({ success: true, data: [] });
    }

    const [logs] = await pool.execute(
      `SELECT a.id, a.organization_id, a.user_id, a.action_type, a.resource_type, a.resource_id, a.document_id, a.details, a.created_at, a.ip_address, a.user_agent, a.status, a.user_role,
              a.timestamp_utc, a.actor_user_id, a.actor_full_name_snapshot, a.actor_email_snapshot, a.actor_emp_id_snapshot,
              a.action, a.before_status, a.after_status, a.before_value, a.after_value,
              a.record_type, a.record_id, a.record_title_snapshot, a.record_version_snapshot,
              COALESCE(NULLIF(TRIM(a.user_name), ''), NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), a.user_email, u.email, 'System') AS user_name,
              COALESCE(NULLIF(TRIM(a.user_name), ''), NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), a.user_email, u.email, 'System') AS name,
              COALESCE(NULLIF(TRIM(a.user_email), ''), u.email, '') AS user_email,
              COALESCE(NULLIF(TRIM(a.user_email), ''), u.email, '') AS email,
              u.first_name, u.last_name, u.employee_number,
              d.document_number, d.title AS document_title, d.version AS document_version
       FROM audittrail a 
       LEFT JOIN users u ON a.user_id = u.id 
       LEFT JOIN documents d ON a.document_id = d.document_id
       WHERE a.organization_id = ?
       ORDER BY a.created_at DESC LIMIT 3000`,
      [orgId]
    );
    // Only the client's actions are shown (Approval, Approved, Published, ...); other rows stay stored but hidden.
    const labels = new Map<string, string>(CLIENT_AUDIT_ACTIONS.map((a) => [a.key, a.label]));
    const shown = [];
    for (const row of logs) {
      const clientAction = clientActionOf(row.action_type, row.details);
      if (!clientAction) continue;
      shown.push({ ...row, client_action: clientAction, client_action_label: labels.get(clientAction) });
      if (shown.length >= 1000) break;
    }
    res.json({ success: true, data: shown });
  } catch (error) {
    console.error('Error fetching audit logs:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch audit logs' });
  }
});

// One document's own history: every step of its life (Created ... Published) with who did it, their role and
// BEFORE -> AFTER, plus a check that the steps can be walked backwards without a gap.
app.get('/api/audit/document/:documentId/history', authenticateToken, async (req: Request, res: Response) => {
  try {
    const orgId = req.user?.organization_id || req.user?.orgId;
    const userId = req.user?.userId || req.user?.id;
    const { documentId } = req.params;
    const scope = await getRestrictedDocScope(userId, req.user);
    const canAuditAll = !scope && userHasPermission(req.user, 'audit.view');
    const canReadDocs =
      userHasPermission(req.user, 'documents.view') ||
      (scope?.kind === 'temporary_view' && userHasPermission(req.user, 'documents.file_access'));
    if (!canAuditAll && !canReadDocs) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }
    if (!canAuditAll) {
      let ok = await assertUserDocumentAccess(documentId, userId, pool, 'read');
      if (!ok && !scope) {
        const [pubRows] = await pool.execute('SELECT organization_id, status FROM documents WHERE document_id = ?', [documentId]);
        const status = String(pubRows?.[0]?.status || '').toLowerCase();
        ok = Boolean(pubRows?.[0]) && String(pubRows[0].organization_id) === String(orgId) && ['published', 'revised', 'active'].includes(status);
      }
      if (!ok) {
        return res.status(403).json({ success: false, error: 'Access denied' });
      }
    }
    const [docRows] = await pool.execute(
      'SELECT document_id, title, document_number, version, status FROM documents WHERE document_id = ? AND organization_id = ?',
      [documentId, orgId]
    );
    if (!docRows.length) return res.status(404).json({ success: false, error: 'Document not found' });
    const [rows] = await pool.execute(
      `SELECT a.id, a.user_id, a.user_role, a.action_type, a.details, a.created_at,
              a.timestamp_utc, a.action, a.before_status, a.after_status, a.before_value, a.after_value,
              a.record_title_snapshot, a.record_version_snapshot,
              COALESCE(a.actor_emp_id_snapshot, u.employee_number) AS employee_number,
              COALESCE(NULLIF(TRIM(a.user_name), ''), NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), a.user_email, u.email, 'System') AS user_name
       FROM audittrail a LEFT JOIN users u ON a.user_id = u.id
       WHERE a.organization_id = ? AND a.document_id = ?
       ORDER BY a.created_at ASC, a.id ASC`,
      [orgId, documentId]
    );
    const history = [];
    for (const row of rows) {
      const step = lifecycleStepOf(row.action_type, row.details);
      if (!step) continue;
      let details: Record<string, any> = {};
      try { details = typeof row.details === 'string' ? JSON.parse(row.details) : (row.details || {}); } catch (_) { details = {}; }
      history.push({
        id: row.id,
        step,
        created_at: row.created_at,
        timestamp_utc: row.timestamp_utc ?? null,
        user_id: row.user_id,
        user_name: row.user_name,
        user_role: row.user_role,
        employee_number: row.employee_number,
        version: row.record_version_snapshot ?? details.version ?? docRows[0].version,
        before: row.before_status ?? details.oldStatus ?? null,
        after: row.after_status ?? details.newStatus ?? details.status ?? null,
        department: details.department ?? null
      });
    }
    const sequence = checkLifecycleSequence(history.map((h) => h.step));
    res.json({ success: true, data: { document: docRows[0], history, sequence } });
  } catch (error) {
    console.error('Error fetching document audit history:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch document history' });
  }
});

app.get('/api/summary', authenticateToken, async (req: Request, res: Response) => {
  try {
    const orgId = req.user?.organization_id || req.user?.orgId;
    // Auditor / Consultant never get org-wide stats: only activity on their bound
    // document (nothing at all when unbound or, for the Consultant, after approval).
    const scope = await getRestrictedDocScope(req.user?.userId || req.user?.id);
    if (scope) {
      const docs = await getScopedBoundDocuments(scope, orgId, req.user?.userId || req.user?.id);
      if (!docs.length) {
        return res.json({
          success: true,
          data: {
            summary: { total_actions: 0, actions_last_7_days: 0, actions_last_30_days: 0 },
            topUsers: [],
            topActions: [],
            topItems: [],
          }
        });
      }
      const docIds = docs.map((doc) => String(doc.document_id));
      const placeholders = docIds.map(() => '?').join(', ');
      const [summaryRows] = await pool.execute(
        `SELECT
          COUNT(*) AS total_actions,
          SUM(CASE WHEN a.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS actions_last_7_days,
          SUM(CASE WHEN a.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) AS actions_last_30_days
         FROM audittrail a
         WHERE a.document_id IN (${placeholders})`,
        docIds
      );
      const [topItems] = await pool.execute(
        `SELECT COALESCE(a.document_id, '') AS item_id,
                COALESCE(d.title, '') AS item_title,
                'Document' AS item_type,
                COUNT(*) AS actions
         FROM audittrail a
         LEFT JOIN documents d ON a.document_id = d.document_id
         WHERE a.document_id IN (${placeholders})
         GROUP BY item_id, item_title, item_type
         ORDER BY actions DESC
         LIMIT 5`,
        docIds
      );
      return res.json({
        success: true,
        data: {
          summary: summaryRows[0] || { total_actions: 0, actions_last_7_days: 0, actions_last_30_days: 0 },
          topUsers: [],
          topActions: [],
          topItems,
        }
      });
    }

    const [summaryRows] = await pool.execute(
      `SELECT
        COUNT(*) AS total_actions,
        SUM(CASE WHEN a.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS actions_last_7_days,
        SUM(CASE WHEN a.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) AS actions_last_30_days
       FROM audittrail a
       ${orgId ? 'WHERE a.organization_id = ?' : ''}`,
      orgId ? [orgId] : []
    );

    const [topUsers] = await pool.execute(
      `SELECT a.user_id,
              CONCAT(u.first_name, ' ', u.last_name) AS name,
              u.email,
              COUNT(*) AS actions
       FROM audittrail a
       LEFT JOIN users u ON a.user_id = u.id
       ${orgId ? 'WHERE a.organization_id = ?' : ''}
       GROUP BY a.user_id, u.first_name, u.last_name, u.email
       ORDER BY actions DESC
       LIMIT 5`,
      orgId ? [orgId] : []
    );

    const [topActions] = await pool.execute(
      `SELECT a.action_type,
              COUNT(*) AS count
       FROM audittrail a
       ${orgId ? 'WHERE a.organization_id = ?' : ''}
       GROUP BY a.action_type
       ORDER BY count DESC
       LIMIT 5`,
      orgId ? [orgId] : []
    );

    const [topItems] = await pool.execute(
      `SELECT COALESCE(a.document_id, '') AS item_id,
              COALESCE(d.title, t.name, '') AS item_title,
              CASE WHEN d.document_id IS NOT NULL THEN 'Document' WHEN t.id IS NOT NULL THEN 'Template' ELSE 'Unknown' END AS item_type,
              COUNT(*) AS actions
       FROM audittrail a
       LEFT JOIN documents d ON a.document_id = d.document_id
       LEFT JOIN templates t ON a.document_id = t.id
       ${orgId ? 'WHERE a.organization_id = ?' : ''}
       GROUP BY item_id, item_title, item_type
       ORDER BY actions DESC
       LIMIT 5`,
      orgId ? [orgId] : []
    );

    res.json({
      success: true,
      data: {
        summary: summaryRows[0] || { total_actions: 0, actions_last_7_days: 0, actions_last_30_days: 0 },
        topUsers,
        topActions,
        topItems,
      }
    });
  } catch (error) {
    console.error('Error fetching audit summary:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch audit summary' });
  }
});

app.get('/api/export-csv', authenticateToken, exportLimiter || ((req: Request, res: Response, next: NextFunction) => next()), async (req: Request, res: Response) => {
  try {
    // Scoped deny wins even when a second role grants the export permission:
    // Temporary View and Consultant users never export. documents.view alone
    // never grants export.
    if (await getRestrictedDocScope(req.user!.userId || req.user!.id)) {
      return res.status(403).send('Access denied');
    }
    const orgId = req.user?.organization_id || req.user?.orgId;

    const [logs] = await pool.execute(
      `SELECT a.*, u.first_name, u.last_name, u.email, u.employee_number,
              d.title AS document_title, d.document_number,
              t.name AS template_name
       FROM audittrail a
       LEFT JOIN users u ON a.user_id = u.id
       LEFT JOIN documents d ON a.document_id = d.document_id
       LEFT JOIN templates t ON a.document_id = t.id
       ${orgId ? 'WHERE a.organization_id = ?' : ''}
       ORDER BY a.created_at DESC`,
      orgId ? [orgId] : []
    );

    let csv = 'Time,User Name,Employee Number,Email,Action,Document Number,Item Title,Details\n';
    logs.filter((row: any) => clientActionOf(row.action_type, row.details)).forEach((row: any) => {
      const userName = row.first_name ? `${row.first_name} ${row.last_name}` : 'System';
      const details = (row.details || '').replace(/"/g, '""');
      const itemTitle = row.document_title || row.template_name || '';
      csv += `"${row.created_at}","${userName}","${row.employee_number || ''}","${row.email || ''}","${row.action_type}","${row.document_number || row.document_id || ''}","${itemTitle}","${details}"\n`;
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="audit_trail_report.csv"');
    res.status(200).send(csv);
  } catch (error) {
    console.error('Error exporting audit logs CSV:', error);
    res.status(500).send('CSV Generation Failed');
  }
});

// PHASE 7: Trending Analytics (Extracted from Intern's trendingService.js)
app.get('/api/trending', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    const organizationId = req.user?.organization_id || req.user?.orgId || 1;
    // Auditor sees ONLY the assigned published documents (never Templates, In Progress
    // or Archived); Consultant sees ONLY the bound in-review documents (nothing after approval).
    const scope = await getRestrictedDocScope(userId);
    if (scope) {
      const docs = await getScopedBoundDocuments(scope, organizationId, userId);
      const items = [];
      for (const doc of docs) {
        const [scopedPins] = await pool.execute(
          'SELECT 1 FROM user_pins WHERE user_id = ? AND item_type = ? AND item_id::TEXT = ?',
          [userId, 'document', String(doc.document_id)]
        );
        items.push({
          id: doc.document_id,
          title: doc.title || 'Untitled Document',
          type: 'Draft',
          status: doc.status || 'Draft',
          timestamp: doc.created_at,
          is_favorite: scopedPins.length > 0,
          teamMembers: [{ userId: doc.created_by, name: 'Author', initials: 'AU', color: 'bg-cyan-600' }]
        });
      }
      return res.json({ success: true, data: items });
    }
    const { search, type, status, favoritesOnly } = req.query || {};

    const normalizedType = String(type || 'All').trim();
    const searchTerm = String(search || '').trim();

    const documentWhere = ['1=1'];
    const documentParams = [];
    if (organizationId) {
      documentWhere.push('organization_id = ?');
      documentParams.push(organizationId);
    }
    if (searchTerm) {
      documentWhere.push('title LIKE ?');
      documentParams.push(`%${searchTerm}%`);
    }

    const templateWhere = ['1=1'];
    const templateParams = [];
    if (organizationId) {
      templateWhere.push('organization_id = ?');
      templateParams.push(organizationId);
    }
    if (searchTerm) {
      templateWhere.push('name LIKE ?');
      templateParams.push(`%${searchTerm}%`);
    }

    let documentRows = [];
    let templateRows = [];

    if (normalizedType !== 'Template') {
      const documentQuery = `SELECT document_id AS id, title, 'document' AS item_type, status, created_at, updated_at, created_by FROM documents WHERE ${documentWhere.join(' AND ')} ORDER BY created_at DESC LIMIT 50`;
      [documentRows] = await pool.execute(documentQuery, documentParams);
    }

    if (normalizedType !== 'Draft') {
      const templateQuery = `SELECT id, name AS title, 'template' AS item_type, status, created_at, updated_at, created_by FROM templates WHERE ${templateWhere.join(' AND ')} ORDER BY created_at DESC LIMIT 50`;
      [templateRows] = await pool.execute(templateQuery, templateParams);
    }

    const [pinRows] = await pool.execute(
      'SELECT item_type, item_id FROM user_pins WHERE user_id = ? AND item_type IN (?, ?)',
      [userId, 'document', 'template']
    );
    const favoriteSet = new Set(pinRows.map((row: any) => `${row.item_type}:${row.item_id}`));

    const combinedItems = [
      ...documentRows.map((row: any) => ({
        id: row.id,
        title: row.title || 'Untitled Document',
        type: 'Draft',
        status: row.status || 'Draft',
        timestamp: row.created_at,
        is_favorite: favoriteSet.has(`document:${row.id}`),
        teamMembers: [{ userId: row.created_by, name: 'Author', initials: 'AU', color: 'bg-cyan-600' }]
      })),
      ...templateRows.map((row: any) => ({
        id: row.id,
        title: row.title || 'Untitled Template',
        type: 'Template',
        status: row.status || 'Published',
        timestamp: row.created_at,
        is_favorite: favoriteSet.has(`template:${row.id}`),
        teamMembers: [{ userId: row.created_by, name: 'Author', initials: 'AU', color: 'bg-violet-600' }]
      }))
    ].sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

    const finalItems = favoritesOnly === 'true'
      ? combinedItems.filter(item => item.is_favorite)
      : combinedItems;

    res.json({ success: true, data: finalItems });
  } catch (error) {
    console.error('Error fetching trending items:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch trending items' });
  }
});

app.post('/api/trending/favorite', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    const { itemType, itemId } = req.body || {};

    if (!itemType || !itemId) {
      return res.status(400).json({ success: false, message: 'itemType and itemId are required' });
    }

    // Temporary View (read-only) and Consultant (external, scoped to one document)
    // users never pin items.
    if (await getRestrictedDocScope(userId)) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const normalizedType = String(itemType).trim().toLowerCase();
    // user_pins.item_id is an integer column while document ids are UUID text:
    // compare as text so UUID items never crash the query, and only write back
    // numeric ids so a UUID item answers 400 instead of crashing with a 500.
    const favoriteId = String(itemId);
    const [existingRows] = await pool.execute(
      'SELECT 1 FROM user_pins WHERE user_id = ? AND item_type = ? AND item_id::TEXT = ?',
      [userId, normalizedType, favoriteId]
    );

    if (existingRows.length > 0) {
      await pool.execute('DELETE FROM user_pins WHERE user_id = ? AND item_type = ? AND item_id::TEXT = ?', [userId, normalizedType, favoriteId]);
      return res.json({ success: true, data: { is_favorite: false } });
    }

    if (!/^\d+$/.test(favoriteId)) {
      return res.status(400).json({ success: false, message: 'Only items with numeric ids can be pinned' });
    }
    await pool.execute('INSERT IGNORE INTO user_pins (user_id, item_type, item_id) VALUES (?, ?, ?)', [userId, normalizedType, favoriteId]);
    return res.json({ success: true, data: { is_favorite: true } });
  } catch (error) {
    console.error('Error toggling favorite:', error);
    res.status(500).json({ success: false, message: 'Failed to update favorite state' });
  }
});

// ==================== Document Impact Comments Endpoints ====================
app.get('/api/documents/:id/impact-comments', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId || req.user?.id;
    // No same-organization fallback: only users with document access may read impact
    // comments. Temporary View users see only the bound published document and
    // Consultants only the bound in-review document (both enforced inside the check).
    const isAuthorized = await assertUserDocumentAccess(id, userId, pool, 'read');
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const [rows] = await pool.execute(
      'SELECT impact FROM documents WHERE document_id = ?',
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }

    let impact = null;
    try {
      impact = typeof rows[0].impact === 'string' ? JSON.parse(rows[0].impact) : rows[0].impact;
    } catch (e) {
      impact = {};
    }

    const comments = (impact && Array.isArray(impact.comments)) ? impact.comments : [];
    res.json({ success: true, data: comments });
  } catch (error) {
    console.error('Error fetching document impact comments:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch impact comments' });
  }
});

app.post('/api/documents/:id/impact-comments', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId || req.user?.id;
    // Impact comments are a comment action: Temporary View users are read-only.
    // No same-organization fallback: Consultants may comment only on the bound
    // in-review document (403 on non-bound docs and after approval).
    const isAuthorized = await assertUserDocumentAccess(id, userId, pool, 'comment');
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const [lockRows] = await pool.execute('SELECT status FROM documents WHERE document_id = ?', [id]);
    if (isArchivedStatus(lockRows?.[0]?.status)) return res.status(403).json({ success: false, error: lockedMessage(lockRows[0].status) });

    const { comment, comments: fullCommentsList } = req.body || {};

    const [rows] = await pool.execute(
      'SELECT impact FROM documents WHERE document_id = ?',
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }

    let impact = null;
    try {
      impact = typeof rows[0].impact === 'string' ? JSON.parse(rows[0].impact) : rows[0].impact;
    } catch (e) {
      impact = {};
    }
    if (!impact || typeof impact !== 'object') {
      impact = {};
    }

    let existingComments = Array.isArray(impact.comments) ? impact.comments : [];

    if (Array.isArray(fullCommentsList)) {
      impact.comments = fullCommentsList;
    } else if (comment && comment.id) {
      const existingIdx = existingComments.findIndex((c: any) => c.id === comment.id);
      if (existingIdx >= 0) {
        existingComments[existingIdx] = comment;
      } else {
        existingComments.push(comment);
      }
      impact.comments = existingComments;
    }

    await pool.execute(
      'UPDATE documents SET impact = ? WHERE document_id = ?',
      [JSON.stringify(impact), id]
    );

    res.json({ success: true, data: impact.comments });
  } catch (error) {
    console.error('Error saving document impact comment:', error);
    res.status(500).json({ success: false, error: 'Failed to save impact comment' });
  }
});

app.delete('/api/documents/:id/impact-comments/:commentId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id, commentId } = req.params;
    const userId = req.user?.userId || req.user?.id;
    // Deleting an impact comment is a comment write: no same-organization fallback.
    // Temporary View users are read-only; Consultants only on the bound in-review document.
    const isAuthorized = await assertUserDocumentAccess(id, userId, pool, 'comment');
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const [lockRows] = await pool.execute('SELECT status FROM documents WHERE document_id = ?', [id]);
    if (isArchivedStatus(lockRows?.[0]?.status)) return res.status(403).json({ success: false, error: lockedMessage(lockRows[0].status) });

    const [rows] = await pool.execute(
      'SELECT impact FROM documents WHERE document_id = ?',
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Document not found' });
    }

    let impact = null;
    try {
      impact = typeof rows[0].impact === 'string' ? JSON.parse(rows[0].impact) : rows[0].impact;
    } catch (e) {
      impact = {};
    }
    if (!impact || typeof impact !== 'object') {
      impact = {};
    }

    let existingComments = Array.isArray(impact.comments) ? impact.comments : [];
    impact.comments = existingComments.filter((c: any) => c.id !== commentId);

    await pool.execute(
      'UPDATE documents SET impact = ? WHERE document_id = ?',
      [JSON.stringify(impact), id]
    );

    res.json({ success: true, data: impact.comments });
  } catch (error) {
    console.error('Error deleting document impact comment:', error);
    res.status(500).json({ success: false, error: 'Failed to delete impact comment' });
  }
});

}

