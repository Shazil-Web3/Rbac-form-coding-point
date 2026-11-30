import test from 'node:test';
import assert from 'node:assert/strict';
import { isStatusTransitionAllowed, canApproveInStatus, canReviseInStatus, canDeleteInStatus } from './workflowTransitionGuard';

test('publish only from approved', () => {
  assert.equal(isStatusTransitionAllowed('approved', 'published'), true);
  for (const s of ['draft', 'pending_review', 'reviewed', 'pending_approval']) assert.equal(isStatusTransitionAllowed(s, 'published'), false, s);
});

test('archive starts only from published', () => {
  assert.equal(isStatusTransitionAllowed('published', 'archive_draft'), true);
  assert.equal(isStatusTransitionAllowed('published', 'pending_archive_review'), true);
  assert.equal(isStatusTransitionAllowed('published', 'pending_archive_approval'), true);
  assert.equal(isStatusTransitionAllowed('draft', 'archive_draft'), false);
  assert.equal(isStatusTransitionAllowed('draft', 'pending_archive_review'), false);
  assert.equal(isStatusTransitionAllowed('draft', 'pending_archive_approval'), false);
  assert.equal(isStatusTransitionAllowed('pending_review', 'archived'), false);
  assert.equal(isStatusTransitionAllowed('pending_archive_approval', 'archived'), true);
});

test('other transitions keep their behaviour', () => {
  assert.equal(isStatusTransitionAllowed('published', 'draft'), true);
  assert.equal(isStatusTransitionAllowed('draft', 'pending_review'), true);
  assert.equal(isStatusTransitionAllowed(undefined, 'published'), true);
});

test('approve, revise, delete state rules', () => {
  assert.equal(canApproveInStatus('pending_approval'), true);
  assert.equal(canApproveInStatus('draft'), false);
  assert.equal(canReviseInStatus('published'), true);
  assert.equal(canReviseInStatus('pending_review'), false);
  assert.equal(canDeleteInStatus('draft'), true);
  assert.equal(canDeleteInStatus('published'), false);
});

import { missingMandatoryDepartments } from './mandatoryApprovers';

test('mandatory departments need an approver', () => {
  const required = [{ department: 'Safety', mandatory: true }, { department: 'IT', mandatory: true }, { department: 'HR', mandatory: false }];
  assert.deepEqual(missingMandatoryDepartments(required, { approvers: [{ department: 'safety' }] }), ['IT']);
  assert.deepEqual(missingMandatoryDepartments(JSON.stringify(required), JSON.stringify({ approvers: [] })), ['Safety', 'IT']);
  assert.deepEqual(missingMandatoryDepartments([], { approvers: [] }), []);
  assert.deepEqual(missingMandatoryDepartments(required, { approvers: [{ department: 'Safety' }, { department: 'IT' }] }), []);
});
