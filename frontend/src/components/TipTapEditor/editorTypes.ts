// Types shared by the TipTap editor files.
import type { Editor } from '@tiptap/core';

/** One reviewer / approver as the editor resolves them (see approvers.ts). */
export interface EditorApprover {
  userId?: number | string;
  id?: number | string;
  name?: string;
  userName?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  department?: string;
  selectedDepartment?: string;
  role?: string;
  stage?: number | string;
  status?: string;
  [key: string]: unknown;
}

/** The loose bag of props the pages hand to the editor; the approvers can come in under several names. */
export interface EditorApproverSources {
  workflowApprovers?: unknown;
  approvers?: unknown;
  templateApprovers?: unknown;
  template_approvers?: unknown;
  document?: { approvers?: unknown } | null;
  template?: { template_approvers?: unknown } | null;
  [key: string]: unknown;
}

/** The signed-in user as the editor extensions read them (lock owner, tracked-change author, ...). */
export interface EditorUser {
  id?: string | number;
  userId?: string | number;
  _id?: string | number;
  role?: string | null;
  email?: string | null;
  avatar?: string | null;
  name?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
  firstName?: string;
  lastName?: string;
}

/** Page setup chosen in the toolbar: orientation and the side margins in px. */
export interface EditorLayout {
  orientation: string;
  margin: number;
}

export type { Editor };

/** A comment or suggested edit card of the comment rail (see comments/useTipTapComments.ts). */
export interface FloatingElement {
  id: string;
  type?: string;
  status?: string;
  text?: string;
  selectedText?: string;
  replies?: Array<{ id?: string; [field: string]: unknown }>;
  position?: { top?: number; left?: number; pageIndex?: number; selectedText?: string; from?: number; to?: number; [field: string]: unknown };
  [field: string]: unknown;
}

/** A published document offered by the @-mention menu. */
export interface MentionDocument {
  document_id?: string | number;
  created_by_name?: string;
  title?: string;
  version?: string | number;
  status?: string;
  [field: string]: unknown;
}

/** One page of the comment rail with its measured top and height (px). */
export interface RailPage {
  index: number;
  top: number;
  height: number;
  [field: string]: unknown;
}

/** An entry of the rail: a comment card, a suggested edit or the composer. */
export interface RailItem {
  type: string;
  id: string;
  top: number;
  pageIndex?: number;
  data: Partial<FloatingElement>;
}

/** The rail items that belong to one page. */
export interface RailPageGroup extends RailPage {
  items: RailItem[];
}

/** React state setter for the list of comment / suggestion cards. */
export type SetFloatingElements = React.Dispatch<React.SetStateAction<FloatingElement[]>>;

/** A reply as the server and the cards keep it. */
export interface CardReply {
  id?: string;
  user?: string;
  text?: string;
  userId?: string | number;
  userEmail?: string;
  [field: string]: unknown;
}

/** What the reply / socket hooks need from the comment system. */
export interface CommentCardsAccess {
  getUserDisplayName: (user: EditorUser | null | undefined) => string;
  setFloatingElements: SetFloatingElements;
  floatingElementsRef: React.MutableRefObject<FloatingElement[]>;
}
