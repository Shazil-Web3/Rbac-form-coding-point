import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { RbacDashboardContent } from '../RbacDashboardPage';
import {
  getMyRbac,
  getRbacMatrix,
  listRbacOrganizations,
  listRbacPermissions,
} from '../../../../api/rbac';

jest.mock('../../../../api/rbac', () => ({
  assignUserRbacRole: jest.fn(),
  createRbacRole: jest.fn(),
  getMyRbac: jest.fn(),
  getRbacMatrix: jest.fn(),
  getUserRbacRoles: jest.fn(),
  listRbacOrganizations: jest.fn(),
  listRbacPermissions: jest.fn(),
  listRbacUsers: jest.fn(),
  removeUserRbacRole: jest.fn(),
  revertRbacToDefault: jest.fn(),
  setRbacRolePermissions: jest.fn(),
}));

jest.mock('../../../../api/users', () => ({
  editOrgMember: jest.fn(),
  listDepartments: jest.fn(),
  listOrgMembers: jest.fn(),
  listSites: jest.fn(),
}));

jest.mock('../../../../api/documents', () => ({
  getAllDocs: jest.fn(),
  getDocumentById: jest.fn(),
  getPublishedDocuments: jest.fn(),
}));

jest.mock('../../../../components/new/tailwind/MainLayout', () => ({
  __esModule: true,
  default: ({ children }) => <main>{children}</main>,
}));

describe('RbacDashboardContent matrix group expansion', () => {
  beforeEach(() => {
    localStorage.clear();
    getRbacMatrix.mockResolvedValue({
      roles: [
        { id: 1, role_key: 'org_admin', name: 'Admin', is_system: true },
        { id: 2, role_key: 'author', name: 'Author', is_system: true },
      ],
      rows: [
        {
          key: 'create_personal_account',
          group: 'ACCESS',
          label: 'Create Personal Account',
          category: 'System Level',
          detail: 'Self-signup / personal account creation',
          permissions: ['users.create_personal_account'],
        },
        {
          key: 'audit_trail',
          group: 'ACCESS',
          label: 'Audit Trail',
          category: 'Analytics & Access',
          detail: 'View the audit trail',
          permissions: ['audit.view'],
        },
      ],
      permissionsByRole: {
        org_admin: ['users.create_personal_account', 'audit.view'],
        author: ['users.create_personal_account'],
      },
    });
    listRbacPermissions.mockResolvedValue([]);
    getMyRbac.mockResolvedValue({
      role: 'super_admin',
      isSuperAdmin: true,
      permissions: ['access_levels.manage'],
    });
    listRbacOrganizations.mockResolvedValue([]);
  });

  it('expands a group list without a vertical scroll container or max-height cap', async () => {
    const { container } = render(<RbacDashboardContent />);

    const groupLabel = await screen.findByText(/GROUP 1 — ACCESS/i);
    const groupButton = groupLabel.closest('button');
    expect(groupButton).not.toBeNull();
    expect(groupButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Create Personal Account')).not.toBeInTheDocument();

    fireEvent.click(groupButton);

    expect(groupButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Create Personal Account')).toBeInTheDocument();
    expect(screen.getByText('Audit Trail')).toBeInTheDocument();

    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    const tableWrapper = table.parentElement;
    expect(tableWrapper).not.toBeNull();
    expect(tableWrapper).toHaveClass('overflow-x-auto', 'overflow-y-hidden');
    expect(tableWrapper).not.toHaveClass('max-h-[70vh]', 'overflow-auto');
  });

  it('pins the Feature / Capabilities and role header bar when scrolling down the matrix', async () => {
    const { container } = render(<main><RbacDashboardContent /></main>);
    await screen.findByText(/GROUP 1 — ACCESS/i);

    const mainEl = container.querySelector('main');
    const tableEl = container.querySelector('table');
    const cardEl = tableEl.parentElement.parentElement;
    mainEl.getBoundingClientRect = () => ({ top: 64, left: 70, width: 1200, bottom: 800, right: 1270, height: 736 });
    cardEl.getBoundingClientRect = () => ({ top: 20, left: 100, width: 1100, bottom: 900, right: 1200, height: 880 });
    tableEl.getBoundingClientRect = () => ({ top: 50, left: 100, width: 1100, bottom: 900, right: 1200, height: 850 });

    fireEvent.scroll(mainEl);

    const sticky = await screen.findByTestId('rbac-sticky-header');
    expect(sticky).toHaveStyle({ top: '64px', left: '100px', width: '1100px' });
    expect(sticky).toHaveTextContent('Feature / Capabilities');
    expect(sticky).toHaveTextContent('Admin');
    expect(sticky).toHaveTextContent('Author');
  });
});
