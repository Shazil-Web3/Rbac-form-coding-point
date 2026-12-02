import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_PERMISSIONS, BUILTIN_ROLE_DEFS } from "../rbac/rbacCatalog";
import {
  LEGACY_ROLE_BY_RBAC_ROLE_KEY,
  MemberAssignmentError,
  assertRbacAssignmentAllowed,
  assertSameOrgOrSuperAdmin,
  resolveConsultantAssignment,
  resolveInviteRbacRole,
  resolveTempViewAssignment,
} from "./memberRbacAssignment";
import { FEATURE_GROUPS, LOCKED_ROLE_KEYS, buildMatrix, canEditRolePermissions } from "../rbac/rbacCore";
import { BUILTIN_PERMISSIONS as BUILTIN_PERMS_FOR_MATRIX } from "../rbac/rbacCatalog";
import { isConsultantVisibleStatus } from "../documents/resourceAccessChecks";

// Auditor (temporary_view) and Consultant backend RBAC: the admin-chosen access time, the
// consultant binding, the consultant catalog grants and the in-review visibility
// rule. UI names such as 'reviewers' / 'sss' / 'CommTrial' resolve to backend
// document IDs by name lookup; the checks below pin the backend behavior.

function fakePool(docRows: any[]) {
  return {
    raw: {
      query: async () => ({ rows: docRows }),
    },
  } as any;
}

test('temporary view access time is chosen by the admin (no 8h cap), only a one-year sanity limit', async () => {
  const approved = fakePool([{ document_id: 'doc-reviewers' }]);
  // Old 8h maximum: still allowed.
  const eight = await resolveTempViewAssignment(approved, {
    roleKey: 'temporary_view', expiresIn: '4h', extraHours: 4,
    approvedDocumentId: 'doc-reviewers', orgId: 1,
  });
  assert.equal(eight?.totalHours, 8);
  // Longer than 8h (e.g. 3 days x 8h = 24h, or 1h + 47h = 48h): now allowed.
  const day = await resolveTempViewAssignment(approved, {
    roleKey: 'temporary_view', expiresIn: '4h', extraHours: 20,
    approvedDocumentId: 'doc-reviewers', orgId: 1,
  });
  assert.equal(day?.totalHours, 24);
  const twoDays = await resolveTempViewAssignment(approved, {
    roleKey: 'temporary_view', expiresIn: '1h', extraHours: 47,
    approvedDocumentId: 'doc-reviewers', orgId: 1,
  });
  assert.equal(twoDays?.totalHours, 48);
  // Negative or fractional extra hours are still rejected.
  await assert.rejects(
    () => resolveTempViewAssignment(approved, {
      roleKey: 'temporary_view', expiresIn: '1h', extraHours: -1,
      approvedDocumentId: 'doc-reviewers', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError
  );
  // More than one year: rejected by the sanity limit.
  await assert.rejects(
    () => resolveTempViewAssignment(approved, {
      roleKey: 'temporary_view', expiresIn: '1h', extraHours: 24 * 365,
      approvedDocumentId: 'doc-reviewers', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError
  );
});

test('consultant binding requires an in-review document of the same organization', async () => {
  const inReview = fakePool([{ document_id: 'doc-commtrial', status: 'pending_review' }]);
  const single = await resolveConsultantAssignment(inReview, {
    roleKey: 'consultant', consultantDocumentId: 'doc-commtrial', orgId: 1,
  });
  assert.equal(single?.consultantDocumentId, 'doc-commtrial');
  assert.deepEqual(single?.extraDocumentIds, []);
  // Multiple in-review documents: primary plus extras.
  const multi = await resolveConsultantAssignment(inReview, {
    roleKey: 'consultant', consultantDocumentId: 'doc-commtrial',
    consultantDocumentIds: ['doc-commtrial', 'doc-extra'], orgId: 1,
  });
  assert.equal(multi?.consultantDocumentId, 'doc-commtrial');
  assert.deepEqual(multi?.extraDocumentIds, ['doc-extra']);
  // Missing binding.
  await assert.rejects(
    () => resolveConsultantAssignment(inReview, { roleKey: 'consultant', orgId: 1 }),
    (error: any) => error instanceof MemberAssignmentError
  );
  // Bound to an approved document: consultants lose view after approval.
  const approved = fakePool([{ document_id: 'doc-reviewers', status: 'approved' }]);
  await assert.rejects(
    () => resolveConsultantAssignment(approved, {
      roleKey: 'consultant', consultantDocumentId: 'doc-reviewers', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError && /in-review/i.test(error.message)
  );
  // Bound to a draft document: consultants never see drafts.
  const draft = fakePool([{ document_id: 'doc-draft', status: 'draft' }]);
  await assert.rejects(
    () => resolveConsultantAssignment(draft, {
      roleKey: 'consultant', consultantDocumentId: 'doc-draft', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError && /in-review/i.test(error.message)
  );
  // Bound to an archived document.
  const archived = fakePool([{ document_id: 'doc-old', status: 'archived' }]);
  await assert.rejects(
    () => resolveConsultantAssignment(archived, {
      roleKey: 'consultant', consultantDocumentId: 'doc-old', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError
  );
  // Document of another organization.
  await assert.rejects(
    () => resolveConsultantAssignment(fakePool([]), {
      roleKey: 'consultant', consultantDocumentId: 'doc-other', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError
  );
  // Consultant binding sent for another role.
  await assert.rejects(
    () => resolveConsultantAssignment(inReview, {
      roleKey: 'author', consultantDocumentId: 'doc-commtrial', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError
  );
  // Temporary view fields are rejected for the consultant role and vice versa.
  await assert.rejects(
    () => resolveTempViewAssignment(inReview, {
      roleKey: 'consultant', expiresIn: '1h', orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError
  );
});

test('consultant catalog role: comment/review/approve only, never view/file_access/edit or templates', () => {
  assert.ok(BUILTIN_ROLE_DEFS.some(([key]) => key === 'consultant'), 'consultant role is registered');
  const granted = new Set(
    (BUILTIN_PERMISSIONS as Record<string, string[][]>).consultant.map(([f, a]) => `${f}.${a}`)
  );
  for (const permission of [
    'documents.comment', 'documents.review', 'documents.approve',
  ]) {
    assert.equal(granted.has(permission), true, `consultant holds ${permission}`);
  }
  for (const permission of [
    'documents.view', 'documents.file_access',
    'documents.edit', 'documents.create', 'documents.delete', 'documents.obsolete',
    'documents.manage', 'templates.view', 'templates.comment', 'templates.review',
    'templates.approve', 'templates.edit', 'templates.create',
  ]) {
    assert.equal(granted.has(permission), false, `consultant never holds ${permission}`);
  }
});

test('consultant sees a document only while it is in-review (never draft)', () => {
  for (const status of ['pending_review', 'reviewed', 'pending_approval', 'pending_revision']) {
    assert.equal(isConsultantVisibleStatus(status), true, `${status} is visible`);
  }
  for (const status of ['draft', 'approved', 'published', 'revised', 'archived', 'archive_draft', 'rejected', null, undefined, '']) {
    assert.equal(isConsultantVisibleStatus(status), false, `${String(status)} is hidden`);
  }
});

test('temporary view accepts extra published documents, auditor label and trainer/student roles', async () => {
  const published = fakePool([{ document_id: 'doc-a', status: 'published' }]);
  const multi = await resolveTempViewAssignment(published, {
    roleKey: 'temporary_view', expiresIn: '4h', extraHours: 0,
    approvedDocumentId: 'doc-a', approvedDocumentIds: ['doc-a', 'doc-b'], orgId: 1,
  });
  assert.equal(multi?.approvedDocumentId, 'doc-a');
  assert.deepEqual(multi?.extraDocumentIds, ['doc-b']);
  // The Temp View display name is now Auditor; the backend key is unchanged.
  const tempDef = BUILTIN_ROLE_DEFS.find(([key]) => key === 'temporary_view');
  assert.equal(tempDef?.[1], 'Auditor');
  // Trainer reviews assigned docs but gets no templates; Student gets training only.
  const trainer = new Set(
    (BUILTIN_PERMISSIONS as Record<string, string[][]>).trainer.map(([f, a]) => `${f}.${a}`)
  );
  assert.equal(trainer.has('training.classes'), true);
  assert.equal(trainer.has('documents.review'), true);
  assert.equal(trainer.has('templates.view'), false);
  const student = new Set(
    (BUILTIN_PERMISSIONS as Record<string, string[][]>).student.map(([f, a]) => `${f}.${a}`)
  );
  assert.equal(student.has('training.classes'), true);
  assert.equal(student.has('documents.view'), false);
  assert.equal(student.has('templates.view'), false);
  assert.equal(student.has('documents.create'), false);
  // No Employee role exists anywhere in the catalog.
  assert.ok(!(BUILTIN_ROLE_DEFS as string[][]).some(([key]) => key === 'employee'));
});

test('system can never be assigned, super admin and tech support need a super admin assigner', () => {
  // System is rejected for everyone, even super admins.
  assert.throws(
    () => assertRbacAssignmentAllowed({ role_key: 'system', name: 'System' }, { isSuperAdmin: true }),
    (error: any) => error instanceof MemberAssignmentError && /system/i.test(error.message)
  );
  assert.throws(
    () => assertRbacAssignmentAllowed({ role_key: 'system', name: 'System' }, { isSuperAdmin: false }),
    (error: any) => error instanceof MemberAssignmentError
  );
  // Super Admin assignment requires a super admin assigner.
  assert.throws(
    () => assertRbacAssignmentAllowed({ role_key: 'super_admin', name: 'Super Admin' }, { isSuperAdmin: false }),
    (error: any) => error instanceof MemberAssignmentError && /super admin/i.test(error.message)
  );
  assert.doesNotThrow(() =>
    assertRbacAssignmentAllowed({ role_key: 'super_admin', name: 'Super Admin' }, { isSuperAdmin: true })
  );
  // Tech Support assignment requires a super admin assigner (time-boxed via the RBAC Dashboard).
  assert.throws(
    () => assertRbacAssignmentAllowed({ role_key: 'tech_support', name: 'Tech Support' }, { isSuperAdmin: false }),
    (error: any) => error instanceof MemberAssignmentError && /super admin/i.test(error.message)
  );
  assert.doesNotThrow(() =>
    assertRbacAssignmentAllowed({ role_key: 'tech_support', name: 'Tech Support' }, { isSuperAdmin: true })
  );
  // Ordinary roles stay assignable.
  assert.doesNotThrow(() => assertRbacAssignmentAllowed({ role_key: 'author', name: 'Author' }, {}));
});

test('org isolation: same org allowed, cross-org denied, super admin bypasses', () => {
  assert.doesNotThrow(() => assertSameOrgOrSuperAdmin(1, 1, false));
  assert.doesNotThrow(() => assertSameOrgOrSuperAdmin('2', 2, false));
  assert.throws(
    () => assertSameOrgOrSuperAdmin(1, 2, false),
    (error: any) => error instanceof MemberAssignmentError && /organization mismatch/i.test(error.message)
  );
  assert.doesNotThrow(() => assertSameOrgOrSuperAdmin(1, 2, true));
  assert.doesNotThrow(() => assertSameOrgOrSuperAdmin(null, 2, false));
});

test('invitations accept trainer and student with viewer legacy mapping', async () => {
  const pool: any = { raw: { query: async () => ({ rows: [{ role_key: 'trainer' }] }) } };
  const assigned = await resolveInviteRbacRole(pool, {}, 'trainer');
  assert.equal(assigned?.roleKey, 'trainer');
  assert.equal(assigned?.legacyRole, 'viewer');
});

test('invitations reject system and tech support roles', async () => {
  const pool: any = { raw: { query: async () => ({ rows: [] }) } };
  await assert.rejects(
    () => resolveInviteRbacRole(pool, { isSuperAdmin: true }, 'system'),
    (error: any) => error instanceof MemberAssignmentError && /system/i.test(error.message)
  );
  await assert.rejects(
    () => resolveInviteRbacRole(pool, { isSuperAdmin: true }, 'tech_support'),
    (error: any) => error instanceof MemberAssignmentError && /time-boxed/i.test(error.message)
  );
});

test('tech support catalog: read-only cross-functional grants, matrix locks system', () => {
  const def = BUILTIN_ROLE_DEFS.find(([key]) => key === 'tech_support');
  assert.ok(def, 'tech support role is registered');
  const granted = new Set(
    (BUILTIN_PERMISSIONS as Record<string, string[][]>).tech_support.map(([f, a]) => `${f}.${a}`)
  );
  for (const permission of [
    'documents.view', 'documents.file_access', 'templates.view',
    'training.view', 'training.classes', 'audit.view',
  ]) {
    assert.equal(granted.has(permission), true, `tech support holds ${permission}`);
  }
  for (const permission of [
    'documents.edit', 'documents.create', 'documents.delete', 'documents.review', 'documents.approve', 'documents.comment',
    'templates.create', 'templates.edit', 'templates.delete', 'training.admin', 'access_levels.manage',
  ]) {
    assert.equal(granted.has(permission), false, `tech support never holds ${permission}`);
  }
  assert.ok(LEGACY_ROLE_BY_RBAC_ROLE_KEY.tech_support, 'tech support has a legacy display mapping');
  assert.ok(LOCKED_ROLE_KEYS.includes('super_admin'), 'matrix locks super admin');
  assert.ok(LOCKED_ROLE_KEYS.includes('system'), 'matrix locks system');
  assert.equal(canEditRolePermissions({ role_key: 'super_admin' }), false);
  assert.equal(canEditRolePermissions({ role_key: 'system' }), false);
  assert.equal(canEditRolePermissions({ role_key: 'author' }), true);
});

test('rbac matrix exposes trainer, student and tech support columns', () => {
  const roles = ['temporary_view', 'consultant', 'trainer', 'student', 'tech_support', 'author'].map((role_key, index) => ({
    id: index + 1, role_key, name: role_key, is_system: false,
  }));
  const permissionsByRole: Record<string, string[]> = {};
  for (const role of roles) {
    permissionsByRole[role.role_key] = (BUILTIN_PERMS_FOR_MATRIX as Record<string, string[][]>)[role.role_key].map(([f, a]) => `${f}.${a}`);
  }
  const matrix = buildMatrix(roles, permissionsByRole);
  const keys = matrix.roles.map((role: any) => role.role_key);
  for (const expected of ['temporary_view', 'consultant', 'trainer', 'student', 'tech_support']) {
    assert.ok(keys.includes(expected), `matrix exposes ${expected}`);
  }
});

test('rbac matrix view rows carry view-only permissions', () => {
  const viewTemplate = FEATURE_GROUPS.find((row: any) => row.key === 'view_template');
  const viewDocument = FEATURE_GROUPS.find((row: any) => row.key === 'view_document');
  assert.ok(viewTemplate, 'View Template row exists');
  assert.ok(viewDocument, 'View Document row exists');
  assert.deepEqual(viewTemplate.permissions, ['templates.view']);
  assert.deepEqual(viewDocument.permissions, ['documents.view']);
});

test('multi-doc assignment validates every picked document', async () => {
  const byId = (known: Record<string, any>) => ({
    raw: { query: async (_sql: string, params: any[] = []) => ({ rows: known[String(params?.[0])] ? [known[String(params?.[0])]] : [] }) },
  }) as any;
  const publishedOnly = byId({ 'doc-a': { document_id: 'doc-a', status: 'published' } });
  await assert.rejects(
    () => resolveTempViewAssignment(publishedOnly, {
      roleKey: 'temporary_view', expiresIn: '4h', extraHours: 0,
      approvedDocumentId: 'doc-a', approvedDocumentIds: ['doc-bad'], orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError && /published/i.test(error.message)
  );
  const inReviewOnly = byId({ 'doc-x': { document_id: 'doc-x', status: 'pending_review' } });
  await assert.rejects(
    () => resolveConsultantAssignment(inReviewOnly, {
      roleKey: 'consultant', consultantDocumentId: 'doc-x', consultantDocumentIds: ['doc-y'], orgId: 1,
    }),
    (error: any) => error instanceof MemberAssignmentError
  );
});

test('scoped assignment helpers do not block ordinary roles', () => {
  assert.doesNotThrow(() => assertRbacAssignmentAllowed({ role_key: 'temporary_view' }, {}));
  assert.doesNotThrow(() => assertRbacAssignmentAllowed({ role_key: 'consultant' }, {}));
  assert.doesNotThrow(() => assertRbacAssignmentAllowed({ role_key: 'trainer', name: 'Trainer' }, {}));
  assert.doesNotThrow(() => assertRbacAssignmentAllowed({ role_key: 'author', name: 'Author' }, {}));
});
