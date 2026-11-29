jest.mock('../../api/documents', () => ({ getPublishReadiness: jest.fn(), publishDocumentGroup: jest.fn() }));
jest.mock('../alerts', () => ({
  confirmAlert: jest.fn(),
  errorAlert: jest.fn(),
  successAlert: jest.fn(),
  warningAlert: jest.fn()
}));

import { getPublishReadiness, publishDocumentGroup } from '../../api/documents';
import { confirmAlert, errorAlert, warningAlert } from '../alerts';
import { decideRelatedPublish, getStageBadgeText } from '../relatedDocumentsPublish';

beforeEach(() => jest.clearAllMocks());

describe('getStageBadgeText', () => {
  test('names the stages', () => {
    expect(getStageBadgeText('pending_review')).toBe('In Review Stage');
    expect(getStageBadgeText('pending_approval')).toBe('In Approval Stage');
    expect(getStageBadgeText('approved')).toBe('Approved Stage');
    expect(getStageBadgeText(undefined)).toBe('Draft Stage');
  });
});

describe('decideRelatedPublish', () => {
  test('a document without a group is published the normal way and nobody is asked anything', async () => {
    getPublishReadiness.mockResolvedValue({ canPublish: true, groupSize: 1, groupDetails: [], blockedBy: [] });
    expect((await decideRelatedPublish('a')).decision).toBe('single');
    expect(warningAlert).not.toHaveBeenCalled();
    expect(confirmAlert).not.toHaveBeenCalled();
  });

  test('a failed readiness check falls back to the normal publish (the server has its own gate)', async () => {
    getPublishReadiness.mockRejectedValue(new Error('network'));
    expect((await decideRelatedPublish('a')).decision).toBe('single');
  });

  test('a document linked to documents still in progress is blocked and the user is told which ones', async () => {
    getPublishReadiness.mockResolvedValue({ canPublish: false, groupSize: 2, groupDetails: [], blockedBy: [{ document_id: 'b', title: 'Doc B', status: 'pending_review' }] });
    expect((await decideRelatedPublish('a')).decision).toBe('blocked');
    expect(warningAlert).toHaveBeenCalledTimes(1);
    expect(warningAlert.mock.calls[0][2].html).toContain('Doc B');
    expect(publishDocumentGroup).not.toHaveBeenCalled();
  });

  test('an approved group is published together when the user confirms', async () => {
    const readiness = { canPublish: true, groupSize: 2, groupDetails: [{ document_id: 'a', title: 'A' }, { document_id: 'b', title: 'B' }], blockedBy: [] };
    getPublishReadiness.mockResolvedValue(readiness);
    confirmAlert.mockResolvedValue({ isConfirmed: true });
    publishDocumentGroup.mockResolvedValue({ success: true });
    expect((await decideRelatedPublish('a')).decision).toBe('group');
    expect(publishDocumentGroup).toHaveBeenCalledWith(['a', 'b']);
  });

  test('nothing is published when the user says no, and a failed group publish is reported', async () => {
    const readiness = { canPublish: true, groupSize: 2, groupDetails: [{ document_id: 'a', title: 'A' }, { document_id: 'b', title: 'B' }], blockedBy: [] };
    getPublishReadiness.mockResolvedValue(readiness);
    confirmAlert.mockResolvedValue({ isConfirmed: false });
    expect((await decideRelatedPublish('a')).decision).toBe('cancelled');
    expect(publishDocumentGroup).not.toHaveBeenCalled();

    confirmAlert.mockResolvedValue({ isConfirmed: true });
    publishDocumentGroup.mockRejectedValue({ response: { data: { message: 'not approved' } } });
    expect((await decideRelatedPublish('a')).decision).toBe('cancelled');
    expect(errorAlert).toHaveBeenCalledWith('Publish Failed', 'not approved');
  });
});
