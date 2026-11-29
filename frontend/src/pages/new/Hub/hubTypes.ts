// Types shared by the Hub (document / template dashboard) pages, components and helpers.
import type { AuthUser, WorkflowPerson } from '../../../types';
import type { AvatarApprover } from './components/ApproverAvatars';
import type { ImpactComment } from '../../../components/ImpactComments/impactCommentTypes';

export type DashboardType = 'all' | 'documents' | 'templates';
export type DashboardTab = 'Draft' | 'In Progress' | 'Published' | 'Archived';

/**
 * One row of the dashboard: a template or a document. The list routes return slightly different
 * fields for each, so the fields read here are all optional; `itemType` is added by
 * computeItemDetailsAndFilter (utils/dashboardUtils).
 */
export interface DashboardItem {
  id?: string | number;
  document_id?: string | number;
  itemType?: 'template' | 'document';
  name?: string;
  title?: string;
  description?: string;
  category?: string;
  department?: string;
  status?: string | null;
  version?: string | number | null;
  revision_parent_id?: string | null;
  created_by?: number;
  created_by_name?: string;
  created_at?: string;
  updated_at?: string;
  createdAt?: string;
  updatedAt?: string;
  due_date?: string;
  received_at?: string;
  assigned_at?: string;
  progress_value?: number | string | null;
  completion_rate?: number | string | null;
  is_pinned?: number | boolean;
  document_number?: string;
  documentNumber?: string;
  project_number?: string;
  cost_center_number?: string;
  /** JSON text (or already parsed) with the reviewers and approvers. */
  approvers?: unknown;
  template_approvers?: unknown;
  /** The editor content: HTML, a JSON envelope as text, or the parsed envelope. */
  content?: unknown;
  [field: string]: unknown;
}

/** A reviewer or approver with the role the dashboard draws them under. */
export type DashboardApprover = WorkflowPerson & {
  role: 'REVIEW' | 'APPROVER';
  name?: string;
  avatar?: string;
  comment?: string;
  updatedAt?: string;
};

/** What computeItemDetailsAndFilter needs to know about the dashboard's current filters. */
export interface DashboardFilterOptions {
  progressOverrides?: Record<string, number>;
  pinnedIds?: Set<string | number> | Array<string | number>;
  activeTab?: DashboardTab | string;
  appliedSearch?: string;
  appliedDept?: string;
  appliedStartDate?: string;
  appliedEndDate?: string;
  appliedOwner?: string;
  appliedApproverGroup?: string;
  currentUser?: AuthUser | null;
  viewAllReadOnly?: boolean;
  ignoreTabStatus?: boolean;
  /** Ids of items the current user already handed over to someone else (hidden from their list). */
  reassignedIds?: Set<string> | string[];
  users?: Array<{
    id?: number | string;
    userId?: number | string;
    first_name?: string;
    last_name?: string;
    email?: string;
    username?: string;
  }>;
}

/** The colour classes and label of a due-date badge. */
export interface DueDateInfo {
  colorClass: string;
  label: string;
  dateStr: string;
}

/** An option in a department / category / site / template list (rows differ per list; only these fields are read). */
export interface HubOption {
  id?: string | number;
  name?: string;
  department_name?: string;
  title?: string;
  category_id?: string | number;
  [field: string]: unknown;
}

/** A person of the organization shown in pickers (the members list uses snake_case and camelCase names). */
export interface HubOrgMember {
  id?: number | string;
  userId?: number | string;
  name?: string;
  username?: string;
  first_name?: string;
  firstName?: string;
  last_name?: string;
  lastName?: string;
  email?: string;
  role?: string | null;
  department?: string | null;
  status?: string | null;
  comment?: string | null;
  avatar?: string;
  received_at?: string;
  assigned_at?: string;
}

/** The "basic information" form of a document or template. */
export interface HubFormValues {
  title?: string;
  name?: string;
  description?: string;
  template_id?: string | number;
  category_id?: string | number;
  department_id?: string | number;
  site_id?: string | number;
  due_date?: string;
  [field: string]: unknown;
}

/** The "impact" tab data of a document or template. */
export interface HubImpactData {
  departmentImpacts?: string[];
  /** Free text, or an older list of system names. */
  affectedSystems?: string | string[];
  trainingRequired?: boolean | string;
  implementationEffort?: string;
  impactNotes?: string;
  notes?: string;
  comments?: ImpactComment[];
  impactTemplateHtml?: string;
  impactTemplateContent?: unknown;
  impactTemplates?: Array<{
    id?: string | number;
    name?: string;
    /** The impact template HTML. */
    content?: string;
    filledValues?: string[];
    dropdownValues?: string[];
    comments?: ImpactComment[];
    [field: string]: unknown;
  }>;
  impactFilledValues?: string[];
  impactDropdownValues?: string[];
  [field: string]: unknown;
}

/** A task typed into the tasks tab. */
export interface HubTask {
  title: string;
  description: string;
  assignedTo?: string;
  dueDate?: string;
  // Names the server uses for the same two fields on saved tasks.
  assigned_to?: string | number;
  due_date?: string;
}

/** A person added to a role of the document wizard (author, reviewer, approver). */
export interface HubParticipant {
  id?: string | number;
  name?: string;
  email?: string;
  role: string;
  user_role?: string;
  [field: string]: unknown;
}

/** Elements locked in the structure tab, by element key. */
export type HubLockedElements = Record<string, boolean>;

/** One reviewer/approver department row of a template. */
export interface HubTemplateApprover {
  key: string | number;
  department?: string | number;
  mandatory?: boolean;
  stage?: number;
}

/** The props the dashboard card grid, table and pinned section share. */
export interface DashboardListProps {
  items: DashboardItem[];
  activeTab: DashboardTab;
  /** Called with the chosen action ('edit', 'submit', ...), the item id and the item type. */
  onAction: (action: string, itemId: string | number, itemType?: string) => void;
  currentUser?: AuthUser | null;
  onTogglePin: (itemId: string | number, itemType?: string) => void;
  onProgressChange: (itemId: string | number, progress: number) => void;
  getDisplayCategory: (item: DashboardItem) => string;
  getMockedDueDate: (item: DashboardItem) => string;
  getApproversForTemplate: (item: DashboardItem) => DashboardApprover[];
  getApproversForDoc: (item: DashboardItem) => DashboardApprover[];
  formatId: (id: string | number | undefined, type?: string) => string;
  onPreviewItem?: (item: DashboardItem) => void;
  /** Reassign one of an item's reviewers/approvers (called with the person and the item). */
  onReassign?: (approver: AvatarApprover, item: DashboardItem) => void;
  /** "View all" toggle state: when on, rows the user is not involved in render view-only. */
  viewAllReadOnly?: boolean;
}
