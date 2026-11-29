// Types for the data the backend sends over HTTP.
// They are built from the backend's database row types (src/types/backend/, copied by
// `npm run sync:backend-types`), so a column change in the backend shows up here as a type error.
import type {
  DocumentRow,
  GanttProjectRow,
  TaskRow,
  TemplateCategoryRow,
  TemplateRow,
  UserRow,
} from './backend/databaseRows';

/**
 * A database row after JSON.stringify -> JSON.parse: the `pg` driver gives Date objects,
 * but over HTTP every Date arrives as an ISO date string.
 */
export type Serialized<Row> = {
  [Column in keyof Row]: Row[Column] extends Date
    ? string
    : Row[Column] extends Date | null
      ? string | null
      : Row[Column];
};

export type UserRole = NonNullable<UserRow['role']>;

/** The user object returned by login: the users row without the password hash. */
export type ApiUser = Omit<Serialized<UserRow>, 'password_hash'>;

/** Response of POST /api/users/login. */
export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: ApiUser;
}

/** Response of GET /api/users/me (the backend renames some columns to camelCase here). */
export interface CurrentUserResponse {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole | null;
  orgId: number;
  department: string | null;
  site: string | null;
  status: UserRow['status'];
  template_approver: UserRow['template_approver'];
}

/** What the app keeps in localStorage under "auth_tokens". */
export interface StoredAuthTokens {
  accessToken: string;
  refreshToken: string;
}

// Plain table rows as they arrive in JSON. Some routes reshape these before sending
// (for example documents are presented with template-like fields); those route-specific
// shapes are added next to the api/ functions that fetch them.
export type ApiDocumentRow = Serialized<DocumentRow>;
export type ApiTemplateRow = Serialized<TemplateRow>;
export type ApiTemplateCategory = Serialized<TemplateCategoryRow>;
export type ApiTask = Serialized<TaskRow>;
export type ApiGanttProject = Serialized<GanttProjectRow>;

export type DocumentStatus = NonNullable<DocumentRow['status']>;
export type TemplateStatus = NonNullable<TemplateRow['status']>;

/** An id in a URL: some tables use numbers (users, tasks), others use string ids (documents, templates). */
export type EntityId = string | number;

/**
 * The logged-in user as the app holds it. Login returns the snake_case users row (ApiUser) while
 * GET /api/users/me returns camelCase fields (CurrentUserResponse), so either set of fields can be
 * present; the extra id spellings are read by older code (`userId`, `user_id`, `org_id`).
 */
export interface AuthUser extends Partial<ApiUser>, Partial<CurrentUserResponse> {
  userId?: number;
  user_id?: number;
  org_id?: number;
  organizationId?: number;
  username?: string;
  name?: string;
  avatar?: string;
  userEmail?: string;
  /** Older code reads the role under this name too. */
  userRole?: string;
  // RBAC (sent by login and GET /api/users/me; see backend access/accessControl.ts)
  /** The role stored on the user row; `role` may be the RBAC-derived display role. */
  legacyRole?: string;
  accessLevel?: { key: string | null; name: string } | null;
  /** Permission keys such as "documents.view". */
  permissions?: string[];
  accessExpiresAt?: string | null;
  isSuperAdmin?: boolean;
}
