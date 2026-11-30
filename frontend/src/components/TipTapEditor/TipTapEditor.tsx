import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle, FontSize } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { FontFamily } from '@tiptap/extension-font-family';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { CharacterCount } from '@tiptap/extensions';
import { Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { ReplaceStep } from '@tiptap/pm/transform';
import { Page, PageDocument, PageLayoutCommands } from './flow/PageNodes';
import { PageFlow } from './flow/PageFlow';
import TipTapToolbar from './TipTapToolbar';
import TipTapFooter from './TipTapFooter';
import OrientationModal from './OrientationModal';
import VideoBlock from './VideoBlock';
import LockedHeading from './LockedHeading';
import LockedText from './LockedText';
import ReferenceAnchor, { collectAnchors, buildReferences } from './ReferenceAnchor';
import CommentThread from './CommentThread';
import SuggestedEdit, { serializeSuggestions } from './SuggestedEdit';
import { useTipTapComments } from './comments/useTipTapComments';
import { RightRailComponent } from './comments/RightRailComponent';
import TipTapCommentPill from './comments/TipTapCommentPill';
import { useHeaderFooter } from './HeaderFooter';
import { useEditorState } from '@tiptap/react';
import TipTapToc, { TocNumbers } from './TipTapToc';
import { WordDoubleClick } from './WordDoubleClick';
import { ContinueNumbering } from './ContinueNumbering';
import { PageBackspace } from './PageBackspace';
import OutlineKeys from './OutlineKeys';
import TableFit from './TableFit';
import { DocMention, useDocMention } from './mention/DocMention';
import { MIN_COLUMN_WIDTH, TableCellPlus, TableHeaderPlus, cleanHtml } from './TableCells';
import { useTableTools } from './table/TableTools';
import { usePasteMenu } from './PasteMenu';
import PageBreak from './PageBreak';
import ReferencePreviewComponent from './comments/ReferencePreviewComponent';
import { exportPageToPdf } from './exportPdf';
import { keepPastedColors } from './pastedColors';
import { reportAuditEvent } from '../../api/auditEvents';
import { TrackedEdit, DeletionStrike, TrackedChanges, useTrackedChangesPopup } from './TrackedChanges';
import VersionNotices from './VersionNotices';
import { resolveApprovers } from './approvers';
import { useSocketStatus } from '../../utils/SocketProvider';
import { socket } from '../../utils/SocketProvider';
import './TipTapEditor.css';
import './comments/styles/CommentCore.css';
import type { EditorUser } from './editorTypes';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor as TTEditor } from '@tiptap/core';

// Old editor sometimes stored blocks JSON in `content`; TipTap only loads HTML.
const toInitialHtml = (content: unknown) => {
  if (typeof content !== 'string') return '';
  const trimmed = content.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return '';
  return content;
};

// The page layout only runs when a step touches the document; send an empty one (no content change, not in undo
// history, not reported to the parent) to lay the pages out again, e.g. after the header or the page size changed.
const refreshPagination = (editor: TTEditor) => {
  if (!editor || editor.isDestroyed || !(editor as unknown as { editorView?: unknown }).editorView) return; // before the view is mounted a dispatch makes the plugin throw
  const { view } = editor;
  view.dispatch(view.state.tr.step(new ReplaceStep(0, 0, Slice.empty)).setMeta('addToHistory', false).setMeta('preventUpdate', true));
};

// Own orientation of every page ('portrait' | 'landscape' | null); [] when no page has one.
const pageOrientationsOf = (doc: PMNode) => {
  const list: Array<string | null> = [];
  doc.forEach((page) => list.push(page.attrs.orientation || null));
  return list.some(Boolean) ? list : [];
};

// Top/bottom space of a page; the header and footer sit in it (left/right follow the Page menu).
const HEADER_TOP_MARGIN = 0; // the logo strip starts at the very top of the page, as in the old editor
const FOOTER_BOTTOM_MARGIN = 60;

// Created once at module level so every render gets the same extension instances.
const EXTENSIONS = [
  StarterKit.configure({ heading: false, document: false }), // heading is replaced by LockedHeading below; the document is PageDocument
  PageDocument,
  Page,
  PageLayoutCommands,
  PageFlow,
  LockedHeading,
  LockedText,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TextStyle,
  Color,
  FontFamily,
  FontSize,
  Highlight.configure({ multicolor: true }),
  Image.configure({ allowBase64: true }),
  // same set-up as Tiptap's table example: TableKit with resizable columns and our own cells
  // (handleWidth: how close to a column line the pointer must be to resize it, the default 5px is hard to hit)
  TableKit.configure({ table: { resizable: true, cellMinWidth: MIN_COLUMN_WIDTH, handleWidth: 12 }, tableCell: false, tableHeader: false }),
  TableHeaderPlus,
  TableCellPlus,
  CharacterCount,
  VideoBlock,
  ReferenceAnchor,
  CommentThread,
  SuggestedEdit,
  TocNumbers,
  OutlineKeys,
  TableFit,
  DocMention,
  TrackedEdit,
  DeletionStrike,
  TrackedChanges,
  PageBreak,
  WordDoubleClick,
  ContinueNumbering,
  PageBackspace,
];

/**
 * Drop-in replacement for UnifiedTextEditor in mode="create".
 * Same contract: initialContent.content in, onContentChange({ content, htmlContent }) out.
 */
/** Props the pages hand to the editor (the old editor takes the same ones; unknown ones are ignored). */
export interface TipTapEditorProps {
  /** 'create' (author) or 'preview' (review / approval pages). */
  mode?: string;
  initialContent?: Record<string, any> | null;
  onContentChange?: (content: Record<string, any>) => void;
  readOnly?: boolean;
  /** Whether the current user may add/resolve/reply to comments; defaults to !contentReadOnly when omitted. */
  canComment?: boolean;
  user?: EditorUser | null;
  userRole?: string;
  documentTitle?: string;
  /** Documents: called when the title is changed in the editor header, so Basic Info shows the same title. */
  onDocumentTitleChange?: (title: string) => void;
  isDocument?: boolean;
  obsoleteDocIds?: Array<string | number>;
  isDraft?: boolean;
  isApprovalState?: boolean;
  /** Published (locked) items: the comments / suggestions right rail is not shown. */
  hideCommentRail?: boolean;
  lockHeaderEditing?: boolean;
  syncTitleToHeader?: boolean;
  onTyping?: () => void;
  approversContent?: React.ReactNode;
  comments?: any[];
  references?: any[];
  onCommentsChange?: (comments: any[]) => void;
  suggestions?: any[];
  onSuggestionsChange?: (suggestions: any[]) => void;
  templateId?: string | number | null;
  documentId?: string | number | null;
  document_id?: string | number | null;
  workflowApprovers?: unknown;
  approvers?: unknown;
  templateApprovers?: unknown;
  template_approvers?: unknown;
  document?: Record<string, any> | null;
  template?: Record<string, any> | null;
  [otherProp: string]: unknown;
}

const TipTapEditor = ({
  mode = 'create', // 'create' (author) or 'preview' (review / approval pages)
  initialContent,
  onContentChange,
  readOnly = false,
  canComment: canCommentProp,
  user,
  userRole,
  documentTitle,
  onDocumentTitleChange,
  isDocument,
  obsoleteDocIds,
  // review / preview pages
  isDraft = false,
  isApprovalState = false,
  hideCommentRail = false,
  lockHeaderEditing = false,
  syncTitleToHeader = false,
  onTyping,
  approversContent,
  comments: commentsProp,
  references: referencesProp,
  onCommentsChange: onCommentsChangeProp,
  suggestions: suggestionsProp,
  onSuggestionsChange: onSuggestionsChangeProp,
  // ids of the page, used for the "newer version" bars; approvers for the PDF sign-off page
  templateId,
  documentId,
  document_id: documentIdAlt,
  workflowApprovers,
  approvers,
  templateApprovers,
  template_approvers: templateApproversAlt,
  document: documentRecord,
  template: templateRecord
}: TipTapEditorProps) => {
  const isSocketConnected = useSocketStatus();
  const isPreviewMode = mode === 'preview';
  // The text itself cannot be edited when the page is read-only or the document is in approval.
  const contentReadOnly = readOnly || isApprovalState;
  const canEditContent = !contentReadOnly;
  const effectiveCanComment = canCommentProp !== undefined
    ? Boolean(canCommentProp && !hideCommentRail && !isApprovalState)
    : !contentReadOnly;
  // Header / footer have their own lock (the old preview exempts them in approval state).
  const headerFooterReadOnly = readOnly || lockHeaderEditing;
  // Typed text is underlined and deleted text struck through for reviewers (old: non-draft preview pages).
  const trackEnabled = isPreviewMode && !isDraft && !contentReadOnly;
  const [layout, setLayout] = useState({ orientation: (initialContent && initialContent.orientation) || 'portrait', margin: 96 });
  const layoutRef = useRef(layout);
  useEffect(() => { layoutRef.current = layout; });
  const [zoom, setZoom] = useState(100);
  const [pages, setPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onContentChange);
  useEffect(() => {
    onChangeRef.current = onContentChange;
  }, [onContentChange]);

  // Latest references (edited in the References tab) and user, read when changes are flushed.
  const referencesRef = useRef(referencesProp || (initialContent && initialContent.references));
  const userRef = useRef(user);
  const contentReadOnlyRef = useRef(contentReadOnly);
  const commentsRef = useRef(commentsProp || (initialContent && initialContent.comments));
  const hostRef = useRef<HTMLDivElement>(null);
  const headerFooterRef = useRef({});
  const sourceRef = useRef('tiptap');
  useEffect(() => {
    referencesRef.current = referencesProp || (initialContent && initialContent.references);
    userRef.current = user;
    contentReadOnlyRef.current = contentReadOnly;
  });

  // Changes reach the parent debounced: calling getHTML() and the parent's setState on every
  // keystroke made long documents hit React's "maximum update depth" limit.
  const dirtyRef = useRef(false); // true once the user has edited; then props no longer overwrite the editor
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingEditorRef = useRef<TTEditor | null>(null);
  // Last HTML this client sent / just applied from a remote peer; used to drop echoes and loops.
  const lastSentHtmlRef = useRef<string | null>(null);
  const recentSentHtmlRef = useRef<string[]>([]);
  // True while a remote Socket.IO update is being applied via setContent(): onUpdate must not
  // treat it as a local edit and bounce it back to the room.
  const isRemoteUpdateRef = useRef(false);
  // Timestamp of the last local keystroke; incoming remote updates wait while the user is typing.
  const lastLocalTypingRef = useRef(0);
  // Latest remote HTML received while the user was actively typing; applied once they pause.
  const pendingRemoteHtmlRef = useRef<string | null>(null);
  const remoteRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Last physical key pressed (captured in handleKeyDown, consumed in onUpdate for word-boundary flushes).
  const lastKeyRef = useRef<string | null>(null);
  // Last time a word-boundary flush went out; word-boundary emits are throttled to at most once per second.
  const lastWordBoundaryEmitRef = useRef(0);
  const flushChange = useRef(() => {
    flushTimerRef.current = null;
    const ed = pendingEditorRef.current;
    pendingEditorRef.current = null;
    if (!ed || ed.isDestroyed) return;
    const html = serializeSuggestions(cleanHtml(ed.getHTML()));
    if (onChangeRef.current) {
      onChangeRef.current({
        content: html,
        htmlContent: html,
        // anchors in the text are the source of truth for the References tab's anchored entries
        references: buildReferences(collectAnchors(ed.state.doc), referencesRef.current, userRef.current),
        comments: commentsRef.current || [],
        ...headerFooterRef.current,
        orientation: layoutRef.current.orientation,
        // "This page only" orientations, one entry per page (null = follows `orientation`); empty when no page has its own
        pageOrientations: pageOrientationsOf(ed.state.doc),
        paperSize: 'A4',
        source: sourceRef.current
      });
    }
    sourceRef.current = 'tiptap';

    // Emit content changes via socket for live collaboration
    // For documents: room = documentId (handled by documentCollaboration.ts)
    // For templates: room = template-${templateId} (handled by templateCollaboration.ts)
    const docId = documentId || documentIdAlt;
    const tplId = templateId;
    const currentUser = userRef.current;

    if (isRemoteUpdateRef.current || contentReadOnlyRef.current) return;
    lastSentHtmlRef.current = html;
    recentSentHtmlRef.current.push(html);
    if (recentSentHtmlRef.current.length > 20) recentSentHtmlRef.current.shift();
    if (docId && socket.connected) {
      socket.emit('textChange', { docId, content: html, userId: currentUser?.id });
    }
    if (tplId && socket.connected) {
      // templateCollaboration.ts handles both "template-${templateId}" and "template:${templateId}" rooms
      socket.emit('updateTemplateContent', {
        templateId: tplId,
        content: html,
        headerHTML: (headerFooterRef.current as any)?.headerHTML || '',
        footerHTML: (headerFooterRef.current as any)?.footerHTML || '',
        userId: currentUser?.id,
        timestamp: Date.now()
      });
    }
  }).current;

  useEffect(() => () => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushChange();
    }
  }, [flushChange]);

  // Options must be referentially stable: a new extensions array / onUpdate per render makes
  // TipTap call setOptions on every render.
  const editorOptions = useMemo(() => ({
    extensions: EXTENSIONS,
    content: toInitialHtml(initialContent?.content),
    editable: !contentReadOnly,
    // Keep the colours of pasted text (Ctrl+V and "Paste with formatting" both go through here).
    editorProps: {
      transformPastedHTML: (html: string) => keepPastedColors(html),
      // Remember the physical key so onUpdate can flush on word boundaries (Space / Enter).
      handleKeyDown: (_view: EditorView, event: KeyboardEvent) => {
        lastKeyRef.current = event.key;
        return false;
      },
    },
    onUpdate: ({ editor: ed }: { editor: TTEditor }) => {
      // A remote setContent() must never bounce back as a new local edit.
      if (isRemoteUpdateRef.current || contentReadOnlyRef.current) return;
      lastLocalTypingRef.current = Date.now();
      dirtyRef.current = true;
      pendingEditorRef.current = ed;
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      // Word boundary (Space / Enter): flush immediately, throttled to at most once per
      // second so collaborators follow sentence-by-sentence; otherwise wait for a 1500ms pause.
      const key = lastKeyRef.current;
      lastKeyRef.current = null;
      if ((key === ' ' || key === 'Enter') && Date.now() - lastWordBoundaryEmitRef.current >= 1000) {
        lastWordBoundaryEmitRef.current = Date.now();
        flushChange();
      } else {
        flushTimerRef.current = setTimeout(flushChange, 1500);
      }
    }
    // initial content is only read once; later edits flow out through onUpdate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  const editor = useEditor(editorOptions);

  // The page layout reads the view's DOM on every transaction; nothing may be dispatched before the view exists.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!editor) return undefined;
    // editorView is private in TipTap's types but is the way to tell whether the view exists yet
    if ((editor as unknown as { editorView?: unknown }).editorView) {
      setMounted(true);
      return undefined;
    }
    const onMount = () => setMounted(true);
    editor.on('mount', onMount);
    return () => { editor.off('mount', onMount); };
  }, [editor]);
  const liveEditor = mounted ? editor : null;

  // The page layout queues a requestAnimationFrame that dispatches on the view; once the editor is destroyed
  // (tab switch, remount) that late dispatch would read `editor.view` and throw, so it is made a no-op.
  useEffect(() => {
    if (!editor) return undefined;
    const silenceLateDispatch = () => {
      const view = (editor as unknown as { editorView?: { dispatch: () => void } }).editorView;
      if (view) view.dispatch = () => {};
    };
    // not removed on cleanup: the editor is destroyed after this effect's cleanup, and the listener dies with the editor
    editor.on('destroy', silenceLateDispatch);
    return undefined;
  }, [editor]);

  // Comments: the old system's cards and rules, anchored to a TipTap mark (see ./comments).
  const handleCommentsChange = useCallback((list: any[]) => {
    commentsRef.current = list;
    if (onCommentsChangeProp) onCommentsChangeProp(list);
    if (!editor) return;
    sourceRef.current = 'comment-system'; // the parent saves the draft right away, as with the old comment system
    dirtyRef.current = true;
    pendingEditorRef.current = editor;
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    flushChange();
  }, [editor, flushChange, onCommentsChangeProp]);

  // Suggested edits: same save path as comments (the parent saves the draft right away).
  const handleSuggestionsChange = useCallback((list: any[]) => {
    if (onSuggestionsChangeProp) onSuggestionsChangeProp(list);
    if (!editor) return;
    sourceRef.current = 'comment-system';
    dirtyRef.current = true;
    pendingEditorRef.current = editor;
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    flushChange();
  }, [editor, flushChange, onSuggestionsChangeProp]);

  const commentSystem = useTipTapComments({
    editor: liveEditor,
    hostRef,
    user,
    userRole: (userRole || (user && user.role)) as string | undefined,
    docId: 'template-editor', // the old comment system's default room
    comments: commentsProp || (initialContent && initialContent.comments),
    onCommentsChange: handleCommentsChange,
    // like the old editor: create pages and draft documents show the Comments tab only, review pages add Suggestions
    isDraft: !isPreviewMode || Boolean(isDraft),
    suggestions: suggestionsProp,
    onSuggestionsChange: handleSuggestionsChange,
    // create mode in the old editor: no Resolve / Replies (that is the review phase); preview pages have both
    disableAcceptReject: !isPreviewMode,
    enableReplies: isPreviewMode,
    // preview pages: the parent page handles the sockets, as in the old PreviewEditor
    socketEnabled: !isPreviewMode,
    pillEnabled: canEditContent || effectiveCanComment,
    canComment: effectiveCanComment,
    canEditContent
  });

  // The comment system's list is the truth: it follows the parent's props (also when the saved comments arrive AFTER the
  // editor was mounted, e.g. when a draft is reopened) and every local change. `flushChange` sends `commentsRef` to the
  // parent, so the ref must follow it. It used to be set only once at mount: a draft opened before its comments had loaded
  // kept sending an empty list, and the next auto-save wiped the saved comments from the document.
  useEffect(() => {
    commentsRef.current = (commentSystem.floatingElements || []).filter((element: any) => element.type === 'comment');
  }, [commentSystem.floatingElements]);

  // Header, footer and logo (shared by every page, like the old editor).
  const scheduleFlush = useCallback(() => {
    if (!editor) return;
    dirtyRef.current = true;
    pendingEditorRef.current = editor;
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    flushTimerRef.current = setTimeout(flushChange, 150);
  }, [editor, flushChange]);

  const handleHeaderFooterChange = useCallback((data: Record<string, unknown>) => {
    headerFooterRef.current = data;
    scheduleFlush();
  }, [scheduleFlush]);

  // Tracked changes (reviewer underline / strike-through) and the popup to reject them.
  useEffect(() => {
    if (!liveEditor) return;
    const store = liveEditor.storage.trackedChanges;
    store.enabled = trackEnabled;
    store.user = user || null;
    store.role = userRole || (user && user.role) || '';
    store.onTyping = onTyping || null;
  }, [liveEditor, trackEnabled, user, userRole, onTyping]);
  const trackedPopup = useTrackedChangesPopup({ editor: liveEditor, enabled: isPreviewMode && !isDraft, user, role: (userRole || (user && user.role)) as string | undefined });

  const tableTools = useTableTools({ editor: liveEditor, readOnly: contentReadOnly });
  const pasteMenu = usePasteMenu({ editor: liveEditor, readOnly: contentReadOnly });
  const mentionMenu = useDocMention({ editor: liveEditor, readOnly: contentReadOnly, obsoleteDocIds });

  const headerFooter = useHeaderFooter({
    editor: liveEditor,
    initialContent,
    documentTitle,
    isDocument,
    readOnly: headerFooterReadOnly,
    syncTitleToHeader,
    refreshPagination,
    onChange: handleHeaderFooterChange,
    onHeaderTitleChange: onDocumentTitleChange
  });

  // Page orientation is saved with the document.
  const firstOrientationRef = useRef(true);
  useEffect(() => {
    if (firstOrientationRef.current) {
      firstOrientationRef.current = false;
      return;
    }
    scheduleFlush();
  }, [layout.orientation, scheduleFlush]);

  // Portrait / Landscape buttons: ask whether the change is for the active page or the whole document (as in the old editor).
  const [orientationRequest, setOrientationRequest] = useState<'portrait' | 'landscape' | null>(null);
  const applyOrientation = useCallback((target: 'portrait' | 'landscape', wholeDocument: boolean) => {
    if (!liveEditor) return;
    if (wholeDocument) {
      liveEditor.commands.clearPageOrientations();
      setLayout((prev) => ({ ...prev, orientation: target }));
    } else {
      const own = target === layoutRef.current.orientation ? null : target; // same as the document: just follow it
      liveEditor.commands.setPageOrientation(Math.max(0, currentPage - 1), own);
    }
    refreshPagination(liveEditor);
    scheduleFlush();
  }, [liveEditor, currentPage, scheduleFlush]);

  // Saved "this page only" orientations come back once, when the editor is ready.
  const restoredOrientationsRef = useRef(false);
  useEffect(() => {
    if (!liveEditor || restoredOrientationsRef.current) return;
    restoredOrientationsRef.current = true;
    const saved = initialContent && initialContent.pageOrientations;
    if (!Array.isArray(saved) || !saved.some(Boolean)) return;
    saved.forEach((o, i) => { if (o) liveEditor.commands.setPageOrientation(i, o); });
    refreshPagination(liveEditor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveEditor]);

  // Hovering a reference's [n] marker shows its preview card.
  const [referencePreview, setReferencePreview] = useState<{ show: boolean; top: number; left: number; ref: Record<string, any> | null }>({ show: false, top: 0, left: 0, ref: null });
  const previewHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!liveEditor) return undefined;
    const dom = liveEditor.view.dom;
    const cancelHide = () => {
      if (previewHideTimerRef.current) clearTimeout(previewHideTimerRef.current);
      previewHideTimerRef.current = null;
    };
    const onOver = (e: MouseEvent) => {
      const sup = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('sup.reference-citation-marker[data-reference-id]');
      if (!sup) return;
      const refId = sup.getAttribute('data-reference-id');
      const list = Array.isArray(referencesRef.current) ? referencesRef.current : [];
      const ref = list.find((r) => r && (String(r.refAnchor) === refId || String(r.id) === refId));
      if (!ref) return;
      cancelHide();
      const rect = sup.getBoundingClientRect();
      setReferencePreview({ show: true, top: rect.bottom + 6, left: rect.left, ref });
    };
    const onOut = (e: MouseEvent) => {
      const sup = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('sup.reference-citation-marker[data-reference-id]');
      if (!sup) return;
      cancelHide();
      previewHideTimerRef.current = setTimeout(() => setReferencePreview((p) => ({ ...p, show: false })), 150);
    };
    dom.addEventListener('mouseover', onOver);
    dom.addEventListener('mouseout', onOut);
    return () => {
      dom.removeEventListener('mouseover', onOver);
      dom.removeEventListener('mouseout', onOut);
      cancelHide();
    };
  }, [liveEditor]);

  // Who is editing, for lock ownership and the admin/owner unlock rule.
  useEffect(() => {
    if (editor) editor.storage.heading.user = user || null;
  }, [editor, user]);

  // Saved content usually arrives after mount (fetched from the API). Load it while the user
  // hasn't typed anything yet; emitUpdate=false so it isn't echoed back as a change.
  const incomingHtml = toInitialHtml(initialContent?.content);
  useEffect(() => {
    // an untouched editor (one empty line) still takes the saved content: header / logo set-up can mark it as edited before
    // the content arrives. Several blank lines are the user's own (Tiptap's isEmpty would call them empty): never replace those.
    if (!liveEditor) return;
    if (dirtyRef.current) {
      const { doc } = liveEditor.state;
      const page = doc.childCount === 1 ? doc.firstChild : null;
      const untouched = page && page.childCount === 1 && page.firstChild!.type.name === 'paragraph' && page.firstChild!.content.size === 0;
      if (!untouched) return;
    }
    if (incomingHtml && incomingHtml !== liveEditor.getHTML()) {
      const { from, to } = liveEditor.state.selection;
      liveEditor.commands.setContent(incomingHtml, { emitUpdate: false });
      try {
        const maxPos = liveEditor.state.doc.content.size;
        const safeFrom = Math.min(Math.max(0, from), maxPos);
        const safeTo = Math.min(Math.max(0, to), maxPos);
        liveEditor.commands.setTextSelection({ from: safeFrom, to: safeTo });
      } catch (e) {
        // ignore selection errors if doc bounds changed significantly
      }
    }
  }, [liveEditor, incomingHtml]);

  // Real-time collaboration: join the same rooms the backend broadcasts to
  // (documents: room = documentId via "joinDocument"; templates: room = `template-${id}` via
  // "joinTemplate", plus presence room `template:${id}` via "joinTemplateRoom"), and apply the
  // backend's content-update events ("updateDocument" / "templateContentUpdated" /
  // "templateContentUpdate") while preserving the cursor.
  useEffect(() => {
    if (!liveEditor) return undefined;
    const docId = documentId || documentIdAlt;
    const tplId = templateId;
    if (!docId && !tplId) return undefined;

    const joinRooms = () => {
      if (docId) socket.emit('joinDocument', { docId: String(docId) });
      if (tplId) {
        socket.emit('joinTemplate', { templateId: tplId, mode: isPreviewMode ? 'preview' : 'create' });
        socket.emit('joinTemplateRoom', {
          templateId: tplId,
          userId: user?.id,
          userEmail: (user as any)?.email,
          userName: (user as any)?.name || [ (user as any)?.firstName, (user as any)?.lastName ].filter(Boolean).join(' ') || 'Anonymous',
          role: userRole || (user && (user as any).role)
        });
      }
    };
    joinRooms();
    socket.on('connect', joinRooms);

    // Local keystrokes newer than this count as "actively typing": incoming remote
    // updates are never applied via setContent() inside this window.
    const TYPING_PAUSE_MS = 2500;
    // A remote update is applied with the flag set so onUpdate skips re-emitting it.
    const applyRemoteHtmlNow = (html: string) => {
      if (!liveEditor || liveEditor.isDestroyed) return;
      if (html === liveEditor.getHTML()) {
        lastSentHtmlRef.current = html;
        return;
      }
      isRemoteUpdateRef.current = true;
      try {
        const { from, to } = liveEditor.state.selection;
        liveEditor.commands.setContent(html, { emitUpdate: false } as any);
        try {
          const maxPos = liveEditor.state.doc.content.size;
          const safeFrom = Math.min(Math.max(0, from), maxPos);
          const safeTo = Math.min(Math.max(0, to), maxPos);
          liveEditor.commands.setTextSelection({ from: safeFrom, to: safeTo });
        } catch (e) {
          // ignore selection errors if doc bounds changed significantly
        }
        lastSentHtmlRef.current = html;
      } finally {
        isRemoteUpdateRef.current = false;
      }
    };
    // Re-check after a pause: keep waiting while keystrokes are fresh, else apply the queued HTML.
    const flushPendingRemote = () => {
      remoteRetryTimerRef.current = null;
      const queued = pendingRemoteHtmlRef.current;
      pendingRemoteHtmlRef.current = null;
      if (!queued || !liveEditor || liveEditor.isDestroyed) return;
      if (Date.now() - lastLocalTypingRef.current < TYPING_PAUSE_MS) {
        pendingRemoteHtmlRef.current = queued;
        remoteRetryTimerRef.current = setTimeout(flushPendingRemote, TYPING_PAUSE_MS);
        return;
      }
      if (queued === lastSentHtmlRef.current) return;
      applyRemoteHtmlNow(queued);
    };
    // Never overwrite mid-word keystrokes: while the local user typed within the last
    // TYPING_PAUSE_MS, queue only the latest remote HTML and apply it once they pause.
    const applyRemoteHtml = (html: unknown) => {
      if (typeof html !== 'string' || !html) return;
      if (html === lastSentHtmlRef.current || recentSentHtmlRef.current.includes(html)) return;
      if (!liveEditor || liveEditor.isDestroyed) return;
      if (Date.now() - lastLocalTypingRef.current < TYPING_PAUSE_MS) {
        pendingRemoteHtmlRef.current = html;
        if (!remoteRetryTimerRef.current) {
          remoteRetryTimerRef.current = setTimeout(flushPendingRemote, TYPING_PAUSE_MS);
        }
        return;
      }
      applyRemoteHtmlNow(html);
    };

    const onUpdateDocument = (data: any) => {
      if (!docId || (data?.docId !== undefined && String(data.docId) !== String(docId))) return;
      if (data?.userId !== undefined && user?.id !== undefined && data.userId === user.id) return;
      applyRemoteHtml(data?.content ?? data?.html);
    };
    const onTemplateUpdate = (data: any) => {
      if (!tplId || (data?.templateId !== undefined && String(data.templateId) !== String(tplId))) return;
      if (data?.userId !== undefined && user?.id !== undefined && data.userId === user.id) return;
      applyRemoteHtml(data?.content);
    };

    socket.on('updateDocument', onUpdateDocument);
    socket.on('templateContentUpdated', onTemplateUpdate);
    socket.on('templateContentUpdate', onTemplateUpdate);

    return () => {
      if (remoteRetryTimerRef.current) {
        clearTimeout(remoteRetryTimerRef.current);
        remoteRetryTimerRef.current = null;
      }
      pendingRemoteHtmlRef.current = null;
      socket.off('connect', joinRooms);
      socket.off('updateDocument', onUpdateDocument);
      socket.off('templateContentUpdated', onTemplateUpdate);
      socket.off('templateContentUpdate', onTemplateUpdate);
      if (tplId) {
        socket.emit('leaveTemplate', { templateId: tplId });
        socket.emit('leaveTemplateRoom', { templateId: tplId });
      }
    };
  }, [liveEditor, documentId, documentIdAlt, templateId, isPreviewMode, user, userRole]);

  useEffect(() => {
    // emitUpdate=false: toggling editable must not look like a content change to the parent
    if (liveEditor && liveEditor.isEditable !== !contentReadOnly) liveEditor.setEditable(!contentReadOnly, false);
  }, [liveEditor, contentReadOnly]);

  // Page menu -> page layout: size and margins follow orientation / margin.
  const pageW = layout.orientation === 'landscape' ? 1123 : 794;
  const pageH = layout.orientation === 'landscape' ? 794 : 1123;
  useEffect(() => {
    if (!liveEditor) return;
    liveEditor
      .chain()
      .updatePageWidth(pageW)
      .updatePageHeight(pageH)
      .updateMargins({ top: HEADER_TOP_MARGIN, bottom: FOOTER_BOTTOM_MARGIN, left: layout.margin, right: layout.margin })
      .run();
    refreshPagination(liveEditor);
  }, [liveEditor, pageW, pageH, layout.margin]);

  // The editor can be mounted while its tab is hidden (display: none), where every measurement is 0 and
  // the pages come out collapsed. Refresh once it becomes visible.
  useEffect(() => {
    const shell = shellRef.current;
    if (!liveEditor || !shell || typeof ResizeObserver === 'undefined') return undefined;
    let visible = shell.offsetWidth > 0;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      const nowVisible = shell.offsetWidth > 0;
      if (nowVisible && !visible) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => refreshPagination(liveEditor));
      }
      visible = nowVisible;
    });
    ro.observe(shell);
    raf = requestAnimationFrame(() => refreshPagination(liveEditor));
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [liveEditor]);

  // Page count = sheets of the page layout.
  useEffect(() => {
    if (!liveEditor) return undefined;
    const dom = liveEditor.view.dom;
    const update = () => setPages(dom.querySelectorAll(':scope > .tt-page-sheet').length || 1);
    update();
    const mo = new MutationObserver(update);
    mo.observe(dom, { childList: true });
    return () => mo.disconnect();
  }, [liveEditor]);

  // "Page X of Y" chip: the page under the middle of the screen.
  useEffect(() => {
    if (!liveEditor) return undefined;
    const update = () => {
      const mid = window.innerHeight / 2;
      // the page whose sheet reaches the middle of the screen
      const sheets = Array.from(liveEditor.view.dom.querySelectorAll(':scope > .tt-page-sheet')).filter((el) => el.getBoundingClientRect().height > 0);
      setCurrentPage(Math.max(1, sheets.filter((el) => el.getBoundingClientRect().top < mid).length));
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [liveEditor, pages]);

  // The host page may have its own sticky header (e.g. antd tabs nav); keep our toolbar below it.
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const nav = shell.closest('.ant-tabs') && shell.closest('.ant-tabs')!.querySelector(':scope > .ant-tabs-nav');
    // Only leave room when that header really stays on screen while scrolling (sticky / fixed). If it scrolls
    // away with the page, an offset would leave a gap above the toolbar.
    const navPosition = nav ? window.getComputedStyle(nav as HTMLElement).position : '';
    const navStaysVisible = navPosition === 'sticky' || navPosition === 'fixed';
    shell.style.setProperty('--tt-sticky-top', `${nav && navStaysVisible ? (nav as HTMLElement).offsetHeight : 0}px`);
    const bar = shell.querySelector('.tt-bar');
    shell.style.setProperty('--tt-bar-h', `${bar ? (bar as HTMLElement).offsetHeight : 40}px`);
  }, [liveEditor, isFullscreen, readOnly, isPreviewMode]);

  useEffect(() => {
    if (!isFullscreen) return undefined;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  const approversList = useMemo(
    () => resolveApprovers({ workflowApprovers, approvers, templateApprovers, template_approvers: templateApproversAlt, document: documentRecord, template: templateRecord }, initialContent || {}),
    [workflowApprovers, approvers, templateApprovers, templateApproversAlt, documentRecord, templateRecord, initialContent]
  );

  // Audit Trail: opening, copying from and printing a document are reported to the server (documents only, not templates).
  const auditDocumentId = documentId || documentIdAlt || null;
  useEffect(() => {
    if (!auditDocumentId) return undefined;
    reportAuditEvent('ACCESS', auditDocumentId);
    const onCopy = () => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && canvasRef.current?.contains(selection.anchorNode)) {
        reportAuditEvent('COPY', auditDocumentId);
      }
    };
    const onPrint = () => reportAuditEvent('PRINTED', auditDocumentId);
    document.addEventListener('copy', onCopy);
    window.addEventListener('beforeprint', onPrint);
    return () => {
      document.removeEventListener('copy', onCopy);
      window.removeEventListener('beforeprint', onPrint);
    };
  }, [auditDocumentId]);

  const handleExportPdf = async ({ includeApprovers = false } = {}) => {
    const canvasEl = canvasRef.current;
    const pageEl = canvasEl && canvasEl.querySelector('.tiptap-page');
    if (!pageEl) return;
    setExportingPdf(true);
    const canvasStyle = canvasEl.style as CSSStyleDeclaration & { zoom: string };
    const prevZoom = canvasStyle.zoom;
    canvasStyle.zoom = '1'; // html2canvas mis-measures CSS zoom
    try {
      const safeName = String(documentTitle || (templateRecord && templateRecord.name) || 'document').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document';
      await exportPageToPdf(pageEl as HTMLElement, {
        orientation: layout.orientation,
        filename: `${safeName}.pdf`,
        includeApprovers,
        approvers: approversList,
        documentTitle
      });
      reportAuditEvent('DOWNLOADED_PDF', auditDocumentId);
    } catch (err) {
      console.error('PDF export failed', err);
    } finally {
      canvasStyle.zoom = prevZoom;
      setExportingPdf(false);
    }
  };

  if (!editor) return null;

  return (
    <div ref={shellRef} className={`tiptap-shell${isFullscreen ? ' is-fullscreen' : ''}`}>
      {/* Sticky header wrapper: toolbar + disconnect banner (pinned outside scrollable canvas) */}
      <div className="tt-header-wrapper">
        {(!readOnly || isPreviewMode) && <TipTapToolbar
            approversContent={approversContent}
            // Always the complete toolbar (client request). While the content is locked (approval stage, published, reference
            // view) its editing buttons are switched off; full screen and PDF still work.
            locked={contentReadOnly}
            editor={editor}
            layout={layout}
            onLayoutChange={setLayout}
            currentPage={currentPage}
            onRequestOrientation={setOrientationRequest}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => setIsFullscreen((v) => !v)}
            onExportPdf={handleExportPdf}
            exportingPdf={exportingPdf}
            approversList={approversList}
          />}
        {!isSocketConnected && (
          <div className="tt-disconnect-banner" role="alert" aria-live="polite">
            Disconnected from server. Changes may not be saved.
          </div>
        )}
      </div>
      <VersionNotices isDocument={isDocument} documentId={documentId || documentIdAlt} templateId={templateId} />
      <div className="tt-body">
        {/* Client (videos of 2026-11-18 and 2026-11-24): "the index is gone, it used to be here". The index strip is
            always shown; with no headings it is simply empty. */}
        <TipTapToc editor={editor} />
      <div className="tt-comment-host" ref={hostRef} style={{ '--tt-rail-w': `${commentSystem.railMetrics.width}px` } as React.CSSProperties}>
        <div className="tiptap-canvas" ref={canvasRef} style={{ zoom: zoom / 100 }}>
          <EditorContent editor={editor} className="tiptap-page" />
        </div>
        <TipTapCommentPill system={commentSystem} />
        <ReferencePreviewComponent
          preview={referencePreview}
          onMouseEnter={() => {
            if (previewHideTimerRef.current) clearTimeout(previewHideTimerRef.current);
          }}
          onMouseLeave={() => setReferencePreview((p) => ({ ...p, show: false }))}
        />
        {!hideCommentRail && <RightRailComponent system={commentSystem} />}
      </div>
      </div>
      {headerFooter.overlay}
      {tableTools}
      {trackedPopup}
      {mentionMenu}
      {pasteMenu}
      <OrientationModal
        show={Boolean(orientationRequest)}
        onHide={() => setOrientationRequest(null)}
        targetOrientation={orientationRequest!}
        currentPage={Math.min(currentPage, pages)}
        onConfirmThisPage={() => applyOrientation(orientationRequest!, false)}
        onConfirmWholeDocument={() => applyOrientation(orientationRequest!, true)}
      />
      <TipTapFooter zoom={zoom} onZoomChange={setZoom} />
    </div>
  );
};

export default TipTapEditor;
