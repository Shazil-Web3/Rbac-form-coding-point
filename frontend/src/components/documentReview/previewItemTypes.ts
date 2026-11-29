// Types shared by the template / document preview screens (header, tabs, hooks).

/** A reply under a comment or a suggestion. */
export interface PreviewReply {
  id?: string | number;
  timestamp?: string;
  user?: string;
  text?: string;
}

/** A comment on the editor content (the Activity and Structure tabs read these fields). */
export interface PreviewComment {
  id?: string | number;
  timestamp?: string;
  user?: string;
  text: string;
  highlightedText?: string;
  replies?: PreviewReply[];
  [field: string]: unknown;
}

/** A suggested edit on the editor content. */
export interface PreviewSuggestion {
  id?: string | number;
  timestamp?: string;
  user?: string;
  text: string;
  highlightedText?: string;
  replies?: PreviewReply[];
  [field: string]: unknown;
}

/** A reference marker placed in the editor content. */
export interface PreviewReferenceMarker {
  timestamp?: string;
  user?: string;
  refContent?: string;
  refText?: string;
  refNumber?: string | number;
  [field: string]: unknown;
}

/** A template category in the pickers of the preview tabs. */
export interface PreviewCategory {
  category_id?: string | number;
  category_name?: string;
}

/** The "Edit Info" form values of the Overview tab. */
export interface PreviewMetadataValues {
  name?: string;
  description?: string;
  category_id?: string | number;
  /** Sent by the Approvers tab when the approver rows are saved. */
  approvers?: unknown;
}

/** A reviewer or approver entry of a template / document workflow (as stored in template_approvers). */
export interface PreviewApprover {
  id?: string | number;
  userId?: string | number;
  name?: string;
  email?: string;
  status?: string;
  department?: string;
  comment?: string;
  [field: string]: unknown;
}
