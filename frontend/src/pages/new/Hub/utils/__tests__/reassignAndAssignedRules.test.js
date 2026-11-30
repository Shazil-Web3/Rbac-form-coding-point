import {
  canReassignWorkflowPerson,
  isItemCreator,
  isUserAssignedToItem,
  computeItemDetailsAndFilter,
  getHubStatusLabel
} from '../dashboardUtils';

const reviewerGabe = { userId: 7, email: 'gabe@x.com', status: 'pending' };
const reviewerWilliam = { userId: 8, email: 'william@x.com', status: 'pending' };
const item = {
  id: 1,
  itemType: 'template',
  status: 'pending_review',
  created_by: 3,
  created_by_email: 'owner@x.com',
  template_approvers: JSON.stringify({ reviewers: [reviewerGabe, reviewerWilliam], approvers: [] })
};
const gabe = { id: 7, email: 'gabe@x.com', role: 'reviewer', permissions: ['tasks.reassign_own', 'templates.view'] };
const owner = { id: 3, email: 'owner@x.com', role: 'author', permissions: ['tasks.reassign_others', 'templates.view'] };
const admin = { id: 1, email: 'admin@x.com', role: 'admin', permissions: ['tasks.reassign_others', 'users.manage', 'templates.view'] };
const stranger = { id: 99, email: 'other@x.com', role: 'reviewer', permissions: ['tasks.reassign_own', 'templates.view'] };

describe('who may reassign', () => {
  test('admin can reassign anybody', () => {
    expect(canReassignWorkflowPerson(admin, item, reviewerWilliam)).toBe(true);
  });
  test('the item creator can reassign anybody', () => {
    expect(canReassignWorkflowPerson(owner, item, reviewerWilliam)).toBe(true);
  });
  test('a reviewer can reassign only themselves, and only while pending', () => {
    expect(canReassignWorkflowPerson(gabe, item, reviewerGabe)).toBe(true);
    expect(canReassignWorkflowPerson(gabe, item, reviewerWilliam)).toBe(false);
    expect(canReassignWorkflowPerson(gabe, item, { ...reviewerGabe, status: 'reviewed' })).toBe(false);
  });
  test('denies reassignment when RBAC reassign permissions are missing', () => {
    expect(canReassignWorkflowPerson({ id: 7, email: 'gabe@x.com', role: 'reviewer', permissions: [] }, item, reviewerGabe)).toBe(false);
    expect(canReassignWorkflowPerson({ id: 3, email: 'owner@x.com', role: 'author', permissions: [] }, item, reviewerWilliam)).toBe(false);
    expect(canReassignWorkflowPerson({ id: 1, email: 'admin@x.com', role: 'admin', permissions: [] }, item, reviewerWilliam)).toBe(false);
  });
  test('somebody not in the workflow cannot reassign', () => {
    expect(canReassignWorkflowPerson(stranger, item, reviewerGabe)).toBe(false);
  });
});

describe('who is assigned / creator', () => {
  test('assigned reviewer is detected by id or by email', () => {
    expect(isUserAssignedToItem(item, gabe)).toBe(true);
    expect(isUserAssignedToItem(item, { id: 555, email: 'GABE@x.com' })).toBe(true);
    expect(isUserAssignedToItem(item, stranger)).toBe(false);
  });
  test('creator is detected by id or by email, and an admin who did not create it is not the creator', () => {
    expect(isItemCreator(item, owner)).toBe(true);
    expect(isItemCreator({ ...item, created_by: undefined }, owner)).toBe(true);
    expect(isItemCreator(item, admin)).toBe(false);
  });
});

describe('items the user handed over disappear from their list', () => {
  const options = { activeTab: 'In Progress', currentUser: gabe, reassignedIds: new Set(['1']), ignoreTabStatus: true };
  test('hidden when the id is in reassignedIds', () => {
    expect(computeItemDetailsAndFilter(item, 'template', options)).toBeNull();
  });
  test('still shown when it is not', () => {
    const shown = computeItemDetailsAndFilter(item, 'template', { ...options, reassignedIds: new Set() });
    expect(shown).not.toBeNull();
  });
});

describe('archiving items show exclusively under Archived tab with clear stage labels', () => {
  test('archive-flow statuses are excluded from In Progress and included in Archived', () => {
    const statuses = ['archive_draft', 'pending_archive_review', 'archive_reviewed', 'pending_archive_approval'];
    for (const status of statuses) {
      const archivingItem = { ...item, status, created_by: owner.id };
      expect(computeItemDetailsAndFilter(archivingItem, 'template', { activeTab: 'In Progress', currentUser: owner })).toBeNull();
      expect(computeItemDetailsAndFilter(archivingItem, 'template', { activeTab: 'Archived', currentUser: owner })).not.toBeNull();
    }
  });

  test('getHubStatusLabel distinguishes every archive stage instead of collapsing to ARCHIVING', () => {
    expect(getHubStatusLabel('archive_draft')).toBe('ARCHIVE DRAFT');
    expect(getHubStatusLabel('pending_archive_review')).toBe('ARCHIVE REVIEW');
    expect(getHubStatusLabel('archive_reviewed')).toBe('ARCHIVE REVIEWED');
    expect(getHubStatusLabel('pending_archive_approval')).toBe('ARCHIVE APPROVAL');
    expect(getHubStatusLabel('archived')).toBe('ARCHIVED');
  });
});
