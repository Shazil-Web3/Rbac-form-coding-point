import { FEATURE_ACTIONS, LEGACY_ROLE_TO_RBAC_KEY } from "../rbac/rbacCatalog";
import { COMPILED_ROUTE_PERMISSIONS } from "./routePermissionTable";

const PERMISSION_CATALOG = Object.entries(FEATURE_ACTIONS)
  .flatMap(([feature, actions]) => actions.map(action => ({
    key: `${feature}.${action}`,
    feature,
    action
  })));

const DEFAULT_ROLE_KEY_BY_ROLE = {
  ...LEGACY_ROLE_TO_RBAC_KEY,
  temporary_view: 'temporary_view',
  consultant: 'consultant',
  super_admin: 'super_admin'
};

function getEffectiveRole(legacyRole: any, accessKey: any, isSuperAdmin = false) {
  if (isSuperAdmin || accessKey === 'super_admin') return 'admin';
  if (accessKey === 'org_admin') return 'admin';
  if (accessKey === 'project_manager') return 'project_manager';
  if (accessKey === 'people_manager') return 'people_manager';
  if (accessKey === 'author') return 'author';
  if (accessKey === 'system') return 'system';
  if (accessKey === 'review_approval') {
    return String(legacyRole || '').toLowerCase() === 'approver' ? 'approver' : 'reviewer';
  }
  if (accessKey === 'view_only' || accessKey === 'temporary_view' || accessKey === 'consultant') return 'viewer';
  return accessKey ? 'viewer' : legacyRole;
}

function isConfiguredSuperAdmin(email: any) {
  const allowlistedEmails = String(process.env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(Boolean);
  return Boolean(email && allowlistedEmails.includes(String(email).trim().toLowerCase()));
}

function canAccess(permissions: any, feature: any, action: any) {
  const granted = new Set(permissions || []);
  return granted.has(`${feature}.${action}`) || granted.has(`${feature}.manage`);
}

/**
 * Server-side check for a single permission key such as "templates.create" on a logged-in user (req.user).
 * Super admins hold everything and "<feature>.manage" grants every action of that feature.
 * Use this inside route handlers instead of comparing req.user.role to 'admin' / 'author', so RBAC alone decides.
 */
function userHasPermission(user: any, permissionKey: string): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  const [feature, action] = String(permissionKey).split('.');
  return canAccess(user.permissions, feature, action);
}

async function pickPrimaryRbacName(pool: any, accessKey: any) {
  const { rows }: any = await pool.query('SELECT name FROM roles WHERE role_key = $1', [accessKey]);
  return rows[0]?.name || accessKey;
}

async function getEffectiveAccess(pool: any, user: any) {
  const preloaded = user?._preloadedAccessRow;
  const userQuery = preloaded
    ? Promise.resolve({ rows: [preloaded] })
    : pool.query(
        `SELECT u.email, u.role, u.status, u.token_version, u.access_expires_at
         FROM users u
         WHERE u.id = $1`,
        [user.id]
      );
  const activeGrantsQuery = pool.query(
    `SELECT r.role_key, r.name, p.permission_key, ur.expires_at
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     LEFT JOIN role_permissions rp ON rp.role_id = r.id
     LEFT JOIN permissions p ON p.id = rp.permission_id
     WHERE ur.user_id = $1
       AND (ur.expires_at IS NULL OR ur.expires_at > NOW())`,
    [user.id]
  );
  const expiredTempQuery = pool.query(
    `SELECT COUNT(*) AS n
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = $1
       AND r.role_key = 'temporary_view'
       AND ur.expires_at IS NOT NULL
       AND ur.expires_at <= NOW()`,
    [user.id]
  );

  const [{ rows: userRows }, { rows: activeGrants }, { rows: [expiredTemp] }]: any = await Promise.all([
    userQuery,
    activeGrantsQuery,
    expiredTempQuery
  ]);

  const accessRow = userRows[0];
  if (!accessRow) {
    return {
      accessLevel: null,
      permissions: [] as string[],
      roleKeys: [] as string[],
      isSuperAdmin: false,
      expired: false,
      inactive: true,
      tokenVersion: null,
      legacyRole: user.role || null,
      expiresAt: null
    };
  }

  // Enforcement reads the RBAC tables only: active user_roles grants,
  // falling back to the legacy users.role value when no active grant exists.
  const useAssignment = !user.ignoreAccessLevelAssignment;
  const legacyRole = user.ignoreAccessLevelAssignment ? user.role : (accessRow.role || user.role);
  // Development "Permissions Actor": the access row above belongs to the REAL logged-in user, but the request acts as
  // another role. The real user's Super Admin allowlist entry must not carry over to the actor, otherwise a Reviewer or
  // Viewer actor would get every permission (Add buttons, other people's drafts...).
  const configuredSuperAdmin = !user.ignoreAccessLevelAssignment && isConfiguredSuperAdmin(accessRow.email || user.email);

  const activeRoleKeys: string[] = [...new Set<string>(activeGrants.map((row: any) => row.role_key))];

  const fallbackKey = (DEFAULT_ROLE_KEY_BY_ROLE as Record<string, string>)[String(legacyRole || '').toLowerCase()] || null;
  let accessKey = fallbackKey;
  if (useAssignment && activeRoleKeys.length) {
    // Old order: legacy role first, then super_admin. That demoted a user who holds the Super Admin role as soon as the
    // startup backfill also gave them the role matching their legacy users.role (for example org_admin).
    // Now Super Admin wins whenever the user holds it.
    accessKey = activeRoleKeys.includes('super_admin')
      ? 'super_admin'
      : activeRoleKeys.includes('temporary_view')
        ? 'temporary_view'
        : activeRoleKeys.includes('consultant')
          ? 'consultant'
          : activeRoleKeys.includes(fallbackKey as string)
            ? fallbackKey
            : [...activeRoleKeys].sort()[0];
  }

  const isSuperAdmin = configuredSuperAdmin || accessKey === 'super_admin';

  if (!accessKey && !isSuperAdmin) {
    return {
      accessLevel: null,
      permissions: [] as string[],
      roleKeys: activeRoleKeys,
      isSuperAdmin: false,
      expired: false,
      inactive: accessRow.status !== 'active',
      tokenVersion: accessRow.token_version,
      legacyRole,
      expiresAt: null
    };
  }

  if (isSuperAdmin) {
    return {
      accessLevel: { key: 'super_admin', name: 'Super Admin' },
      permissions: PERMISSION_CATALOG.map(permission => permission.key),
      roleKeys: activeRoleKeys,
      isSuperAdmin: true,
      expired: false,
      inactive: accessRow.status !== 'active',
      tokenVersion: accessRow.token_version,
      legacyRole,
      expiresAt: null
    };
  }

  const grantExpiries = activeGrants
    .map((row: any) => row.expires_at)
    .filter(Boolean)
    .map((value: any) => new Date(value))
    .filter((date: any) => Number.isFinite(date.getTime()));
  const legacyExpiry = accessRow.access_expires_at ? new Date(accessRow.access_expires_at) : null;
  if (legacyExpiry && Number.isFinite(legacyExpiry.getTime())) grantExpiries.push(legacyExpiry);
  const expiresAt = grantExpiries.length
    ? new Date(Math.min(...grantExpiries.map((date: any) => date.getTime())))
    : null;
  const effectiveExpiresAt = useAssignment ? expiresAt : null;

  const expired = Boolean(
    (effectiveExpiresAt && effectiveExpiresAt.getTime() <= Date.now()) ||
    (accessKey === 'temporary_view' && !effectiveExpiresAt)
  ) || (Number(expiredTemp?.n) > 0 && activeGrants.every((row: any) => !row.permission_key));

  const matchedGrantName = activeGrants.find((row: any) => row.role_key === accessKey)?.name;
  const roleName = matchedGrantName || (await pickPrimaryRbacName(pool, accessKey));

  if (expired) {
    return {
      accessLevel: { key: accessKey, name: roleName },
      permissions: [] as string[],
      roleKeys: activeRoleKeys,
      isSuperAdmin: false,
      expired: true,
      inactive: accessRow.status !== 'active',
      tokenVersion: accessRow.token_version,
      legacyRole,
      expiresAt: effectiveExpiresAt
    };
  }

  // A user can hold several active roles. The permissions are the union of all of them (same as /api/rbac/me), so what
  // the RBAC page shows is exactly what is enforced. `accessKey` (the primary role) is only used for naming / legacy role.
  // Without an active assignment (legacy fallback or a mocked dev role) only the primary role's permissions count.
  let permissionKeys: string[];
  if (useAssignment && activeRoleKeys.length) {
    permissionKeys = [...new Set<string>(activeGrants.map((row: any) => row.permission_key).filter(Boolean))];
  } else {
    const { rows: permissionRows }: any = await pool.query(
      `SELECT DISTINCT p.permission_key
       FROM permissions p
       JOIN role_permissions rp ON rp.permission_id = p.id
       JOIN roles r ON r.id = rp.role_id
       WHERE r.role_key = $1`,
      [accessKey]
    );
    permissionKeys = permissionRows.map((row: any) => row.permission_key);
  }

  return {
    accessLevel: { key: accessKey, name: roleName },
    permissions: permissionKeys,
    roleKeys: activeRoleKeys,
    isSuperAdmin: false,
    expired: false,
    inactive: accessRow.status !== 'active',
    tokenVersion: accessRow.token_version,
    legacyRole,
    expiresAt: effectiveExpiresAt
  };
}
/**
 * Explicit route -> permission table, checked before the path-keyword guess in classifyRequest.
 * `openToAnyUser` means: any logged-in, active user may call it (the route only touches the caller's own data).
 */
const ROUTE_PERMISSION_OVERRIDES: { method: string; pattern: RegExp; permission: { feature: string; action: string; openToAnyUser?: boolean } }[] = [
  // The LMS entity API reads with POST (query / count / aggregate). This must stay ahead of the entity write rules below.
  { method: 'POST', pattern: /^\/api\/lms\/entities\/[^/]+\/(query|count|aggregate)\/?$/, permission: { feature: 'training', action: 'classes' } },
  // ---- Matrix rows that had no route yet: each Training row now guards its own part of the training module ----
  // (a role needs the specific row; "Training Admin Access" alone no longer opens every sub-feature)
  ...(['GET', 'POST', 'PUT', 'DELETE'] as const).map(method => ({ method, pattern: /^\/api\/training\/numbering-rules(\/|$)/, permission: { feature: 'training', action: 'numbering_rule' } })),
  { method: 'GET', pattern: /^\/api\/training\/records\/?$/, permission: { feature: 'training', action: 'training_records' } },
  { method: 'GET', pattern: /^\/api\/training\/reports\/?$/, permission: { feature: 'training', action: 'training_reports' } },
  { method: 'GET', pattern: /^\/api\/training\/assignments\/?$/, permission: { feature: 'training', action: 'assignments' } },
  { method: 'PUT', pattern: /^\/api\/training\/assignments\/[^/]+\/extend\/?$/, permission: { feature: 'training', action: 'assignments' } },
  { method: 'POST', pattern: /^\/api\/training\/manager\/assignments\/?$/, permission: { feature: 'training', action: 'assign' } },
  { method: 'GET', pattern: /^\/api\/training\/documents\/published\/?$/, permission: { feature: 'training', action: 'content_catalog' } },
  // curriculum and exam (quiz) authoring
  ...(['POST', 'PUT', 'DELETE'] as const).map(method => ({ method, pattern: /^\/api\/training\/(specialties|curricula)(\/|$)/, permission: { feature: 'training', action: 'curriculum' } })),
  ...(['PUT', 'POST'] as const).map(method => ({ method, pattern: /^\/api\/training\/classes\/[^/]+\/quiz(\/questions)?\/?$/, permission: { feature: 'training', action: 'curriculum' } })),
  ...(['PUT', 'DELETE'] as const).map(method => ({ method, pattern: /^\/api\/training\/questions\/[^/]+\/?$/, permission: { feature: 'training', action: 'curriculum' } })),
  // class library: creating / changing / deleting / uploading classes
  { method: 'POST', pattern: /^\/api\/training\/curricula\/[^/]+\/classes\/?$/, permission: { feature: 'training', action: 'class_library' } },
  ...(['PUT', 'DELETE'] as const).map(method => ({ method, pattern: /^\/api\/training\/classes\/[^/]+\/?$/, permission: { feature: 'training', action: 'class_library' } })),
  { method: 'POST', pattern: /^\/api\/training\/classes\/[^/]+\/upload\/?$/, permission: { feature: 'training', action: 'class_library' } },
  { method: 'POST', pattern: /^\/api\/lms\/upload\/?$/, permission: { feature: 'training', action: 'class_library' } },
  // training matrix: who has which training role / manager
  ...(['PUT', 'POST'] as const).map(method => ({ method, pattern: /^\/api\/training\/users\/(invite|[^/]+\/(role|manager))\/?$/, permission: { feature: 'training', action: 'training_matrix' } })),
  // LMS entity API (generic CRUD used by the training screens): writes are guarded by what the entity belongs to
  ...(['POST', 'PUT', 'DELETE'] as const).flatMap(method => ([
    { method, pattern: /^\/api\/lms\/entities\/(TrainingMatrix|MatrixItem)(\/|$)/i, permission: { feature: 'training', action: 'training_matrix' } },
    { method, pattern: /^\/api\/lms\/entities\/(Curriculum|CurriculumRevision|Quiz|QuizQuestion|FieldSpecialty)(\/|$)/i, permission: { feature: 'training', action: 'curriculum' } },
    { method, pattern: /^\/api\/lms\/entities\/(Class|LibraryBatch|LibraryBatchReview|ScheduleItem)(\/|$)/i, permission: { feature: 'training', action: 'class_library' } },
  ])),
  // ---- Folder access: the template folders (categories) endpoints ----
  { method: 'GET', pattern: /^\/api\/template_categories\/[^/]+\/?$/, permission: { feature: 'folders', action: 'access' } },
  { method: 'POST', pattern: /^\/api\/add_category\/[^/]+\/?$/, permission: { feature: 'folders', action: 'access' } },
  { method: 'PUT', pattern: /^\/api\/update_category\/[^/]+\/?$/, permission: { feature: 'folders', action: 'access' } },
  { method: 'DELETE', pattern: /^\/api\/delete_category\/?$/, permission: { feature: 'folders', action: 'access' } },

  // ---- Document list & per-document history routes ----
  { method: 'GET', pattern: /^\/api\/all-docs\/?$/, permission: { feature: 'documents', action: 'view' } },
  { method: 'GET', pattern: /^\/api\/my-docs\/[^/]+\/?$/, permission: { feature: 'documents', action: 'view' } },
  { method: 'GET', pattern: /^\/api\/published-doc(?:ument)?s\/?$/, permission: { feature: 'documents', action: 'view' } },
  // History is verified in the handler for audit.view OR documents.view OR scoped Auditor documents.file_access + per-doc access.
  { method: 'GET', pattern: /^\/api\/audit\/document\/[^/]+\/history\/?$/, permission: { feature: 'documents', action: 'view', openToAnyUser: true } },
  // ---- Report Access row: exporting the documents list is the report the site can generate ----
  { method: 'GET', pattern: /^\/api\/export-csv\/?$/, permission: { feature: 'reports', action: 'generate' } },
  // ---- Reset password row ----
  { method: 'PUT', pattern: /^\/team\/[^/]+\/password\/?$/, permission: { feature: 'users', action: 'reset_password' } },

  // Own profile / own activity / own password check: needed by every logged-in user to use the app at all.
  { method: 'GET', pattern: /^\/api\/users\/me\/?$/, permission: { feature: 'users', action: 'view', openToAnyUser: true } },
  { method: 'POST', pattern: /^\/api\/verify-password\/?$/, permission: { feature: 'users', action: 'view', openToAnyUser: true } },
  { method: 'GET', pattern: /^\/api\/activity-log\/[^/]+\/?$/, permission: { feature: 'users', action: 'view', openToAnyUser: true } },
  // A learner finishing a class, sending quiz answers, logging time, rating or enrolling is not "creating training".
  { method: 'POST', pattern: /^\/api\/training\/classes\/[^/]+\/(complete|time|rating|quiz\/submit)\/?$/, permission: { feature: 'training', action: 'classes' } },
  { method: 'POST', pattern: /^\/api\/training\/electives\/[^/]+\/enroll\/?$/, permission: { feature: 'training', action: 'classes' } },
  // The LMS entity API reads with POST (query / count / aggregate); that is a view, not a create.
  { method: 'POST', pattern: /^\/api\/lms\/entities\/[^/]+\/(query|count|aggregate)\/?$/, permission: { feature: 'training', action: 'view' } },
  // The "tasks" feature has no comment action, so commenting on a task counts as editing it.
  { method: 'POST', pattern: /^\/api\/tasks\/[^/]+\/comments\/?$/, permission: { feature: 'tasks', action: 'edit' } },
  // Rejecting is part of reviewing; it was being treated as a plain edit.
  { method: 'PUT', pattern: /^\/api\/document_reject\/[^/]+\/?$/, permission: { feature: 'documents', action: 'review' } },
  { method: 'PUT', pattern: /^\/api\/template_reject\/[^/]+\/?$/, permission: { feature: 'templates', action: 'review' } },
  // "references.obsolete" does not exist in the catalog, so nobody could ever hold it.
  { method: 'POST', pattern: /^\/api\/references\/check-obsolete\/?$/, permission: { feature: 'references', action: 'create' } },
  // Saving template content is a template edit (the word "content" was not recognised as a template).
  { method: 'PUT', pattern: /^\/api\/update_content\/[^/]+\/?$/, permission: { feature: 'templates', action: 'edit' } },
  // Removing an attachment from a document is editing that document, not deleting the document.
  { method: 'DELETE', pattern: /^\/api\/attachments\/[^/]+\/?$/, permission: { feature: 'documents', action: 'edit' } },
  // Moving a document through its workflow (submit, status change) is review work, not a plain content edit.
  { method: 'PUT', pattern: /^\/api\/update-document-status\/[^/]+\/?$/, permission: { feature: 'documents', action: 'review' } },
  { method: 'PUT', pattern: /^\/api\/documents\/[^/]+\/workflow-status\/?$/, permission: { feature: 'documents', action: 'review' } },
  { method: 'PUT', pattern: /^\/api\/documents\/[^/]+\/status\/?$/, permission: { feature: 'documents', action: 'review' } },
  // Notes are comments, and favouriting a document is a personal preference (view), not creating a document.
  { method: 'POST', pattern: /^\/api\/documents\/[^/]+\/notes\/?$/, permission: { feature: 'documents', action: 'comment' } },
  { method: 'POST', pattern: /^\/api\/templates\/[^/]+\/notes\/?$/, permission: { feature: 'templates', action: 'comment' } },
  { method: 'POST', pattern: /^\/api\/trending\/favorite\/?$/, permission: { feature: 'documents', action: 'view' } },
  // Re-pointing a document at another template version changes the document, so it needs documents.edit
  // (the word "template" in the path made it a references.edit request that nobody could hold).
  { method: 'PUT', pattern: /^\/api\/documents\/[^/]+\/update-template-reference\/?$/, permission: { feature: 'documents', action: 'edit' } },
  // Pinning is a personal bookmark on something the user can already see.
  { method: 'PATCH', pattern: /^\/api\/documents\/[^/]+\/pin\/?$/, permission: { feature: 'documents', action: 'view' } },
  { method: 'PATCH', pattern: /^\/api\/templates\/[^/]+\/pin\/?$/, permission: { feature: 'templates', action: 'view' } },
  // Listing gantt projects is a normal calendar read, not "view other people's calendars".
  { method: 'GET', pattern: /^\/api\/gantt\/projects\/?$/, permission: { feature: 'calendar', action: 'view' } },
];

/**
 * Maps a request to the permission it needs: { feature, action }.
 * `currentUser` ({ id, email }) is the logged-in user; the middleware passes it because `req.user` is only set after this check.
 */
function classifyRequest(req: any, currentUser?: { id?: any; email?: any } | null): { feature: string; action: string; openToAnyUser?: boolean } {
  const path = String(req.path || '').toLowerCase();
  const method = String(req.method || 'GET').toUpperCase();

  // Routes whose guessed permission is wrong for Mango are decided by the explicit table first.
  const override = ROUTE_PERMISSION_OVERRIDES.find(rule => rule.method === method && rule.pattern.test(path));
  if (override) return override.permission;

  // Then the explicit table of known routes; only unlisted routes fall through to the keyword guess below.
  const listed = COMPILED_ROUTE_PERMISSIONS.find(rule => rule.method === method && rule.pattern.test(path));
  if (listed) return { feature: listed.feature, action: listed.action };

  let feature;

  if (/\/rbac(\/|$)/.test(path)) feature = 'access_levels';
  else if (/\/(permissions|roles)(\/|$)/.test(path)) feature = 'access_levels';
  // Handing a review / approval over to someone else (documents and templates) is "Re-assign Tasks" in the matrix.
  // (It used to be checked as documents.reassign_own / templates.reassign_own, permissions that do not exist.)
  else if (/reassign/.test(path)) feature = 'tasks';
  else if (/report/.test(path)) feature = 'reports';
  else if (/folder/.test(path)) feature = 'folders';
  else if (/organization|departments?|sites?/.test(path)) feature = 'organizations';
  else if (/number/.test(path)) feature = 'numbering';
  else if (/task/.test(path)) feature = 'tasks';
  else if (/calendar|gantt/.test(path)) feature = 'calendar';
  else if (/reference/.test(path)) feature = 'references';
  else if (/training|curriculum|specialt|quiz|lesson|lms|matrix|\/b44\//.test(path)) feature = 'training';
  else if (/template|category/.test(path)) feature = 'templates';
  else if (/audit|\/logs(?:\/|$)/.test(path)) feature = 'audit';
  else if (/billing|subscription/.test(path)) feature = 'billing';
  else if (/user|member|invite|org_/.test(path)) feature = 'users';
  else if (/document|\/docs?(?:\/|$)|attachment|\/files?(?:\/|$)|impact|trending|export-csv|summary|check-name/.test(path)) feature = 'documents';
  else feature = 'workspace';

  let action;
  if (/reset[-_/]?password/.test(path)) {
    action = 'reset_password';
  } else if (/obsolete|obsoleting/.test(path) && method !== 'GET') {
    action = 'obsolete';
  } else if (
    (/delete.*draft|draft.*delete/.test(path) ||
      (feature === 'templates' && /draft/.test(path) && method === 'DELETE')) &&
    method !== 'GET'
  ) {
    action = 'delete_draft';
  } else if ((/attachment|\/files?(?:\/|$)/.test(path)) && method === 'GET') {
    action = 'file_access';
  } else if (feature === 'training' && /admin/.test(path)) {
    action = 'admin';
  } else if (feature === 'training' && /class/.test(path)) {
    action = method === 'GET' || method === 'HEAD' ? 'classes' : 'create';
  } else if (/reassign/.test(path)) {
    // Own task: the person being replaced is the logged-in user (by id or e-mail). Anybody else's task needs "others".
    const ownId = currentUser?.id ?? req.user?.userId ?? req.user?.id;
    const ownEmail = String(currentUser?.email ?? req.user?.email ?? '').trim().toLowerCase();
    const replacedId = req.body?.currentUserId ?? req.body?.assigned_to ?? req.body?.assignedTo ?? req.query?.assigned_to;
    const replacedEmail = String(req.body?.targetEmail ?? '').trim().toLowerCase();
    const replacesSomeoneElse =
      method !== 'GET' &&
      ((replacedId != null && String(replacedId) !== '' && String(replacedId) !== String(ownId)) ||
        (replacedEmail !== '' && ownEmail !== '' && replacedEmail !== ownEmail));
    action = replacesSomeoneElse ? 'reassign_others' : 'reassign_own';
  } else if (/approve|approval|publish|archive/.test(path) && method !== 'GET') {
    action = 'approve';
  } else if (/comment/.test(path) && method !== 'GET') {
    action = 'comment';
  } else if (/review/.test(path) && method !== 'GET') {
    action = 'review';
  } else if (feature === 'folders') {
    action = 'access';
  } else if (feature === 'reports' && (method === 'GET' || method === 'POST')) {
    action = 'generate';
  } else if (feature === 'organizations' && /site/.test(path) && method === 'POST') {
    action = 'site_create';
  } else if (feature === 'calendar' && (method === 'GET' || method === 'HEAD')) {
    const requestedUserId = req.params?.userId || req.query?.userId || req.query?.user_id;
    action = /personal|\/me(?:\/|$)|my[-_/]/.test(path) ||
      (requestedUserId && String(requestedUserId) === String(req.user?.userId || req.user?.id))
      ? 'view_personal'
      : 'view_others';
  } else if (/export/.test(path) && (method === 'GET' || method === 'POST')) {
    action = 'export';
  } else if (method === 'GET' || method === 'HEAD') {
    action = 'view';
  } else if (method === 'POST') {
    action = 'create';
  } else if (method === 'PUT' || method === 'PATCH') {
    action = 'edit';
  } else if (method === 'DELETE') {
    action = 'delete';
  } else {
    action = 'view';
  }

  return { feature, action };
}

/**
 * The RBAC dashboard matrix only shows some permissions. A route that needs a permission the matrix does not show
 * (tasks.edit, numbering.create ...) could never be switched on or off by a super admin, so
 * authenticateToken runs every classified request through this function and gets a permission that IS in the matrix:
 *   - plain reads of shared data (templates, org data, references, numbering) -> documents.view
 *   - managing users / organizations / numbering                               -> users.manage
 *   - editing references                                                       -> documents.edit
 *   - training: learner use -> training.classes, authoring and admin           -> training.admin
 *   - calendar: own -> calendar.view_personal, planning (gantt)                -> calendar.view_others
 *   - the caller's own tasks and workspace calls                                -> open to any logged-in user
 * `access_levels` (the RBAC page itself) and `billing` stay as they are. Keys already in the matrix are unchanged.
 */
const MATRIX_PERMISSION_MAP: Record<string, { feature: string; action: string } | 'open'> = {
  'templates.delete': { feature: 'templates', action: 'delete_draft' },
  'templates.export': { feature: 'documents', action: 'view' },
  'documents.export': { feature: 'documents', action: 'view' },
  'users.view': { feature: 'documents', action: 'view' },
  'users.create': { feature: 'users', action: 'manage' },
  'users.edit': { feature: 'users', action: 'manage' },
  'users.delete': { feature: 'users', action: 'manage' },
  'organizations.view': { feature: 'documents', action: 'view' },
  'organizations.create': { feature: 'users', action: 'manage' },
  'organizations.edit': { feature: 'users', action: 'manage' },
  'organizations.delete': { feature: 'users', action: 'manage' },
  'organizations.manage': { feature: 'users', action: 'manage' },
  'training.view': { feature: 'training', action: 'classes' },
  'training.create': { feature: 'training', action: 'admin' },
  'training.edit': { feature: 'training', action: 'admin' },
  'training.delete': { feature: 'training', action: 'admin' },
  'training.review': { feature: 'training', action: 'admin' },
  'training.approve': { feature: 'training', action: 'admin' },
  'training.manage': { feature: 'training', action: 'admin' },
  'references.view': { feature: 'documents', action: 'view' },
  'references.create': { feature: 'documents', action: 'edit' },
  'references.edit': { feature: 'documents', action: 'edit' },
  'references.delete': { feature: 'documents', action: 'delete' },
  'numbering.view': { feature: 'documents', action: 'view' },
  'numbering.create': { feature: 'users', action: 'manage' },
  'numbering.edit': { feature: 'users', action: 'manage' },
  'numbering.delete': { feature: 'users', action: 'manage' },
  'numbering.manage': { feature: 'users', action: 'manage' },
  'tasks.view': 'open',
  'tasks.create': 'open',
  'tasks.edit': 'open',
  'tasks.delete': 'open',
  'tasks.manage': 'open',
  'calendar.view': { feature: 'calendar', action: 'view_personal' },
  'calendar.create': { feature: 'calendar', action: 'view_others' },
  'calendar.edit': { feature: 'calendar', action: 'view_others' },
  'calendar.delete': { feature: 'calendar', action: 'view_others' },
  'workspace.view': { feature: 'documents', action: 'view' },
  'workspace.create': { feature: 'users', action: 'manage' },
  'workspace.edit': { feature: 'users', action: 'manage' },
  'workspace.delete': { feature: 'users', action: 'manage' },
  'audit.export': { feature: 'audit', action: 'view' },
  'audit.manage': { feature: 'audit', action: 'view' },
};

function toMatrixPermission(required: { feature: string; action: string; openToAnyUser?: boolean }) {
  if (required.openToAnyUser) return required;
  const mapped = MATRIX_PERMISSION_MAP[`${required.feature}.${required.action}`];
  if (!mapped) return required;
  if (mapped === 'open') return { ...required, openToAnyUser: true };
  return { ...mapped };
}

function isOrganizationMismatch(req: any, user: any) {
  if (user.isSuperAdmin) return false;
  const requestedOrgId = req.params?.orgId || req.query?.orgId || req.body?.orgId || req.body?.organization_id;
  const userOrgId = user.organization_id || user.orgId;
  return Boolean(
    requestedOrgId &&
    userOrgId &&
    String(requestedOrgId) !== String(userOrgId)
  );
}

// getEffectiveAccess runs 4+ queries and authenticateToken calls it on every request. The result is kept for a few
// seconds per user so a page that fires many requests does not repeat them. Anything that changes roles or permissions
// calls clearEffectiveAccessCache(); the short lifetime also bounds how stale a change made elsewhere can be.
const EFFECTIVE_ACCESS_CACHE_MS = 10_000;
const effectiveAccessCache = new Map<string, { expiresAt: number; value: Awaited<ReturnType<typeof getEffectiveAccess>> }>();
const inFlightEffectiveAccess = new Map<string, Promise<Awaited<ReturnType<typeof getEffectiveAccess>>>>();
let effectiveAccessCacheGeneration = 0;

async function getEffectiveAccessCached(pool: any, user: any) {
  const cacheKey = `${user.id}|${user.role}|${Boolean(user.ignoreAccessLevelAssignment)}`;
  const hit = effectiveAccessCache.get(cacheKey);
  // Time-boxed grants are NEVER served from cache: a Temporary View window can
  // lapse at any moment, and comparing the stale cached expiry would keep
  // serving the old window for up to 10s. Only indefinite grants use the cache,
  // so the first request after expiry recomputes and gets 403 immediately.
  if (hit && hit.expiresAt > Date.now() && !hit.value.expired) {
    const cachedExpiry = hit.value.expiresAt ? new Date(hit.value.expiresAt).getTime() : NaN;
    if (!Number.isFinite(cachedExpiry)) return hit.value;
  }

  const inFlight = inFlightEffectiveAccess.get(cacheKey);
  if (inFlight) return inFlight;

  const generationAtStart = effectiveAccessCacheGeneration;
  const promise = getEffectiveAccess(pool, user)
    .then((value) => {
      const freshExpiry = value.expiresAt ? new Date(value.expiresAt).getTime() : NaN;
      if (!Number.isFinite(freshExpiry) && generationAtStart === effectiveAccessCacheGeneration) {
        effectiveAccessCache.set(cacheKey, { expiresAt: Date.now() + EFFECTIVE_ACCESS_CACHE_MS, value });
      }
      return value;
    })
    .finally(() => {
      if (inFlightEffectiveAccess.get(cacheKey) === promise) {
        inFlightEffectiveAccess.delete(cacheKey);
      }
    });

  inFlightEffectiveAccess.set(cacheKey, promise);
  return promise;
}

function clearEffectiveAccessCache() {
  effectiveAccessCacheGeneration += 1;
  effectiveAccessCache.clear();
  inFlightEffectiveAccess.clear();
}

export {
  toMatrixPermission,
  userHasPermission,
  getEffectiveAccessCached,
  clearEffectiveAccessCache,
  PERMISSION_CATALOG,
  canAccess,
  classifyRequest,
  getEffectiveRole,
  getEffectiveAccess,
  isConfiguredSuperAdmin,
  isOrganizationMismatch
};
