// COPIED from backend/types/approvalWorkflow.ts by scripts/syncBackendTypes.js. Do not hand-edit; re-run `npm run sync:backend-types`.
// Shape of the reviewer / approver lists stored as JSON text in documents.approvers and
// templates.template_approvers.

/** One reviewer or approver inside a workflow. Extra keys are kept as they are. */
export interface WorkflowPerson {
  userId?: number | string;
  id?: number | string;
  email?: string;
  status?: string;
  received_at?: string;
  assigned_at?: string;
  [key: string]: unknown;
}

/** The current workflow shape. (An older shape was just an array of approvers.) */
export interface ApprovalWorkflow {
  reviewers: WorkflowPerson[];
  approvers: WorkflowPerson[];
  /** Which set of the template's custom approvers was chosen for this document. */
  selectedSetId?: string | number;
  [key: string]: unknown;
}

/**
 * A workflow exactly as it is read from the database JSON. The routes edit these lists in place
 * (`workflow[listName][index] = {...}`), so the entries are kept loosely typed.
 */
export interface StoredWorkflow {
  reviewers: any[];
  approvers: any[];
  [key: string]: any;
}

/** One department that must sign off, stored in documents.required_approvers. */
export interface RequiredApproverDepartment {
  key: number | string;
  department: string;
  mandatory: boolean;
  stage: number;
}

/** What access checks can be asked for. "read" is the default everywhere. */
export type AccessAction = "read" | "write" | "edit" | "delete" | "author_only";
