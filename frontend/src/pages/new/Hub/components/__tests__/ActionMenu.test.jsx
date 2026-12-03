import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import ActionMenu from '../ActionMenu';
import { useAuth } from '../../../../../utils/authService';

jest.mock('../../../../../utils/authService', () => ({
  useAuth: jest.fn(),
}));

describe('ActionMenu Permissions', () => {
  const onAction = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders Publish button (without Revert to Draft) for non-owner Admin when item is approved in In Progress tab', () => {
    useAuth.mockReturnValue({
      // Non-owner Admin can publish approved items, but Delete/Withdraw requires ownership + permission.
      user: { id: 1, role: 'admin', permissions: ['users.manage', 'documents.approve', 'templates.approve', 'documents.edit', 'templates.edit', 'documents.delete', 'templates.delete_draft'] }
    });

    const item = {
      id: 101,
      itemType: 'document',
      created_by: 2, // Created by someone else
      status: 'approved'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.getByText('Publish')).toBeInTheDocument();
    expect(screen.queryByText('Revert to Draft')).not.toBeInTheDocument();
  });

  test('does NOT render Publish button for Approver (non-admin) when item is approved', () => {
    useAuth.mockReturnValue({
      // Approver role: has approve + delete permissions but NOT users.manage (not admin)
      user: { id: 3, role: 'approver', permissions: ['documents.approve', 'documents.view', 'documents.delete'] }
    });

    const item = {
      id: 101,
      itemType: 'document',
      created_by: 3,
      status: 'approved'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.queryByText('Publish')).not.toBeInTheDocument();
    expect(screen.getByText('Revert to Draft')).toBeInTheDocument();
  });

  test('does NOT render Publish button for Author (non-admin) when item is approved', () => {
    useAuth.mockReturnValue({
      user: { id: 4, role: 'author', permissions: ['documents.create', 'documents.edit', 'templates.create', 'templates.edit', 'documents.delete', 'templates.delete_draft'] }
    });

    const item = {
      id: 102,
      itemType: 'document',
      created_by: 4,
      status: 'approved'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.queryByText('Publish')).not.toBeInTheDocument();
    expect(screen.getByText('Revert to Draft')).toBeInTheDocument();
  });

  test('does NOT render Approve/Decline Archive for Admin if not assigned as approver', () => {
    useAuth.mockReturnValue({
      user: { id: 1, role: 'admin', email: 'admin@example.com', permissions: ['users.manage', 'documents.view', 'documents.approve', 'templates.approve', 'documents.edit', 'templates.edit', 'documents.delete', 'templates.delete_draft'] }
    });

    const item = {
      id: 201,
      itemType: 'document',
      created_by: 1,
      status: 'pending_archive_approval',
      approvers: JSON.stringify({
        approvers: [
          { userId: 5, email: 'assigned@example.com', name: 'Assigned Approver', status: 'pending' }
        ]
      })
    };

    render(<ActionMenu item={item} activeTab="Archived" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.queryByText('Approve Archive')).not.toBeInTheDocument();
    expect(screen.queryByText('Decline Archive')).not.toBeInTheDocument();
    expect(screen.getByText('Cancel Archive Request')).toBeInTheDocument();
    expect(screen.getByText('View')).toBeInTheDocument();
  });

  test('renders Approve/Decline Archive for assigned approver', () => {
    useAuth.mockReturnValue({
      // Assigned approver: has approve and view permissions
      user: { id: 5, role: 'user', email: 'assigned@example.com', permissions: ['documents.approve', 'documents.view'] }
    });

    const item = {
      id: 201,
      itemType: 'document',
      created_by: 1,
      status: 'pending_archive_approval',
      approvers: JSON.stringify({
        approvers: [
          { userId: 5, email: 'assigned@example.com', name: 'Assigned Approver', status: 'pending' }
        ]
      })
    };

    render(<ActionMenu item={item} activeTab="Archived" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.getByText('Approve Archive')).toBeInTheDocument();
    expect(screen.getByText('Decline Archive')).toBeInTheDocument();
    expect(screen.getByText('View')).toBeInTheDocument();
  });

  test('renders Unsubmit button for Author when item is pending_review and triggers onAction with unsubmit', () => {
    useAuth.mockReturnValue({
      user: { id: 4, role: 'author', permissions: ['documents.create', 'documents.edit', 'templates.create', 'templates.edit', 'documents.delete', 'templates.delete_draft'] }
    });

    const item = {
      id: 301,
      itemType: 'document',
      created_by: 4,
      status: 'pending_review'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    const unsubmitBtn = screen.getByText('Unsubmit');
    expect(unsubmitBtn).toBeInTheDocument();

    fireEvent.click(unsubmitBtn);
    expect(onAction).toHaveBeenCalledWith('unsubmit', 301, 'document');
  });

  test('renders Submit for Archive Approval and Revert to Archive Draft in Archived tab when item is archive_reviewed', () => {
    useAuth.mockReturnValue({
      user: { id: 4, role: 'author', permissions: ['documents.create', 'documents.edit', 'templates.create', 'templates.edit', 'documents.delete', 'templates.delete_draft', 'templates.obsolete'] }
    });

    const item = {
      id: 302,
      itemType: 'template',
      created_by: 4,
      status: 'archive_reviewed'
    };

    render(<ActionMenu item={item} activeTab="Archived" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.getByText('Submit for Archive Approval')).toBeInTheDocument();
    const revertBtn = screen.getByText('Revert to Archive Draft');
    expect(revertBtn).toBeInTheDocument();

    fireEvent.click(revertBtn);
    expect(onAction).toHaveBeenCalledWith('revert', 302, 'template');
  });

  test('renders Edit Archive Draft and Cancel Archive Request in Archived tab when item is archive_draft', () => {
    useAuth.mockReturnValue({
      user: { id: 4, role: 'author', permissions: ['templates.view', 'templates.obsolete'] }
    });

    const item = {
      id: 303,
      itemType: 'template',
      created_by: 4,
      status: 'archive_draft'
    };

    render(<ActionMenu item={item} activeTab="Archived" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));

    expect(screen.getByText('Edit Archive Draft')).toBeInTheDocument();
    expect(screen.getByText('Cancel Archive Request')).toBeInTheDocument();
  });

  test('reviewer non-author without document rows sees View eye only, NO Resume/Discard on draft', () => {
    // Gabe case: legacy reviewer, holds users.manage and documents.view, did not create the draft,
    // and holds no documents.edit / documents.delete row.
    useAuth.mockReturnValue({
      user: { id: 45, role: 'reviewer', permissions: ['users.manage', 'documents.view'] }
    });

    const item = {
      id: 301,
      itemType: 'document',
      created_by: 1, // Created by someone else
      status: 'draft'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.getByText('View Draft')).toBeInTheDocument();
    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Discard')).not.toBeInTheDocument();
  });

  test('reviewer by RBAC key (review_approval) with view-all ON sees View eye only', () => {
    // Gabe's live shape: legacy role reviewer with an active review_approval grant
    // (union includes documents.edit) — view-all must still not grant Resume/Discard.
    useAuth.mockReturnValue({
      user: { id: 45, role: 'reviewer', accessLevel: { key: 'review_approval', name: 'Approver/Reviewer' }, permissions: ['documents.create', 'documents.edit', 'documents.review', 'documents.view'] }
    });

    const item = {
      id: 310,
      itemType: 'document',
      created_by: 1, // Someone else's draft; reviewer is not creator nor assigned
      status: 'draft'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} viewAllReadOnly={true} />);
    fireEvent.click(screen.getByTitle('More Actions'));

    expect(screen.getByText('View Draft')).toBeInTheDocument();
    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Discard')).not.toBeInTheDocument();
  });

  test('auditor sees View Document only, NO Revise/Archive on published', () => {
    useAuth.mockReturnValue({
      user: { id: 9, role: 'viewer', accessLevel: { key: 'temporary_view', name: 'Auditor' }, permissions: [] }
    });

    const item = {
      id: 302,
      itemType: 'document',
      created_by: 1,
      status: 'published'
    };

    render(<ActionMenu item={item} activeTab="Published" onAction={onAction} />);

    const menuButton = screen.getByTitle('More Actions');
    fireEvent.click(menuButton);

    expect(screen.getByText('View Document')).toBeInTheDocument();
    expect(screen.queryByText('Revise')).not.toBeInTheDocument();
    expect(screen.queryByText('Archive')).not.toBeInTheDocument();
    expect(screen.queryByText('Use Document')).not.toBeInTheDocument();
  });

  test('author sees Edit + Discard on OWN draft only, view eye on someone else draft', () => {
    useAuth.mockReturnValue({
      // Author: has create + edit + delete for their own docs
      user: { id: 4, role: 'author', permissions: ['documents.create', 'documents.edit', 'documents.delete', 'documents.view'] }
    });

    const ownDraft = {
      id: 303,
      itemType: 'document',
      created_by: 4,
      status: 'draft'
    };

    const { unmount } = render(<ActionMenu item={ownDraft} activeTab="In Progress" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));
    expect(screen.getByText('Edit')).toBeInTheDocument();
    expect(screen.getByText('Discard')).toBeInTheDocument();
    unmount();

    const otherDraft = {
      id: 304,
      itemType: 'document',
      created_by: 1, // Someone else's draft, author holds no documents.delete
      status: 'draft'
    };

    render(<ActionMenu item={otherDraft} activeTab="In Progress" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));
    expect(screen.getByText('View Draft')).toBeInTheDocument();
    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Discard')).not.toBeInTheDocument();
  });

  test('view-all ON: uninvolved reviewer sees View eye only even with document rows', () => {
    useAuth.mockReturnValue({
      user: { id: 45, role: 'reviewer', permissions: ['documents.view', 'documents.create', 'documents.edit', 'documents.delete'] }
    });

    const item = {
      id: 306,
      itemType: 'document',
      created_by: 1, // Someone else's draft; reviewer is not creator nor assigned
      status: 'draft'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} viewAllReadOnly={true} />);
    fireEvent.click(screen.getByTitle('More Actions'));

    expect(screen.getByText('View Draft')).toBeInTheDocument();
    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Discard')).not.toBeInTheDocument();
  });

  test('view-all ON: involved author still sees Edit on own draft', () => {
    useAuth.mockReturnValue({
      // Author owns the draft: has create + edit permissions
      user: { id: 4, role: 'author', permissions: ['documents.create', 'documents.edit', 'documents.view'] }
    });

    const item = {
      id: 307,
      itemType: 'document',
      created_by: 4,
      status: 'draft'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} viewAllReadOnly={true} />);
    fireEvent.click(screen.getByTitle('More Actions'));

    expect(screen.getByText('Edit')).toBeInTheDocument();
  });

  test('consultant assigned to in-review doc sees Review + View only, NO Unsubmit', () => {
    useAuth.mockReturnValue({
      // Consultant: assigned reviewer with review + view permissions, no delete/edit
      user: { id: 45, role: 'viewer', accessLevel: { key: 'consultant', name: 'Consultant' }, permissions: ['documents.review', 'documents.view'] }
    });

    const item = {
      id: 308,
      itemType: 'document',
      created_by: 1,
      status: 'pending_review',
      approvers: JSON.stringify({
        reviewers: [{ userId: 45, email: 'gabe123@gmail.com', name: 'Gabe', status: 'pending' }],
        approvers: []
      })
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));

    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByText('View')).toBeInTheDocument();
    expect(screen.queryByText('Unsubmit')).not.toBeInTheDocument();
    expect(screen.queryByText('Edit')).not.toBeInTheDocument();
    expect(screen.queryByText('Discard')).not.toBeInTheDocument();
  });

  test('reviewer assigned to in-review doc sees Review + View only, NO Unsubmit', () => {
    useAuth.mockReturnValue({
      // Reviewer: has review + view permissions but not delete/edit — cannot unsubmit
      user: { id: 45, role: 'reviewer', email: 'gabe123@gmail.com', permissions: ['documents.review', 'documents.view'] }
    });

    const item = {
      id: 309,
      itemType: 'document',
      created_by: 1,
      status: 'pending_review',
      approvers: JSON.stringify({
        reviewers: [{ userId: 45, email: 'gabe123@gmail.com', name: 'Gabe', status: 'pending' }],
        approvers: []
      })
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));

    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByText('View')).toBeInTheDocument();
    expect(screen.queryByText('Unsubmit')).not.toBeInTheDocument();
  });

  test('admin WITHOUT documents.delete sees Edit on ANY draft but NO Discard', () => {
    useAuth.mockReturnValue({
      user: { id: 1, role: 'admin', permissions: ['users.manage', 'documents.view', 'documents.create', 'documents.edit', 'documents.review', 'templates.create', 'templates.edit'] }
    });

    const item = {
      id: 305,
      itemType: 'document',
      created_by: 2, // Someone else's draft
      status: 'draft'
    };

    render(<ActionMenu item={item} activeTab="In Progress" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));

    expect(screen.getByText('Edit')).toBeInTheDocument();
    expect(screen.queryByText('Discard')).not.toBeInTheDocument();
  });

  test('admin WITH documents.delete sees Discard only on OWN draft, not someone else draft', () => {
    const otherDraft = {
      id: 310,
      itemType: 'document',
      created_by: 2,
      status: 'draft'
    };
    const ownDraft = {
      id: 311,
      itemType: 'document',
      created_by: 1,
      status: 'draft'
    };

    useAuth.mockReturnValue({
      user: { id: 1, role: 'admin', permissions: ['users.manage', 'documents.view', 'documents.edit', 'documents.delete'] }
    });
    const { rerender } = render(<ActionMenu item={otherDraft} activeTab="In Progress" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));
    expect(screen.getByText('Edit')).toBeInTheDocument();
    expect(screen.queryByText('Discard')).not.toBeInTheDocument();

    rerender(<ActionMenu item={ownDraft} activeTab="In Progress" onAction={onAction} />);
    expect(screen.getByText('Edit')).toBeInTheDocument();
    expect(screen.getByText('Discard')).toBeInTheDocument();
  });

  test('enforces template RBAC toggles for view, edit, delete_draft (pull back), obsolete, review, and approve', () => {
    // 1. Author with templates.delete_draft sees Unsubmit / Discard; without it sees neither
    const pendingTemplate = {
      id: 401,
      itemType: 'template',
      created_by: 10,
      status: 'pending_review',
      template_approvers: JSON.stringify({
        reviewers: [{ userId: 20, email: 'rev@x.com', status: 'pending' }],
        approvers: []
      })
    };

    useAuth.mockReturnValue({
      user: { id: 10, role: 'author', permissions: ['templates.view', 'templates.delete_draft'] }
    });
    const { rerender } = render(<ActionMenu item={pendingTemplate} activeTab="In Progress" onAction={onAction} />);
    fireEvent.click(screen.getByTitle('More Actions'));
    expect(screen.getByText('Unsubmit')).toBeInTheDocument();

    useAuth.mockReturnValue({
      user: { id: 10, role: 'author', permissions: ['templates.view'] }
    });
    rerender(<ActionMenu item={pendingTemplate} activeTab="In Progress" onAction={onAction} />);
    expect(screen.queryByText('Unsubmit')).not.toBeInTheDocument();

    // 2. Assigned reviewer loses Review when templates.review is revoked
    useAuth.mockReturnValue({
      user: { id: 20, role: 'reviewer', email: 'rev@x.com', permissions: ['templates.view'] }
    });
    rerender(<ActionMenu item={pendingTemplate} activeTab="In Progress" onAction={onAction} />);
    expect(screen.queryByText('Review')).not.toBeInTheDocument();
    expect(screen.getByText('View')).toBeInTheDocument();

    // 3. Author on published template sees Archive only when templates.obsolete is granted
    const publishedTemplate = {
      id: 402,
      itemType: 'template',
      created_by: 10,
      status: 'published'
    };
    useAuth.mockReturnValue({
      user: { id: 10, role: 'author', permissions: ['templates.view', 'templates.obsolete'] }
    });
    rerender(<ActionMenu item={publishedTemplate} activeTab="Published" onAction={onAction} />);
    expect(screen.getByText('Archive')).toBeInTheDocument();

    useAuth.mockReturnValue({
      user: { id: 10, role: 'author', permissions: ['templates.view'] }
    });
    rerender(<ActionMenu item={publishedTemplate} activeTab="Published" onAction={onAction} />);
    expect(screen.queryByText('Archive')).not.toBeInTheDocument();
  });
});

