import React from 'react';

/** Roles the Add/Edit User picker and the RBAC assign panel offer (plus any custom role). */
export const BUILTIN_ROLE_KEYS = [
  'system', 'org_admin', 'training_admin', 'author', 'review_approval',
  'project_manager', 'people_manager', 'view_only', 'temporary_view',
  'consultant', 'trainer', 'student', 'tech_support',
];
export const PICKABLE_ROLE_KEYS = [
  'org_admin', 'author', 'temporary_view', 'consultant', 'trainer', 'student',
];
// Legacy built-in roles: still assignable (existing members may hold them), shown in their own group.
export const LEGACY_ASSIGNABLE_ROLE_KEYS = ['training_admin', 'review_approval', 'project_manager', 'people_manager', 'view_only'];

export interface RoleSelectOption {
  value: string;
  label: string;
}

/**
 * One grouped dropdown list shared by Place 1 (Add/Edit User) and Place 2 (RBAC assign panel),
 * so both places always show the same assignable roles from the same matrix.
 * System / Super Admin are system-only and never listed; org_admin needs a super admin.
 */
export function buildRoleSelectGroups(
  rbacRoles: Array<{ role_key: string; name: string }>,
  isSuperAdmin?: boolean
): Array<{ label: string; options: RoleSelectOption[] }> {
  const eligible = (rbacRoles || []).filter((role) =>
    role.role_key !== 'super_admin' &&
    role.role_key !== 'system' &&
    (isSuperAdmin || role.role_key !== 'org_admin') &&
    (PICKABLE_ROLE_KEYS.includes(role.role_key) ||
      LEGACY_ASSIGNABLE_ROLE_KEYS.includes(role.role_key) ||
      !BUILTIN_ROLE_KEYS.includes(role.role_key))
  );
  const toOptions = (keys: string[]): RoleSelectOption[] =>
    eligible
      .filter((role) => keys.includes(role.role_key))
      .map((role) => ({ value: role.role_key, label: role.name }));
  const custom = eligible
    .filter((role) => !BUILTIN_ROLE_KEYS.includes(role.role_key))
    .map((role) => ({ value: role.role_key, label: role.name }));
  const groups: Array<{ label: string; options: RoleSelectOption[] }> = [
    { label: 'Product roles', options: toOptions(PICKABLE_ROLE_KEYS) },
    { label: 'Legacy roles', options: toOptions(LEGACY_ASSIGNABLE_ROLE_KEYS) },
  ];
  if (custom.length > 0) groups.push({ label: 'Custom roles', options: custom });
  return groups.filter((group) => group.options.length > 0);
}

/** In-review document statuses a Consultant may be bound to (never draft/approved/published/archived). */
export const CONSULTANT_DOC_STATUSES = [
  'pending_review', 'reviewed', 'pending_approval', 'pending_revision',
];

export interface MinimalScopedUser {
  accessLevel?: { key: string | null } | null;
  role?: string | null;
}

/** The member's active RBAC role key (falls back to the legacy display role). */
export function getActiveRbacKey(user?: MinimalScopedUser | null): string {
  return String(user?.accessLevel?.key || (user as any)?.accessLevelKey || user?.role || '').toLowerCase();
}

/** Auditor (temporary_view) or Consultant: external, bound to specific documents only. */
export function isScopedExternalUser(user?: MinimalScopedUser | null): boolean {
  const key = getActiveRbacKey(user);
  return key === 'temporary_view' || key === 'consultant';
}

/** Student: training classes only, no documents, no templates. */
export function isStudentUser(user?: MinimalScopedUser | null): boolean {
  return getActiveRbacKey(user) === 'student';
}

/** Trainer: training plus review of assigned documents, no templates. */
export function isTrainerUser(user?: MinimalScopedUser | null): boolean {
  return getActiveRbacKey(user) === 'trainer';
}

/** Legacy users.role display value kept for each RBAC role. */
export const LEGACY_ROLE_BY_RBAC_ROLE_KEY: Record<string, string> = {
  org_admin: 'admin',
  author: 'author',
  review_approval: 'reviewer',
  project_manager: 'project_manager',
  people_manager: 'viewer',
  view_only: 'viewer',
  temporary_view: 'viewer',
  consultant: 'viewer',
  trainer: 'viewer',
  student: 'viewer',
};

export function parseWorkflowPeople(raw: any): Array<{ userId?: any; id?: any; email?: string }> {
  let wf = raw;
  if (typeof wf === 'string') {
    try { wf = JSON.parse(wf); } catch (e) { return []; }
  }
  if (!wf || typeof wf !== 'object') return [];
  const reviewers = Array.isArray(wf.reviewers) ? wf.reviewers : [];
  const approvers = Array.isArray(wf.approvers) ? wf.approvers : [];
  return [...reviewers, ...approvers];
}

/**
 * Double-check rule for Consultants: the Admin assignment AND the Author inviting
 * the Consultant as Reviewer in the document workflow are BOTH required per
 * document. Shows a warning for each selected doc the Author has not listed yet.
 */
export function ConsultantDoubleCheckWarning({ docIds, memberEmail, docWorkflows, inReviewDocs }: {
  docIds: string[];
  memberEmail: string;
  docWorkflows: Record<string, any>;
  inReviewDocs: Array<{ document_id: string; title: string }>;
}) {
  if (!docIds || docIds.length === 0) return null;
  const email = String(memberEmail || '').trim().toLowerCase();
  const waiting = docIds
    .map((id) => {
      const doc = inReviewDocs.find((item) => String(item.document_id) === String(id));
      const listed = email
        ? parseWorkflowPeople(docWorkflows[id]).some((person) => String(person?.email || '').trim().toLowerCase() === email)
        : false;
      const loaded = Object.prototype.hasOwnProperty.call(docWorkflows, id);
      return { id, title: doc?.title || id, loaded, listed };
    })
    .filter((row) => row.loaded && !row.listed);
  if (waiting.length === 0) return null;
  return (
    <div style={{ border: '1px solid #faad14', background: '#fffbe6', borderRadius: 6, padding: '8px 12px', marginBottom: 16 }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>Consultant assigned by Admin, waiting for Author to add as Reviewer</div>
      <div style={{ fontSize: 12 }}>Access is granted only after both steps are done. Still waiting on: {waiting.map((row) => row.title).join(', ')}</div>
    </div>
  );
}
