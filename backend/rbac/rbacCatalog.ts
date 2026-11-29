// Built-in RBAC role catalog (moved from the removed Access Levels system).
const BUILTIN_ROLE_DEFS = [
  ['system', 'System', 'System account approval permission from the access matrix.'],
  ['org_admin', 'Admin', 'Administrator permissions defined by the access matrix.'],
  ['training_admin', 'Training Admin', 'Manages curriculum and training only.'],
  ['author', 'Author', 'Author permissions defined by the access matrix.'],
  ['review_approval', 'Approver/Reviewer', 'Review and approval permissions defined by the access matrix.'],
  ['project_manager', 'Project Manager', 'Project manager permissions defined by the access matrix.'],
  ['people_manager', 'People Manager', 'People manager permissions defined by the access matrix.'],
  ['view_only', 'View', 'View permissions defined by the access matrix.'],
  ['temporary_view', 'Auditor', 'Auditor (external read-only): the assigned published documents only, access time set by the admin. Backend key stays temporary_view.'],
  ['consultant', 'Consultant', 'External reviewer: view / comment / review / approve assigned in-review documents only, never edit, loses view after approval.'],
  ['trainer', 'Trainer', 'Training plus review of assigned documents. No templates, no publishing.'],
  ['student', 'Student', 'Training classes only. No documents, no templates.'],
  ['tech_support', 'Tech Support', 'Cross-org read-only support: view docs, templates, training and audit. Time-boxed grant, super-admin assigned only.'],
  ['super_admin', 'Super Admin', 'Platform-wide administration and RBAC management.']
];

const FEATURE_ACTIONS = {
  documents: ['view', 'create', 'edit', 'delete', 'review', 'comment', 'approve', 'export', 'file_access', 'obsolete', 'manage'],
  templates: ['view', 'create', 'edit', 'delete', 'review', 'comment', 'approve', 'export', 'obsolete', 'delete_draft', 'manage'],
  users: ['view', 'create', 'edit', 'delete', 'manage', 'create_personal_account', 'approve', 'reset_password', 'account_management_tab'],
  organizations: ['view', 'create', 'edit', 'delete', 'manage', 'site_create'],
  folders: ['access'],
  reports: ['generate'],
  training: ['view', 'create', 'edit', 'delete', 'review', 'approve', 'admin', 'classes', 'manage',
    'assign', 'curriculum', 'content_catalog', 'class_library', 'assignments', 'training_matrix',
    'training_reports', 'training_records', 'numbering_rule'],
  references: ['view', 'create', 'edit', 'delete'],
  numbering: ['view', 'create', 'edit', 'delete', 'manage'],
  tasks: ['view', 'create', 'edit', 'delete', 'manage', 'reassign_own', 'reassign_others'],
  calendar: ['view', 'create', 'edit', 'delete', 'view_personal', 'view_others'],
  audit: ['view', 'export', 'manage'],
  workspace: ['view', 'create', 'edit', 'delete', 'data_import'],
  billing: ['view', 'manage'],
  access_levels: ['view', 'create', 'edit', 'delete', 'manage']
};

const BUILTIN_PERMISSIONS = {
  // Approved spreadsheet matrix: the System role holds no grants.
  system: [],
  org_admin: [
    ['templates', 'view'], ['templates', 'create'], ['documents', 'create'], ['documents', 'review'],
    ['documents', 'comment'], ['documents', 'approve'], ['documents', 'view'],
    ['users', 'view'], ['users', 'manage'], ['users', 'create_personal_account'],
    ['users', 'approve'], ['calendar', 'view_personal'], ['calendar', 'view_others'],
    ['users', 'reset_password'],
    ['organizations', 'site_create'], ['folders', 'access'],
    ['audit', 'view'], ['reports', 'generate'], ['templates', 'obsolete'],
    ['documents', 'obsolete'], ['templates', 'delete_draft'], ['tasks', 'reassign_own'],
    ['tasks', 'reassign_others'], ['users', 'account_management_tab'],
    ['training', 'view'], ['training', 'admin'], ['training', 'classes'],
    ['calendar', 'view'], ['billing', 'view'], ['billing', 'manage']
  ],
  training_admin: [
    ['training', 'view'], ['training', 'classes'], ['training', 'admin'], ['training', 'assign'],
    ['training', 'curriculum'], ['training', 'content_catalog'], ['training', 'class_library'],
    ['training', 'assignments'], ['training', 'training_matrix'], ['training', 'training_reports'],
    ['training', 'training_records'], ['training', 'numbering_rule'], ['calendar', 'view'],
    ['calendar', 'view_personal'], ['users', 'create_personal_account'], ['users', 'reset_password']
  ],
  author: [
    ['templates', 'view'], ['templates', 'create'], ['documents', 'view'], ['documents', 'create'], ['documents', 'review'],
    ['documents', 'comment'], ['documents', 'approve'], ['users', 'create_personal_account'],
    ['calendar', 'view_personal'], ['users', 'reset_password'], ['folders', 'access'],
    ['reports', 'generate'], ['documents', 'obsolete'], ['templates', 'delete_draft'],
    ['tasks', 'reassign_own'], ['training', 'view'], ['training', 'classes'],
    ['calendar', 'view']
  ],
  // Approver / Reviewer (client, video of 2026-11-18): views documents and templates, edits and reviews only what they
  // are invited to, can NOT create documents or templates. Same grants the live database already holds.
  review_approval: [
    ['documents', 'view'], ['documents', 'review'], ['documents', 'comment'],
    ['documents', 'approve'], ['documents', 'edit'], ['documents', 'file_access'],
    ['templates', 'view'], ['templates', 'review'], ['templates', 'comment'], ['templates', 'approve'], ['templates', 'edit'],
    ['tasks', 'reassign_own'], ['users', 'create_personal_account'],
    ['calendar', 'view_personal'], ['users', 'reset_password'], ['folders', 'access'],
    ['reports', 'generate'], ['training', 'view'], ['training', 'classes'],
    ['calendar', 'view']
  ],
  project_manager: [
    ['templates', 'view'], ['templates', 'create'], ['users', 'create_personal_account'], ['calendar', 'view_personal'],
    ['calendar', 'view_others'], ['users', 'reset_password'], ['folders', 'access'],
    ['documents', 'view'], ['reports', 'generate'], ['tasks', 'reassign_own'],
    ['tasks', 'reassign_others'], ['training', 'view'], ['training', 'classes'],
    ['calendar', 'view']
  ],
  people_manager: [
    ['templates', 'view'], ['users', 'create_personal_account'], ['calendar', 'view_personal'],
    ['calendar', 'view_others'], ['users', 'reset_password'], ['folders', 'access'],
    ['documents', 'view'], ['reports', 'generate'], ['tasks', 'reassign_own'],
    ['tasks', 'reassign_others'], ['training', 'view'], ['training', 'classes'],
    ['calendar', 'view']
  ],
  view_only: [
    ['users', 'create_personal_account'], ['users', 'reset_password'],
    ['folders', 'access'], ['documents', 'view'], ['training', 'view'], ['training', 'classes']
  ],
  temporary_view: [
    ['documents', 'view'], ['documents', 'file_access']
  ],
  // Consultant (external): may view, comment, review and approve the assigned
  // in-review documents only. Never edit, create, delete, obsolete or touch
  // templates. The per-document binding is enforced in resourceAccessChecks,
  // not by these global grants.
  consultant: [
    ['documents', 'view'], ['documents', 'file_access'],
    ['documents', 'comment'], ['documents', 'review'], ['documents', 'approve']
  ],
  // Trainer: training plus review of assigned documents. No templates, no publishing.
  trainer: [
    ['users', 'create_personal_account'], ['calendar', 'view_personal'],
    ['users', 'reset_password'], ['folders', 'access'],
    ['documents', 'view'], ['documents', 'review'], ['documents', 'comment'], ['documents', 'file_access'],
    ['training', 'view'], ['training', 'classes'],
    ['calendar', 'view']
  ],
  // Student: training classes only. No documents, no templates.
  student: [
    ['users', 'create_personal_account'], ['users', 'reset_password'],
    ['training', 'view'], ['training', 'classes'],
    ['calendar', 'view']
  ],
  // Tech Support: cross-org read-only support. Assigned by super admins only,
  // always with an expiry (time-boxed grant handled like temporary_view).
  tech_support: [
    ['users', 'create_personal_account'], ['users', 'reset_password'],
    ['documents', 'view'], ['documents', 'file_access'],
    ['templates', 'view'],
    ['training', 'view'], ['training', 'classes'],
    ['audit', 'view'],
    ['calendar', 'view']
  ],
  super_admin: Object.entries(FEATURE_ACTIONS)
    .flatMap(([feature, actions]) => actions.map(action => [feature, action]))
};

// Default ticks of the RBAC dashboard matrix, exactly as the client sent them (screenshots of 2026-11-20, "make these the
// default"). One short name per matrix row; a role holds every permission of the rows listed for it. Only matrix permissions
// are managed here: other grants a role has (calendar.view, billing.*, ...) stay as they are.
const MATRIX_ROW_PERMISSIONS: Record<string, string[]> = {
  createPersonalAccount: ['users.create_personal_account'], resetPassword: ['users.reset_password'],
  manageSite: ['organizations.site_create'], manageUser: ['users.manage'], manageTraining: ['training.assign'],
  reportAccess: ['reports.generate'], auditTrail: ['audit.view'], dataImport: ['workspace.data_import'],
  approveAccount: ['users.approve'], accountMgmtTab: ['users.account_management_tab'],
  personalCalendar: ['calendar.view_personal'], otherCalendar: ['calendar.view_others'],
  reassignOwn: ['tasks.reassign_own'], reassignOthers: ['tasks.reassign_others'],
  viewTemplate: ['templates.view'], templateReview: ['templates.review', 'templates.comment', 'templates.approve'],
  templateCreate: ['templates.create'], templateEdit: ['templates.edit'], templateDelete: ['templates.delete_draft'],
  templateObsolete: ['templates.obsolete'],
  viewDocument: ['documents.view'], folderAccess: ['folders.access'], fileAccess: ['documents.file_access'],
  documentReview: ['documents.review', 'documents.comment', 'documents.approve'], documentEdit: ['documents.edit'],
  documentCreate: ['documents.create'], documentDelete: ['documents.delete'], documentObsolete: ['documents.obsolete'],
  curriculum: ['training.curriculum'], contentCatalog: ['training.content_catalog'], classLibrary: ['training.class_library'],
  assignments: ['training.assignments'], trainingMatrix: ['training.training_matrix'],
  trainingReports: ['training.training_reports'], trainingRecords: ['training.training_records'],
  numberingRule: ['training.numbering_rule'], trainingAdmin: ['training.admin'], classes: ['training.classes']
};

const MATRIX_ROLE_ROWS: Record<string, string[]> = {
  org_admin: ['createPersonalAccount', 'resetPassword', 'manageSite', 'manageUser', 'manageTraining', 'reportAccess',
    'auditTrail', 'dataImport', 'approveAccount', 'accountMgmtTab', 'personalCalendar', 'otherCalendar', 'reassignOwn',
    'reassignOthers', 'viewTemplate', 'templateReview', 'templateCreate', 'templateEdit', 'templateDelete',
    'templateObsolete', 'viewDocument', 'folderAccess', 'fileAccess', 'documentReview', 'documentEdit', 'documentCreate',
    'documentObsolete', 'curriculum', 'contentCatalog', 'classLibrary', 'assignments', 'trainingMatrix',
    'trainingReports', 'trainingRecords', 'numberingRule', 'trainingAdmin', 'classes'],
  training_admin: ['createPersonalAccount', 'resetPassword', 'manageTraining', 'personalCalendar', 'curriculum',
    'contentCatalog', 'classLibrary', 'assignments', 'trainingMatrix', 'trainingReports', 'trainingRecords',
    'numberingRule', 'trainingAdmin', 'classes'],
  review_approval: ['createPersonalAccount', 'resetPassword', 'reportAccess', 'personalCalendar', 'reassignOwn',
    'viewTemplate', 'templateReview', 'templateEdit', 'viewDocument', 'folderAccess', 'documentReview', 'documentEdit',
    'documentCreate', 'documentDelete', 'documentObsolete', 'classes'],
  author: ['createPersonalAccount', 'resetPassword', 'reportAccess', 'personalCalendar', 'reassignOwn', 'viewTemplate',
    'templateReview', 'templateEdit', 'viewDocument', 'documentReview', 'documentEdit', 'documentCreate',
    'documentDelete', 'documentObsolete', 'classes'],
  people_manager: ['createPersonalAccount', 'resetPassword', 'manageTraining', 'reportAccess', 'dataImport',
    'personalCalendar', 'otherCalendar', 'reassignOwn', 'reassignOthers', 'viewTemplate', 'fileAccess', 'assignments',
    'trainingReports', 'trainingRecords', 'classes'],
  project_manager: ['createPersonalAccount', 'resetPassword', 'manageTraining', 'reportAccess', 'personalCalendar',
    'otherCalendar', 'reassignOwn', 'reassignOthers', 'viewTemplate', 'fileAccess', 'assignments', 'trainingReports',
    'trainingRecords', 'classes'],
  view_only: ['createPersonalAccount', 'resetPassword', 'viewDocument', 'fileAccess', 'classes'],
  temporary_view: ['viewDocument'],
  // Consultant: the matrix shows no View Document tick, but the consultant opens the assigned in-review document through
  // documents.view, so it stays (removing it would lock the consultant out).
  consultant: ['viewDocument', 'fileAccess', 'documentReview'],
  tech_support: ['createPersonalAccount', 'resetPassword', 'auditTrail', 'viewTemplate', 'viewDocument', 'fileAccess',
    'classes'],
  trainer: ['createPersonalAccount', 'resetPassword', 'personalCalendar', 'viewDocument', 'fileAccess', 'documentReview',
    'classes'],
  student: ['createPersonalAccount', 'resetPassword', 'classes']
};

const MATRIX_PERMISSION_KEYS = new Set(Object.values(MATRIX_ROW_PERMISSIONS).flat());

// Final built-in grants: the matrix defaults above plus the role's non-matrix grants.
for (const [roleKey, rows] of Object.entries(MATRIX_ROLE_ROWS)) {
  const keep = ((BUILTIN_PERMISSIONS as any)[roleKey] || []).filter(([r, a]: [string, string]) => !MATRIX_PERMISSION_KEYS.has(`${r}.${a}`));
  const matrixGrants = rows.flatMap(row => MATRIX_ROW_PERMISSIONS[row]).map(k => k.split('.'));
  (BUILTIN_PERMISSIONS as any)[roleKey] = [...keep, ...matrixGrants];
}

const LEGACY_ROLE_TO_RBAC_KEY = {
  admin: 'org_admin',
  project_manager: 'project_manager',
  author: 'author',
  reviewer: 'review_approval',
  approver: 'review_approval',
  viewer: 'view_only',
  people_manager: 'people_manager',
  system: 'system'
};

export {
  MATRIX_ROLE_ROWS, MATRIX_ROW_PERMISSIONS, MATRIX_PERMISSION_KEYS,
  BUILTIN_ROLE_DEFS,
  FEATURE_ACTIONS,
  BUILTIN_PERMISSIONS,
  LEGACY_ROLE_TO_RBAC_KEY
};
