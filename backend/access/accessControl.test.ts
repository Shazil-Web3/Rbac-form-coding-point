import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canAccess,
  classifyRequest,
  clearEffectiveAccessCache,
  getEffectiveAccess,
  getEffectiveAccessCached,
  getEffectiveRole,
  isOrganizationMismatch,
  toMatrixPermission
} from "./accessControl";
import { classifySocketEvent } from "../collaboration";
import { BUILTIN_PERMISSIONS } from "../rbac/rbacCatalog";
import { evaluateDynamicRoutePermission } from "../middleware/authenticateToken";
import { checkStatusTransitionPermission, enforceDeleteOrWithdrawOrder } from "./statusTransitionPermissions";
import { assertUserDocumentAccess } from "../documents/resourceAccessChecks";

test('permission checks honor exact grants and feature-level manage grants', () => {
  assert.equal(canAccess(['documents.create'], 'documents', 'create'), true);
  assert.equal(canAccess(['documents.manage'], 'documents', 'approve'), true);
  assert.equal(canAccess(['documents.view'], 'documents', 'delete'), false);
});

test('request classification maps workflow actions and administrative features', () => {
  assert.deepEqual(classifyRequest({ path: '/api/documents/12/approve', method: 'POST' }), {
    feature: 'documents',
    action: 'approve'
  });
  assert.deepEqual(classifyRequest({ path: '/api/rbac/roles', method: 'POST' }), {
    feature: 'access_levels',
    action: 'create'
  });
  assert.deepEqual(classifyRequest({ path: '/api/numbers/rules/3', method: 'GET' }), {
    feature: 'numbering',
    action: 'view'
  });
  assert.deepEqual(classifyRequest({ path: '/api/departments/3', method: 'GET' }), {
    feature: 'organizations',
    action: 'view'
  });
});

test('built-in profiles match the supplied access matrix', () => {
  const permissions = (key: any) => new Set((BUILTIN_PERMISSIONS as Record<string, string[][]>)[key].map(([feature, action]) => `${feature}.${action}`));
  const admin = permissions('org_admin');
  const peopleManager = permissions('people_manager');
  const temporaryView = permissions('temporary_view');
  const system = permissions('system');

  assert.equal(admin.has('users.manage'), true);
  assert.equal(admin.has('documents.delete'), true);
  assert.equal(admin.has('calendar.view_personal'), true);
  assert.equal(admin.has('calendar.view_others'), true);
  assert.equal(peopleManager.has('users.approve'), false);
  assert.equal(peopleManager.has('tasks.reassign_others'), true);
  assert.equal(temporaryView.has('documents.view'), false);
  assert.equal(temporaryView.has('documents.file_access'), true);
  assert.equal(temporaryView.has('users.reset_password'), false);
  assert.deepEqual(Array.from(system), []);
});

test('request classification maps matrix-specific actions', () => {
  assert.deepEqual(classifyRequest({ path: '/api/users/12/approve', method: 'POST' }), {
    feature: 'users',
    action: 'approve'
  });
  assert.deepEqual(classifyRequest({ path: '/api/templates/drafts/12', method: 'DELETE' }), {
    feature: 'templates',
    action: 'delete_draft'
  });
  assert.deepEqual(classifyRequest({
    path: '/api/calendar/personal',
    method: 'GET',
    user: { userId: 7 }
  }), {
    feature: 'calendar',
    action: 'view_personal'
  });
  assert.deepEqual(classifyRequest({ path: '/api/documents/12/attachments', method: 'GET' }), {
    feature: 'documents',
    action: 'file_access'
  });
});

test('effective access assignments prevent legacy admin roles from widening custom access', () => {
  assert.equal(getEffectiveRole('admin', 'view_only'), 'viewer');
  assert.equal(getEffectiveRole('viewer', 'review_approval'), 'reviewer');
  assert.equal(getEffectiveRole('viewer', 'super_admin', true), 'admin');
});

test('tenant-scoped requests reject an organization mismatch for non-super-admins', () => {
  assert.equal(isOrganizationMismatch(
    { params: { orgId: '4' } },
    { organization_id: 3, isSuperAdmin: false }
  ), true);
  assert.equal(isOrganizationMismatch(
    { params: { orgId: '4' } },
    { organization_id: 3, isSuperAdmin: true }
  ), false);
});

test('collaboration events map reads, edits, and review actions to permissions', () => {
  assert.deepEqual(classifySocketEvent('joinDocument'), {
    feature: 'documents',
    action: 'view'
  });
  assert.deepEqual(classifySocketEvent('textChange'), {
    feature: 'documents',
    action: 'edit'
  });
  assert.deepEqual(classifySocketEvent('addTemplateComment'), {
    feature: 'templates',
    action: 'review'
  });
});

test('expired temporary access is denied instead of falling back to the legacy role', async () => {
  const pool = {
    async query(query: any) {
      if (query.includes('COUNT(*)')) {
        // One expired temporary_view assignment, no active grants.
        return { rows: [{ n: 1 }] };
      }
      if (query.includes('FROM users u')) {
        return { rows: [{
          email: 'viewer@example.com',
          role: 'viewer',
          status: 'active',
          token_version: 1,
          access_expires_at: new Date(Date.now() - 60_000)
        }] };
      }
      return { rows: [] };
    }
  };

  const access = await getEffectiveAccess(pool, {
    id: 7,
    email: 'viewer@example.com',
    role: 'viewer'
  });

  assert.equal(access.expired, true);
  assert.deepEqual(access.permissions, []);
});

test('active RBAC grants are used instead of the legacy role', async () => {
  const pool = {
    async query(query: any) {
      if (query.includes('COUNT(*)')) return { rows: [{ n: 0 }] };
      if (query.includes('FROM users u')) {
        return { rows: [{
          email: 'author@example.com',
          role: 'viewer',
          status: 'active',
          token_version: 1,
          access_expires_at: null
        }] };
      }
      if (query.includes('user_roles ur')) {
        return { rows: [
          { role_key: 'author', name: 'Author', permission_key: 'documents.create', expires_at: null }
        ] };
      }
      if (query.includes('FROM roles WHERE role_key')) {
        return { rows: [{ name: 'Author' }] };
      }
      if (query.includes('role_permissions rp')) {
        return { rows: [{ permission_key: 'documents.create' }] };
      }
      return { rows: [] };
    }
  };

  const access = await getEffectiveAccess(pool, {
    id: 9,
    email: 'author@example.com',
    role: 'viewer'
  });

  assert.equal(access.expired, false);
  assert.deepEqual(access.permissions, ['documents.create']);
  assert.deepEqual(access.accessLevel, { key: 'author', name: 'Author' });
});

test('scoped temporary_view role wins over legacy view_only fallback when user holds both', async () => {
  const futureExpiry = new Date(Date.now() + 60 * 60_000);
  const pool = {
    async query(query: any) {
      if (query.includes('COUNT(*)')) return { rows: [{ n: 0 }] };
      if (query.includes('FROM users u')) {
        return { rows: [{
          email: 'auditor@example.com',
          role: 'viewer',
          status: 'active',
          token_version: 1,
          access_expires_at: null
        }] };
      }
      if (query.includes('user_roles ur')) {
        return {
          rows: [
            { role_key: 'view_only', name: 'View', permission_key: 'documents.view', expires_at: null },
            { role_key: 'temporary_view', name: 'Auditor', permission_key: 'documents.file_access', expires_at: futureExpiry }
          ]
        };
      }
      return { rows: [] };
    }
  };

  const access = await getEffectiveAccess(pool, {
    id: 9,
    email: 'auditor@example.com',
    role: 'viewer'
  });

  assert.equal(access.expired, false);
  assert.equal(access.accessLevel?.key, 'temporary_view');
});

test('handing a review over (reassign) is governed by the Tasks permissions of the matrix', () => {
  const me = { id: 7, email: 'gabe@x.com' };
  const reassign = (path: string, body: object) =>
    classifyRequest({ method: 'PUT', path, body } as any, me);

  // Replacing yourself (by id or by e-mail) = "Re-assign Own Tasks", for documents and for templates
  assert.deepEqual(reassign('/api/documents/D1/reassign', { currentUserId: 7 }), { feature: 'tasks', action: 'reassign_own' });
  assert.deepEqual(reassign('/api/templates/T1/reassign', { currentUserId: 7 }), { feature: 'tasks', action: 'reassign_own' });
  assert.deepEqual(reassign('/api/documents/D1/reassign', { targetEmail: 'GABE@x.com' }), { feature: 'tasks', action: 'reassign_own' });

  // Replacing somebody else = "Re-assign Tasks to Others"
  assert.deepEqual(reassign('/api/documents/D1/reassign', { currentUserId: 8 }), { feature: 'tasks', action: 'reassign_others' });
  assert.deepEqual(reassign('/api/templates/T1/reassign', { targetEmail: 'william@x.com' }), { feature: 'tasks', action: 'reassign_others' });

  // The people list for the popup only needs the own-task permission
  assert.deepEqual(classifyRequest({ method: 'GET', path: '/api/reassign-candidates' } as any, me), { feature: 'tasks', action: 'reassign_own' });
});

test('a reviewer with "Re-assign Own Tasks" can replace herself but not somebody else', () => {
  const reviewerPermissions = ['documents.view', 'documents.review', 'tasks.reassign_own'];
  const own = classifyRequest({ method: 'PUT', path: '/api/documents/D1/reassign', body: { currentUserId: 7 } } as any, { id: 7 });
  const others = classifyRequest({ method: 'PUT', path: '/api/documents/D1/reassign', body: { currentUserId: 8 } } as any, { id: 7 });
  assert.equal(canAccess(reviewerPermissions, own.feature, own.action), true);
  assert.equal(canAccess(reviewerPermissions, others.feature, others.action), false);
});

test('getEffectiveAccessCached deduplicates concurrent lookups for the same user', async () => {
  clearEffectiveAccessCache();
  let queryCount = 0;
  const pool = {
    async query(query: string) {
      queryCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (query.includes('COUNT(*)')) return { rows: [{ n: 0 }] };
      if (query.includes('FROM users u')) {
        return { rows: [{ email: 'dedup@example.com', role: 'author', status: 'active', token_version: 1, access_expires_at: null }] };
      }
      if (query.includes('user_roles ur')) {
        return { rows: [{ role_key: 'author', name: 'Author', permission_key: 'documents.create', expires_at: null }] };
      }
      return { rows: [] };
    }
  };

  const results = await Promise.all(
    Array.from({ length: 5 }, () => getEffectiveAccessCached(pool, { id: 99, email: 'dedup@example.com', role: 'author' }))
  );

  assert.equal(results.length, 5);
  assert.ok(results.every((r) => r.permissions.includes('documents.create')));
  // Only one access lookup wave (users + activeGrants + expiredTemp = 3 queries) instead of 5x3=15.
  assert.equal(queryCount, 3);
  clearEffectiveAccessCache();
});

test('classifySocketEvent routes addDocElements and comment events to review and content edits to edit', () => {
  assert.deepEqual(classifySocketEvent('addDocElements'), { feature: 'documents', action: 'review' });
  assert.deepEqual(classifySocketEvent('updateTemplateComment'), { feature: 'templates', action: 'review' });
  assert.deepEqual(classifySocketEvent('textChange'), { feature: 'documents', action: 'edit' });
  assert.deepEqual(classifySocketEvent('updateTemplateContent'), { feature: 'templates', action: 'edit' });
});

test('archive workflow updates via update_template and update_document pass with obsolete without edit', () => {
  const fullTemplateArchiveReq = {
    method: 'PUT',
    path: '/api/update_template/3d06dacd-d12f-48d4-96d3-f57378d89140',
    body: {
      name: 'oiyoiyou',
      content: '<p>Body</p>',
      template_approvers: { reviewers: [{ userId: 7 }], approvers: [] },
      status: 'pending_archive_review'
    }
  } as any;
  assert.equal(evaluateDynamicRoutePermission(fullTemplateArchiveReq, ['templates.obsolete']), true);
  assert.equal(evaluateDynamicRoutePermission(fullTemplateArchiveReq, ['templates.view']), false);

  const fullDocArchiveReq = {
    method: 'PUT',
    path: '/api/update_document/doc-99',
    body: {
      title: 'Policy',
      content: '{}',
      approvers: { reviewers: [], approvers: [{ userId: 8 }] },
      status: 'archive_draft'
    }
  } as any;
  assert.equal(evaluateDynamicRoutePermission(fullDocArchiveReq, ['documents.obsolete']), true);
  assert.equal(evaluateDynamicRoutePermission(fullDocArchiveReq, ['documents.view']), false);

  // Regular non-archive full updates still defer to route table (.edit)
  assert.equal(
    evaluateDynamicRoutePermission(
      { method: 'PUT', path: '/api/update_template/12', body: { name: 'X', content: 'Y', status: 'draft' } } as any,
      ['templates.obsolete']
    ),
    null
  );

  const reviewerWithoutEdit = { isSuperAdmin: false, permissions: ['templates.obsolete', 'documents.obsolete'] };
  assert.equal(checkStatusTransitionPermission(reviewerWithoutEdit, 'template', 'published', 'archive_draft').allowed, true);
  assert.equal(checkStatusTransitionPermission(reviewerWithoutEdit, 'template', 'published', 'pending_archive_review').allowed, true);
  assert.equal(checkStatusTransitionPermission(reviewerWithoutEdit, 'document', 'published', 'pending_archive_approval').allowed, true);
});

test('default-matrix Auditor and Consultant roles can reach bound document read endpoints without broad documents.view', () => {
  const auditorPerms = ['documents.file_access'];
  const consultantPerms = ['documents.review', 'documents.comment', 'documents.approve'];

  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/all-docs' } as any, auditorPerms, ['temporary_view']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/get_document/doc-1' } as any, auditorPerms, ['temporary_view']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/all-docs' } as any, consultantPerms, ['consultant']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/get_document/doc-1' } as any, consultantPerms, ['consultant']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/documents/doc-1/notes' } as any, consultantPerms, ['consultant']), true);

  // Scoped roles do not widen template reads or attachment reads (attachments still check documents.file_access in routePermissionTable).
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/templates/1' } as any, auditorPerms, ['temporary_view']), null);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/attachments/document/doc-1' } as any, consultantPerms, ['consultant']), null);

  // Non-scoped roles with View Published (documents.file_access) can read published docs; without either view grant stays strict.
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/all-docs' } as any, ['documents.file_access'], ['people_manager']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/get_document/doc-1' } as any, ['documents.file_access'], ['project_manager']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/all-docs' } as any, [], ['view_only']), null);

  // Reassign candidates accepts either reassign_own or reassign_others.
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/reassign-candidates' } as any, ['tasks.reassign_own']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/reassign-candidates' } as any, ['tasks.reassign_others']), true);
  assert.equal(evaluateDynamicRoutePermission({ method: 'GET', path: '/api/reassign-candidates' } as any, ['documents.view']), false);
});

test('every lifecycle endpoint denies (403) when its matrix permission is missing', () => {
  const isAllowed = (method: string, path: string, perms: string[], body?: any) => {
    const req = { method, path, body } as any;
    const dynamic = evaluateDynamicRoutePermission(req, perms);
    if (dynamic !== null) return dynamic;
    const reqPerm = toMatrixPermission(classifyRequest(req));
    return canAccess(perms, reqPerm.feature, reqPerm.action);
  };

  const cases: [string, string, string, any?][] = [
    ['GET', '/api/templates', 'templates.view'],
    ['GET', '/api/templates/1', 'templates.view'],
    ['GET', '/api/get_template/tpl-1', 'templates.view'],
    ['GET', '/api/get_template_content/tpl-1', 'templates.view'],
    ['GET', '/api/documents', 'documents.view'],
    ['GET', '/api/all-docs', 'documents.view'],
    ['GET', '/api/get_document/doc-1', 'documents.view'],
    ['GET', '/api/attachments/document/doc-1', 'documents.file_access'],
    ['GET', '/api/template_categories/1', 'folders.access'],
    ['PUT', '/api/template_review/tpl-1', 'templates.review'],
    ['PUT', '/api/template_approve/tpl-1', 'templates.approve'],
    ['PUT', '/api/update_template/tpl-1', 'templates.edit'],
    ['POST', '/api/newtemplate', 'templates.create'],
    ['DELETE', '/api/remove_template/tpl-1', 'templates.delete_draft'],
    ['PUT', '/api/document_review/doc-1', 'documents.review'],
    ['PUT', '/api/document_approve/doc-1', 'documents.approve'],
    ['PUT', '/api/update_document/doc-1', 'documents.edit'],
    ['POST', '/api/create-document', 'documents.create'],
    ['POST', '/api/documents/doc-1/revise', 'documents.create'],
    ['DELETE', '/api/remove_document/doc-1', 'documents.delete'],
    ['PUT', '/api/templates/tpl-1/status', 'templates.obsolete', { status: 'archive_draft' }],
    ['PUT', '/api/documents/doc-1/status', 'documents.obsolete', { status: 'archived' }],
  ];

  for (const [method, path, perm, body] of cases) {
    assert.equal(isAllowed(method, path, [], body), false, `${method} ${path} must deny (403) without ${perm}`);
    assert.equal(isAllowed(method, path, [perm], body), true, `${method} ${path} must allow with ${perm}`);
  }
});

test('delete and withdraw enforce order: 1) Non-published -> 2) Ownership -> 3) Permission', async () => {
  // 1) Published doc fails non-published check BEFORE ownership or global documents.delete permission
  let ownershipCalledForPublished = false;
  const pubRes = await enforceDeleteOrWithdrawOrder({
    user: { isSuperAdmin: false, permissions: [] }, // even without documents.delete!
    entityKind: 'document',
    mode: 'delete',
    currentStatus: 'published',
    checkOwnership: async () => {
      ownershipCalledForPublished = true;
      return false;
    },
  });
  assert.equal(pubRes.allowed, false);
  assert.equal(ownershipCalledForPublished, false);
  assert.match(pubRes.message, /published.*cannot be deleted/i);

  // Published withdraw also stops at step 1 before ownership or permission
  let withdrawOwnershipCalled = false;
  const pubWithdraw = await enforceDeleteOrWithdrawOrder({
    user: { isSuperAdmin: false, permissions: [] },
    entityKind: 'document',
    mode: 'withdraw',
    currentStatus: 'published',
    nextStatus: 'draft',
    checkOwnership: async () => {
      withdrawOwnershipCalled = true;
      return false;
    },
  });
  assert.equal(pubWithdraw.allowed, false);
  assert.equal(withdrawOwnershipCalled, false);
  assert.match(pubWithdraw.message, /published.*cannot be withdrawn/i);

  // 2) Non-owner fails ownership check BEFORE permission check (even with Admin + delete perms)
  const nonOwnerRes = await enforceDeleteOrWithdrawOrder({
    user: { isSuperAdmin: false, permissions: ['documents.delete'] },
    entityKind: 'document',
    mode: 'delete',
    currentStatus: 'draft',
    checkOwnership: async () => false,
  });
  assert.equal(nonOwnerRes.allowed, false);
  assert.match(nonOwnerRes.message, /only the document owner/i);

  // 3) Owner + non-published checks permission: Author + Doc passes; Author + Template fails; Admin + Template passes
  const authorPerms = BUILTIN_PERMISSIONS.author.map(([f, a]) => `${f}.${a}`);
  const adminPerms = BUILTIN_PERMISSIONS.org_admin.map(([f, a]) => `${f}.${a}`);

  const authorDocDelete = await enforceDeleteOrWithdrawOrder({
    user: { isSuperAdmin: false, permissions: authorPerms },
    entityKind: 'document',
    mode: 'delete',
    currentStatus: 'draft',
    checkOwnership: async () => true,
  });
  assert.equal(authorDocDelete.allowed, true);

  const authorDocWithdraw = await enforceDeleteOrWithdrawOrder({
    user: { isSuperAdmin: false, permissions: authorPerms },
    entityKind: 'document',
    mode: 'withdraw',
    currentStatus: 'pending_review',
    nextStatus: 'draft',
    checkOwnership: async () => true,
  });
  assert.equal(authorDocWithdraw.allowed, true);

  const authorTplDelete = await enforceDeleteOrWithdrawOrder({
    user: { isSuperAdmin: false, permissions: authorPerms },
    entityKind: 'template',
    mode: 'delete',
    currentStatus: 'draft',
    checkOwnership: async () => true,
  });
  assert.equal(authorTplDelete.allowed, false);
  assert.match(authorTplDelete.message, /templates\.delete_draft/);

  const adminTplDelete = await enforceDeleteOrWithdrawOrder({
    user: { isSuperAdmin: false, permissions: adminPerms },
    entityKind: 'template',
    mode: 'delete',
    currentStatus: 'draft',
    checkOwnership: async () => true,
  });
  assert.equal(adminTplDelete.allowed, true);
});

test('assertUserDocumentAccess(delete) enforces strict ownership even when user.role is admin', async () => {
  clearEffectiveAccessCache();
  const mockDb = {
    raw: {
      async query(sql: string) {
        if (sql.includes('COUNT(*)')) return { rows: [{ n: 0 }] };
        if (sql.includes('user_roles ur')) {
          return { rows: [{ role_key: 'org_admin', name: 'Admin', permission_key: 'documents.delete', expires_at: null }] };
        }
        return { rows: [] };
      },
    },
    async execute(sql: string) {
      if (sql.includes('FROM documents')) {
        return [[{
          document_id: 'doc-1',
          created_by: 42,
          organization_id: 1,
          approvers: '{}',
          status: 'draft',
          department: null,
          permission_type: null,
          perm_status: null,
        }]];
      }
      return [[{
        id: 1,
        role: 'admin',
        email: 'admin@example.com',
        organization_id: 1,
        status: 'active',
        token_version: 1,
      }]];
    },
  } as any;

  // Admin who does not own the doc cannot delete it even if legacy role is admin
  const nonOwnerAdminAllowed = await assertUserDocumentAccess('doc-1', 1, mockDb, 'delete');
  assert.equal(nonOwnerAdminAllowed, false);
  clearEffectiveAccessCache();
});
