// Shared database operations ("dbOps") that several route modules call instead of writing the SQL themselves:
// users and invitations, document lists for the dashboard, templates, tasks, events, notes, organizations,
// access requests, review stages and the audit trail. Routes receive this object through ServerDependencies.
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";
import databasePool from "../config/databasePool";
import { ENCRYPTION_KEY } from "../config/authSettings";
import { logAuditEvent } from "../config/auditEventLogger";
import { normalizeDocumentRowForClient } from "../documents/documentClientFormatting";
import { assertUserDocumentAccess } from "../documents/resourceAccessChecks";

// The queries below use the same name the server always used for the pool.
const pool = databasePool;

// Ids arrive as numbers from the database and as strings from URL parameters; both work in the queries.
type Id = number | string;

export const dbOps = {
  // User Management
  /**
   * `rbacRoleId` (optional): the roles.id to give the new user, written to user_roles. `tempViewHours` (optional): the
   * access then expires after that many hours (Temporary View). Without `rbacRoleId` the user gets the RBAC role that
   * matches `role` the first time they log in (see rbac/rbacMigration.ts backfill).
   */
  async registerUser(orgId: Id, email: string, password: string, firstName: string, lastName: string, role: string, department: string | null, template_approver: string, status: string = 'active', site: string | null = null, rbacRoleId: number | null = null, tempViewHours: number | null = null) {
    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      'INSERT INTO users (organization_id, email, password_hash, first_name, last_name, role, department, template_approver, status, site) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [orgId, email, passwordHash, firstName, lastName, role || 'viewer', department || null, template_approver || 'no', status || 'active', site || null]
    );
    if (rbacRoleId) {
      // tempViewHours is a validated integer, so it is safe in the SQL text.
      const expiresExpression = tempViewHours ? `NOW() + make_interval(hours => ${Number(tempViewHours)})` : 'NULL';
      await pool.raw.query(
        `INSERT INTO user_roles (user_id, role_id, expires_at) VALUES ($1, $2, ${expiresExpression}) ON CONFLICT DO NOTHING`,
        [result.insertId, rbacRoleId]
      );
      if (tempViewHours) {
        await pool.raw.query(`UPDATE users SET access_expires_at = ${expiresExpression} WHERE id = $1`, [result.insertId]);
      }
    }
    return result.insertId;
  },

  async loginUser(email: string) {
    const [users] = await pool.execute(
      'SELECT id, email, password_hash, first_name, last_name, role, department, template_approver, organization_id, site FROM users WHERE email = ? AND status = ?',
      [email, 'active']
    );
    return users[0];
  },

  async inviteUser(orgId: Id, email: string, role: string, department: string | null, message: string, status: string, site: string | null = null, rbacRoleKey: string | null = null) {
    const [result] = await pool.execute(
      'INSERT INTO invited_users (organization_id, email, role, department, message, status, site, rbac_role_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [orgId, email, role, department, message, status, site, rbacRoleKey]
    );
    return result.insertId;
  },

  // Check if invitation exists
  async checkInvitation(token: string) {
    try {
      const decoded = jwt.verify(token, ENCRYPTION_KEY) as jwt.JwtPayload & { email: string };

      const [invitations] = await pool.execute(
        'SELECT * FROM invited_users WHERE email = ? AND status = "invited"',
        [decoded.email]
      );

      if (invitations.length === 0) {
        return null;
      }

      return {
        ...invitations[0],
        ...decoded // Merge the decoded data from token
      };
    } catch (error) {
      console.error('Error checking invitation:', error);
      return null;
    }
  },

  async registerInvitedUser(orgId: Id, email: string, password: string, firstName: string, lastName: string, role: string, department: string | null, status: string | null = null, site: string | null = null) {
    const hashedPassword = await bcrypt.hash(password, 10);

    // Update invitation status
    const [result] = await pool.execute(
      'UPDATE invited_users SET password_hash = ?, first_name = ?, last_name = ?, role = ?, department = ?, site = ?, status = ? WHERE email = ? AND organization_id = ?',
      [hashedPassword, firstName, lastName, role, department, site, 'pending', email, orgId]
    );
    return result;
  },

  async updateUserProfile(userId: Id, data: any) {
    const { firstName, lastName, email, department, status, template_approver, site, company, address } = data;
    await pool.execute(
      'UPDATE users SET first_name = ?, last_name = ?, email = ?, department = ?, status = ?, template_approver = ?, site = ?, company = ?, address = ? WHERE id = ?',
      [firstName, lastName, email, department, status, template_approver, site || null, company || null, address || null, userId]
    );
  },

  async changeUserRole(userId: Id, newRole: string) {
    await pool.execute('UPDATE users SET role = ? WHERE id = ?', [newRole, userId]);
  },

  // Get Dashboard Data
  async listOrganizationUsers(userId: Id, orgIdHint?: Id | null) {
    let orgId = orgIdHint;
    if (!orgId) {
      const [orgResults] = await pool.execute(
        'SELECT organization_id FROM users WHERE id = ? AND status = ?',
        [userId, 'active']
      );
      orgId = orgResults[0]?.organization_id;
    }

    // rbac_role_name / rbac_role_key: the member's current RBAC role (the Account Management list shows it).
    const [users] = await pool.execute(
      `SELECT u.*,
              ur_top.name AS rbac_role_name,
              ur_top.role_key AS rbac_role_key
       FROM users u
       LEFT JOIN LATERAL (
         SELECT r.name, r.role_key
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = u.id
           AND (ur.expires_at IS NULL OR ur.expires_at > NOW())
         ORDER BY r.is_system DESC, r.name
         LIMIT 1
       ) ur_top ON true
       WHERE u.organization_id = ? AND u.status != ?`,
      [orgId, 'inactive']
    );
    return users;
  },

  async listInvitedUsers(userId: Id) {
    const [orgResults] = await pool.execute(
      'SELECT organization_id FROM users WHERE id = ? AND status = ?',
      [userId, 'active']
    );

    const orgId = orgResults[0].organization_id;
    const [users] = await pool.execute(
      'SELECT * FROM invited_users WHERE organization_id = ?',
      [orgId]
    );
    return users;
  },

  async getAllDocuments() {
    const [docs] = await pool.execute(
      `SELECT d.document_id, d.organization_id, d.title, d.template_id, d.created_by,
              d.status, d.version, d.current_revision, d.revision_parent_id, d.created_at,
              d.updated_at, d.approvers, d.required_approvers, d.impact, d.notes,
              d.document_number, d.project_number, d.cost_center_number, d.department,
              CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name,
              u.email AS created_by_email
       FROM documents d
       LEFT JOIN users u ON d.created_by = u.id`
    );
    return docs.map((doc: any) => normalizeDocumentRowForClient(doc));
  },

  async getUserAccessibleDocuments(userId: Id, authUser?: Express.Request["user"]) {
    // Temporary View (Auditor) and Consultant users never get the org-wide dashboard list:
    // at most the single document bound to them (Auditor: assigned approved document inside
    // its window; Consultant: bound document while still in-review, nothing after approval).
    // The binding applies whenever the user holds the role, even with a second role active.
    let scopedKeys: string[];
    let preloadedUser: { id?: Id; organization_id?: Id; role?: string; email?: string } | null = null;
    if (authUser?.activeRoleKeys && String(authUser.id) === String(userId)) {
      scopedKeys = authUser.activeRoleKeys;
      preloadedUser = {
        id: authUser.id,
        organization_id: authUser.organization_id,
        role: authUser.legacyRole ?? authUser.role,
        email: authUser.email
      };
    } else {
      const [{ rows: scopedGrants }, [userRows]]: any = await Promise.all([
        pool.raw.query(
          `SELECT DISTINCT r.role_key FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
          [userId]
        ),
        pool.execute(
          'SELECT id, organization_id, role, email FROM users WHERE id = ?',
          [userId]
        )
      ]);
      scopedKeys = scopedGrants.map((row: any) => row.role_key);
      preloadedUser = userRows[0] || null;
    }
    // Students see training only: no documents in any list.
    if (scopedKeys.includes('student')) {
      return [];
    }
    if (scopedKeys.includes('temporary_view') || scopedKeys.includes('consultant')) {
      const { rows: [binding] }: any = await pool.raw.query(
        'SELECT organization_id, temp_view_document_id, temp_view_expires_at, consultant_document_id FROM users WHERE id = $1',
        [userId]
      );
      if (!binding) return [];
      // Every document bound to this scoped user: the primary binding plus
      // admin-bound extra documents. Each candidate passes through
      // assertUserDocumentAccess, which enforces the full rule set per document.
      let primaryId: string | null = null;
      if (scopedKeys.includes('temporary_view')) {
        const expiresAt = binding?.temp_view_expires_at ? new Date(binding.temp_view_expires_at).getTime() : NaN;
        if (binding?.temp_view_document_id && Number.isFinite(expiresAt) && expiresAt > Date.now()) {
          primaryId = String(binding.temp_view_document_id);
        } else {
          return [];
        }
      } else if (binding?.consultant_document_id) {
        primaryId = String(binding.consultant_document_id);
      } else {
        return [];
      }
      const [permRows]: any = await pool.execute(
        `SELECT document_id FROM documentpermissions WHERE user_id = ? AND status = 'active'`,
        [userId]
      );
      const candidateIds = [...new Set([primaryId, ...permRows.map((row: any) => String(row.document_id))])];
      const visible: any[] = [];
      for (const documentId of candidateIds) {
        if (!(await assertUserDocumentAccess(documentId, Number(userId), pool, 'read'))) continue;
        const [docRows] = await pool.execute(
          `SELECT d.document_id, d.organization_id, d.title, d.template_id, d.created_by,
                  d.status, d.version, d.current_revision, d.revision_parent_id, d.created_at,
                  d.updated_at, d.approvers, d.required_approvers, d.impact, d.notes, d.progress_value,
                  d.document_number, d.project_number, d.cost_center_number, d.department,
                  CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name,
                  u.email AS created_by_email
           FROM documents d
           LEFT JOIN users u ON d.created_by = u.id
           WHERE d.document_id = ?
             AND d.organization_id = ?`,
          [documentId, binding.organization_id]
        );
        if (docRows[0]) visible.push(normalizeDocumentRowForClient(docRows[0]));
      }
      return visible;
    }
    // IMPORTANT: Project metadata columns for high-performance dashboard & list rendering.
    // Avoid full-content blobs on list queries while preserving document structure.
    const user = preloadedUser;
    const orgId = user?.organization_id;
    const isAdmin = user?.role === 'admin';
    const userEmail = user?.email ? String(user.email).trim().toLowerCase() : null;

    let query = `
      SELECT d.document_id, d.organization_id, d.title, d.template_id, d.created_by,
              d.status, d.version, d.current_revision, d.revision_parent_id, d.created_at,
              d.updated_at, d.approvers, d.required_approvers, d.impact, d.notes, d.progress_value,
              d.document_number, d.project_number, d.cost_center_number, d.department,
              CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name,
              u.email AS created_by_email,
              (SELECT dp.assigned_at FROM documentpermissions dp 
               WHERE dp.document_id = d.document_id AND dp.user_id = ? AND dp.status = 'active' 
               ORDER BY dp.assigned_at DESC LIMIT 1) AS received_at
      FROM documents d
      LEFT JOIN users u ON d.created_by = u.id
    `;
    let params = [];

    const approversClause = `OR (
      d.approvers IS NOT NULL AND (
        d.approvers LIKE ? OR d.approvers LIKE ? OR d.approvers LIKE ? OR d.approvers LIKE ?
        ${userEmail ? 'OR LOWER(d.approvers) LIKE ?' : ''}
      )
    )`;
    const approverParams = [
      `%"userId":${userId}%`,
      `%"userId":"${userId}"%`,
      `%"id":${userId}%`,
      `%"id":"${userId}"%`
    ];
    if (userEmail) {
      approverParams.push(`%"email":"${userEmail}"%`);
    }

    if (isAdmin && orgId) {
      query += ` WHERE (d.organization_id = ? OR d.created_by = ? OR EXISTS (
        SELECT 1 FROM documentpermissions dp
        WHERE dp.document_id = d.document_id AND dp.user_id = ? AND dp.status = 'active'
      ) ${approversClause})`;
      params = [userId, orgId, userId, userId, ...approverParams];
    } else if (['review_approval', 'view_only', 'people_manager'].some((key) => scopedKeys.includes(key)) && orgId) {
      // Client (video of 2026-11-18): a Reviewer / Approver (and a View Only user) must also see the PUBLISHED documents of the
      // organization (the Published tab was empty for them). Everything else (In Progress, Archived) stays limited to the documents
      // they created or are invited to.
      query += ` WHERE (d.created_by = ? OR EXISTS (
        SELECT 1 FROM documentpermissions dp
        WHERE dp.document_id = d.document_id AND dp.user_id = ? AND dp.status = 'active'
      ) ${approversClause}
        OR (d.organization_id = ? AND d.status IN ('published', 'active', 'pending_revision')))`;
      params = [userId, userId, userId, ...approverParams, orgId];
    } else {
      query += ` WHERE (d.created_by = ? OR EXISTS (
        SELECT 1 FROM documentpermissions dp
        WHERE dp.document_id = d.document_id AND dp.user_id = ? AND dp.status = 'active'
      ) ${approversClause})`;
      params = [userId, userId, userId, ...approverParams];
    }

    query += ` ORDER BY d.created_at DESC`;

    const [docs] = await pool.execute(query, params);
    return docs.map((doc: any) => normalizeDocumentRowForClient(doc));
  },

  async getTasks(userId: Id) {
    const [tasks] = await pool.execute(
      `SELECT t.* FROM tasks t JOIN taskassignments ta ON t.id = ta.task_id WHERE ta.assigned_to = ? AND ta.status != 'completed'`,
      [userId]
    );
    return tasks;
  },

  async getTemplates(userId: Id, authUser?: Express.Request["user"]) {
    // Auditors, Consultants, Trainers and Students never see Templates
    // (never list 'sss'). Other roles are unaffected.
    let seesAllDrafts: boolean;
    if (authUser?.activeRoleKeys && Array.isArray(authUser.permissions) && String(authUser.id) === String(userId)) {
      if (authUser.activeRoleKeys.some((roleKey) => ['temporary_view', 'consultant', 'trainer', 'student'].includes(roleKey))) {
        return [];
      }
      const legacyRole = String(authUser.legacyRole || authUser.role || '').toLowerCase();
      seesAllDrafts = legacyRole === 'admin' || authUser.permissions.some((perm) =>
        perm === 'templates.create' || perm === 'templates.delete_draft' || perm === 'templates.manage'
      );
    } else {
      const [{ rows: rolePermRows }, [legacyRoleRows]]: any = await Promise.all([
        pool.raw.query(
          `SELECT r.role_key, p.permission_key
           FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id
           LEFT JOIN role_permissions rp ON rp.role_id = r.id
           LEFT JOIN permissions p ON p.id = rp.permission_id
             AND p.permission_key IN ('templates.create', 'templates.delete_draft', 'templates.manage')
           WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
          [userId]
        ),
        pool.execute('SELECT role FROM users WHERE id = ?', [userId])
      ]);
      if (rolePermRows.some((row: any) => ['temporary_view', 'consultant', 'trainer', 'student'].includes(row.role_key))) {
        return [];
      }
      const legacyRole = String(legacyRoleRows[0]?.role || '').toLowerCase();
      seesAllDrafts = legacyRole === 'admin' || rolePermRows.some((row: any) => Boolean(row.permission_key));
    }
    const [templates] = await pool.execute(
      `SELECT t.id, t.organization_id, t.name, t.description, t.category_id, t.created_by,
              t.created_at, t.updated_at, t.status, t.version, t.revision_parent_id,
              t.required_approvers, t.template_approvers, t.template_structure,
              t.custom_document_approvers, t.notes,
              CONCAT_WS(' ', u2.first_name, u2.last_name) AS created_by_name,
              u2.email AS created_by_email
       FROM templates t 
       JOIN users u ON t.organization_id = u.organization_id 
       LEFT JOIN users u2 ON t.created_by = u2.id
       WHERE u.id = ?
         AND (? = 1 OR LOWER(COALESCE(t.status, '')) NOT IN ('draft', 'archive_draft') OR t.created_by = u.id)`,
      [userId, seesAllDrafts ? 1 : 0]
    );

    return templates.map((template: any) => {
      // Ensure JSON structure fields are parsed if stringified
      if (template.template_structure && typeof template.template_structure === 'string') {
        try { template.template_structure = JSON.parse(template.template_structure); } catch (e) {}
      }
      if (template.required_approvers && typeof template.required_approvers === 'string') {
        try { template.required_approvers = JSON.parse(template.required_approvers); } catch (e) {}
      }
      if (template.template_approvers && typeof template.template_approvers === 'string') {
        try { template.template_approvers = JSON.parse(template.template_approvers); } catch (e) {}
      }
      if (template.template_approvers && typeof template.template_approvers === 'object') {
        const reviewers = Array.isArray(template.template_approvers.reviewers) ? template.template_approvers.reviewers : [];
        const approvers = Array.isArray(template.template_approvers.approvers) ? template.template_approvers.approvers : [];
        const matched = [...reviewers, ...approvers].find(p => String(p.userId || p.id) === String(userId));
        if (matched && (matched.received_at || matched.assigned_at)) {
          template.received_at = matched.received_at || matched.assigned_at;
        }
      }
      return template;
    });
  },

  async getEvents(userId: Id) {
    const [events] = await pool.execute(
      `SELECT e.* FROM events e JOIN eventparticipants ep ON e.id = ep.event_id WHERE ep.user_id = ? AND e.status = 'scheduled' AND e.end_time > NOW() ORDER BY e.start_time ASC`,
      [userId]
    );
    return events;
  },

  // Document Management
  async createDocument(data: any) {
    const { orgId, templateId, title, content, elements, createdBy, status = 'draft', coverPageData } = data;
    const docId = uuidv4();
    await pool.execute(
      'INSERT INTO documents (document_id, organization_id, template_id, title, content, elements, current_revision, created_by, status, cover_page_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [docId, orgId, templateId, title, JSON.stringify(content || {}), JSON.stringify(elements || {}), 1.0, createdBy, status, JSON.stringify(coverPageData || {})]
    );
    return docId;
  },

  async updateDocumentStatus(docId: string, status: string) {
    await pool.execute(
      'UPDATE documents SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?',
      [status, docId]
    );
  },

  async getDocumentById(docId: string) {
    const [docs] = await pool.execute(
      // The author's email and full name are joined in so the frontend can show who owns the document.
      `SELECT d.*, u.email AS created_by_email, u.email AS author_email,
              CONCAT_WS(' ', u.first_name, u.last_name) AS created_by_name
       FROM documents d
       LEFT JOIN users u ON d.created_by = u.id
       WHERE d.document_id = ?`,
      [docId]
    );
    return docs[0];
  },

  async searchDocuments(searchTerm: string) {
    const [docs] = await pool.execute(
      'SELECT document_id, title, status FROM documents WHERE title LIKE ? OR content LIKE ?',
      [`%${searchTerm}%`, `%${searchTerm}%`]
    );
    return docs;
  },


  async getDocumentRevisionHistory(docId: string) {
    const [revisions] = await pool.execute(
      'SELECT dr.revision_number, dr.created_at, u.first_name, u.last_name FROM documentrevisions dr JOIN users u ON dr.created_by = u.id WHERE dr.document_id = ? ORDER BY dr.revision_number DESC',
      [docId]
    );
    return revisions;
  },

  async createDocumentRevision(docId: string, revisionNumber: Id, content: unknown, elements: unknown, createdBy: Id, status: string = 'draft') {
    await pool.execute(
      'INSERT INTO documentrevisions (document_id, revision_number, content, elements, created_by, status) VALUES (?, ?, ?, ?, ?, ?)',
      [docId, revisionNumber, JSON.stringify(content), JSON.stringify(elements), createdBy, status]
    );
  },

  // Document Permissions
  async addDocumentPermission(docId: string, userId: Id, permissionType: string, assignedBy: Id) {
    await pool.execute(
      'INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status) VALUES (?, ?, ?, ?, ?)',
      [docId, userId, permissionType, assignedBy, 'active']
    );
  },

  async requestDocumentAccess(docId: string, requestedBy: Id, permissionType: string) {
    await pool.execute(
      'INSERT INTO accessrequests (document_id, requested_by, requested_permission_type, status) VALUES (?, ?, ?, ?)',
      [docId, requestedBy, permissionType, 'pending']
    );
  },

  async getPendingAccessRequests(docId: string) {
    const [requests] = await pool.execute(
      'SELECT ar.id, ar.requested_by, ar.requested_permission_type, u.first_name, u.last_name, u.email FROM accessrequests ar JOIN users u ON ar.requested_by = u.id WHERE ar.document_id = ? AND ar.status = ?',
      [docId, 'pending']
    );
    return requests;
  },

  async approveAccessRequest(requestId: Id, resolvedBy: Id) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      // Update request status
      await connection.execute(
        'UPDATE accessrequests SET status = ?, resolved_by = ?, resolved_at = CURRENT_TIMESTAMP WHERE id = ?',
        ['approved', resolvedBy, requestId]
      );

      // Get request details
      const [requests] = await connection.execute(
        'SELECT document_id, requested_by, requested_permission_type, resolved_by FROM accessrequests WHERE id = ?',
        [requestId]
      );
      const request = requests[0];

      // Create permission
      await connection.execute(
        'INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status) VALUES (?, ?, ?, ?, ?)',
        [request.document_id, request.requested_by, request.requested_permission_type, request.resolved_by, 'active']
      );

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  // Template Management

  // Review Management
  async setupReviewStage(docId: string, stageOrder: Id, stageType: string, isMandatory: boolean = true) {
    const [result] = await pool.execute(
      'INSERT INTO reviewstages (document_id, stage_order, stage_type, is_mandatory) VALUES (?, ?, ?, ?)',
      [docId, stageOrder, stageType, isMandatory ? 1 : 0]
    );
    return result.insertId;
  },

  async assignReviewer(stageId: Id, userId: Id, isMandatory: boolean = true) {
    await pool.execute(
      'INSERT INTO reviewassignments (review_stage_id, user_id, is_mandatory) VALUES (?, ?, ?)',
      [stageId, userId, isMandatory ? 1 : 0]
    );
  },

  async getPendingReviews(userId: Id) {
    const [reviews] = await pool.execute(
      'SELECT d.document_id, d.title, rs.id AS review_stage_id FROM documents d JOIN reviewstages rs ON d.document_id = rs.document_id JOIN reviewassignments ra ON rs.id = ra.review_stage_id WHERE ra.user_id = ? AND ra.status = ?',
      [userId, 'pending']
    );
    return reviews;
  },

  // Task Management
  async createTask(orgId: Id, documentId: string | null, title: string, description: string, dueDate: string, priority: string, createdBy: Id) {
    const [result] = await pool.execute(
      'INSERT INTO tasks (organization_id, document_id, title, description, due_date, priority, created_by, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [orgId, documentId || null, title, description, dueDate, priority, createdBy, 'not_started']
    );
    return result.insertId;
  },

  async assignTask(taskId: Id, assignedTo: Id, assignedBy: Id) {
    await pool.execute(
      'INSERT INTO taskassignments (task_id, assigned_to, assigned_by, status) VALUES (?, ?, ?, ?)',
      [taskId, assignedTo, assignedBy, 'pending']
    );
  },

  async completeTask(taskId: Id, userId: Id) {
    await pool.execute(
      'UPDATE taskassignments SET status = ?, completed_at = CURRENT_TIMESTAMP WHERE task_id = ? AND assigned_to = ?',
      ['completed', taskId, userId]
    );

    await pool.execute(`
      UPDATE tasks t
      SET status = 
        CASE
          WHEN (SELECT COUNT(*) FROM taskassignments WHERE task_id = t.id) = 
               (SELECT COUNT(*) FROM taskassignments WHERE task_id = t.id AND status = 'completed')
          THEN 'completed'
          WHEN (SELECT COUNT(*) FROM taskassignments WHERE task_id = t.id AND status = 'in_progress') > 0
          THEN 'in_progress'
          ELSE t.status
        END
      WHERE id = ?`,
      [taskId]
    );
  },

  // Event Management
  async createEvent(orgId: Id, title: string, description: string, startTime: string, endTime: string, createdBy: Id) {
    const [result] = await pool.execute(
      'INSERT INTO events (organization_id, title, description, start_time, end_time, created_by, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [orgId, title, description, startTime, endTime, createdBy, 'scheduled']
    );
    return result.insertId;
  },

  async addEventParticipant(eventId: Id, userId: Id) {
    await pool.execute(
      'INSERT INTO eventparticipants (event_id, user_id, status) VALUES (?, ?, ?)',
      [eventId, userId, 'invited']
    );
  },

  async acceptEventInvitation(eventId: Id, userId: Id) {
    await pool.execute(
      'UPDATE eventparticipants SET status = ? WHERE event_id = ? AND user_id = ?',
      ['accepted', eventId, userId]
    );
  },

  async linkDocumentsToEvent(eventId: Id, docId: string) {
    await pool.execute(
      'INSERT INTO eventdocuments (event_id, document_id) VALUES (?, ?)',
      [eventId, docId]
    );
  },

  // Notes and Comments
  async addNote(userId: Id, docId: string, content: unknown, isPrivate: boolean = false) {
    const [result] = await pool.execute(
      'INSERT INTO notes (user_id, document_id, content, is_private) VALUES (?, ?, ?, ?)',
      [userId, docId, content, isPrivate ? 1 : 0]
    );
    return result.insertId;
  },

  async shareNote(noteId: Id, recipientId: Id) {
    await pool.execute(
      'INSERT INTO noterecipients (note_id, recipient_id, status) VALUES (?, ?, ?)',
      [noteId, recipientId, 'delivered']
    );
  },

  async markNoteAsRead(noteId: Id, recipientId: Id) {
    await pool.execute(
      'UPDATE noterecipients SET status = ?, read_at = CURRENT_TIMESTAMP WHERE note_id = ? AND recipient_id = ?',
      ['read', noteId, recipientId]
    );
  },

  // Organization Management
  async createOrganization(name: string, settings: Record<string, unknown> = {}) {
    const [result] = await pool.execute(
      'INSERT INTO organizations (name, settings) VALUES (?, ?)',
      [name, JSON.stringify(settings)]
    );
    return result.insertId;
  },

  async updateOrganizationSettings(orgId: Id, settings: Record<string, unknown>) {
    await pool.execute(
      'UPDATE organizations SET settings = ? WHERE id = ?',
      [JSON.stringify(settings), orgId]
    );
  },

  // Audit Trail
  async addAuditRecord(orgId: Id, userId: Id, actionType: string, docId: string, details: unknown, ipAddress: string | null, userAgent: string | null = null, status: 'success' | 'failure' | 'denied' = 'success') {
    await logAuditEvent(pool, {
      orgId,
      userId,
      actionType,
      documentId: docId,
      resourceType: 'document',
      resourceId: docId,
      details,
      ipAddress,
      userAgent,
      status
    });
  },

  async getDocumentAuditTrail(docId: string) {
    const [records] = await pool.execute(
      'SELECT a.action_type, a.details, a.created_at, a.status, COALESCE(a.user_name, CONCAT(u.first_name, " ", u.last_name)) as full_name, COALESCE(a.user_email, u.email) as email FROM audittrail a LEFT JOIN users u ON a.user_id = u.id WHERE (a.document_id = ? OR (a.resource_type = "document" AND a.resource_id = ?)) ORDER BY a.created_at DESC',
      [docId, docId]
    );
    return records;
  }
};
