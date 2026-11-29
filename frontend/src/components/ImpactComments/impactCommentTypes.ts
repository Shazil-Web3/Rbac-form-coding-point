// Types shared by the Impact Comments components (comments on the department impact form).
import type { AuthUser } from '../../types';

/** Who wrote a comment or reply (also used for the "reply as" persona list). */
export interface ImpactCommentActor {
  id: string | number;
  name?: string;
  first_name?: string;
  last_name?: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  role?: string;
  is_admin?: boolean;
  isAdmin?: boolean;
  userId?: string | number;
}

/** The author stored on a comment or reply. */
export interface ImpactCommentAuthor {
  id: string | number;
  name: string;
  email: string;
  role: string;
}

/** One reply under a comment. */
export interface ImpactCommentReply {
  id: string;
  author: ImpactCommentAuthor;
  text: string;
  createdAt: string;
}

/** A filled blank/field that a comment refers to. */
export interface ImpactCommentField {
  fieldIndex?: string | number | null;
  fieldName?: string | null;
  fieldValue?: string | null;
}

/** A comment thread on the impact form. */
export interface ImpactComment {
  id: string;
  selectedText: string;
  context: string;
  fieldIndex: string | number | null;
  isField: boolean;
  fieldName: string | null;
  fieldValue: string | null;
  fields: ImpactCommentField[];
  author: ImpactCommentAuthor;
  text: string;
  createdAt: string;
  status: 'open' | 'resolved' | string;
  resolvedAt?: string | null;
  replies?: ImpactCommentReply[];
}

/** What the user has selected in the form while starting a comment. */
export interface ImpactSelectionState extends ImpactCommentField {
  text: string;
  context?: string;
  isField?: boolean;
  fields?: ImpactCommentField[];
  rect?: { top?: number; left?: number };
}

/** Input of addComment. */
export interface NewImpactCommentInput {
  text: string;
  selectedText?: string;
  context?: string;
  fieldIndex?: string | number | null;
  isField?: boolean;
  fieldName?: string | null;
  fieldValue?: string | null;
  fields?: ImpactCommentField[];
  customAuthor?: ImpactCommentActor | null;
}

export type ImpactCommentFilter = 'all' | 'open' | 'resolved';

/** What useImpactComments() returns. */
export interface ImpactCommentContextValue {
  comments: ImpactComment[];
  filteredComments: ImpactComment[];
  activeCommentId: string | null;
  setActiveCommentId: (id: string | null) => void;
  isSidebarOpen: boolean;
  setIsSidebarOpen: (open: boolean) => void;
  filter: ImpactCommentFilter;
  setFilter: (filter: ImpactCommentFilter) => void;
  selectionState: ImpactSelectionState | null;
  setSelectionState: (state: ImpactSelectionState | null) => void;
  isComposerOpen: boolean;
  setIsComposerOpen: (open: boolean) => void;
  addComment: (input: NewImpactCommentInput) => Promise<ImpactComment | undefined>;
  addReply: (commentId: string, replyText: string, customAuthor?: ImpactCommentActor | null) => Promise<ImpactCommentReply | undefined>;
  toggleResolveComment: (commentId: string) => Promise<void>;
  deleteComment: (commentId: string) => Promise<void>;
  deleteReply: (commentId: string, replyId: string) => Promise<void>;
  resolveUser: (customAuthor?: ImpactCommentActor | null) => ImpactCommentActor;
  availableActors: ImpactCommentActor[];
  activeActorId: string;
  setActiveActorId: (id: string) => void;
}

/** Props of ImpactCommentProvider. */
export interface ImpactCommentProviderProps {
  children?: React.ReactNode;
  /** Saved comments: a list or its JSON text. */
  initialComments?: ImpactComment[] | string | null;
  onCommentsChange?: (comments: ImpactComment[]) => void;
  documentId?: string | number | null;
  templateId?: string | number | null;
  currentUser?: AuthUser | null;
}
