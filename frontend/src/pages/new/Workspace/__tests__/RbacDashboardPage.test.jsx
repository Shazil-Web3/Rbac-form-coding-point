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
  default: ({ children }) => <div>{children}</div>,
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
});
