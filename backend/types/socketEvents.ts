// Socket.IO types: the socket with its logged-in user, event names grouped by who sends them
// (so a typo becomes a compile error), and the payload each browser -> server event carries.
import type { Server as SocketIoServer, Socket } from "socket.io";
import type { DatabasePool } from "./databasePool";
import type { AuthenticatedUser } from "./authenticatedUser";

/** A socket whose token was verified by the middleware in collaboration/socketAuthentication.ts. */
export type AuthenticatedSocket = Socket & { user?: AuthenticatedUser };

/** What the collaboration modules need from the server. */
export interface CollaborationDependencies {
  io: SocketIoServer;
  pool: DatabasePool;
}

/** Events the browser sends to the server: documents (collaboration/documentCollaboration.js). */
export type DocumentClientEvent =
  | "joinDocument" | "textChange" | "cursorMove"
  | "addDocElements" | "batchDeleteElements"
  | "removeComment" | "updateCommentStatus" | "updateCommentReplies"
  | "removeSuggestedEdit" | "updateSuggestedEditStatus" | "updateSuggestedEditReplies";

/** Events the server sends to the browser: documents. */
export type DocumentServerEvent =
  | "loadDocument" | "updateDocument" | "cursorUpdate"
  | "loadDocElements" | "receiveDocElements"
  | "commentRemoved" | "updateCommentStatus" | "updateCommentReplies"
  | "suggestedEditRemoved" | "updateSuggestedEditStatus" | "updateSuggestedEditReplies"
  | "documentAccessDenied" | "documentError";

/** Events the browser sends to the server: templates (collaboration/templateCollaboration.js). */
export type TemplateClientEvent =
  | "joinTemplate" | "joinTemplateEditor" | "joinTemplateReview" | "joinTemplateRoom"
  | "leaveTemplate" | "leaveTemplateRoom"
  | "updateTemplateContent" | "templateContentChange" | "templateCursorUpdate" | "templateUserPresence"
  | "addComment" | "updateComment" | "deleteComment"
  | "addSuggestion" | "updateSuggestion" | "deleteSuggestion"
  | "addTemplateComment" | "removeTemplateComment" | "addTemplateCommentReply" | "removeTemplateCommentReply"
  | "addTemplateSuggestion" | "removeTemplateSuggestion" | "addTemplateSuggestionReply" | "removeTemplateSuggestionReply";

/** Events the server sends to the browser: templates (templateApproversUpdated comes from the template routes). */
export type TemplateServerEvent =
  | "templateContentUpdate" | "templateContentUpdated" | "templateCursorUpdate" | "userPresence" | "templateError"
  | "templateApproversUpdated"
  | "commentAdded" | "commentUpdated" | "commentDeleted" | "commentRemoved"
  | "suggestionAdded" | "suggestionUpdated" | "suggestionDeleted" | "suggestedEditRemoved"
  | "receiveTemplateComment" | "templateCommentRemoved" | "receiveTemplateCommentReply" | "templateCommentReplyRemoved"
  | "receiveTemplateSuggestion" | "templateSuggestionRemoved" | "receiveTemplateSuggestionReply" | "templateSuggestionReplyRemoved";

// Room names used with socket.join()/io.to(): a document room is the document id, a template room is `template-<id>`.
export const templateRoomName = (templateId: string | number): string => `template-${templateId}`;

// There are two room naming styles in use (historical): presence and content sync use `template:<id>`,
// the newer comment/suggestion sync uses `template-<id>` (templateRoomName above).
export const templatePresenceRoomName = (templateId: string | number): string => `template:${templateId}`;

// ---------------------------------------------------------------------------
// Payloads sent by the browser (client -> server)
// ---------------------------------------------------------------------------

type Id = string | number;

// -- documents --

export interface JoinDocumentPayload { docId: string }

export interface TextChangePayload {
  docId: string;
  content?: unknown;
  userId?: unknown;
  blocks?: unknown[];
  document?: { pages?: unknown[] };
  headerHTML?: string;
  footerHTML?: string;
  logo?: string | null;
  logoText?: string;
  logoTextRight?: string;
}

/** A comment and/or a suggested edit added to a document; both are free-form objects built by the editor. */
export interface AddDocElementsPayload {
  docId: string;
  comment?: Record<string, any>;
  suggestededit?: Record<string, any>;
}

export interface RemoveCommentPayload { docId: string; commentId: Id }
export interface RemoveSuggestedEditPayload { docId: string; suggestededitId: Id }

/** Several comments / suggested edits removed in one go. */
export interface BatchDeleteElementsPayload { docId: string; deletions: any[] }

export interface UpdateCommentStatusPayload { docId: string; commentId: Id; status: string }
export interface UpdateCommentRepliesPayload { docId: string; commentId: Id; reply: Record<string, any> }
export interface UpdateSuggestedEditStatusPayload { docId: string; suggestededitId: Id; status: string }
export interface UpdateSuggestedEditRepliesPayload { docId: string; suggestededitId: Id; reply: Record<string, any> }
export interface CursorMovePayload { docId: string; cursorPosition: unknown }

// -- templates --

export interface JoinTemplateRoomPayload { templateId: Id; userId: Id; userName: string; userEmail?: string; role?: string }
export interface TemplateContentChangePayload {
  templateId: Id;
  content?: string;
  userId?: Id;
  userName?: string;
  userEmail?: string;
  timestamp?: number | string;
}
export interface TemplateCursorUpdatePayload { templateId: Id; userId: Id; userName: string; position: unknown }
export interface LeaveTemplateRoomPayload { templateId: Id }
export interface JoinTemplateEditorPayload { userId: Id; userName: string }
export interface JoinTemplateReviewPayload { templateId: Id; userId: Id; userName: string }
export interface JoinTemplatePayload { templateId: Id; mode?: string }
export interface UpdateTemplateContentPayload {
  templateId: Id;
  content?: string;
  headerHTML?: string;
  footerHTML?: string;
  userId?: Id;
  timestamp?: number | string;
}
export interface TemplateUserPresencePayload { templateId: Id; userId: Id; userName: string; userEmail?: string; action: string }

export interface TemplateCommentPayload { templateId: Id; comment: Record<string, any> }
export interface TemplateSuggestionPayload { templateId: Id; suggestion: Record<string, any> }
export interface RemoveTemplateCommentPayload { templateId: Id; commentId: Id }
export interface RemoveTemplateSuggestionPayload { templateId: Id; suggestionId: Id }
export interface TemplateCommentReplyPayload { templateId: Id; commentId: Id; reply: Record<string, any> }
export interface TemplateSuggestionReplyPayload { templateId: Id; suggestionId: Id; reply: Record<string, any> }
export interface RemoveTemplateCommentReplyPayload { templateId: Id; commentId: Id; replyId: Id }
export interface RemoveTemplateSuggestionReplyPayload { templateId: Id; suggestionId: Id; replyId: Id }
export interface UpdateTemplateCommentPayload { templateId: Id; commentId: Id; updates: Record<string, any> }
export interface UpdateTemplateSuggestionPayload { templateId: Id; suggestionId: Id; updates: Record<string, any> }
