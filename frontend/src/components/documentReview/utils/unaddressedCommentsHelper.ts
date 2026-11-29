/**
 * Checks whether there are any unaddressed (unresolved/pending) comments or suggestions.
 *
 * Addressed/Resolved = status is 'resolved', 'done', 'approved', 'declined', 'accepted', or 'rejected'.
 * Unaddressed = anything else (e.g. 'open', 'pending', empty string, undefined, null).
 *
 * Returns true if any unaddressed items are found.
 */

export const RESOLVED_STATUSES = new Set([
  'resolved',
  'done',
  'approved',
  'declined',
  'accepted',
  'rejected'
]);

/** A comment or suggestion as far as the unaddressed check is concerned. */
interface ReviewItem {
  id?: string | number | null;
  status?: string | null;
  /** Set when the comment was written while the item was still a draft. */
  createdInDraft?: boolean;
  origin?: string | null;
  stage?: string | null;
  creatorRole?: string | null;
  timestamp?: string | null;
}

/** The people reviewing the item: used to tell old comments (without a draft/review flag) apart by date. */
interface DraftContext {
  reviewers?: Array<{ received_at?: string; assigned_at?: string; createdAt?: string }>;
  template_approvers?: { reviewers?: Array<{ received_at?: string; assigned_at?: string; createdAt?: string }> } | null;
}

/**
 * Was this comment written in the draft stage (before review started)?
 * This only labels the comment (and where it was written); it has no effect on replying, resolving or on the
 * "unaddressed comments" check: every open comment is treated the same.
 */
export const isDraftComment = (comment: ReviewItem | null | undefined, context: DraftContext = {}): boolean => {
  if (!comment) return false;
  if (comment.createdInDraft === true) return true;
  if (comment.createdInDraft === false) return false;
  const origin = (comment.origin || '').toLowerCase().trim();
  const stage = (comment.stage || '').toLowerCase().trim();
  if (origin === 'draft' || stage === 'draft') return true;
  if (origin === 'review' || stage === 'review') return false;
  const creatorRole = String(comment.creatorRole || '').trim().toLowerCase();
  if (creatorRole === 'reviewer' || creatorRole === 'template_reviewer' || creatorRole === 'document_reviewer') return false;
  // Old comments carry no flag: they are draft comments when written before the first reviewer received the item.
  const reviewers = context.reviewers || context.template_approvers?.reviewers || [];
  const receivedTimes = reviewers
    .map(reviewer => reviewer.received_at || reviewer.assigned_at || reviewer.createdAt)
    .filter(Boolean)
    .map(time => new Date(time as string).getTime())
    .filter(time => !isNaN(time));
  if (receivedTimes.length > 0 && comment.timestamp) {
    const commentTime = new Date(comment.timestamp).getTime();
    if (!isNaN(commentTime) && commentTime < Math.min(...receivedTimes)) return true;
  }
  return false;
};

export const hasUnaddressedItems = ({ comments = [], suggestions = [] }: { comments?: ReviewItem[]; suggestions?: ReviewItem[] } = {}) => {
  // 1. Build lookup maps from state arrays (ground truth for item statuses)
  const commentsMap = new Map<string, ReviewItem>();
  (Array.isArray(comments) ? comments : []).forEach(c => {
    if (c && c.id != null) {
      commentsMap.set(String(c.id), c);
    }
  });

  const suggestionsMap = new Map<string, ReviewItem>();
  (Array.isArray(suggestions) ? suggestions : []).forEach(s => {
    if (s && s.id != null) {
      suggestionsMap.set(String(s.id), s);
    }
  });

  // 2. Check state arrays: If any comment or suggestion is unaddressed in state, return true
  for (const comment of commentsMap.values()) {
    const status = (comment.status || '').toLowerCase().trim();
    if (!RESOLVED_STATUSES.has(status)) {
      return true;
    }
  }

  for (const suggestion of suggestionsMap.values()) {
    const status = (suggestion.status || '').toLowerCase().trim();
    if (!RESOLVED_STATUSES.has(status)) {
      return true;
    }
  }

  // 3. Scan live DOM — catches items created during this review session
  //    that may not yet be flushed back to state arrays
  if (typeof document !== 'undefined') {
    // A. Check comment spans
    const commentSpans = document.querySelectorAll('span[data-comment-id], span.comment-highlight');
    const seenCommentIds = new Set<string>();

    for (const span of commentSpans) {
      const commentId = span.getAttribute('data-comment-id') || span.getAttribute('data-id');
      if (commentId) {
        if (seenCommentIds.has(commentId)) continue;
        seenCommentIds.add(commentId);

        // Check against state array first (source of truth)
        const matchedComment = commentsMap.get(String(commentId));
        if (matchedComment) {
          const status = (matchedComment.status || '').toLowerCase().trim();
          if (RESOLVED_STATUSES.has(status)) {
            continue; // Resolved in state - do not flag
          }
          return true; // Unresolved comment in state
        }
      }

      // If not present in state array, check DOM attributes/classes
      const status = (
        span.getAttribute('data-comment-status') ||
        span.getAttribute('data-status') ||
        ''
      ).toLowerCase().trim();
      const isResolved = span.classList.contains('comment-resolved') || RESOLVED_STATUSES.has(status);
      if (!isResolved) {
        return true;
      }
    }

    // B. Check suggestion spans
    const suggestionSpans = document.querySelectorAll(
      'span[data-suggestededit-id], span[data-suggestion-id], span.suggestion-highlight'
    );
    const seenSuggestionIds = new Set<string>();

    for (const span of suggestionSpans) {
      const suggestionId =
        span.getAttribute('data-suggestededit-id') ||
        span.getAttribute('data-suggestion-id') ||
        span.getAttribute('data-id');

      if (suggestionId) {
        if (seenSuggestionIds.has(suggestionId)) continue;
        seenSuggestionIds.add(suggestionId);

        // Check against state array first
        const matchedSuggestion = suggestionsMap.get(String(suggestionId));
        if (matchedSuggestion) {
          const status = (matchedSuggestion.status || '').toLowerCase().trim();
          if (RESOLVED_STATUSES.has(status)) {
            continue; // Addressed in state - do not flag
          }
          return true; // Pending/unaddressed in state
        }
      }

      // If not present in state array, check DOM attributes/classes
      const status = (
        span.getAttribute('data-suggestion-status') ||
        span.getAttribute('data-status') ||
        ''
      ).toLowerCase().trim();
      const isResolved =
        span.classList.contains('suggestion-resolved') ||
        span.classList.contains('suggestion-approved') ||
        RESOLVED_STATUSES.has(status);
      if (!isResolved) {
        return true;
      }
    }

    // C. Fallback: Check other highlight spans (excluding citations/references)
    const highlighted = document.querySelectorAll('span.highlighted-text');
    for (const span of highlighted) {
      // Skip reference highlights
      if (span.hasAttribute('data-reference-id')) {
        continue;
      }

      // If it belongs to an already-recognized comment or suggestion, check state resolution
      const commentId = span.getAttribute('data-comment-id');
      if (commentId) {
        const matched = commentsMap.get(String(commentId));
        if (matched && RESOLVED_STATUSES.has((matched.status || '').toLowerCase().trim())) {
          continue;
        }
      }

      const suggestionId =
        span.getAttribute('data-suggestededit-id') ||
        span.getAttribute('data-suggestion-id');
      if (suggestionId) {
        const matched = suggestionsMap.get(String(suggestionId));
        if (matched && RESOLVED_STATUSES.has((matched.status || '').toLowerCase().trim())) {
          continue;
        }
      }

      const status = (
        span.getAttribute('data-comment-status') ||
        span.getAttribute('data-suggestion-status') ||
        span.getAttribute('data-status') ||
        ''
      ).toLowerCase().trim();

      const isResolved =
        span.classList.contains('comment-resolved') ||
        span.classList.contains('suggestion-resolved') ||
        span.classList.contains('suggestion-approved') ||
        RESOLVED_STATUSES.has(status);

      if (!isResolved) {
        // Only flag if it's explicitly identified as an unaddressed comment or suggestion
        if (commentId || suggestionId) {
          return true;
        }
        // Or if it's a temporary uncommitted comment/suggestion highlight
        if (
          span.classList.contains('temp-comment-highlight') ||
          span.classList.contains('temp-suggestion-highlight')
        ) {
          return true;
        }
      }
    }
  }

  return false;
};
