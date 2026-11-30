// Types shared by the legacy Home dashboard's template screens.
import type { MenuProps } from 'antd';
import type { Moment } from 'moment';
import type { DashboardItem, HubLockedElements } from '../../../../../pages/new/Hub/hubTypes';
import type { AuthUser } from '../../../../../types';
import type { ApproverCandidate } from '../../../../new/tailwind/UnifiedApproversModal';
import type { AccountDepartment, AccountUser } from '../../../homeTypes';
import type { ImpactComment } from '../../../../ImpactComments/impactCommentTypes';
import type { ReferenceEntry } from '../../../../../utils/referenceUtils';

/** A template category (folder) of the organization. */
export interface TemplateCategory {
  category_id: number;
  category_name: string;
  category_prefix?: string;
  parent_category_id?: number | null;
  folder_path?: string;
  organization_id?: number;
}

/** One department row of a template's approval chain. */
export interface TemplateApproverRow {
  key: number;
  dueDate?: string | Moment | null;
  department: string;
  mandatory: boolean;
  stage: number;
  participants: unknown[];
}

/** A template row as the template lists receive it (public templates have no organization_id). */
export interface TemplateListRow extends DashboardItem {
  organization_id?: number;
  category_id?: number | null;
  lockedSections?: string;
  locked_sections?: string;
  required_approvers?: string;
  template_structure?: string;
  notes?: string;
  categoryId?: number | null;
  title?: string;
  /** Saved editor content: HTML or a JSON envelope as text. */
  content?: string;
  orientation?: string;
  paperSize?: string;
  pagesState?: StoredPage[] | null;
}

/** A template ready to be listed (the display fields built by formatTemplateData). */
export interface FormattedTemplate {
  id: string | number;
  title: string;
  originalTitle?: string;
  description: string;
  content?: unknown;
  lockedSections?: string;
  requiredApprovers?: string;
  categoryId?: number | null;
  createdBy?: number;
  status?: string | null;
  version?: string | number | null;
  createdAt?: string;
  updatedAt?: string;
  isLocked?: boolean | string;
  hasApprovers?: boolean | string;
  isDisabled: boolean;
}

/** Entries of the dropdown menu on a template card or row. */
export type TemplateMenuItems = NonNullable<MenuProps['items']>;

export type TemplateLockedElements = HubLockedElements;

/** A logo with its size, as the editor keeps it (a plain string is the older format). */
export interface TemplateLogo {
  preview?: string;
  width?: number | null;
  height?: number | null;
  [field: string]: unknown;
}

/** What the template editor saves and loads: the HTML plus page settings, comments and references. */
export interface TemplateContentData {
  content?: string;
  comments?: ImpactComment[];
  suggestions?: unknown[];
  references?: StoredReference[];
  manualReferences?: StoredReference[];
  logo?: TemplateLogo | null;
  headerHTML?: string;
  footerHTML?: string;
  logoText?: string;
  logoTextRight?: string;
  orientation?: 'portrait' | 'landscape' | string;
  paperSize?: string;
  pagesState?: StoredPage[] | null;
  status?: string;
  [field: string]: unknown;
}

/** The reviewers and approvers chosen for a template in the approvers modal. */
export interface TemplateWorkflowApprovers {
  reviewers: ApproverCandidate[];
  approvers: ApproverCandidate[];
  /** Saved approver set the user picked (documents made from a template with several sets). */
  selectedSetId?: string | number;
  selectedSetName?: string;
  selectedSetComment?: string;
}

/** Which wizard tabs are complete ('complete' or another status text). */
export type TemplateTabStatus = Record<string, string>;

/** Props shared by the screens that edit, revise or archive one template. */
export interface TemplateEditorScreenProps {
  fetchUserData: () => void | Promise<void>;
  template: TemplateListRow;
  user?: AuthUser | null;
  users: AccountUser[];
  categories: TemplateCategory[];
  departments: AccountDepartment[];
  templates?: TemplateListRow[];
  onCancel: () => void;
  onSuccess?: () => void;
  readOnly?: boolean;
}

/** One department rule of a template's required approvers (as saved in `required_approvers`). */
export interface TemplateRequiredApprover {
  dueDate?: string;
  department?: string;
  mandatory?: boolean;
  stage?: number;
  participants?: unknown[];
  [field: string]: unknown;
}

/** What the approvers tab hands back when the workflow changes. */
export interface TemplateMetadataUpdate {
  approvers?: TemplateApproverRow[];
  [field: string]: unknown;
}

/** A reference as it sits in saved content: every field may be missing and extra fields are kept. */
export type StoredReference = Partial<ReferenceEntry>;

/** One editor page as stored in pagesState (only the parts that carry highlighted text). */
export interface StoredPage {
  content?: string;
  header?: { content?: string; [field: string]: unknown };
  footer?: { content?: string; [field: string]: unknown };
  [field: string]: unknown;
}

/** A comment / suggestion / reference lifted out of the editor's HTML when the template is saved. */
export type ExtractedEditorItem = Record<string, unknown>;
