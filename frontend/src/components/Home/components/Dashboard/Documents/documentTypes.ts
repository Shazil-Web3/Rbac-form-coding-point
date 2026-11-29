// Types shared by the legacy Home dashboard's document screens (create, revise, archive, ...).
import type { Dayjs } from 'dayjs';
import type { Moment } from 'moment';
import type { MenuProps } from 'antd';
import type { HubImpactData } from '../../../../../pages/new/Hub/hubTypes';
import type { StoredPage, StoredReference, TemplateContentData } from '../Templates/templateTypes';

export type { StoredPage, StoredReference };

/** A person added to a document with a role (author, editor, commenter, viewer). */
export interface DocumentParticipant {
  userId: number | string;
  name?: string;
  email?: string;
  role: string;
  department?: string | null;
}

/** A task typed into the document's tasks tab. */
export interface DocumentTask {
  title: string;
  description?: string;
  assignedTo?: string | number;
  /** The date picker gives a dayjs date; saved tasks are rebuilt with moment, which has the same `format`. */
  dueDate?: Dayjs | Moment | null;
}

/** One department that must sign off a document (the same shape the templates use). */
export interface DocumentRequiredApprover {
  key: number;
  department: string;
  mandatory: boolean;
  stage: number;
  participants?: unknown[];
}

/** Which wizard tabs are complete ('complete' or another status text). */
export type DocumentTabStatus = Record<string, string>;

/** The editor content of a document (the same fields as a template's). */
export type DocumentContentData = TemplateContentData;

export type DocumentImpactData = HubImpactData;

/** Entries of a submit/save dropdown menu. */
export type DocumentMenuItems = NonNullable<MenuProps['items']>;

/** The values of the document form (title, template, department, ...) while it is being filled in. */
export interface DocumentFormValues {
  title?: string;
  templateId?: string | number;
  department?: string;
  site?: string;
  documentNumber?: string;
  projectNumber?: string;
  costCenterNumber?: string;
  [field: string]: unknown;
}

/** The reviewers and approvers chosen for a document (each entry is a person with status, due date, ...). */
export interface DocumentWorkflowApprovers {
  reviewers: Array<Record<string, unknown>>;
  approvers: Array<Record<string, unknown>>;
  [field: string]: unknown;
}

/** The JSON envelope a template or document keeps its editor content in (or older variants of it). */
export interface ContentEnvelope {
  content?: string | string[];
  logo?: DocumentContentData['logo'];
  references?: StoredReference[];
  manualReferences?: StoredReference[];
  headerHTML?: string;
  footerHTML?: string;
  logoText?: string;
  logoTextRight?: string;
  orientation?: string;
  paperSize?: string;
  pagesState?: StoredPage[];
  sections?: Array<{ title?: string; content?: string }>;
}

/** The body sent to the document endpoints; only `status` and `approvers` are filled in after it is built. */
export type DocumentRequestBody = Record<string, unknown> & { status?: string; approvers?: unknown };
