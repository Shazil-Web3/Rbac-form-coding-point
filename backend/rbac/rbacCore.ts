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
  { key: 'reassign_own', group: 'ACCESS', label: 'Re-assign Own Tasks', category: 'Content Operations',
    detail: 'Hand own review / approval to someone else', permissions: ['tasks.reassign_own'] },
  { key: 'reassign_others', group: 'ACCESS', label: 'Re-assign Tasks to Others', category: 'Content Operations',
    detail: "Hand someone else's review / approval over", permissions: ['tasks.reassign_others'] },

  // ---- Group 2: TEMPLATE LIFECYCLE ---------------------------------------------------------------------------------
  { key: 'view_template', group: 'TEMPLATE', label: 'View Template', category: 'Content Operations',
    detail: 'View templates', permissions: ['templates.view'] },
  { key: 'template_review', group: 'TEMPLATE', label: 'Template Comment / Review / Approve', category: 'Content Operations',
    detail: 'Review, comment on and approve templates',
    permissions: ['templates.review', 'templates.comment', 'templates.approve'] },
  { key: 'create_template', group: 'TEMPLATE', label: 'Template Create / Update', category: 'Content Operations',
    detail: 'Create and update templates', permissions: ['templates.create'] },
  { key: 'template_edit', group: 'TEMPLATE', label: 'Template Edit', category: 'Content Operations',
    detail: 'Edit template content', permissions: ['templates.edit'] },
  { key: 'delete_draft_template', group: 'TEMPLATE', label: 'Template Delete / Pull Back', category: 'Content Operations',
    detail: 'Delete a draft template or pull it back', permissions: ['templates.delete_draft'] },
  { key: 'obsolete_template', group: 'TEMPLATE', label: 'Obsoleting Template', category: 'Content Operations',
    detail: 'Mark a template obsolete', permissions: ['templates.obsolete'] },

  // ---- Group 3: DOCUMENT ---------------------------------------------------------------------------------------------
  { key: 'view_document', group: 'DOCUMENT', label: 'View Document', category: 'Content Operations',
    detail: 'View documents', permissions: ['documents.view'] },
  // Client change (2026-11-18 video): File (Document) Access moved here from the Access group.
  { key: 'folder_access', group: 'DOCUMENT', label: 'Full / Partial Folder Access', category: 'Content Operations',
    detail: 'Folder access for the role', permissions: ['folders.access'] },
  { key: 'file_access', group: 'DOCUMENT', label: 'File (Document) Access', category: 'Content Operations',
    detail: 'Open files and attachments of documents', permissions: ['documents.file_access'] },
  { key: 'document_review', group: 'DOCUMENT', label: 'Document Comment / Review / Approve', category: 'Content Operations',
    detail: 'Review, comment on and approve documents',
    permissions: ['documents.review', 'documents.comment', 'documents.approve'] },
  { key: 'document_edit', group: 'DOCUMENT', label: 'Document Edit (Invited Only / Same Dept)', category: 'Content Operations',
    detail: 'Edit document content', permissions: ['documents.edit'] },
  { key: 'create_document', group: 'DOCUMENT', label: 'Document Create', category: 'Content Operations',
    detail: 'Create documents', permissions: ['documents.create'] },
  { key: 'document_delete', group: 'DOCUMENT', label: 'Document Delete / Pull Back', category: 'Content Operations',
    detail: 'Delete a draft document or pull it back', permissions: ['documents.delete'] },
  { key: 'obsolete_document', group: 'DOCUMENT', label: 'Obsoleting Document', category: 'Content Operations',
    detail: 'Mark a document obsolete', permissions: ['documents.obsolete'] },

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
