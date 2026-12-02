import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import apiClient from '../../api/apiClient';
import { useAuth } from '../authService';
import ProtectedRoute from '../ProtectedRoute';
import AttachmentsTab from '../../components/documentReview/tabs/AttachmentsTab';
import { canAccessDocumentFiles, canViewHubDocuments } from '../permissions';

jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

jest.mock('../authService', () => ({
  useAuth: jest.fn(),
}));

jest.mock('react-router-dom', () => ({
  Navigate: ({ to }) => <div>Redirect:{to}</div>,
  useLocation: () => ({ pathname: '/document/doc-1' }),
  useNavigate: () => jest.fn(),
}));

describe('Default RBAC scoped document access and AttachmentsTab permission behavior', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('canViewHubDocuments allows default Auditor and Consultant without granting non-scoped roles', () => {
    const auditor = {
      id: 10, role: 'viewer', accessLevel: { key: 'temporary_view', name: 'Auditor' },
      permissions: ['documents.file_access'],
    };
    const consultant = {
      id: 11, role: 'viewer', accessLevel: { key: 'consultant', name: 'Consultant' },
      permissions: ['documents.review', 'documents.comment', 'documents.approve'],
    };
    const revokedConsultant = {
      id: 12, role: 'viewer', accessLevel: { key: 'consultant', name: 'Consultant' },
      permissions: [],
    };
    const student = {
      id: 13, role: 'viewer', accessLevel: { key: 'student', name: 'Student' },
      permissions: ['training.classes'],
    };
    const author = {
      id: 14, role: 'author', accessLevel: { key: 'author', name: 'Author' },
      permissions: ['documents.view', 'documents.create', 'documents.edit'],
    };

    expect(canViewHubDocuments(auditor)).toBe(true);
    expect(canAccessDocumentFiles(auditor)).toBe(true);

    expect(canViewHubDocuments(consultant)).toBe(true);
    expect(canAccessDocumentFiles(consultant)).toBe(false);

    expect(canViewHubDocuments(revokedConsultant)).toBe(false);
    expect(canViewHubDocuments(student)).toBe(false);

    expect(canViewHubDocuments(author)).toBe(true);
    expect(canAccessDocumentFiles(author)).toBe(false);
  });

  test('ProtectedRoute with allowCheck allows Consultant/Auditor and blocks Student', () => {
    useAuth.mockReturnValue({
      isAuthenticated: true,
      loading: false,
      user: {
        id: 11, role: 'viewer', accessLevel: { key: 'consultant', name: 'Consultant' },
        permissions: ['documents.review', 'documents.comment', 'documents.approve'],
      },
    });
    const { rerender } = render(
      <ProtectedRoute allowCheck={canViewHubDocuments}>
        <div>Document Hub Content</div>
      </ProtectedRoute>
    );
    expect(screen.getByText('Document Hub Content')).toBeInTheDocument();

    useAuth.mockReturnValue({
      isAuthenticated: true,
      loading: false,
      user: {
        id: 13, role: 'viewer', accessLevel: { key: 'student', name: 'Student' },
        permissions: ['training.classes'],
      },
    });
    rerender(
      <ProtectedRoute allowCheck={canViewHubDocuments}>
        <div>Document Hub Content</div>
      </ProtectedRoute>
    );
    expect(screen.getByText(/Access Restricted \(403\)/i)).toBeInTheDocument();
  });

  test('AttachmentsTab skips attachment fetch and avoids error toasts when canAccessFiles is false', () => {
    render(
      <AttachmentsTab
        associationType="document"
        associationId="doc-1"
        canEdit={false}
        canAccessFiles={false}
      />
    );
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(screen.getByText('File (Document) Access permission is required to view attachments.')).toBeInTheDocument();
  });
});
