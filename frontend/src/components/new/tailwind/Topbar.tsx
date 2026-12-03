/**
 * @file Topbar.tsx
 * @description Persistent top header navigation containing global search, logo, and mock user switcher dropdown
 * @dependencies react, useAuth
 * @author Codegen
 */

import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../utils/authService';
import { cachedGet } from '../../../api/cachedGet';
import type { UserRole } from '../../../types';

// A row of GET /api/users: only the fields the development-only "Permissions Actor" dropdown reads.
interface OrganizationUser {
  id: number;
  email: string;
  first_name?: string;
  last_name?: string;
  role?: UserRole;
  department?: string | null;
  organization_id?: number;
  orgId?: number;
  org_id?: number;
  template_approver?: 'yes' | 'no';
  rbac_role_key?: string | null;
  rbac_role_name?: string | null;
  is_auditor?: boolean;
  is_consultant?: boolean;
}

interface TopbarProps {
  title?: string;
  user?: { name?: string; imageUrl?: string } | null;
  onMenuToggle?: () => void;
  searchVal?: string;
  onSearchChange?: ((value: string) => void) | null;
  showSearch?: boolean;
}

export default function Topbar({ title, user, onMenuToggle, searchVal, onSearchChange, showSearch = true }: TopbarProps) {
  const isDev = process.env.NODE_ENV === 'development';
  const { mockUserOverride, setMockUserOverride, realUser } = useAuth();
  const [orgUsers, setOrgUsers] = useState<OrganizationUser[]>([]);

  useEffect(() => {
    if (!isDev) return;
    let isMounted = true;
    const fetchUsers = async () => {
      try {
        // Asked as the really logged-in user (not as the current actor): a Consultant / Auditor actor may not read the
        // user list, and an empty list left no way back to Admin in this dropdown.
        const data = await cachedGet('/api/users', { headers: { 'X-Skip-Mock-User': '1' } }, { cacheKey: 'users:real' });
        const list = Array.isArray(data) ? data : (data?.data || []);
        if (isMounted) {
          setOrgUsers(list);
        }
      } catch (err) {
        console.warn('Could not fetch org users for Permissions Actor dropdown:', err);
      }
    };
    fetchUsers();
    return () => { isMounted = false; };
  }, [isDev]);

  // Label of one person in the dropdown, e.g. "Admin: Daniel AI (daniel@x.com)".
  const describeActor = (role?: string | null, firstName?: string | null, lastName?: string | null, email?: string | null) => {
    const fullName = `${firstName || ''} ${lastName || ''}`.trim() || email || 'User';
    const roleName = role ? role.charAt(0).toUpperCase() + role.slice(1) : 'Member';
    return `${roleName}: ${fullName} (${email || ''})`;
  };

  // The really logged-in user is already the first entry ("real_user"), so the same person must not appear a
  // second time in the list of organisation users (that showed two "Admin" entries).
  const realUserId = realUser?.id ?? realUser?.userId;
  const realUserEmail = (realUser?.email || '').toLowerCase();
  const isRealUser = (u: OrganizationUser) =>
    (realUserId !== undefined && String(u.id) === String(realUserId)) ||
    Boolean(realUserEmail && u.email && u.email.toLowerCase() === realUserEmail);

  // Format dynamic actor options from DB
  const actorOptions = isDev ? [
    {
      label: realUser
        ? describeActor(realUser.role, realUser.first_name ?? realUser.firstName, realUser.last_name ?? realUser.lastName, realUser.email)
        : 'Real User',
      value: 'real_user',
      user: null
    },
    ...orgUsers.filter(u => !isRealUser(u)).map(u => {
      const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.email;
      const resolvedKey = u.is_auditor ? 'temporary_view' : (u.is_consultant ? 'consultant' : u.rbac_role_key);
      const resolvedLabel = u.is_auditor ? 'Auditor' : (u.is_consultant ? 'Consultant' : (u.rbac_role_name || u.role));
      return {
        label: describeActor(resolvedLabel, u.first_name, u.last_name, u.email),
        value: String(u.id),
        user: {
          id: u.id,
          userId: u.id,
          name: fullName,
          firstName: u.first_name || '',
          lastName: u.last_name || '',
          username: (u.email || '').split('@')[0],
          role: u.role || 'viewer',
          department: u.department || null,
          email: u.email,
          organization_id: u.organization_id || u.orgId || u.org_id,
          template_approver: u.template_approver || 'no',
          ...((resolvedKey === 'temporary_view' || resolvedKey === 'consultant')
            ? { accessLevel: { key: resolvedKey, name: resolvedLabel || '' } }
            : {})
        }
      };
    })
  ] : [];

  const currentSelectedValue = (isDev && mockUserOverride) ? String(mockUserOverride.id) : 'real_user';

  const handleRoleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (!isDev) return;
    const val = e.target.value;
    if (val === 'real_user') {
      setMockUserOverride(null);
    } else {
      const match = actorOptions.find(opt => opt.value === val);
      if (match) {
        setMockUserOverride(match.user);
      }
    }
  };

  return (
    <header className="flex justify-between items-center h-[60px] w-full px-gutter bg-surface-container-lowest border-b border-blue-700 border-outline-variant shadow-sm z-30 flex-shrink-0 select-none">
      {/* Left items: menu toggle and relocated Logo + App name from Sidebar */}
      <div className="flex items-center gap-3">
        <button
          onClick={onMenuToggle}
          className="md:hidden text-on-surface-variant flex items-center justify-center p-1 rounded hover:bg-surface-container-high transition-colors"
          title="Toggle Navigation Menu"
        >
          <span className="material-symbols-outlined">menu</span>
        </button>

        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-blue-700 text-white flex items-center justify-center font-bold shadow-sm">
            <span className="material-symbols-outlined" style={{ fontSize: '20px' }}>description</span>
          </div>
          <div className="flex flex-col">
            <h1 className="text-[14px] font-extrabold text-blue-600 leading-none tracking-tight">ProDoc Admin Hub</h1>
            <span className="text-[9px] font-bold text-on-surface-variant leading-none mt-0.5">Enterprise Tier</span>
          </div>
        </div>
      </div>

      {/* Middle items: global app-wide quick search input formatted to match theme */}
      {showSearch && (
        <div className="flex-1 max-w-md mx-8">
          <div className="relative w-full">
            <span className="text-slate-700 material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant/40 text-[18px]">
              search
            </span>
            <input
              className="border-blue-700 w-full pl-10 pr-4 py-2 border border-outline-variant rounded-full bg-surface-container-low text-on-surface text-xs font-semibold placeholder-on-surface-variant/40 focus:outline-none focus:ring-2 focus:ring-blue-600/10 focus:border-blue-600 transition-all shadow-sm hover:border-outline-variant"
              placeholder="Search documents, templates, categories..."
              type="text"
              value={searchVal || ''}
              onChange={(e) => onSearchChange && onSearchChange(e.target.value)}
            />
          </div>
        </div>
      )}

      {/* Right items: mock switcher (development only) and user profile avatar status */}
      <div className="flex items-center gap-4">
        
        {/* Development Permissions Simulator switcher pill */}
        {isDev && user && (
          <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-1 text-xs shadow-sm">
            <span className="material-symbols-outlined text-[16px] text-amber-700 flex items-center">shield_person</span>
            <span className="font-bold hidden sm:inline">Permissions Actor:</span>
            <select
              value={currentSelectedValue}
              onChange={handleRoleChange}
              className="bg-transparent font-extrabold border-none outline-none cursor-pointer focus:ring-0 text-xs py-0 pl-0.5 pr-5 max-w-[240px] truncate"
            >
              {actorOptions.map((opt) => (
                <option key={opt.value} value={opt.value} className="text-on-surface bg-surface text-xs font-semibold">
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {user && (
          <div className="flex items-center gap-2">
            <span className="hidden md:inline text-xs font-semibold text-on-surface-variant">
              {user.name || 'User'}
            </span>
            <div className="w-8 h-8 rounded-full bg-secondary-container overflow-hidden border border-outline-variant flex-shrink-0">
              {user.imageUrl ? (
                <img alt={`${user.name || 'User'} profile avatar`} className="w-full h-full object-cover" src={user.imageUrl} />
              ) : (
                <div className="w-full h-full bg-primary-fixed text-on-primary-fixed-variant flex items-center justify-center font-bold text-xs">
                  {(user.name || 'U').charAt(0).toUpperCase()}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}


