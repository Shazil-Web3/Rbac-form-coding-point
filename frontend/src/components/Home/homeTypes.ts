// Types shared by the legacy Home dashboard (reachable at /old-home) and its components.
import type { ReactNode } from 'react';

/** One entry of the Home sidebar menu; the *Only flags decide which roles see it. */
export interface HomeMenuItem {
  key: string;
  icon?: ReactNode;
  label: ReactNode;
  style?: React.CSSProperties;
  children?: HomeMenuItem[];
  adminOnly?: boolean;
  authorOnly?: boolean;
  pmOnly?: boolean;
  adminAuthorOnly?: boolean;
  adminPmOnly?: boolean;
  /** Admin, Author and Project Manager (the roles that may create templates). */
  adminAuthorPmOnly?: boolean;
  /** Only users who are template approvers. */
  tempApprover?: boolean;
  excludeMember?: boolean;
  /** Shown only to users who hold this RBAC permission key (e.g. 'documents.create'). */
  requiresPermission?: string;
  /** Hidden for Auditor / Consultant (external, document-bound only). */
  hideForScoped?: boolean;
  /** Hidden for Students (training only). */
  hideForStudents?: boolean;
  /** Hidden for Trainers (no templates). */
  hideForTrainers?: boolean;
}

/** A notification in the header bell (the notifications request is switched off, so the list is normally empty). */
export interface HomeNotification {
  id: string | number;
  message: string;
  time?: string;
  read?: boolean;
}

/** A line of the activity log (GET /api/activity-log/:userId). */
export interface ActivityLogEntry {
  id?: string | number;
  user?: string;
  action?: string;
  item?: string;
  details?: string;
  time?: string;
  document_id?: string;
  last_modified?: string;
  date?: string;
}

/** A calendar event (GET /api/calendar-events/:userId). */
export interface CalendarEvent {
  id: string | number;
  title: string;
  type?: string;
  start?: string;
  end?: string;
  date?: string;
  time?: string;
  allDay?: boolean;
}

/** A task on the Home dashboard (GET /api/tasks/:userId). */
export interface HomeTask {
  id: string | number;
  title: string;
  completed?: boolean;
  priority?: string;
  project?: string;
  status?: string;
  time?: string;
  dueDate?: string;
  due_date?: string;
}

/** A member of the organization as the Accounts screen lists and edits them. */
export interface AccountUser {
  id: number;
  /** Older code reads the id under this name and a `username` too. */
  userId?: number;
  username?: string;
  firstName?: string;
  lastName?: string;
  /** Some screens read a ready-made display name when the server sends one. */
  name?: string;
  email: string;
  /** Permanent employee number (E + 9 digits), set by the server, never edited. */
  employee_number?: string | null;
  first_name: string;
  last_name: string;
  /** Not sent by the server; the status/approver toggles pass it along as undefined. */
  password?: string;
  role?: string | null;
  status?: string | null;
  department?: string | null;
  /** JSON list text or a comma separated list of site names. */
  site?: string | null;
  template_approver?: 'yes' | 'no' | string | null;
  reports_to_id?: number | null;
  last_login?: string | null;
  // RBAC (GET users list adds the member's current RBAC role)
  rbac_role_name?: string | null;
  rbac_role_key?: string | null;
  /** When Temporary View access ends. */
  access_expires_at?: string | null;
  temp_view_document_id?: string | null;
  temp_view_extra_hours?: number | null;
  consultant_document_id?: string | null;
  company?: string | null;
  address?: string | null;
}

/** A role from GET /api/rbac/assignable-roles (built-in or custom role of the RBAC Dashboard). */
export interface AssignableRbacRole {
  id: number;
  role_key: string;
  name: string;
}

/** A published / in-review document a scoped member can be bound to. */
export interface ApprovedDocumentOption {
  document_id: string;
  title: string;
  document_number?: string | null;
  status?: string | null;
}

/** A department of the organization. */
export interface AccountDepartment {
  id: number;
  name: string;
  status?: string | null;
  /** Id of the department's manager. */
  manager?: number | string | null;
  description?: string | null;
  organization_id?: number;
}

/** A site (location) of the organization. */
export interface AccountSite {
  id: number;
  name: string;
  status?: string | null;
  organization_id?: number;
}

/** A person who was invited and has not finished joining. */
export interface AccountInvitedUser {
  id: number;
  email: string;
  /** Only present for people waiting for approval (they signed up themselves). */
  first_name?: string;
  last_name?: string;
  role?: string | null;
  department?: string | null;
  site?: string | null;
  /** 'invited' (waiting for them) or 'pending' (waiting for approval). */
  status?: string | null;
  created_at?: string;
}

/** Which email notifications the organization sends. */
export interface NotificationSettings {
  approvalNotifications: boolean;
  inviteNotifications: boolean;
  departmentChangeNotifications: boolean;
  userStatusNotifications: boolean;
}
