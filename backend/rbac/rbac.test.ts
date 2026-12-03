import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hasRbacPermission, buildMatrix, RBAC_ROLES, RBAC_PERMISSIONS, FEATURE_GROUPS,
  BUILTIN_PERMISSIONS, canEditRolePermissions
} from "./rbacCore";
import { loadDefaultTemplate } from "./rbacMigration";
import registerRbacRoutes from "./rbacRoutes";
import { requirePermission } from "./rbacMiddleware";

function fakeRes() {
  return {
    statusCode: null as number | null,
    body: null as any,
    status(code: any) { this.statusCode = code; return this; },
    json(body: any) { this.body = body; return this; }
  };
}

test('hasRbacPermission honours exact and manage grants, denies others', () => {
  assert.equal(hasRbacPermission(['documents.view'], 'documents', 'view'), true);
  assert.equal(hasRbacPermission(['documents.manage'], 'documents', 'delete'), true);
  assert.equal(hasRbacPermission(['documents.view'], 'documents', 'delete'), false);
  assert.equal(hasRbacPermission([], 'documents', 'view'), false);
  assert.equal(hasRbacPermission(null, 'documents', 'view'), false);
});

test('buildMatrix counts granted cells and restricted roles', () => {
  const roles = [
    { role_key: 'super_admin', name: 'Super Admin' },
    { role_key: 'temporary_view', name: 'Temp View' }
  ];
  // Super Admin holds every permission, like the production override.
  const all = RBAC_PERMISSIONS.map(permission => permission.permission_key);
  const matrix = buildMatrix(roles, {
    super_admin: all,
    temporary_view: ['documents.view', 'documents.file_access']
  });
  assert.equal(matrix.stats.total, matrix.rows.length * 2);
  assert.equal(matrix.rows.find(r => r.key === 'view_document')!
    .cells.find((c: any) => c.role_key === 'temporary_view').granted, true);
  assert.equal(matrix.rows.find(r => r.key === 'audit_trail')!
    .cells.find((c: any) => c.role_key === 'temporary_view').granted, false);
  assert.equal(matrix.stats.restrictedRoles, 1);
  assert.ok(RBAC_ROLES.some(r => r.role_key === 'temporary_view'));
});

test('approved spreadsheet matrix: capability rows and default grants', () => {
  const labels = FEATURE_GROUPS.map(group => group.label);
  for (const expected of [
    'Create Personal Account', 'Reset Password', 'Manage Site', 'Manage User', 'Manage Training',
    'Full / Partial Folder Access', 'Report Access', 'Data Import',
    'Create / Revise', 'Edit', 'Comment / Review / Approve', 'View', 'Delete / Withdraw', 'Obsoleting',
    'View In Progress', 'View Published',
    'Content Catalog', 'Class Library', 'Assignments', 'Training Matrix', 'Reports', 'Records', 'Numbering Rule',
    'Approve Account', 'View Personal Calendar', 'View Other Calendar', 'Audit Trail',
    'Re-assign Own Tasks', 'Re-assign Tasks to Others',
    'Account Management Tab Access', 'Training Admin Access', 'Classes'
  ]) {
    assert.ok(labels.includes(expected), `missing matrix row: ${expected}`);
  }
  assert.ok(
    FEATURE_GROUPS.every(g => g.category !== 'Content Operations' && !String(g.detail || '').includes('Content Operations')),
    'Content Operations must be removed from all descriptions'
  );
  assert.deepEqual(
    FEATURE_GROUPS.filter(g => g.group === 'TEMPLATE').map(g => [g.label, g.detail]),
    [
      ['Create / Revise', 'New Rev'],
      ['Edit', 'by invitation'],
      ['Comment / Review / Approve', 'by invitation'],
      ['View', 'Read Only'],
      ['Delete / Withdraw', 'non-published'],
      ['Obsoleting', 'Archive'],
    ]
  );
  assert.deepEqual(
    FEATURE_GROUPS.filter(g => g.group === 'DOCUMENT').map(g => [g.label, g.detail]),
    [
      ['Create / Revise', 'New Rev'],
      ['Edit', 'by invitation, Same Dept'],
      ['Comment / Review / Approve', 'by invitation'],
      ['View In Progress', 'per document, by invitation'],
      ['View Published', 'per document, Content, Rev History, Reference, Approver — view by invitation'],
      ['Full / Partial Folder Access', 'Restricted folders (Legal, HR)'],
      ['Delete / Withdraw', 'non-published'],
      ['Obsoleting', 'Archive'],
    ]
  );
  // Client change (2026-11-18 video): the "Auditor / Read-Only" row is removed from the matrix.
  assert.ok(!labels.includes('Auditor / Read-Only'), 'the Auditor / Read-Only row must stay removed');
  // The four groups of the client's matrix, and every row sits in one of them.
  assert.deepEqual([...new Set(FEATURE_GROUPS.map(group => group.group))], ['ACCESS', 'TEMPLATE', 'DOCUMENT', 'TRAINING']);
  // Template Create / Update is ticked for Admin only.
  const canCreateTemplates = (roleKey: string) =>
    (BUILTIN_PERMISSIONS as any)[roleKey].some(([feature, action]: string[]) => feature === 'templates' && action === 'create');
  assert.ok(canCreateTemplates('org_admin'));
  for (const roleKey of ['author', 'project_manager', 'review_approval']) assert.ok(!canCreateTemplates(roleKey));
  const permsOf = (roleKey: string) =>
    new Set(((BUILTIN_PERMISSIONS as any)[roleKey] as string[][]).map(([f, a]) => `${f}.${a}`));
  // Admin holds Document Delete / Pull Back and View Other Calendar.
  const orgAdmin = permsOf('org_admin');
  assert.ok(orgAdmin.has('documents.delete') && orgAdmin.has('calendar.view_others'));
  // Approver/Reviewer holds template + document review/edit and document File Access, without Access or create/delete/obsolete ticks.
  const reviewer = permsOf('review_approval');
  for (const k of ['templates.view', 'templates.review', 'templates.edit', 'documents.view', 'documents.file_access', 'documents.review', 'documents.edit']) {
    assert.ok(reviewer.has(k), `review_approval holds ${k}`);
  }
  for (const k of ['users.create_personal_account', 'reports.generate', 'tasks.reassign_own', 'folders.access', 'documents.create', 'documents.delete', 'documents.obsolete']) {
    assert.ok(!reviewer.has(k), `review_approval omits ${k}`);
  }
  // Author holds Report Access, Re-assign Own Tasks, Template view/review/edit, and Document CRUD/review/obsolete (no File Access or account/calendar).
  const author = permsOf('author');
  for (const k of ['reports.generate', 'tasks.reassign_own', 'templates.edit', 'documents.create', 'documents.delete', 'documents.obsolete']) {
    assert.ok(author.has(k), `author holds ${k}`);
  }
  for (const k of ['users.create_personal_account', 'users.reset_password', 'calendar.view_personal', 'documents.file_access']) {
    assert.ok(!author.has(k), `author omits ${k}`);
  }
  // View Only holds View Document without File Access; Student holds only training.classes among matrix grants.
  assert.ok(permsOf('view_only').has('documents.view') && !permsOf('view_only').has('documents.file_access'));
  assert.ok(!permsOf('student').has('users.create_personal_account') && !permsOf('student').has('users.reset_password'));
  // The Training Admin role holds the training rows plus Manage Training and View Personal Calendar.
  const trainingAdmin = permsOf('training_admin');
  assert.ok(trainingAdmin.has('training.numbering_rule') && trainingAdmin.has('training.assign') && trainingAdmin.has('calendar.view_personal'));
  assert.ok(!trainingAdmin.has('users.create_personal_account'));
  // System holds no grants in the approved spreadsheet.
  assert.deepEqual(BUILTIN_PERMISSIONS.system, []);
  // rbac-default-template.json matches BUILTIN_PERMISSIONS across every role.
  const template = loadDefaultTemplate();
  for (const [roleKey, grants] of Object.entries(BUILTIN_PERMISSIONS as Record<string, string[][]>)) {
    assert.deepEqual([...new Set(template[roleKey] || [])].sort(), [...new Set(grants.map(([f, a]) => `${f}.${a}`))].sort(), `template matches catalog for ${roleKey}`);
  }
});

test('matrix editing is allowed for built-in and custom roles, locked for Super Admin', () => {
  assert.equal(canEditRolePermissions({ role_key: 'org_admin' }), true);
  assert.equal(canEditRolePermissions({ role_key: 'temporary_view' }), true);
  assert.equal(canEditRolePermissions({ role_key: 'custom_reviewer_x' }), true);
  assert.equal(canEditRolePermissions({ role_key: 'super_admin' }), false);
  assert.equal(canEditRolePermissions(null), false);
});

test('requirePermission allows existing permission and super admin', async () => {
  const guard = requirePermission(null, 'documents', 'view');
  let nextCalls = 0;
  const next = () => { nextCalls += 1; };

  await guard({ user: { id: 1, permissions: ['documents.view'] } }, fakeRes(), next);
  await guard({ user: { id: 2, isSuperAdmin: true, permissions: [] } }, fakeRes(), next);
  assert.equal(nextCalls, 2);
});

test('requirePermission denies without a grant (fail closed)', async () => {
  const guard = requirePermission(null, 'documents', 'delete');
  const res = fakeRes();
  let nextCalls = 0;
  await guard({ user: { id: 3, permissions: ['documents.view'] } }, res, () => { nextCalls += 1; });
  assert.equal(nextCalls, 0);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'PERMISSION_REQUIRED');
});

test('requirePermission falls back to user_roles rows from the database', async () => {
  const pool = {
    async query(sql: any, params: any) {
      assert.match(sql, /FROM user_roles/);
      assert.deepEqual(params, [7, 'billing.view', 'billing.manage']);
      return { rows: [{ ok: 1 }] };
    }
  };
  const guard = requirePermission(pool, 'billing', 'view');
  let nextCalls = 0;
  await guard({ user: { id: 7, permissions: [] } }, fakeRes(), () => { nextCalls += 1; });
  assert.equal(nextCalls, 1);
});

test('POST /api/rbac/revert-default uses rbac-default-template.json even when rbac_default_permissions is stale', async () => {
  const roles = Object.keys(BUILTIN_PERMISSIONS).map((role_key, index) => ({
    id: index + 1, role_key, name: role_key, description: '', is_system: true
  }));
  const permRows = RBAC_PERMISSIONS.map((p, index) => ({ id: index + 1, permission_key: p.permission_key }));
  let rolePerms: { role_id: number; permission_id: number }[] = [];
  const conn = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes('DELETE FROM role_permissions')) {
        rolePerms = rolePerms.filter(row => row.role_id !== params[0]);
      } else if (sql.includes('INSERT INTO role_permissions')) {
        for (let i = 0; i < params.length; i += 2) {
          rolePerms.push({ role_id: params[i], permission_id: params[i + 1] });
        }
      } else if (sql.includes('SELECT id, permission_key FROM permissions')) {
        return { rows: permRows };
      }
      return { rows: [] };
    },
    release() {}
  };
  const pool = {
    async query(sql: string) {
      if (sql.includes('FROM rbac_default_permissions')) {
        return { rows: [{ role_key: 'author', permission_key: 'users.create_personal_account' }] };
      }
      if (sql.includes('SELECT id, role_key')) return { rows: roles };
      if (sql.includes('FROM roles r')) {
        const out: any[] = [];
        for (const role of roles) {
          const hits = rolePerms.filter(row => row.role_id === role.id);
          if (!hits.length) out.push({ role_key: role.role_key, permission_key: null });
          else hits.forEach(h => out.push({
            role_key: role.role_key,
            permission_key: permRows.find(p => p.id === h.permission_id)?.permission_key || null
          }));
        }
        return { rows: out };
      }
      return { rows: [] };
    },
    async connect() { return conn; }
  };
  let revertHandler: any = null;
  const fakeApp: any = {
    use() {},
    get() {},
    put() {},
    delete() {},
    post(pathOrPaths: any, ...handlers: any[]) {
      if (Array.isArray(pathOrPaths) && pathOrPaths.includes('/api/rbac/revert-default')) {
        revertHandler = handlers[handlers.length - 1];
      }
    }
  };
  registerRbacRoutes({ app: fakeApp, pool, authenticateToken: (_req: any, _res: any, next: any) => next(), logAuditEvent: null });
  const res = fakeRes();
  await revertHandler({ user: { userId: 1, isSuperAdmin: true } }, res);
  const byRole = res.body.permissionsByRole;
  assert.equal(byRole.author.includes('users.create_personal_account'), false);
  assert.equal(byRole.author.includes('tasks.reassign_own'), true);
  assert.equal(byRole.org_admin.includes('documents.delete'), true);
  assert.deepEqual(byRole.temporary_view, ['documents.file_access']);
  assert.deepEqual(byRole.consultant.sort(), ['documents.approve', 'documents.comment', 'documents.review', 'documents.view']);
});
