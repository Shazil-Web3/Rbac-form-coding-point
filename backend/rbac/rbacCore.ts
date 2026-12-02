// Pure RBAC helpers shared by the migration, middleware, routes and tests.
// Source of truth for built-in roles/permissions is the RBAC catalog in
// rbacCatalog.ts.
import { BUILTIN_ROLE_DEFS, FEATURE_ACTIONS, BUILTIN_PERMISSIONS, LEGACY_ROLE_TO_RBAC_KEY } from "./rbacCatalog";

const RBAC_ROLES = BUILTIN_ROLE_DEFS.map(([roleKey, name, description]) => ({
  role_key: roleKey,
  name,
  description
}));

const RBAC_PERMISSIONS = Object.entries(FEATURE_ACTIONS).flatMap(([resource, actions]) =>
  actions.map(action => ({
    permission_key: `${resource}.${action}`,
    resource,
    action
  }))
);

// Display groups matching the approved spreadsheet matrix: label + category
// per row. A cell is granted when the role holds at least one permission in
// the group.
const FEATURE_GROUPS = [
  // ---- Group 1: ACCESS -------------------------------------------------------------------------------------------
  { key: 'create_personal_account', group: 'ACCESS', label: 'Create Personal Account', category: 'System Level',
    detail: 'Self-signup / personal account creation', permissions: ['users.create_personal_account'] },
  { key: 'reset_password', group: 'ACCESS', label: 'Reset Password', category: 'System Level',
    detail: 'Can reset own password', permissions: ['users.reset_password'] },
  { key: 'site_creation', group: 'ACCESS', label: 'Manage Site', category: 'System Level',
    detail: 'Create / configure sites (London / Paris), licence', permissions: ['organizations.site_create'] },
  { key: 'manage_user', group: 'ACCESS', label: 'Manage User', category: 'System Level',
    detail: 'Invite, deactivate, roles', permissions: ['users.manage'] },
  { key: 'manage_training', group: 'ACCESS', label: 'Manage Training', category: 'System Level',
    detail: 'Assign training matrix - now includes Training Admin', permissions: ['training.assign'] },
  { key: 'report_generation', group: 'ACCESS', label: 'Report Access', category: 'Analytics & Access',
    detail: 'Generate reports', permissions: ['reports.generate'] },
  { key: 'audit_trail', group: 'ACCESS', label: 'Audit Trail', category: 'Analytics & Access',
    detail: 'View the audit trail', permissions: ['audit.view'] },
  { key: 'data_import', group: 'ACCESS', label: 'Data Import', category: 'System Level',
    detail: 'Import data into the workspace', permissions: ['workspace.data_import'] },
  { key: 'approve_account', group: 'ACCESS', label: 'Approve Account', category: 'System Level',
    detail: 'Approve new accounts', permissions: ['users.approve'] },
  { key: 'account_management_tab', group: 'ACCESS', label: 'Account Management Tab Access', category: 'System Level',
    detail: 'Open the Account Management tab', permissions: ['users.account_management_tab'] },
  { key: 'view_personal_calendar', group: 'ACCESS', label: 'View Personal Calendar', category: 'System Level',
    detail: 'Own calendar', permissions: ['calendar.view_personal'] },
  { key: 'view_other_calendar', group: 'ACCESS', label: 'View Other Calendar', category: 'System Level',
    detail: "Other people's calendars", permissions: ['calendar.view_others'] },
  { key: 'reassign_own', group: 'ACCESS', label: 'Re-assign Own Tasks', category: '',
    detail: 'Hand own review / approval to someone else', permissions: ['tasks.reassign_own'] },
  { key: 'reassign_others', group: 'ACCESS', label: 'Re-assign Tasks to Others', category: '',
    detail: "Hand someone else's review / approval over", permissions: ['tasks.reassign_others'] },

  // ---- Group 2: TEMPLATE -------------------------------------------------------------------------------------------
  { key: 'create_template', group: 'TEMPLATE', label: 'Create / Revise', category: '',
    detail: 'New Rev', permissions: ['templates.create'] },
  { key: 'template_edit', group: 'TEMPLATE', label: 'Edit', category: '',
    detail: 'by invitation', permissions: ['templates.edit'] },
  { key: 'template_review', group: 'TEMPLATE', label: 'Comment / Review / Approve', category: '',
    detail: 'by invitation',
    permissions: ['templates.review', 'templates.comment', 'templates.approve'] },
  { key: 'view_template', group: 'TEMPLATE', label: 'View', category: '',
    detail: 'Read Only', permissions: ['templates.view'] },
  { key: 'delete_draft_template', group: 'TEMPLATE', label: 'Delete / Withdraw', category: '',
    detail: 'non-published', permissions: ['templates.delete_draft'] },
  { key: 'obsolete_template', group: 'TEMPLATE', label: 'Obsoleting', category: '',
    detail: 'Archive', permissions: ['templates.obsolete'] },

  // ---- Group 3: DOCUMENT -------------------------------------------------------------------------------------------
  { key: 'create_document', group: 'DOCUMENT', label: 'Create / Revise', category: '',
    detail: 'New Rev', permissions: ['documents.create'] },
  { key: 'document_edit', group: 'DOCUMENT', label: 'Edit', category: '',
    detail: 'by invitation, Same Dept', permissions: ['documents.edit'] },
  { key: 'document_review', group: 'DOCUMENT', label: 'Comment / Review / Approve', category: '',
    detail: 'by invitation',
    permissions: ['documents.review', 'documents.comment', 'documents.approve'] },
  { key: 'view_document', group: 'DOCUMENT', label: 'View In Progress', category: '',
    detail: 'per document, by invitation', permissions: ['documents.view'] },
  { key: 'file_access', group: 'DOCUMENT', label: 'View Published', category: '',
    detail: 'per document, Content, Rev History, Reference, Approver — view by invitation', permissions: ['documents.file_access'] },
  { key: 'folder_access', group: 'DOCUMENT', label: 'Full / Partial Folder Access', category: '',
    detail: 'Restricted folders (Legal, HR)', permissions: ['folders.access'] },
  { key: 'document_delete', group: 'DOCUMENT', label: 'Delete / Withdraw', category: '',
    detail: 'non-published', permissions: ['documents.delete'] },
  { key: 'obsolete_document', group: 'DOCUMENT', label: 'Obsoleting', category: '',
    detail: 'Archive', permissions: ['documents.obsolete'] },

  // ---- Group 4: TRAINING (Training Admin only; the training module itself is not built yet) ------------------------
  { key: 'training_curriculum', group: 'TRAINING', label: 'Training Curriculum / Exam Create', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - curriculum and exams', permissions: ['training.curriculum'] },
  { key: 'training_content_catalog', group: 'TRAINING', label: 'Content Catalog', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - manage Content Catalog', permissions: ['training.content_catalog'] },
  { key: 'training_class_library', group: 'TRAINING', label: 'Class Library', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - manage Class Library', permissions: ['training.class_library'] },
  { key: 'training_assignments', group: 'TRAINING', label: 'Assignments', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - manage Assignments', permissions: ['training.assignments'] },
  { key: 'training_matrix', group: 'TRAINING', label: 'Training Matrix', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - manage Training Matrix', permissions: ['training.training_matrix'] },
  { key: 'training_reports', group: 'TRAINING', label: 'Reports', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - manage Reports', permissions: ['training.training_reports'] },
  { key: 'training_records', group: 'TRAINING', label: 'Records', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - manage Records', permissions: ['training.training_records'] },
  { key: 'training_numbering_rule', group: 'TRAINING', label: 'Numbering Rule', category: 'Training Admin Only',
    detail: 'Training Admin responsibility - manage Numbering Rule', permissions: ['training.numbering_rule'] },
  { key: 'training_admin', group: 'TRAINING', label: 'Training Admin Access', category: 'Training',
    detail: 'Training administration area', permissions: ['training.admin'] },
  { key: 'training_classes', group: 'TRAINING', label: 'Classes', category: 'Training',
    detail: 'Attend training classes', permissions: ['training.classes'] }
];

// Super Admin is a platform override: it always has every permission in
// getEffectiveAccess, so its matrix column is locked against editing.
// The system role is locked too: nobody may be assigned it, ever.
const LOCKED_ROLE_KEYS = ['super_admin', 'system'];

function canEditRolePermissions(role: any) {
  return Boolean(role) && !LOCKED_ROLE_KEYS.includes(role.role_key);
}

function permissionSet(permissions: any) {
  return new Set(permissions || []);
}

function hasRbacPermission(permissions: any, resource: any, action: any) {
  const granted = permissionSet(permissions);
  return granted.has(`${resource}.${action}`) || granted.has(`${resource}.manage`);
}

// permissionsByRole: { [role_key]: string[] } -> screenshot-style matrix.
function buildMatrix(roles: any, permissionsByRole: any) {
  const rows = FEATURE_GROUPS.map(group => ({
    ...group,
    cells: roles.map((role: any) => {
      const granted = permissionSet(permissionsByRole[role.role_key] || []);
      return {
        role_key: role.role_key,
        granted: group.permissions.some(key => {
          const [feature] = key.split('.');
          return granted.has(key) || granted.has(`${feature}.manage`);
        })
      };
    })
  }));
  const total = rows.length * roles.length;
  const granted = rows.reduce(
    (sum, row) => sum + row.cells.filter((cell: any) => cell.granted).length, 0
  );
  const restrictedRoles = roles.filter((role: any) =>
    !rows.every(row => row.cells.find((c: any) => c.role_key === role.role_key)?.granted)
  ).length;
  return { roles, rows, stats: { granted, total, restrictedRoles } };
}

export {
  RBAC_ROLES,
  RBAC_PERMISSIONS,
  FEATURE_GROUPS,
  BUILTIN_PERMISSIONS,
  hasRbacPermission,
  buildMatrix,
  LOCKED_ROLE_KEYS,
  canEditRolePermissions,
  LEGACY_ROLE_TO_RBAC_KEY
};
