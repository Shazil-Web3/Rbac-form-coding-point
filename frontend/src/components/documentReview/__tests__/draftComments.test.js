import { hasUnaddressedItems, isDraftComment } from '../utils/unaddressedCommentsHelper';

describe('draft-stage comments', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  describe('isDraftComment', () => {
    test('uses the explicit flags first', () => {
      expect(isDraftComment({ createdInDraft: true })).toBe(true);
      expect(isDraftComment({ createdInDraft: false, origin: 'draft' })).toBe(false);
      expect(isDraftComment({ origin: 'draft' })).toBe(true);
      expect(isDraftComment({ stage: 'draft' })).toBe(true);
      expect(isDraftComment({ origin: 'review' })).toBe(false);
    });

    test('a reviewer\'s comment is never a draft comment', () => {
      expect(isDraftComment({ creatorRole: 'reviewer' })).toBe(false);
      expect(isDraftComment({ creatorRole: 'template_reviewer' })).toBe(false);
    });

    test('an old comment (no flag) written before the first reviewer received the item is a draft comment', () => {
      const context = { template_approvers: { reviewers: [{ received_at: '2026-11-06T12:00:00Z' }] } };
      expect(isDraftComment({ timestamp: '2026-11-06T10:00:00Z' }, context)).toBe(true);
      expect(isDraftComment({ timestamp: '2026-11-06T13:00:00Z' }, context)).toBe(false);
      expect(isDraftComment({ timestamp: '2026-11-06T10:00:00Z' })).toBe(false); // no reviewers known: stays as before
    });

    test('nothing to judge', () => {
      expect(isDraftComment(null)).toBe(false);
      expect(isDraftComment({})).toBe(false);
    });
  });

  describe('hasUnaddressedItems treats draft comments like any other comment', () => {
    test('an open draft comment blocks, a resolved one does not', () => {
      const openDraft = { id: 'd1', status: 'open', createdInDraft: true };
      const resolvedDraft = { id: 'd2', status: 'resolved', createdInDraft: true };
      expect(hasUnaddressedItems({ comments: [openDraft], suggestions: [] })).toBe(true);
      expect(hasUnaddressedItems({ comments: [resolvedDraft], suggestions: [] })).toBe(false);
    });

    test('the highlight in the document of an open draft comment blocks too', () => {
      document.body.innerHTML = '<span data-comment-id="d1" class="highlighted-text">text</span>';
      expect(hasUnaddressedItems({ comments: [{ id: 'd1', status: 'open', origin: 'draft' }], suggestions: [] })).toBe(true);
    });
  });
});
