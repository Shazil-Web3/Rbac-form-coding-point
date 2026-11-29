import { isLockedByReviewStage, isListedReviewer } from '../utils/reviewerEditAccess';

const workflow = { reviewers: [{ email: 'Gabe.Test@example.com', userId: 83 }], approvers: [{ email: 'boss@example.com', userId: 90 }] };
const gabe = { id: 83, email: 'gabe.test@example.com' };
const admin = { id: 82, email: 'admin@example.com' };
const item = (status, extra = {}) => ({ status, created_by: 82, template_approvers: workflow, ...extra });

describe('isLockedByReviewStage (only an assigned reviewer may type while the item is in review)', () => {
  test('a listed reviewer is never locked in the review stage', () => {
    expect(isLockedByReviewStage(item('pending_review'), gabe)).toBe(false);
    expect(isLockedByReviewStage(item('reviewed'), gabe)).toBe(false);
  });

  test('the author keeps editing during review; everybody else who is not an assigned reviewer is locked', () => {
    expect(isLockedByReviewStage(item('pending_review'), admin)).toBe(false);
    expect(isLockedByReviewStage(item('reviewed'), admin)).toBe(false);
    expect(isLockedByReviewStage(item('pending_review'), { id: 99, email: 'other@example.com' })).toBe(true);
    expect(isLockedByReviewStage(item('reviewed'), { id: 90, email: 'boss@example.com' })).toBe(true);
  });

  test('outside the review stage this check changes nothing', () => {
    expect(isLockedByReviewStage(item('draft'), admin)).toBe(false);
    expect(isLockedByReviewStage(item('pending_approval'), admin)).toBe(false);
    expect(isLockedByReviewStage(item('published'), admin)).toBe(false);
  });

  test('matches reviewers by e-mail (any case) or id and reads a JSON string; reference view and missing data are never locked here', () => {
    const asString = JSON.stringify(workflow);
    expect(isListedReviewer({ template_approvers: asString }, { id: 1, email: 'GABE.test@example.com' })).toBe(true);
    expect(isListedReviewer({ template_approvers: asString }, { id: 83, email: null })).toBe(true);
    expect(isListedReviewer({ template_approvers: 'not json' }, gabe)).toBe(false);
    expect(isLockedByReviewStage(item('pending_review'), { id: 99, email: 'other@example.com' }, true)).toBe(false);
    expect(isLockedByReviewStage(null, admin)).toBe(false);
  });
});
