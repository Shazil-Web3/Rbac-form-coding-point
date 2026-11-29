import { useEffect, useRef } from 'react';
import { socket } from '../../../utils/SocketProvider';
import { collectCommentIds } from '../CommentThread';
import { collectSuggestionIds } from '../SuggestedEdit';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { FloatingElement } from '../editorTypes';
import type { CardReply, CommentCardsAccess, EditorUser } from '../editorTypes';
import type { Editor } from '@tiptap/core';

// Unify all room events to use the same naming convention
const ROOM_PREFIX = 'template-';

// Where a comment that arrives from another user goes in this document: the exact positions when they
// still hold the same text (comment made in TipTap), otherwise the first place the text occurs
// (comment made in the old editor, which stores block offsets instead).
export const findCommentRange = (doc: PMNode, comment: FloatingElement) => {
  const text = String(comment.selectedText || comment.highlightedText || '').trim();
  if (!text) return null;
  const pos = comment.position || {};
  if (Number.isInteger(pos.from) && Number.isInteger(pos.to) && pos.to! <= doc.content.size && pos.from! < pos.to!) {
    if (doc.textBetween(pos.from!, pos.to!, ' ').trim() === text) return { from: pos.from!, to: pos.to! };
  }
  let found: { from: number; to: number } | null = null;
  doc.descendants((node: PMNode, start: number) => {
    if (found) return false;
    if (!node.isTextblock) return true;
    const at = node.textContent.indexOf(text);
    if (at >= 0) found = { from: start + 1 + at, to: start + 1 + at + text.length };
    return false;
  });
  return found;
};

/**
 * Live updates from other users, same events as the old comment system
 * (receiveTemplateComment, updateCommentStatus, replies, removals).
 */
export const useTipTapCommentSocket = ({ editor, user, getUserDisplayName, setFloatingElements, floatingElementsRef }: CommentCardsAccess & { editor: Editor | null; user?: EditorUser | null }) => {
  const joinedRoomRef = useRef<string | null>(null);

  useEffect(() => {
    if (!editor) return undefined;

    const templateId = (window as any).currentTemplateId || 'default';
    const roomName = `${ROOM_PREFIX}${templateId}`;

    if (joinedRoomRef.current !== roomName) {
      if (joinedRoomRef.current) socket.emit('leaveRoom', { room: joinedRoomRef.current });
      socket.emit('joinRoom', { room: roomName, userId: user?.id || 'anonymous', userName: getUserDisplayName(user) });
      joinedRoomRef.current = roomName;
    }

    const onReceiveComment = ({ comment }: { comment: FloatingElement }) => {
      if (!comment || !comment.id) return;
      if (floatingElementsRef.current.some((el: FloatingElement) => el.id === comment.id)) return;
      setFloatingElements((prev) => (prev.some((el: FloatingElement) => el.id === comment.id) ? prev : [...prev, { ...comment, type: 'comment', replies: comment.replies || [] }]));
      // give the card a moment to render, then highlight its text unless the highlight is already there
      setTimeout(() => {
        if (editor.isDestroyed || collectCommentIds(editor.state.doc).has(comment.id)) return;
        const range = findCommentRange(editor.state.doc, comment);
        if (range) editor.commands.addCommentThread({ id: comment.id, ...range });
      }, 100);
    };

    const onStatus = ({ commentId, status }: { commentId: string; status: string }) => {
      setFloatingElements((prev) => prev.map((el: FloatingElement) => (el.id === commentId ? { ...el, status } : el)));
      if (status === 'resolved' || status === 'done') editor.commands.setCommentThreadStatus({ id: commentId, status: 'resolved' });
    };

    const onReply = ({ commentId, reply }: { commentId: string; reply: CardReply }) => {
      setFloatingElements((prev) => {
        const target = prev.find((el: FloatingElement) => el.id === commentId);
        if (target && (target.replies || []).some((r) => r.id === reply.id)) return prev;
        return prev.map((el: FloatingElement) => (el.id === commentId ? { ...el, replies: [...(el.replies || []), reply] } : el));
      });
    };

    const onRemoved = ({ commentId }: { commentId: string }) => {
      setFloatingElements((prev) => prev.filter((el: FloatingElement) => el.id !== commentId));
      if (!editor.isDestroyed) editor.commands.removeCommentThread(commentId);
    };

    const onReplyRemoved = ({ commentId, replyId }: { commentId: string; replyId: string }) => {
      setFloatingElements((prev) => prev.map((el: FloatingElement) => (el.id === commentId ? { ...el, replies: (el.replies || []).filter((r) => r.id !== replyId) } : el)));
    };

    // suggested edits from other users
    const onReceiveSuggestion = ({ suggestion }: { suggestion: FloatingElement }) => {
      if (!suggestion || !suggestion.id) return;
      if (floatingElementsRef.current.some((el: FloatingElement) => el.id === suggestion.id)) return;
      setFloatingElements((prev) => (prev.some((el: FloatingElement) => el.id === suggestion.id) ? prev : [...prev, { ...suggestion, type: 'suggestededit', replies: suggestion.replies || [] }]));
      setTimeout(() => {
        if (editor.isDestroyed || collectSuggestionIds(editor.state.doc).has(suggestion.id) || !suggestion.text) return;
        const range = findCommentRange(editor.state.doc, suggestion);
        if (range) editor.commands.addSuggestedEdit({ id: suggestion.id, ...range, text: suggestion.text });
      }, 100);
    };
    const onSuggestionStatus = ({ suggestededitId, status }: { suggestededitId: string; status: string }) => {
      setFloatingElements((prev) => prev.map((el: FloatingElement) => (el.id === suggestededitId ? { ...el, status } : el)));
      if (editor.isDestroyed) return;
      if (status === 'approved') editor.commands.acceptSuggestedEdit(suggestededitId);
      else if (status === 'declined') editor.commands.declineSuggestedEdit(suggestededitId);
    };
    const onSuggestionReply = ({ suggestionId, reply }: { suggestionId: string; reply: CardReply }) => {
      setFloatingElements((prev) => {
        const target = prev.find((el: FloatingElement) => el.id === suggestionId);
        if (target && (target.replies || []).some((r) => r.id === reply.id)) return prev;
        return prev.map((el: FloatingElement) => (el.id === suggestionId ? { ...el, replies: [...(el.replies || []), reply] } : el));
      });
    };
    const onSuggestionRemoved = ({ suggestionId }: { suggestionId: string }) => {
      setFloatingElements((prev) => prev.filter((el: FloatingElement) => el.id !== suggestionId));
      if (!editor.isDestroyed) editor.commands.declineSuggestedEdit(suggestionId);
    };
    const onSuggestionReplyRemoved = ({ suggestionId, replyId }: { suggestionId: string; replyId: string }) => {
      setFloatingElements((prev) => prev.map((el: FloatingElement) => (el.id === suggestionId ? { ...el, replies: (el.replies || []).filter((r) => r.id !== replyId) } : el)));
    };

    socket.on('receiveTemplateSuggestion', onReceiveSuggestion);
    socket.on('updateSuggestedEditStatus', onSuggestionStatus);
    socket.on('receiveTemplateSuggestionReply', onSuggestionReply);
    socket.on('templateSuggestionRemoved', onSuggestionRemoved);
    socket.on('templateSuggestionReplyRemoved', onSuggestionReplyRemoved);
    socket.on('receiveTemplateComment', onReceiveComment);
    socket.on('updateCommentStatus', onStatus);
    socket.on('receiveTemplateCommentReply', onReply);
    socket.on('templateCommentRemoved', onRemoved);
    socket.on('commentRemoved', onRemoved);
    socket.on('templateCommentReplyRemoved', onReplyRemoved);

    return () => {
      socket.off('receiveTemplateSuggestion', onReceiveSuggestion);
      socket.off('updateSuggestedEditStatus', onSuggestionStatus);
      socket.off('receiveTemplateSuggestionReply', onSuggestionReply);
      socket.off('templateSuggestionRemoved', onSuggestionRemoved);
      socket.off('templateSuggestionReplyRemoved', onSuggestionReplyRemoved);
      socket.off('receiveTemplateComment', onReceiveComment);
      socket.off('updateCommentStatus', onStatus);
      socket.off('receiveTemplateCommentReply', onReply);
      socket.off('templateCommentRemoved', onRemoved);
      socket.off('commentRemoved', onRemoved);
      socket.off('templateCommentReplyRemoved', onReplyRemoved);
    };
  }, [editor, user, getUserDisplayName, setFloatingElements, floatingElementsRef]);
};
