/* eslint-disable import/first -- test file: style rules only, no effect on the app */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
}));

jest.mock('../../../utils/authService', () => ({
  useAuth: () => ({ user: null }),
}));

jest.mock('../../../api/documents', () => ({
  getRelatedDocuments: jest.fn().mockResolvedValue([]),
  setRelatedDocuments: jest.fn().mockResolvedValue({}),
  getDocumentsForRelated: jest.fn().mockResolvedValue([]),
}));

import TemplateApproversBar from '../components/TemplateApproversBar';
import TemplatePreviewHeader from '../components/TemplatePreviewHeader';
import TemplateNotesTab from '../tabs/TemplateNotesTab';
import TemplateOverviewTab from '../tabs/TemplateOverviewTab';

describe('DocumentReview RBAC enforcement', () => {
  test('TemplateApproversBar gates reviewer/approver action buttons strictly by RBAC permissions', () => {
    const pendingReviewDoc = {
      id: 10,
      document_id: 10,
      status: 'pending_review',
      template_approvers: {
        reviewers: [{ userId: 20, email: 'rev@x.com', name: 'Rev User', status: 'pending' }],
        approvers: [{ userId: 30, email: 'app@x.com', name: 'App User', status: 'pending' }],
      },
    };

    const { rerender } = render(
      <TemplateApproversBar
        parsedTemplate={pendingReviewDoc}
        currentUser={{ id: 20, email: 'rev@x.com', role: 'reviewer', permissions: ['documents.review'] }}
        actionsOnly={true}
        isDocument={true}
        handleReview={jest.fn()}
      />
    );
    expect(screen.getByRole('button', { name: /mark as reviewed/i })).toBeInTheDocument();

    rerender(
      <TemplateApproversBar
        parsedTemplate={pendingReviewDoc}
        currentUser={{ id: 20, email: 'rev@x.com', role: 'reviewer', permissions: ['documents.view'] }}
        actionsOnly={true}
        isDocument={true}
        handleReview={jest.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /mark as reviewed/i })).not.toBeInTheDocument();

    const pendingApprovalTpl = {
      id: 11,
      status: 'pending_approval',
      template_approvers: {
        reviewers: [{ userId: 20, email: 'rev@x.com', name: 'Rev User', status: 'reviewed' }],
        approvers: [{ userId: 30, email: 'app@x.com', name: 'App User', status: 'pending' }],
      },
    };

    rerender(
      <TemplateApproversBar
        parsedTemplate={pendingApprovalTpl}
        currentUser={{ id: 30, email: 'app@x.com', role: 'approver', permissions: ['templates.approve', 'templates.review'] }}
        actionsOnly={true}
        isDocument={false}
        handleApprove={jest.fn()}
        handleReject={jest.fn()}
      />
    );
    expect(screen.getByRole('button', { name: /approve/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reject/i })).toBeInTheDocument();

    // Approve revoked, review kept -> Approve hidden, Reject remains
    rerender(
      <TemplateApproversBar
        parsedTemplate={pendingApprovalTpl}
        currentUser={{ id: 30, email: 'app@x.com', role: 'approver', permissions: ['templates.review'] }}
        actionsOnly={true}
        isDocument={false}
        handleApprove={jest.fn()}
        handleReject={jest.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reject/i })).toBeInTheDocument();

    // Both review and approve revoked -> neither renders in namesOnly={false}
    rerender(
      <TemplateApproversBar
        parsedTemplate={pendingApprovalTpl}
        currentUser={{ id: 30, email: 'app@x.com', role: 'approver', permissions: ['templates.view'] }}
        actionsOnly={false}
        namesOnly={false}
        isDocument={false}
        handleApprove={jest.fn()}
        handleReject={jest.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reject/i })).not.toBeInTheDocument();
  });

  test('TemplatePreviewHeader enforces templates.create, templates.obsolete, and tasks.reassign_own independently', () => {
    const publishedTpl = {
      id: 77,
      created_by: 10,
      status: 'published',
      template_approvers: { reviewers: [], approvers: [] },
    };

    const { rerender } = render(
      <TemplatePreviewHeader
        parsedTemplate={publishedTpl}
        currentUser={{ id: 10, email: 'author@x.com', role: 'author', permissions: ['templates.create', 'templates.obsolete'] }}
        onCancel={jest.fn()}
        handleSubmit={jest.fn()}
        onRevise={jest.fn()}
        onArchive={jest.fn()}
        isDocument={false}
      />
    );
    expect(screen.getByRole('button', { name: /revise template/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /archive template/i })).toBeInTheDocument();

    rerender(
      <TemplatePreviewHeader
        parsedTemplate={publishedTpl}
        currentUser={{ id: 10, email: 'author@x.com', role: 'author', permissions: ['templates.view', 'templates.edit'] }}
        onCancel={jest.fn()}
        handleSubmit={jest.fn()}
        onRevise={jest.fn()}
        onArchive={jest.fn()}
        isDocument={false}
      />
    );
    expect(screen.queryByRole('button', { name: /revise template/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /archive template/i })).not.toBeInTheDocument();

    // Non-creator reviewer with templates.obsolete sees Archive Template when opening a published template
    rerender(
      <TemplatePreviewHeader
        parsedTemplate={publishedTpl}
        currentUser={{ id: 99, email: 'reviewer@x.com', role: 'reviewer', permissions: ['templates.view', 'templates.obsolete'] }}
        onCancel={jest.fn()}
        handleSubmit={jest.fn()}
        onRevise={jest.fn()}
        onArchive={jest.fn()}
        isDocument={false}
      />
    );
    expect(screen.getByRole('button', { name: /archive template/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /revise template/i })).not.toBeInTheDocument();

    const pendingDoc = {
      id: 88,
      document_id: 88,
      created_by: 10,
      status: 'pending_review',
      template_approvers: {
        reviewers: [{ userId: 20, email: 'rev@x.com', name: 'Rev User', status: 'pending' }],
        approvers: [],
      },
    };

    rerender(
      <TemplatePreviewHeader
        parsedTemplate={pendingDoc}
        currentUser={{ id: 20, email: 'rev@x.com', role: 'reviewer', permissions: ['documents.view', 'tasks.reassign_own'] }}
        onCancel={jest.fn()}
        handleSubmit={jest.fn()}
        handleReassign={jest.fn()}
        isDocument={true}
      />
    );
    expect(screen.getByRole('button', { name: /assign document/i })).toBeInTheDocument();

    rerender(
      <TemplatePreviewHeader
        parsedTemplate={pendingDoc}
        currentUser={{ id: 20, email: 'rev@x.com', role: 'reviewer', permissions: ['documents.view'] }}
        onCancel={jest.fn()}
        handleSubmit={jest.fn()}
        handleReassign={jest.fn()}
        isDocument={true}
      />
    );
    expect(screen.queryByRole('button', { name: /assign document/i })).not.toBeInTheDocument();
  });

  test('TemplateNotesTab disables notes input when comment/review permission is revoked', () => {
    const { rerender } = render(
      <TemplateNotesTab
        parsedTemplate={{ id: 1, notes: '[]' }}
        associationType="template"
        currentUser={{ id: 5, email: 'user@x.com', role: 'reviewer', permissions: ['templates.comment'] }}
      />
    );
    expect(screen.getByPlaceholderText(/Type a note or remark/i)).not.toBeDisabled();

    rerender(
      <TemplateNotesTab
        parsedTemplate={{ id: 1, notes: '[]' }}
        associationType="template"
        currentUser={{ id: 5, email: 'user@x.com', role: 'reviewer', permissions: ['templates.view'] }}
      />
    );
    expect(screen.getByPlaceholderText(/Type a note or remark/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: /add note/i })).toBeDisabled();
  });

  test('TemplateOverviewTab hides Edit Info button when edit permission is disabled', () => {
    const tpl = { id: 12, name: 'Template One', created_by: 10, status: 'draft' };

    const { rerender } = render(
      <TemplateOverviewTab
        parsedTemplate={tpl}
        updateMetadata={jest.fn()}
        isAuthor={true}
        currentUser={{ id: 10, role: 'author', permissions: ['templates.edit'] }}
        entityLabel="Template"
      />
    );
    expect(screen.getByRole('button', { name: /edit info/i })).toBeInTheDocument();

    rerender(
      <TemplateOverviewTab
        parsedTemplate={tpl}
        updateMetadata={jest.fn()}
        isAuthor={true}
        currentUser={{ id: 10, role: 'author', permissions: ['templates.view'] }}
        entityLabel="Template"
      />
    );
    expect(screen.queryByRole('button', { name: /edit info/i })).not.toBeInTheDocument();
  });
});
