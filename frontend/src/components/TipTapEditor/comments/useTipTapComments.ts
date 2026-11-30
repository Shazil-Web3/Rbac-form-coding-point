import { getPageRanges } from '../pageRanges';
import { useState, useRef, useCallback, useEffect } from 'react';
import { socket } from '../../../utils/SocketProvider';
import { collectCommentIds } from '../CommentThread';
import { collectSuggestionIds } from '../SuggestedEdit';
import { useCommentPermissions } from './useCommentPermissions';
import { useReplyActions } from './useReplyActions';
import { useRailLayout } from './useRailLayout';
import { useTipTapCommentSocket, findCommentRange } from './useTipTapCommentSocket';
import type { Editor } from '@tiptap/core';
import type { EditorUser } from '../editorTypes';
import type { FloatingElement, RailPage } from '../editorTypes';

const getUserDisplayName = (userData: EditorUser | null | undefined) => {
  if (!userData) return 'Anonymous';
  if (userData.firstName && userData.lastName) return `${userData.firstName} ${userData.lastName}`;
  if (userData.firstName) return userData.firstName;
  if (userData.lastName) return userData.lastName;
  if (userData.email) return userData.email;
  return 'Anonymous';
};

// Restored payloads may use `_id` / `commentId` instead of `id`.
const normalizeComment = (raw: Record<string, any> | null | undefined) => {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.id ?? raw.elementId ?? raw.commentId ?? raw._id ?? null;
  if (id == null) return null;
  const selectedText = raw.selectedText ?? raw.highlightedText ?? raw.selectionText ?? raw.anchorText ?? '';
  return { ...raw, id: String(id), type: 'comment', elementType: 'comment', selectedText, highlightedText: raw.highlightedText ?? selectedText, replies: raw.replies || [] };
};

const normalizeSuggestion = (raw: Record<string, any> | null | undefined) => {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.id ?? raw.elementId ?? raw.suggestionId ?? raw._id ?? null;
  if (id == null) return null;
  const selectedText = raw.selectedText ?? raw.highlightedText ?? raw.selectionText ?? raw.anchorText ?? '';
  return { ...raw, id: String(id), type: 'suggestededit', elementType: 'suggestededit', selectedText, highlightedText: raw.highlightedText ?? selectedText, replies: raw.replies || [], status: raw.status || 'pending' };
};

const summarize = (list: FloatingElement[]) =>
  JSON.stringify(list.map((el: FloatingElement) => ({ id: el.id, type: el.type, status: el.status, replies: el.replies?.length, text: el.text })));

/**
 * Comment system for the TipTap editor. The cards, replies, resolve and permission rules are the old
 * system's (copied into this folder); this hook only replaces the part that attached comments to the
 * old contentEditable DOM: the highlight is a TipTap mark and positions come from the editor view.
 */
/** What the page gives the comment system (rail, pill, socket) of one editor. */
interface UseTipTapCommentsOptions {
  editor: Editor | null;
  hostRef: React.RefObject<HTMLElement | null>;
  user?: EditorUser | null;
  userRole?: string;
  docId?: string | number | null;
  comments?: any[];
  onCommentsChange?: (comments: any[]) => void;
  suggestions?: any[];
  onSuggestionsChange?: (suggestions: any[]) => void;
  isDraft?: boolean;
  enableReplies?: boolean;
  disableAcceptReject?: boolean;
  socketEnabled?: boolean;
  pillEnabled?: boolean;
  canComment?: boolean;
  canEditContent?: boolean;
  [otherOption: string]: unknown;
}

export const useTipTapComments = ({
  editor,
  hostRef,
  user,
  userRole,
  docId,
  comments = [],
  onCommentsChange,
  suggestions = [],
  onSuggestionsChange,
  isDraft = true,
  enableReplies = false,
  disableAcceptReject = false,
  socketEnabled = true,
  pillEnabled = true,
  canComment = true,
  canEditContent = true
}: UseTipTapCommentsOptions) => {
  const [floatingElements, setFloatingElements] = useState<FloatingElement[]>([]);
  const [isCommenting, setIsCommenting] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentPosition, setCommentPosition] = useState<FloatingElement['position'] | null>(null);
  const [isSuggestingEdit, setIsSuggestingEdit] = useState(false);
  const [suggestEditText, setSuggestEditText] = useState('');
  const [suggestEditPosition, setSuggestEditPosition] = useState<FloatingElement['position'] | null>(null);
  const [flashingTab, setFlashingTab] = useState<string | null>(null);
  const [manualSwitchTab, setManualSwitchTab] = useState<string | null>(null);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [activeReplyId, setActiveReplyId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [activeRailTab, setActiveRailTab] = useState('comments');
  const [pillPos, setPillPos] = useState({ top: 0, left: 0, show: false });
  const [railUpdateKey, setRailUpdateKey] = useState(0);
  const [railWidth, setRailWidth] = useState(() => {
    try {
      const saved = localStorage.getItem(`rail-width-${docId}`);
      return saved ? parseInt(saved, 10) : 330;
    } catch (e) {
      return 330;
    }
  });
  const [isRailResizing, setIsRailResizing] = useState(false);
  const [railMetrics, setRailMetrics] = useState({ right: 0, width: railWidth, top: 0 });

  const floatingElementsRef = useRef(floatingElements);
  const railRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLElement | null>());
  const composerTextareaRef = useRef<HTMLTextAreaElement>(null);
  const anchorPositionCacheRef = useRef(new Map<string, number>());
  const pageMetricsCacheRef = useRef<RailPage[]>([]);
  const sessionCreatedIds = useRef(new Set<string>());
  const freshlyResolvedIdsRef = useRef(new Set());
  const seenInDocRef = useRef(new Set()); // comments whose highlight was seen in the document
  const railWidthRef = useRef(railWidth);
  const resizeStateRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const recomputeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommentsChangeRef = useRef(onCommentsChange);
  const onSuggestionsChangeRef = useRef(onSuggestionsChange);
  const activeRailTabRef = useRef('comments');
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const manualTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { floatingElementsRef.current = floatingElements; }, [floatingElements]);
  useEffect(() => { railWidthRef.current = railWidth; }, [railWidth]);
  useEffect(() => { onCommentsChangeRef.current = onCommentsChange; }, [onCommentsChange]);
  useEffect(() => { onSuggestionsChangeRef.current = onSuggestionsChange; }, [onSuggestionsChange]);
  useEffect(() => { activeRailTabRef.current = activeRailTab; }, [activeRailTab]);

  const currentUserId = user?.id != null ? String(user.id) : null;
  const currentUserEmail = (user?.email || '').toLowerCase();

  const { canApproveOrRejectItem } = useCommentPermissions({
    user, userRole, disableAcceptReject, currentUserId, currentUserEmail, sessionCreatedIds
  });

  const notifyParent = useCallback((list: FloatingElement[]) => {
    if (onCommentsChangeRef.current) onCommentsChangeRef.current(list.filter((el: FloatingElement) => el.type === 'comment'));
  }, []);
  const notifySuggestions = useCallback((list: FloatingElement[]) => {
    if (onSuggestionsChangeRef.current) onSuggestionsChangeRef.current(list.filter((el: FloatingElement) => el.type === 'suggestededit'));
  }, []);

  // ----- comments and suggestions from the parent (saved document) -----
  useEffect(() => {
    const incoming = [
      ...(comments || []).map(normalizeComment).filter(Boolean),
      ...(suggestions || []).map(normalizeSuggestion).filter(Boolean)
    ];
    if (summarize(incoming as FloatingElement[]) !== summarize(floatingElementsRef.current)) setFloatingElements(incoming as FloatingElement[]);
  }, [comments, suggestions]);

  // ----- layout: where each comment's text is, where the pages are -----
  const recomputeRail = useCallback((immediate = false) => {
    if (recomputeTimerRef.current) clearTimeout(recomputeTimerRef.current);
    const run = () => {
      const host = hostRef.current;
      if (!host || !editor || editor.isDestroyed) return;
      const ae = document.activeElement;
      if (ae && ae.closest && ae.closest('.doc-rail')) return; // typing in a card: leave the layout alone
      const pm = editor.view.dom;
      const hostRect = host.getBoundingClientRect();
      const pmRect = pm.getBoundingClientRect();
      if (pmRect.width === 0) return;

      const anchors = new Map(anchorPositionCacheRef.current);
      // querySelectorAll walks the text in reading order. The cards are sorted by these tops, so two comments on the
      // same line must still follow the text (left before right), not the order in which they were written.
      const textOrder: string[] = [];
      const measured = new Map<string, number>();
      pm.querySelectorAll('[data-comment-id], [data-suggestededit-id]').forEach((el) => {
        const id = el.getAttribute('data-comment-id') || el.getAttribute('data-suggestededit-id');
        if (!id) return;
        const top = el.getBoundingClientRect().top - hostRect.top;
        if (!measured.has(id)) textOrder.push(id);
        if (!measured.has(id) || top < measured.get(id)!) measured.set(id, top);
      });
      let previousTop = -Infinity;
      textOrder.forEach((id) => {
        previousTop = Math.max(measured.get(id)!, previousTop + 0.01);
        anchors.set(id, previousTop);
      });
      anchorPositionCacheRef.current = anchors;

      // Pages as the layout draws them (the sheets of the page layout).
      const pmTop = pmRect.top - hostRect.top;
      const pages = getPageRanges(pm).map(([from, to]) => ({ top: pmTop + from, height: to - from }));
      pageMetricsCacheRef.current = pages.map((p, index) => ({ index, ...p }));

      const maxAllowed = Math.max(330, Math.min(600, Math.floor(hostRect.width * 0.5)));
      const width = Math.min(maxAllowed, Math.max(150, railWidthRef.current || 330));
      setRailMetrics((prev) => (prev.width === width && prev.top === 0 ? prev : { right: 0, width, top: 0 }));
      setRailUpdateKey((k) => k + 1);

      // Floating pill next to the selection
      const { from, to, empty } = editor.state.selection;
      if (empty || !editor.isFocused || !pillEnabled) {
        setPillPos((p) => (p.show ? { ...p, show: false } : p));
      } else {
        const a = editor.view.coordsAtPos(from);
        const b = editor.view.coordsAtPos(to);
        const mid = (Math.min(a.top, b.top) + Math.max(a.bottom, b.bottom)) / 2;
        setPillPos({ top: mid - hostRect.top - 20, left: pmRect.right - hostRect.left - 20, show: true });
      }
    };
    if (immediate) run();
    else recomputeTimerRef.current = setTimeout(run, 16);
  }, [editor, hostRef, pillEnabled]);

  useEffect(() => {
    if (!editor) return undefined;
    const onChange = () => recomputeRail();
    editor.on('update', onChange);
    editor.on('selectionUpdate', onChange);
    editor.on('focus', onChange);
    editor.on('blur', onChange);
    window.addEventListener('resize', onChange);
    let ro: ResizeObserver | null = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(() => window.requestAnimationFrame(() => recomputeRail(true)));
      if (hostRef.current) ro.observe(hostRef.current);
      ro.observe(editor.view.dom);
    }
    recomputeRail(true);
    const timers = [100, 400, 1200].map((ms) => setTimeout(() => recomputeRail(true), ms));
    return () => {
      editor.off('update', onChange);
      editor.off('selectionUpdate', onChange);
      editor.off('focus', onChange);
      editor.off('blur', onChange);
      window.removeEventListener('resize', onChange);
      if (ro) ro.disconnect();
      timers.forEach(clearTimeout);
      if (recomputeTimerRef.current) clearTimeout(recomputeTimerRef.current);
    };
  }, [editor, hostRef, recomputeRail]);

  // Cards that arrive after the first layout (loaded comments) need a fresh measurement.
  useEffect(() => { recomputeRail(); }, [floatingElements, isCommenting, recomputeRail]);

  // The page moves sideways when the rail is resized: the pill and the cards must follow it.
  useEffect(() => {
    const raf = requestAnimationFrame(() => recomputeRail(true));
    return () => cancelAnimationFrame(raf);
  }, [railMetrics.width, recomputeRail]);

  // ----- rail resize -----
  const handleRailResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    resizeStateRef.current = { startX: e.clientX, startWidth: railWidthRef.current };
    setIsRailResizing(true);
  }, []);

  useEffect(() => {
    if (!isRailResizing) return undefined;
    const onMove = (e: MouseEvent) => {
      const st = resizeStateRef.current;
      const host = hostRef.current;
      if (!st || !host) return;
      const max = Math.max(330, Math.min(600, Math.floor(host.getBoundingClientRect().width * 0.5)));
      const next = Math.max(150, Math.min(max, st.startWidth + (st.startX - e.clientX)));
      setRailWidth(next);
      setRailMetrics((prev) => ({ ...prev, width: next }));
      setRailUpdateKey((k) => k + 1);
    };
    const onUp = () => {
      setIsRailResizing(false);
      try { localStorage.setItem(`rail-width-${docId}`, String(railWidthRef.current)); } catch (e) { /* ignore */ }
      resizeStateRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isRailResizing, hostRef, docId]);

  // ----- tabs: Comments / Suggestions (review pages only, as in the old rail) -----
  const effectiveIsDraft = Boolean(isDraft);
  const effectiveIsDraftRef = useRef(effectiveIsDraft);
  effectiveIsDraftRef.current = effectiveIsDraft;
  useEffect(() => {
    if (effectiveIsDraft && activeRailTab !== 'comments') setActiveRailTab('comments');
  }, [effectiveIsDraft, activeRailTab]);

  const triggerTabFlash = useCallback((tabName: string) => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlashingTab(tabName);
    flashTimerRef.current = setTimeout(() => setFlashingTab(null), 1500);
  }, []);

  const handleManualTabSwitch = useCallback((tabName: string) => {
    if (effectiveIsDraft && tabName !== 'comments') return;
    setActiveRailTab(tabName);
    if (manualTimerRef.current) clearTimeout(manualTimerRef.current);
    setManualSwitchTab(tabName);
    manualTimerRef.current = setTimeout(() => setManualSwitchTab(null), 600);
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      setFlashingTab(null);
    }
  }, [effectiveIsDraft]);

  // ----- creating a comment -----
  const pageIndexAt = useCallback((top: number) => {
    const page = pageMetricsCacheRef.current.find((p) => top >= p.top && top < p.top + p.height);
    return page ? page.index : 0;
  }, []);

  const handleAddComment = useCallback(() => {
    if (!canComment || !editor || !hostRef.current) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
    if (!selectedText) return;
    const hostRect = hostRef.current.getBoundingClientRect();
    const coords = editor.view.coordsAtPos(from);
    const top = coords.top - hostRect.top;
    setCommentPosition({ selectedText, top, left: 0, pageIndex: pageIndexAt(top), from, to });
    setIsCommenting(true);
    setPillPos((p) => ({ ...p, show: false }));
    setActiveRailTab('comments');
    setCommentText('');
  }, [canComment, editor, hostRef, pageIndexAt]);

  const cancelFloatingElement = useCallback(() => {
    setIsCommenting(false);
    setCommentText('');
    setCommentPosition(null);
    setIsSuggestingEdit(false);
    setSuggestEditText('');
    setSuggestEditPosition(null);
  }, []);

  // ----- suggested edits (select text, "Suggest edit", type the replacement) -----
  const handleAddSuggestEdit = useCallback(() => {
    if (!canComment || !canEditContent || effectiveIsDraft || !editor || !hostRef.current) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
    if (!selectedText) return;
    const hostRect = hostRef.current.getBoundingClientRect();
    const coords = editor.view.coordsAtPos(from);
    const top = coords.top - hostRect.top;
    setSuggestEditPosition({ selectedText, top, left: 0, pageIndex: pageIndexAt(top), from, to });
    setIsSuggestingEdit(true);
    setIsCommenting(false);
    setPillPos((p) => ({ ...p, show: false }));
    setActiveRailTab('changes');
    setSuggestEditText('');
  }, [editor, hostRef, pageIndexAt, effectiveIsDraft]);

  const handleSubmitSuggestEdit = useCallback(() => {
    if (!editor || !suggestEditText.trim() || !suggestEditPosition) return;
    const id = `suggestededit-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    sessionCreatedIds.current.add(id);
    const name = getUserDisplayName(user);
    const { selectedText, top, pageIndex, from, to } = suggestEditPosition;
    const element = {
      id,
      user: name,
      author: name,
      email: user?.email ?? null,
      userId: user?.id ?? null,
      userEmail: user?.email ?? null,
      creatorRole: userRole || user?.role || '',
      text: suggestEditText,
      timestamp: new Date().toISOString(),
      highlightedText: selectedText,
      selectedText,
      avatar: user?.avatar ?? null,
      replies: [] as FloatingElement['replies'],
      type: 'suggestededit',
      position: { selectedText, top, pageIndex, offsets: null as unknown, from, to },
      status: 'pending',
      fragmentId: `fragment-${id}`
    };
    // the marks go in first so the document already shows the suggestion when the card appears
    editor.commands.addSuggestedEdit({ id, from: from!, to: to!, text: suggestEditText });
    const updated = [...floatingElementsRef.current, element];
    floatingElementsRef.current = updated;
    setFloatingElements(updated);
    socket.emit('addDocElements', { docId, suggestededit: element });
    notifySuggestions(updated);
    setSuggestEditPosition(null);
    setIsSuggestingEdit(false);
    setSuggestEditText('');
  }, [editor, suggestEditText, suggestEditPosition, user, userRole, docId, notifySuggestions]);

  // Accept keeps the suggested words, decline puts the original words back; the card turns into history.
  const settleSuggestedEdit = useCallback((id: string, status: string) => {
    freshlyResolvedIdsRef.current.add(id);
    // The status must be settled BEFORE the editor text changes: accepting / declining removes the suggestion's mark, and
    // the "a pending suggestion whose words are gone goes away" check (on every editor update) would otherwise still see
    // it as pending and delete the whole card (client, video of 2026-11-18: "it's gone, it should collapse").
    const updated = floatingElementsRef.current.map((el) => (el.id === id ? { ...el, status } : el));
    floatingElementsRef.current = updated;
    if (editor && !editor.isDestroyed) {
      if (status === 'approved') editor.commands.acceptSuggestedEdit(id);
      else editor.commands.declineSuggestedEdit(id);
    }
    socket.emit('updateSuggestedEditStatus', { docId, suggestededitId: id, status });
    setFloatingElements(updated);
    notifySuggestions(updated);
  }, [editor, docId, notifySuggestions]);

  const approveSuggestedEdit = useCallback((id: string) => settleSuggestedEdit(id, 'approved'), [settleSuggestedEdit]);
  const declineSuggestedEdit = useCallback((id: string) => settleSuggestedEdit(id, 'declined'), [settleSuggestedEdit]);

  const handleSubmitComment = useCallback(() => {
    if (!editor || !commentText.trim() || !commentPosition) return;
    const id = `comment-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    sessionCreatedIds.current.add(id);
    const name = getUserDisplayName(user);
    const { selectedText, top, pageIndex, from, to } = commentPosition;
    const element = {
      id,
      user: name,
      author: name,
      email: user?.email ?? null,
      userId: user?.id ?? null,
      userEmail: user?.email ?? null,
      creatorRole: userRole || user?.role || '',
      text: commentText,
      timestamp: new Date().toISOString(),
      highlightedText: selectedText,
      selectedText,
      avatar: user?.avatar ?? null,
      replies: [] as FloatingElement['replies'],
      type: 'comment',
      position: { selectedText, top, pageIndex, offsets: null as unknown, from, to },
      status: 'open',
      fragmentId: `fragment-${id}`,
      // Where the comment was written: draft comments are the author's own notes and never block approval.
      createdInDraft: effectiveIsDraftRef.current,
      origin: effectiveIsDraftRef.current ? 'draft' : 'review',
      stage: effectiveIsDraftRef.current ? 'draft' : 'review'
    };
    // The highlight goes in first so it exists in the document before anything reads the comment.
    editor.commands.addCommentThread({ id, from: from!, to: to! });
    const updated = [...floatingElementsRef.current, element];
    floatingElementsRef.current = updated;
    setFloatingElements(updated);
    socket.emit('addDocElements', { docId, comment: element });
    notifyParent(updated);
    setCommentPosition(null);
    setIsCommenting(false);
    setCommentText('');
  }, [editor, commentText, commentPosition, user, userRole, docId, notifyParent]);

  // ----- resolve / delete -----
  const resolveComment = useCallback((elementId: string) => {
    freshlyResolvedIdsRef.current.add(elementId);
    const updated = floatingElementsRef.current.map((el) => (el.id === elementId ? { ...el, status: 'resolved' } : el));
    floatingElementsRef.current = updated;
    setFloatingElements(updated);
    if (editor) editor.commands.setCommentThreadStatus({ id: elementId, status: 'resolved' });
    socket.emit('updateCommentStatus', { templateId: docId, commentId: elementId, status: 'resolved' });
    notifyParent(updated);
  }, [editor, docId, notifyParent]);

  const removeCommentRecord = useCallback((elementId: string, { removeHighlight }: { removeHighlight?: boolean }) => {
    const updated = floatingElementsRef.current.filter((el) => el.id !== elementId);
    floatingElementsRef.current = updated;
    setFloatingElements(updated);
    seenInDocRef.current.delete(elementId);
    if (removeHighlight && editor) editor.commands.removeCommentThread(elementId);
    socket.emit('removeTemplateComment', { templateId: docId, commentId: elementId });
    notifyParent(updated);
  }, [editor, docId, notifyParent]);

  // Deleting a pending suggestion puts the original words back (old editor); a settled one just loses its card.
  const removeSuggestionRecord = useCallback((elementId: string, { restore }: { restore?: boolean }) => {
    const target = floatingElementsRef.current.find((el) => el.id === elementId);
    if (restore && editor && !editor.isDestroyed) {
      if (target && target.status === 'pending') editor.commands.declineSuggestedEdit(elementId);
      else editor.commands.acceptSuggestedEdit(elementId);
    }
    const updated = floatingElementsRef.current.filter((el) => el.id !== elementId);
    floatingElementsRef.current = updated;
    setFloatingElements(updated);
    seenInDocRef.current.delete(elementId);
    socket.emit('removeTemplateSuggestion', { templateId: docId, suggestionId: elementId });
    notifySuggestions(updated);
  }, [editor, docId, notifySuggestions]);

  const deleteFloatingElement = useCallback((elementId: string, elementType: string) => {
    if (elementType === 'suggestededit') removeSuggestionRecord(elementId, { restore: true });
    else removeCommentRecord(elementId, { removeHighlight: true });
  }, [removeCommentRecord, removeSuggestionRecord]);

  // A comment whose highlighted text was deleted from the document goes away with it (as in the old editor).
  useEffect(() => {
    if (!editor) return undefined;
    const check = () => {
      const present = collectCommentIds(editor.state.doc);
      present.forEach((id) => seenInDocRef.current.add(id));
      const orphans = floatingElementsRef.current.filter(
        (el) => el.type === 'comment' && seenInDocRef.current.has(el.id) && !present.has(el.id)
      );
      orphans.forEach((el) => removeCommentRecord(el.id, { removeHighlight: false }));
      // a pending suggestion whose words were deleted from the document goes away with them
      const suggestionsPresent = collectSuggestionIds(editor.state.doc);
      suggestionsPresent.forEach((id) => seenInDocRef.current.add(id));
      floatingElementsRef.current
        .filter((el) => el.type === 'suggestededit' && el.status === 'pending' && seenInDocRef.current.has(el.id) && !suggestionsPresent.has(el.id))
        .forEach((el) => removeSuggestionRecord(el.id, { restore: false }));
    };
    editor.on('update', check);
    return () => { editor.off('update', check); };
  }, [editor, removeCommentRecord, removeSuggestionRecord]);

  // A comment that arrives (from the parent page) without its highlight in the document gets one, by position
  // or by finding its text, as the old comment system did. Done once per comment.
  const reconstructedRef = useRef(new Set());
  useEffect(() => {
    if (!editor) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (editor.isDestroyed || editor.state.doc.textContent.length === 0) return;
      // suggestions that arrive from the parent: settled ones are applied to the text, pending ones get their marks
      const markedSuggestions = collectSuggestionIds(editor.state.doc);
      floatingElementsRef.current.forEach((el) => {
        if (el.type !== 'suggestededit') return;
        if (el.status === 'approved' && markedSuggestions.has(el.id)) {
          editor.commands.acceptSuggestedEdit(el.id);
        } else if ((el.status === 'declined' || el.status === 'resolved') && markedSuggestions.has(el.id)) {
          editor.commands.declineSuggestedEdit(el.id);
        } else if (el.status === 'pending' && !markedSuggestions.has(el.id) && !reconstructedRef.current.has(el.id) && !seenInDocRef.current.has(el.id)) {
          reconstructedRef.current.add(el.id);
          const range = findCommentRange(editor.state.doc, el);
          if (range && el.text) editor.commands.addSuggestedEdit({ id: el.id, ...range, text: el.text });
        }
      });
      const present = collectCommentIds(editor.state.doc);
      floatingElementsRef.current.forEach((el) => {
        if (el.type !== 'comment' || present.has(el.id) || reconstructedRef.current.has(el.id) || seenInDocRef.current.has(el.id)) return;
        reconstructedRef.current.add(el.id);
        const range = findCommentRange(editor.state.doc, el);
        if (!range) return;
        editor.commands.addCommentThread({ id: el.id, ...range });
        if (el.status === 'resolved' || el.status === 'done') editor.commands.setCommentThreadStatus({ id: el.id, status: 'resolved' });
      });
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 500);
    };
    schedule();
    editor.on('update', schedule);
    return () => {
      if (timer) clearTimeout(timer);
      editor.off('update', schedule);
    };
  }, [editor, floatingElements]);

  // Highlights that already exist in the loaded document count as seen.
  useEffect(() => {
    if (!editor) return;
    collectCommentIds(editor.state.doc).forEach((id) => seenInDocRef.current.add(id));
    collectSuggestionIds(editor.state.doc).forEach((id) => seenInDocRef.current.add(id));
  }, [editor, floatingElements]);

  // ----- replies (old hook) -----
  const triggerBeforeAction = useCallback(() => {}, []);
  const { replyComment, replySuggestedEdit, deleteReply } = useReplyActions({
    triggerBeforeAction,
    replyText,
    setReplyText,
    setActiveReplyId,
    getUserDisplayName,
    docId,
    setFloatingElements,
    floatingElementsRef,
    onCommentsChange: notifyParent,
    onSuggestionsChange: notifySuggestions
  });

  // ----- live updates from other users -----
  useTipTapCommentSocket({ editor: socketEnabled ? editor : null, user, getUserDisplayName, setFloatingElements, floatingElementsRef });

  // ----- the text: hover, click, double-click (same behaviour as the old highlight interactions) -----
  useEffect(() => {
    if (!editor) return undefined;
    const dom = editor.view.dom;
    const cardFor = (id: string) => document.querySelector(`.doc-rail__card[data-element-id="${id}"]`);

    const onOver = (e: MouseEvent) => {
      const hl = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('[data-comment-id], [data-suggestededit-id]');
      if (!hl) return;
      // The text itself is highlighted by CSS :hover (no document change, so nothing is redrawn under the mouse).
      const card = cardFor((hl.getAttribute('data-comment-id') || hl.getAttribute('data-suggestededit-id')) as string);
      if (card) card.classList.add('hovered');
    };
    const onOut = (e: MouseEvent) => {
      const hl = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('[data-comment-id], [data-suggestededit-id]');
      if (!hl) return;
      const card = cardFor((hl.getAttribute('data-comment-id') || hl.getAttribute('data-suggestededit-id')) as string);
      if (card) card.classList.remove('hovered');
    };
    // Clicking highlighted text selects its card (a resolved card opens); clicking elsewhere clears it.
    const onClick = (e: MouseEvent) => {
      const hl = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('[data-comment-id], [data-suggestededit-id]');
      if (!hl) {
        setActiveItemId(null);
        return;
      }
      const isSuggestion = hl.hasAttribute('data-suggestededit-id');
      const id = isSuggestion ? hl.getAttribute('data-suggestededit-id') : hl.getAttribute('data-comment-id');
      setActiveItemId(id);
      // clicking text of the other kind flashes that tab (old rail), it does not switch by itself
      if (isSuggestion && activeRailTabRef.current === 'comments' && !effectiveIsDraftRef.current) triggerTabFlash('changes');
      else if (!isSuggestion && activeRailTabRef.current === 'changes') triggerTabFlash('comments');
      setTimeout(() => {
        const card = cardFor(id!);
        if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 0);
    };
    // Double-clicking a reference opens the References tab on its entry.
    const onDouble = (e: MouseEvent) => {
      const wrap = (e.target as HTMLElement).closest && (e.target as HTMLElement).closest('.reference-citation-wrapper');
      const refId = wrap && wrap.getAttribute('data-reference-id');
      if (!refId) return;
      const tab = document.querySelector('.ant-tabs-tab-btn[id*="-tab-references"]')
        || Array.from(document.querySelectorAll('.ant-tabs-tab-btn')).find((t) => t.textContent!.includes('Reference'));
      if (!tab) return;
      (tab as HTMLElement).click();
      setTimeout(() => {
        const entry = document.getElementById(`ref-entry-${refId}`);
        if (!entry) return;
        entry.scrollIntoView({ behavior: 'smooth', block: 'center' });
        entry.classList.add('highlight-glow');
        setTimeout(() => entry.classList.remove('highlight-glow'), 2000);
      }, 150);
    };

    dom.addEventListener('mouseover', onOver);
    dom.addEventListener('mouseout', onOut);
    dom.addEventListener('click', onClick);
    dom.addEventListener('dblclick', onDouble);
    return () => {
      dom.removeEventListener('mouseover', onOver);
      dom.removeEventListener('mouseout', onOut);
      dom.removeEventListener('click', onClick);
      dom.removeEventListener('dblclick', onDouble);
    };
  }, [editor, triggerTabFlash]);

  // ----- hover: card <-> text -----
  /** Scrolls the document text of a comment / suggestion into view and flashes it, so it is easy to find. */
  const flashAnchoredText = useCallback((id: string, elementType?: string) => {
    const host = hostRef.current;
    if (!host || !id) return;
    const safeId = String(id).replace(/"/g, '');
    const selector = elementType === 'suggestededit' ? `[data-suggestededit-id="${safeId}"]` : `[data-comment-id="${safeId}"]`;
    const targets = Array.from(host.querySelectorAll<HTMLElement>(selector));
    if (targets.length === 0) return;
    targets[0].scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    targets.forEach((target) => {
      target.classList.remove('comment-text-flash');
      void target.offsetWidth; // restart the animation when the same card is clicked twice
      target.classList.add('comment-text-flash');
      setTimeout(() => target.classList.remove('comment-text-flash'), 1700);
    });
  }, [hostRef]);

  const handleFloatingElementEnter = useCallback((elementId: string, elementType?: string, ..._ignored: unknown[]) => {
    if (!editor || editor.isDestroyed) return;
    if (elementType === 'suggestededit') editor.commands.hoverSuggestedEdit(elementId);
    else editor.commands.hoverCommentThread(elementId);
  }, [editor]);
  // The chosen card (clicked, or its text clicked) keeps its text clearly highlighted in the document until another one is
  // chosen (client, video of 2026-11-18: "I don't know which one it is ... make sure it is clearly highlighted").
  const activeItemIdRef = useRef<string | null>(null);
  useEffect(() => { activeItemIdRef.current = activeItemId; }, [activeItemId]);
  const showHighlightFor = useCallback((id: string | null) => {
    if (!editor || editor.isDestroyed) return;
    const el = id ? floatingElementsRef.current.find((e: FloatingElement) => e.id === id) : null;
    if (el && el.type === 'suggestededit') {
      editor.commands.hoverCommentThread(null);
      editor.commands.hoverSuggestedEdit(id);
    } else if (el) {
      editor.commands.hoverSuggestedEdit(null);
      editor.commands.hoverCommentThread(id);
    } else {
      editor.commands.hoverCommentThread(null);
      editor.commands.hoverSuggestedEdit(null);
    }
  }, [editor]);
  useEffect(() => { showHighlightFor(activeItemId); }, [activeItemId, showHighlightFor]);
  const handleFloatingElementLeave = useCallback((..._ignored: unknown[]) => {
    // back to the chosen card's text (or nothing highlighted when no card is chosen)
    showHighlightFor(activeItemIdRef.current);
  }, [showHighlightFor]);

  const { items, pageGroups } = useRailLayout({
    pagesContainerRef: hostRef,
    railRef,
    effectiveIsDraft: isDraft,
    activeRailTab,
    floatingElements,
    isCommenting,
    isSuggestingEdit,
    commentPosition,
    suggestEditPosition,
    commentText,
    suggestEditText,
    pageMetricsCacheRef,
    anchorPositionCacheRef,
    railUpdateKey,
    railMetrics,
    itemRefs,
    composerTextareaRef
  });

  return {
    editor,
    // state
    isDraft,
    isRevise: false,
    floatingElements,
    isCommenting,
    isSuggestingEdit,
    commentText,
    suggestEditText,
    commentPosition,
    suggestEditPosition,
    activeItemId,
    activeReplyId,
    replyText,
    pillPos,
    railMetrics,
    railUpdateKey,
    isRailResizing,
    activeRailTab,
    flashingTab,
    manualSwitchTab,
    // setters / handlers used by the copied cards
    setCommentText,
    setSuggestEditText,
    setActiveReplyId,
    setReplyText,
    setActiveItemId,
    handleManualTabSwitch,
    toggleReply: (id: string) => setActiveReplyId((prev: string | null) => (prev === id ? null : id)),
    handleAddComment,
    handleSubmitComment,
    handleAddSuggestEdit,
    handleSubmitSuggestEdit,
    approveSuggestedEdit,
    declineSuggestedEdit,
    cancelFloatingElement,
    replyComment,
    replySuggestedEdit,
    deleteReply,
    deleteFloatingElement,
    resolveComment,
    freshlyResolvedIdsRef,
    canApproveOrRejectItem: (item: any) => {
      if (!canComment) return false;
      const isCommentEl = !item || String(item.type || item.elementType || 'comment').trim().toLowerCase() === 'comment';
      if (!isCommentEl && !canEditContent) return false;
      return canApproveOrRejectItem(item);
    },
    canComment,
    canEditContent,
    // the card also passes the item type; it is not needed here
    // Clicking a card selects it AND flashes its text in the document (the text click already selects the card).
    handleFloatingElementClick: (id: string, elementType?: unknown) => {
      setActiveItemId(id);
      flashAnchoredText(id, typeof elementType === 'string' ? elementType : undefined);
    },
    setActiveRailTab,
    handleFloatingElementEnter,
    handleFloatingElementLeave,
    handleRailResizeStart,
    recomputeRail,
    // refs / props
    pagesContainerRef: hostRef,
    user,
    userRole,
    enableReplies,
    // rail layout
    railRef,
    itemRefs,
    items,
    pageGroups,
    composerTextareaRef
  };
};

/** Everything useTipTapComments returns (the rail, pill and cards read from it as `system`). */
export type TipTapCommentSystem = ReturnType<typeof useTipTapComments>;

export default useTipTapComments;
