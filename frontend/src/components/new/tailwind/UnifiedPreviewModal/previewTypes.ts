// Types shared by the preview modal, its left pane and its tabs.

/**
 * The document or template shown in the preview: a list row, plus the detailed row loaded when the
 * modal opens. Documents and templates have different fields and several hold JSON text
 * (comments, approvers, elements), so the item is kept loose on purpose.
 */
export type PreviewItem = Record<string, any>;

/** Where the item is in its life; decides which tabs, banner and buttons are shown. */
export type PreviewStage = 'draft' | 'in_progress' | 'published' | 'archived';

/** A reviewer, approver or other participant of a workflow, as stored in the approvers JSON. */
export interface PreviewPerson {
  name?: string;
  email?: string;
  role?: string;
  status?: string;
  reviewedAt?: string;
  reviewed_at?: string;
  approvedAt?: string;
  approved_at?: string;
  rejectedAt?: string;
  rejected_at?: string;
  actionDate?: string;
  date?: string;
  timestamp?: string;
  dueDate?: string;
  comment?: string;
  received_at?: string;
  receivedAt?: string;
  assigned_at?: string;
  assignedAt?: string;
}

/** Called with the chosen action ('submit', 'approve', 'revise', ...), the item id and 'template' or 'document'. */
export type PreviewActionHandler = (action: string, itemId: string | number, itemType?: string) => void;
