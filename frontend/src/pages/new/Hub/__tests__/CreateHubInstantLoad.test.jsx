import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import CreateDocumentHub from '../CreateDocumentHub';
import CreateTemplateHub from '../CreateTemplateHub';
import { useAuth } from '../../../../utils/authService';
import { cachedGet } from '../../../../api/cachedGet';
import { listDepartments } from '../../../../api/users';
import { listCategories, listTemplates } from '../../../../api/templates';
import { checkObsoleteReferences } from '../../../../api/references';

jest.mock('../../../../utils/authService', () => ({
  useAuth: jest.fn(),
}));

let mockSearchParams = new URLSearchParams();
jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
  useSearchParams: () => [mockSearchParams],
}));

jest.mock('../../../../components/new/tailwind/MainLayout', () => ({
  __esModule: true,
  default: ({ children }) => <div>{children}</div>,
}));

jest.mock('../../../../components/Home/components/Dashboard/Documents/CreateDocument', () => ({
  __esModule: true,
  default: () => <div data-testid="create-document-editor">CreateDocumentMounted</div>,
}));

jest.mock('../../../../components/Home/components/Dashboard/Templates/CreateTemplate/CreateTemplateContainer', () => ({
  __esModule: true,
  default: () => <div data-testid="create-template-editor">CreateTemplateMounted</div>,
}));

jest.mock('../../../../api/cachedGet', () => ({
  cachedGet: jest.fn(),
  invalidateCachedGet: jest.fn(),
}));

jest.mock('../../../../api/users', () => ({
  listDepartments: jest.fn(),
  listOrgMembers: jest.fn(),
}));

jest.mock('../../../../api/templates', () => ({
  listCategories: jest.fn(),
  listTemplates: jest.fn(),
}));

jest.mock('../../../../api/references', () => ({
  checkObsoleteReferences: jest.fn().mockResolvedValue({ success: true, hasObsolete: false, obsoleteDocuments: [] }),
}));

describe('CreateDocumentHub and CreateTemplateHub non-blocking load', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    useAuth.mockReturnValue({
      user: { id: 1, organization_id: 1, role: 'admin' },
    });
  });

  it('renders CreateDocument immediately without waiting on background lists for blank new documents', async () => {
    // Keep background fetches pending to prove the editor does not block on them.
    cachedGet.mockImplementation(() => new Promise(() => {}));
    listDepartments.mockImplementation(() => new Promise(() => {}));
    listTemplates.mockImplementation(() => new Promise(() => {}));

    render(<CreateDocumentHub />);

    expect(screen.getByTestId('create-document-editor')).toBeInTheDocument();
    expect(screen.queryByText(/Loading document editor/i)).not.toBeInTheDocument();

    // Wait past the 400ms obsolete-reference debounce and ensure no empty check was sent.
    await waitFor(
      () => {
        expect(checkObsoleteReferences).not.toHaveBeenCalled();
      },
      { timeout: 600 }
    );
  });

  it('renders CreateTemplateContainer immediately without waiting on background lists for new templates', () => {
    cachedGet.mockImplementation(() => new Promise(() => {}));
    listCategories.mockImplementation(() => new Promise(() => {}));
    listDepartments.mockImplementation(() => new Promise(() => {}));
    listTemplates.mockImplementation(() => new Promise(() => {}));

    render(<CreateTemplateHub />);

    expect(screen.getByTestId('create-template-editor')).toBeInTheDocument();
    expect(screen.queryByText(/Loading template editor/i)).not.toBeInTheDocument();
  });
});
