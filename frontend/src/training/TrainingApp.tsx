import React, { useEffect, useMemo, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from '../utils/authService';
import apiClient from '../api/apiClient';
import { TrainingContext } from './context';
import { trainingService, useTrainingState } from './store';
// Loads the shared Matrix/Library/Catalog store (one data source + one Trash for the 3 client tabs).
import { hydrate as hydrateMatrixCatalog } from '../lms/matrixCatalogStore';

import UsersRoles from './pages/admin/UsersRoles';
import Reports from './pages/admin/Reports';
import NumberingRules from './pages/admin/NumberingRules';
import RecordsTab from './pages/RecordsTab';
import LmsPage from '../lms/LmsPage';
import LmsAdminContent from '../lms/pages/AdminContent';
import LmsAdminClassLibrary from '../lms/pages/AdminClassLibrary';
import LmsAdminClassDetail from '../lms/pages/AdminClassDetail';
// Matrix tab the client asked for (project version, shares the store with Library + Catalog).
import LmsAdminMatrixBoard from '../lms/pages/AdminMatrixBoard';
import LmsQuizBuilder from '../lms/pages/QuizBuilder';
import LmsManagerTasks from '../lms/pages/ManagerTasks';
// Dashboard / manager / employee / assignment screens from the project (newer than the old Mango pages).
// Users & Roles stays on Mango's own RBAC-aware page (UsersRoles).
import LmsDashboard from '../lms/pages/Dashboard';
import LmsMyTraining from '../lms/pages/MyTraining';
import LmsElectives from '../lms/pages/Electives';
import LmsTakeClass from '../lms/pages/TakeClass';
import LmsTakeQuiz from '../lms/pages/TakeQuiz';
import LmsManagerAssign from '../lms/pages/ManagerAssign';
import LmsManagerMonitor from '../lms/pages/ManagerMonitor';
import LmsAdminAssignments from '../lms/pages/AdminAssignments';
import type { TrainingRole } from './trainingTypes';

/** One sidebar link of the training module. */
interface NavItem {
  to: string;
  label: string;
  icon: string;
}

const NAV: Record<TrainingRole, NavItem[]> = {
  administrator: [
    { to: 'dashboard', label: 'Dashboard', icon: 'space_dashboard' },
    { to: 'catalog', label: 'Content Catalog', icon: 'account_tree' },
    { to: 'library', label: 'Class Library', icon: 'local_library' },
    { to: 'users', label: 'Users & Roles', icon: 'group' },
    { to: 'assignments', label: 'Assignments', icon: 'event_available' },
    { to: 'tasks', label: 'Tasks', icon: 'checklist' },
    { to: 'matrix-board', label: 'Matrix', icon: 'grid_on' },
    { to: 'reports', label: 'Reports', icon: 'assessment' },
    { to: 'records', label: 'Records', icon: 'badge' },
    { to: 'numbering', label: 'Numbering Rules', icon: 'tag' },
  ],
  manager: [
    { to: 'dashboard', label: 'Dashboard', icon: 'space_dashboard' },
    { to: 'assign', label: 'Assign Training', icon: 'assignment_add' },
    { to: 'monitor', label: 'Monitor Progress', icon: 'bar_chart' },
    { to: 'tasks', label: 'Tasks', icon: 'checklist' },
    { to: 'reports', label: 'Reports', icon: 'assessment' },
    { to: 'records', label: 'Records', icon: 'badge' },
  ],
  employee: [
    { to: 'dashboard', label: 'Dashboard', icon: 'space_dashboard' },
    { to: 'my-training', label: 'My Training', icon: 'menu_book' },
    { to: 'electives', label: 'Browse Electives', icon: 'explore' },
    { to: 'records', label: 'Records', icon: 'badge' },
  ],
};

// Instant client-side guess so the sidebar renders immediately; /api/training/me/role
// (source of truth, matches the server's role-guard middleware) overwrites it once it loads.
const roleFromSiteUser = (siteRole: string): TrainingRole => {
  if (siteRole === 'admin') return 'administrator';
  if (siteRole === 'project_manager') return 'manager';
  return 'employee';
};

function RoutesForRole({ role }: { role: TrainingRole }) {
  if (role === 'administrator') {
    return (
      <Routes>
        <Route path="dashboard" element={<LmsPage><LmsDashboard /></LmsPage>} />
        <Route path="catalog" element={<LmsPage><LmsAdminContent /></LmsPage>} />
        <Route path="library" element={<LmsPage><LmsAdminClassLibrary /></LmsPage>} />
        <Route path="matrix-board" element={<LmsPage><LmsAdminMatrixBoard /></LmsPage>} />
        <Route path="tasks" element={<LmsPage><LmsManagerTasks /></LmsPage>} />
        <Route path="class/:classId" element={<LmsPage><LmsAdminClassDetail /></LmsPage>} />
        <Route path="quiz/:classId" element={<LmsPage><LmsQuizBuilder /></LmsPage>} />
        <Route path="users" element={<UsersRoles />} />
        <Route path="assignments" element={<LmsPage><LmsAdminAssignments /></LmsPage>} />
        <Route path="reports" element={<Reports />} />
        <Route path="records" element={<RecordsTab />} />
        <Route path="numbering" element={<NumberingRules />} />
        <Route path="*" element={<Navigate to="/training/dashboard" replace />} />
      </Routes>
    );
  }
  if (role === 'manager') {
    return (
      <Routes>
        <Route path="dashboard" element={<LmsPage><LmsDashboard /></LmsPage>} />
        <Route path="assign" element={<LmsPage><LmsManagerAssign /></LmsPage>} />
        <Route path="monitor" element={<LmsPage><LmsManagerMonitor /></LmsPage>} />
        <Route path="tasks" element={<LmsPage><LmsManagerTasks /></LmsPage>} />
        <Route path="reports" element={<Reports />} />
        <Route path="records" element={<RecordsTab />} />
        <Route path="*" element={<Navigate to="/training/dashboard" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="dashboard" element={<LmsPage><LmsDashboard /></LmsPage>} />
      <Route path="my-training" element={<LmsPage><LmsMyTraining /></LmsPage>} />
      <Route path="electives" element={<LmsPage><LmsElectives /></LmsPage>} />
      <Route path="class/:classId" element={<LmsPage><LmsTakeClass /></LmsPage>} />
      <Route path="quiz/:classId" element={<LmsPage><LmsTakeQuiz /></LmsPage>} />
      <Route path="records" element={<RecordsTab />} />
      <Route path="*" element={<Navigate to="/training/dashboard" replace />} />
    </Routes>
  );
}

export default function TrainingApp() {
  const { user } = useAuth();
  const navigate = useNavigate();
  useTrainingState();
  const [role, setRole] = useState<TrainingRole>(() => roleFromSiteUser((user?.role || '').toLowerCase()));
  const [ready, setReady] = useState(false);

  const currentUserId = user?.id || user?.userId;

  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    (async () => {
      let resolvedRole = roleFromSiteUser((user?.role || '').toLowerCase());
      try {
        const { data } = await apiClient.get('/api/training/me/role');
        if (data?.role) resolvedRole = data.role;
      } catch (error) {
        // Fall back to the client-side guess if the endpoint is unreachable.
      }
      if (cancelled) return;
      setRole(resolvedRole);
      await trainingService.hydrate(resolvedRole, currentUserId);
      await hydrateMatrixCatalog();
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUserId, user?.role]);

  const persona = useMemo(
    () => ({
      id: currentUserId !== undefined && currentUserId !== null ? String(currentUserId) : undefined,
      name: `${user?.first_name || ''} ${user?.last_name || ''}`.trim() || user?.email || 'You',
      email: user?.email || '',
    }),
    [currentUserId, user]
  );

  const nav = NAV[role];
  const roleLabel = { administrator: 'Administrator', manager: 'Manager', employee: 'Student' }[role];

  return (
    <TrainingContext.Provider value={{ role, persona }}>
      <div className="flex h-screen bg-slate-50 text-slate-900 [&_a]:no-underline">
        <aside className="hidden w-64 flex-none flex-col bg-[#12122b] text-white md:flex">
          <div className="flex items-center gap-3 px-5 py-6">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-600">
              <span className="material-symbols-outlined text-[22px]">school</span>
            </span>
            <div className="leading-tight">
              <div className="text-sm font-bold">Lumen Learn</div>
              <div className="text-xs text-slate-400">Training Management</div>
            </div>
          </div>

          <nav className="flex-1 space-y-1 px-3">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={`/training/${item.to}`}
                className={({ isActive }) =>
                  `flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${
                    isActive ? 'bg-violet-700 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`
                }
              >
                <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="border-t border-white/10 px-4 py-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-white/10 text-sm font-semibold uppercase">
                {persona.name.charAt(0)}
              </span>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-sm font-semibold">{persona.name}</div>
                <div className="text-xs text-slate-400">{roleLabel}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="mt-3 flex items-center gap-2 text-sm text-slate-400 transition hover:text-white"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              Back to main site
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 sm:px-6">
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 md:hidden"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              Main site
            </button>
            <button
              type="button"
              onClick={() => trainingService.hydrate(role, currentUserId!)}
              className="hidden items-center gap-1.5 text-xs text-slate-400 hover:text-slate-700 md:flex"
              title="Refresh training data"
            >
              <span className="material-symbols-outlined text-[16px]">restart_alt</span>
              Refresh
            </button>
            <div className="ml-auto flex items-center gap-2" role="group" aria-label="Your training role">
              <span className="rounded-full bg-violet-700 px-3.5 py-1.5 text-xs font-semibold text-white">{roleLabel}</span>
            </div>
          </header>

          <nav className="flex flex-none gap-1 overflow-x-auto border-b border-slate-200 bg-[#12122b] px-3 py-2 md:hidden">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={`/training/${item.to}`}
                className={({ isActive }) =>
                  `whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium ${isActive ? 'bg-violet-700 text-white' : 'text-slate-300'}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <main className="flex-1 overflow-y-auto">
            {ready ? <RoutesForRole role={role} key={role} /> : null}
          </main>
        </div>
      </div>
    </TrainingContext.Provider>
  );
}
