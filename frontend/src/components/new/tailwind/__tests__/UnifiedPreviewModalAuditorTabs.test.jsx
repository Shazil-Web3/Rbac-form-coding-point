import React from 'react';
import { render, screen } from '@testing-library/react';
import UnifiedPreviewModal from '../UnifiedPreviewModal';

jest.mock('../../../../utils/authService', () => ({
  useAuth: () => ({
    user: {
      id: 5,
      role: 'viewer',
      accessLevel: { key: 'temporary_view', name: 'Auditor' },
      permissions: ['documents.file_access'],
    },
  }),
}));

jest.mock('../../../../api/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(() => Promise.resolve({ data: { document_id: 'doc-pub-a', title: 'Published Doc A', status: 'published' } })),
  },
}));

jest.mock('../../../../api/audit', () => ({
  getDocumentAuditHistory: jest.fn(() =>
    Promise.resolve({
      document: { document_id: 'doc-pub-a', title: 'Published Doc A', version: 1, status: 'published' },
      history: [],
      sequence: { ok: true, missing: [] },
    })
  ),
}));

jest.mock('../UnifiedPreviewModal/PreviewLeftPane', () => () => <div data-testid="left-pane" />);
jest.mock('../UnifiedPreviewModal/PreviewStatusBanner', () => () => <div data-testid="status-banner" />);
jest.mock('../UnifiedPreviewModal/tabs/ContentTab', () => () => <div data-testid="tab-content" />);
jest.mock('../UnifiedPreviewModal/tabs/WorkflowTab', () => () => <div data-testid="tab-workflow" />);
jest.mock('../UnifiedPreviewModal/tabs/ReferencesTab', () => () => <div data-testid="tab-references" />);
jest.mock('../UnifiedPreviewModal/tabs/NotesTab', () => () => <div data-testid="tab-notes" />);
jest.mock('../UnifiedPreviewModal/tabs/OverviewTab', () => () => <div data-testid="tab-overview" />);
jest.mock('../../../documentReview/tabs/DocumentRevisionHistoryTab', () => () => <div data-testid="tab-rev-history" />);

describe('UnifiedPreviewModal Auditor (temporary_view) tabs', () => {
  test('shows Content, Rev History, Reference, and Approver tabs only for Auditor on a published document', async () => {
    render(
      <UnifiedPreviewModal
        visible={true}
        item={{
          id: 'doc-pub-a',
          document_id: 'doc-pub-a',
          itemType: 'document',
          title: 'Published Doc A',
          status: 'published',
        }}
        onClose={jest.fn()}
      />
    );

    expect(await screen.findByText('Content')).toBeInTheDocument();
    expect(screen.getByText('Rev History')).toBeInTheDocument();
    expect(screen.getByText('Reference')).toBeInTheDocument();
    expect(screen.getByText('Approver')).toBeInTheDocument();
    expect(screen.queryByText('Overview')).not.toBeInTheDocument();
    expect(screen.queryByText('Notes')).not.toBeInTheDocument();
  });
});
