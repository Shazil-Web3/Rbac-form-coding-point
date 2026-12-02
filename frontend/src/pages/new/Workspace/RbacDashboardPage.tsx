import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Form, Input, InputNumber, message, Select, Spin } from 'antd';
import MainLayout from '../../../components/new/tailwind/MainLayout';
import {
  assignUserRbacRole,
  createRbacRole,
  getMyRbac,
  getRbacMatrix,
  removeUserRbacRole,
  getUserRbacRoles,
  listRbacOrganizations,
  listRbacPermissions,
  listRbacUsers,
  revertRbacToDefault,
  setRbacRolePermissions
} from '../../../api/rbac';
import { editOrgMember, listDepartments, listOrgMembers, listSites } from '../../../api/users';
import { getAllDocs, getDocumentById, getPublishedDocuments } from '../../../api/documents';
import {
  CONSULTANT_DOC_STATUSES,
  ConsultantDoubleCheckWarning,
  LEGACY_ROLE_BY_RBAC_ROLE_KEY,
  buildRoleSelectGroups,
} from '../../../components/shared/scopedRoles';

const RESTRICTED_KEYS = ['view_only', 'temporary_view', 'consultant'];
const LOCKED_ROLE_KEYS = ['super_admin'];

function isGranted(permissionList: any, group: any) {
  const granted = new Set(permissionList || []);
  return group.permissions.some((key: any) =>
    granted.has(key) || granted.has(`${key.split('.')[0]}.manage`)
  );
}

function samePermissions(a: any, b: any) {
  const left = new Set(a || []);
  const right = new Set(b || []);
  if (left.size !== right.size) return false;
  return [...left].every(key => right.has(key));
}

// Column order, short code and sub-text of the roles, as in the client's Rbac-Matrix-Temp-View design. Roles that are not
// listed here (custom roles) come after these.
const ROLE_DISPLAY: Record<string, { label?: string; short: string; sub: string }> = {
  system: { short: 'SYS', sub: 'SaaS owner / licence giver' },
  super_admin: { short: 'SA', sub: 'Creates sites London/Paris, numbering' },
  org_admin: { short: 'ADM', sub: 'Daily activity helping users in templates' },
  training_admin: { short: 'T-ADM', sub: 'Manages curriculum & training only' },
  review_approval: { label: 'Reviewer / Approver', short: 'APR', sub: 'Invited Only' },
  author: { short: 'AUTH', sub: '' },
  people_manager: { short: 'PEO', sub: '' },
  project_manager: { short: 'PM', sub: '' },
  view_only: { short: 'VIEW', sub: 'read-only permanent' },
  temporary_view: { short: 'AUD', sub: 'Auditor: assigned published docs, read-only' },
  consultant: { short: 'CON', sub: 'Consultant: assigned in-review docs only' },
  tech_support: { short: 'SUP', sub: 'Cross-org read-only support, time-boxed' },
  trainer: { short: 'TRN', sub: 'Training + assigned doc review' },
  student: { short: 'STU', sub: 'Training classes only' }
};
const ROLE_ORDER = Object.keys(ROLE_DISPLAY);

// The four groups of the matrix and their colours.
const GROUP_STYLE: Record<string, { label: string; icon: string; color: string; bg: string; border: string }> = {
  ACCESS: { label: 'GROUP 1 — ACCESS', icon: 'A', color: '#22c55e', bg: 'rgba(34,197,94,0.15)', border: 'rgba(34,197,94,0.3)' },
  TEMPLATE: { label: 'GROUP 2 — TEMPLATE', icon: 'T', color: '#3b82f6', bg: 'rgba(59,130,246,0.15)', border: 'rgba(59,130,246,0.3)' },
  DOCUMENT: { label: 'GROUP 3 — DOCUMENT', icon: 'D', color: '#a855f7', bg: 'rgba(168,85,247,0.15)', border: 'rgba(168,85,247,0.3)' },
  TRAINING: { label: 'GROUP 4 — TRAINING', icon: 'R', color: '#f97316', bg: 'rgba(249,115,22,0.15)', border: 'rgba(249,115,22,0.3)' }
};
const GROUP_ORDER = Object.keys(GROUP_STYLE);

// "Filter Matrix View" presets of the design; any single role can still be picked as well.
const ROLE_FILTER_PRESETS: Record<string, { label: string; roleKeys: string[] }> = {
  all: { label: 'View All Roles', roleKeys: [] },
  admin_tier: { label: 'Admin Tier Only', roleKeys: ['system', 'super_admin', 'org_admin', 'training_admin'] },
  reviewers_authors: { label: 'Reviewers & Authors', roleKeys: ['review_approval', 'author'] },
  read_only: { label: 'Read-Only', roleKeys: ['view_only', 'temporary_view'] }
};

function GrantedMark({ changed }: { changed?: boolean }) {
  return (
    <span className={`mx-auto flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#22c55e] shadow-[0_0_0_1px_rgba(34,197,94,0.2)] ${
      changed ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-[#0a0a0a]' : ''}`}
    >
      <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
        <path d="M2.5 6L5 8.5L9.5 3.5" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function DeniedMark({ risk, changed }: { risk?: boolean; changed?: boolean }) {
  return (
    <span className={`mx-auto block h-[18px] w-[18px] rounded-full border bg-transparent ${
      risk ? 'border-amber-400/70' : 'border-[#444]'} ${changed ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-[#0a0a0a]' : ''}`}
    />
  );
}

export function RbacDashboardContent() {
  const [matrix, setMatrix] = useState<any>(null);
  const [draft, setDraft] = useState<any>({});
  const [catalog, setCatalog] = useState<any[]>([]);
  const [myRbac, setMyRbac] = useState<any>(null);
  const [organizations, setOrganizations] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  // Collapsed matrix groups (collapsed by default, remembered across visits).
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('rbacGroupsCollapsed') || '{}');
    } catch (e) {
      return {};
    }
  });
  const isGroupCollapsed = (groupKey: string) => collapsedGroups[groupKey] !== false;
  const toggleGroupCollapsed = (groupKey: string) => {
    setCollapsedGroups((previous) => {
      const next = { ...previous, [groupKey]: !isGroupCollapsed(groupKey) };
      try {
        localStorage.setItem('rbacGroupsCollapsed', JSON.stringify(next));
      } catch (e) {}
      return next;
    });
  };
  // Assign-panel state: the Form owns checkbox values; the selected member drives prefill.
  const [assignMember, setAssignMember] = useState<any | null>(null);
  const [assignMemberRoles, setAssignMemberRoles] = useState<string[]>([]);
  const [assignDepartments, setAssignDepartments] = useState<any[]>([]);
  const [assignSites, setAssignSites] = useState<any[]>([]);
  const [assignPublishedDocs, setAssignPublishedDocs] = useState<any[]>([]);
  const [assignInReviewDocs, setAssignInReviewDocs] = useState<any[]>([]);
  const [assignDocWorkflows, setAssignDocWorkflows] = useState<Record<string, any>>({});
  const [roleFilter, setRoleFilter] = useState('all');
  const [perspective, setPerspective] = useState('standard');
  // System roles (system + super admin) stay hidden behind this toggle.
  const [showSystemRoles, setShowSystemRoles] = useState(false);
  const [loading, setLoading] = useState(true);
  const matrixCardRef = useRef<HTMLDivElement>(null);
  const tableWrapperRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const theadRef = useRef<HTMLTableSectionElement>(null);
  const stickyOverlayRef = useRef<HTMLDivElement>(null);
  const stickyInnerRef = useRef<HTMLDivElement>(null);
  const [stickyHeader, setStickyHeader] = useState<{
    visible: boolean;
    top: number;
    left: number;
    width: number;
    colWidths: number[];
  }>({ visible: false, top: 0, left: 0, width: 0, colWidths: [] });
  // Why the page could not be loaded (for example 403: only a Super Admin may open it), shown instead of a spinner.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingMatrix, setSavingMatrix] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [createForm] = Form.useForm();
  const [assignForm] = Form.useForm();
  // Assign-panel checkbox state lives in the Form; useWatch drives the conditional sections.
  const watchedAssignRoles: string[] = Form.useWatch('roleKeys', assignForm) || [];
  const watchedAssignConsultantDocs: string[] = Form.useWatch('consultantDocs', assignForm) || [];
  const assignIsAuditor = watchedAssignRoles.includes('temporary_view');
  const assignIsConsultant = watchedAssignRoles.includes('consultant');
  const applyMatrix = (matrixData: any) => {
    setMatrix(matrixData);
    setDraft(JSON.parse(JSON.stringify(matrixData.permissionsByRole || {})));
  };

  const loadAll = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [matrixData, permissionData, me, orgs] = await Promise.all([
        getRbacMatrix(),
        listRbacPermissions(),
        getMyRbac(),
        listRbacOrganizations()
      ]);
      applyMatrix(matrixData);
      setCatalog(permissionData);
      setMyRbac(me);
      setOrganizations(orgs);
    } catch (error: any) {
      const denied = error.response?.status === 403;
      setLoadError(denied
        ? 'You do not have permission to open the RBAC matrix. Only a Super Admin can. Add your email to SUPER_ADMIN_EMAILS in the backend .env, restart the backend and log in with that email.'
        : (error.response?.data?.error || 'Unable to load RBAC data.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadAll(); }, []);

  const orderedRoles = useMemo(() => {
    if (!matrix) return [];
    const position = (role: any) => {
      const index = ROLE_ORDER.indexOf(role.role_key);
      return index === -1 ? ROLE_ORDER.length : index;
    };
    return [...matrix.roles].sort((left: any, right: any) => position(left) - position(right));
  }, [matrix]);

  const visibleRoles = useMemo(() => {
    const withoutSystem = orderedRoles.filter((role: any) => {
      if (role.role_key === 'system') return showSystemRoles;
      if (role.role_key === 'super_admin') return showSystemRoles && !!myRbac?.isSuperAdmin;
      return true;
    });
    const preset = ROLE_FILTER_PRESETS[roleFilter];
    if (roleFilter === 'all') return withoutSystem;
    if (preset) return withoutSystem.filter((role: any) => preset.roleKeys.includes(role.role_key));
    return withoutSystem.filter((role: any) => String(role.id) === String(roleFilter));
  }, [orderedRoles, roleFilter, showSystemRoles, myRbac]);

  // Keep the Feature / Capabilities + Role columns bar pinned under the MainLayout header while scrolling the matrix.
  // Updates position directly via rAF (no React re-render per scroll frame) and clamps smoothly at the bottom of the matrix.
  useEffect(() => {
    const cardEl = matrixCardRef.current;
    const scrollEl = cardEl?.closest('main') as HTMLElement | null;
    if (!cardEl || !scrollEl) return;

    let rafId: number | null = null;
    let lastVisible = false;
    let cachedColWidths: number[] = [];
    let cachedWidth = 0;

    const measureColumns = () => {
      const ths = theadRef.current?.querySelectorAll('tr > th');
      cachedColWidths = ths ? Array.from(ths).map((th) => th.getBoundingClientRect().width) : [];
      cachedWidth = cardEl.getBoundingClientRect().width;
    };

    const updateStickyPosition = (remeasure = false) => {
      if (remeasure || cachedColWidths.length === 0) measureColumns();
      const cardRect = cardEl.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      const tableRect = tableRef.current?.getBoundingClientRect();
      const stickyHeight = stickyOverlayRef.current?.getBoundingClientRect().height
        || ((theadRef.current?.getBoundingClientRect().height || 0) + 38);
      const nextVisible =
        cardRect.top < scrollRect.top &&
        Boolean(tableRect && tableRect.bottom > scrollRect.top + 8);
      const clampedTop = tableRect
        ? Math.min(scrollRect.top, tableRect.bottom - stickyHeight)
        : scrollRect.top;

      if (stickyOverlayRef.current) {
        stickyOverlayRef.current.style.top = `${clampedTop}px`;
        stickyOverlayRef.current.style.left = `${cardRect.left}px`;
        stickyOverlayRef.current.style.width = `${cardRect.width}px`;
      }
      if (stickyInnerRef.current && tableWrapperRef.current) {
        stickyInnerRef.current.scrollLeft = tableWrapperRef.current.scrollLeft;
      }

      if (nextVisible !== lastVisible || remeasure) {
        lastVisible = nextVisible;
        setStickyHeader((prev) => {
          const sameCols =
            prev.colWidths.length === cachedColWidths.length &&
            prev.colWidths.every((w, i) => Math.abs(w - cachedColWidths[i]) < 0.5);
          if (
            prev.visible === nextVisible &&
            Math.abs(prev.top - clampedTop) < 0.5 &&
            Math.abs(prev.left - cardRect.left) < 0.5 &&
            Math.abs(prev.width - cachedWidth) < 0.5 &&
            sameCols
          ) {
            return prev;
          }
          return {
            visible: nextVisible,
            top: clampedTop,
            left: cardRect.left,
            width: cardRect.width,
            colWidths: cachedColWidths,
          };
        });
      }
    };

    const scheduleScrollUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateStickyPosition(false);
      });
    };

    const handleResize = () => updateStickyPosition(true);

    const syncHorizontalScroll = () => {
      if (stickyInnerRef.current && tableWrapperRef.current) {
        stickyInnerRef.current.scrollLeft = tableWrapperRef.current.scrollLeft;
      }
    };

    scrollEl.addEventListener('scroll', scheduleScrollUpdate, { passive: true });
    tableWrapperRef.current?.addEventListener('scroll', syncHorizontalScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(handleResize);
      ro.observe(cardEl);
      ro.observe(scrollEl);
    }
    updateStickyPosition(true);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener('scroll', scheduleScrollUpdate);
      tableWrapperRef.current?.removeEventListener('scroll', syncHorizontalScroll);
      window.removeEventListener('resize', handleResize);
      ro?.disconnect();
    };
  }, [matrix, visibleRoles.length, collapsedGroups, perspective, roleFilter, showSystemRoles]);

  // Rows of the matrix grouped as in the design (Access, Template, Document, Training). The "Training Focus" audit
  // perspective shows the Training group only.
  const rowGroups = useMemo(() => {
    if (!matrix) return [];
    return GROUP_ORDER
      .filter(groupKey => perspective !== 'training' || groupKey === 'TRAINING')
      .map(groupKey => ({ groupKey, rows: matrix.rows.filter((row: any) => (row.group || 'ACCESS') === groupKey) }))
      .filter(group => group.rows.length > 0);
  }, [matrix, perspective]);

  const dirtyRoleKeys = useMemo(() => {
    if (!matrix) return [];
    return matrix.roles
      .filter((role: any) => !LOCKED_ROLE_KEYS.includes(role.role_key))
      .filter((role: any) => !samePermissions(draft[role.role_key], matrix.permissionsByRole[role.role_key]))
      .map((role: any) => role.role_key);
  }, [matrix, draft]);

  const changedCellKeys = useMemo(() => {
    const changed = new Set();
    if (!matrix) return changed;
    for (const role of matrix.roles) {
      if (LOCKED_ROLE_KEYS.includes(role.role_key)) continue;
      for (const row of matrix.rows) {
        const before = isGranted(matrix.permissionsByRole[role.role_key], row);
        const after = isGranted(draft[role.role_key], row);
        if (before !== after) changed.add(`${role.role_key}:${row.key}`);
      }
    }
    return changed;
  }, [matrix, draft]);

  const localStats = useMemo(() => {
    if (!matrix) return { granted: 0, total: 0, restrictedRoles: 0 };
    let granted = 0;
    for (const row of matrix.rows) {
      for (const role of matrix.roles) {
        if (isGranted(draft[role.role_key], row)) granted += 1;
      }
    }
    const restrictedRoles = matrix.roles.filter((role: any) =>
      !matrix.rows.every((row: any) => isGranted(draft[role.role_key], row))
    ).length;
    return { granted, total: matrix.rows.length * matrix.roles.length, restrictedRoles };
  }, [matrix, draft]);

  const auditViolations = useMemo(() => {
    if (!matrix) return 0;
    let count = 0;
    for (const row of matrix.rows) {
      if (row.key === 'temp_view') continue;
      for (const role of matrix.roles) {
        if (RESTRICTED_KEYS.includes(role.role_key) && isGranted(draft[role.role_key], row)) {
          count += 1;
        }
      }
    }
    return count;
  }, [matrix, draft]);

  const catalogByResource = useMemo(() => catalog.reduce((grouped: Record<string, any[]>, permission) => {
    grouped[permission.resource] = grouped[permission.resource] || [];
    grouped[permission.resource].push(permission);
    return grouped;
  }, {}), [catalog]);

  // Clicking a cell only edits the local draft. Nothing is sent to the
  // server until Save Changes is pressed.
  const toggleCell = (role: any, row: any) => {
    if (LOCKED_ROLE_KEYS.includes(role.role_key) || savingMatrix || reverting) return;
    setDraft((previous: any) => {
      const current = new Set(previous[role.role_key] || []);
      if (isGranted([...current], row)) row.permissions.forEach((key: any) => current.delete(key));
      else row.permissions.forEach((key: any) => current.add(key));
      return { ...previous, [role.role_key]: [...current] };
    });
  };

  const discardChanges = () => {
    if (!matrix) return;
    setDraft(JSON.parse(JSON.stringify(matrix.permissionsByRole || {})));
    message.info('Unsaved matrix changes discarded.');
  };

  // Reset the live matrix to the approved default template saved in MySQL.
  // Persists server-side, so a reload still shows the default.
  const revertToDefault = async () => {
    if (savingMatrix || reverting) return;
    const confirmed = window.confirm(
      'Are you sure you want to revert to default? Unsaved changes will be lost.'
    );
    if (!confirmed) return;
    setReverting(true);
    try {
      const matrixData = await revertRbacToDefault();
      applyMatrix(matrixData);
      message.success('Matrix reverted to the approved default template.');
    } catch (error: any) {
      message.error(error.response?.data?.error || 'Unable to revert to default.');
    } finally {
      setReverting(false);
    }
  };

  const saveChanges = async () => {
    if (!dirtyRoleKeys.length) return;
    setSavingMatrix(true);
    try {
      for (const roleKey of dirtyRoleKeys) {
        const role = matrix.roles.find((item: any) => item.role_key === roleKey);
        await setRbacRolePermissions(role.id, draft[roleKey] || []);
      }
      const matrixData = await getRbacMatrix();
      applyMatrix(matrixData);
      message.success(`Saved permissions for ${dirtyRoleKeys.length} role(s).`);
    } catch (error: any) {
      message.error(error.response?.data?.error || 'Unable to save matrix changes.');
    } finally {
      setSavingMatrix(false);
    }
  };

  const handleCreateRole = async (values: any) => {
    setSaving(true);
    try {
      await createRbacRole(values);
      message.success('Custom role created.');
      createForm.resetFields();
      await loadAll();
    } catch (error: any) {
      message.error(error.response?.data?.error || 'Unable to create role.');
    } finally {
      setSaving(false);
    }
  };

  const parseSiteList = (siteValue: any): string[] => {
    if (!siteValue) return [];
    if (Array.isArray(siteValue)) return siteValue;
    try {
      if (String(siteValue).startsWith('[')) return JSON.parse(siteValue);
    } catch (e) {}
    return String(siteValue).split(',').map((part: string) => part.trim()).filter(Boolean);
  };

  const refreshAssignDocWorkflows = async (docIds: string[]) => {
    try {
      const entries = await Promise.all(docIds.map(async (docId) => {
        try {
          const doc: any = await getDocumentById(docId);
          return [docId, doc?.approvers || doc?.template_approvers || null] as [string, any];
        } catch (e) {
          return [docId, null] as [string, any];
        }
      }));
      const next: Record<string, any> = {};
      for (const [docId, workflow] of entries) next[docId] = workflow;
      setAssignDocWorkflows(next);
    } catch (e) {
      setAssignDocWorkflows({});
    }
  };

  // When the user changes, check every role box the member holds (same user_roles
  // rows Place 1 writes) and prefill the scoped doc bindings.
  const handleAssignUserChange = async (userId: any) => {
    assignForm.setFieldsValue({ roleKeys: [], auditorDocs: [], consultantDocs: [], company: undefined, address: undefined, hoursPerDay: undefined, numDays: undefined, department: undefined, site: [] });
    setAssignMember(null);
    setAssignMemberRoles([]);
    setAssignDocWorkflows({});
    if (!userId) return;
    try {
      const [roleData, members] = await Promise.all([
        getUserRbacRoles(userId).catch(() => null),
        listOrgMembers(userId).catch(() => []),
      ]);
      const keys: string[] = Array.isArray((roleData as any)?.roles)
        ? (roleData as any).roles.map((role: any) => role.role_key).filter(Boolean)
        : [];
      const member = Array.isArray(members) ? members.find((item: any) => String(item.id) === String(userId)) : null;
      setAssignMember(member || null);
      setAssignMemberRoles(keys);
      const boundAuditor = member?.temp_view_document_id ? [String(member.temp_view_document_id)] : [];
      const boundConsultant = member?.consultant_document_id ? [String(member.consultant_document_id)] : [];
      assignForm.setFieldsValue({
        roleKeys: keys,
        auditorDocs: boundAuditor,
        consultantDocs: boundConsultant,
        company: member?.company || undefined,
        address: member?.address || undefined,
        department: member?.department || undefined,
        site: parseSiteList(member?.site),
      });
      if (boundConsultant.length > 0) refreshAssignDocWorkflows(boundConsultant);
    } catch (error: any) {
      message.error(error.response?.data?.error || 'Unable to load user roles.');
    }
  };

  const handleAssign = async (values: any) => {
    const picked: string[] = values.roleKeys || [];
    if (!picked.length) {
      message.error('Select at least one role.');
      return;
    }
    if (picked.includes('tech_support') && !myRbac?.isSuperAdmin) {
      message.error('Only a Super Admin can assign Tech Support.');
      return;
    }
    const nonTechPicked = picked.filter((key) => key !== 'tech_support');
    const primaryRoleKey = nonTechPicked.includes('temporary_view')
      ? 'temporary_view'
      : nonTechPicked.includes('consultant')
        ? 'consultant'
        : nonTechPicked[0];
    const extraRoleKeys = picked.filter((key) => key !== primaryRoleKey && key !== 'tech_support');
    const wantsTech = picked.includes('tech_support');
    const techExpiresIn = values.techExpiresIn;
    if (wantsTech && techExpiresIn !== '1h' && techExpiresIn !== '4h') {
      message.error('Tech Support needs a 1h or 4h expiry.');
      return;
    }
    setSaving(true);
    try {
      const member = assignMember;
      if (!member) throw new Error('Select a user first.');
      // The edit endpoint replaces the member's roles with the primary role and
      // syncs the scoped doc bindings; extras are appended afterwards. Removed
      // roles stay removed.
      let expiresIn: string | undefined;
      let extraHours = 0;
      let auditorDocs: string[] = [];
      let consultantDocs: string[] = [];
      let company: string | null = member.company || null;
      let address: string | null = member.address || null;
      if (primaryRoleKey === 'temporary_view') {
        const hoursPerDay = Number(values.hoursPerDay || 0);
        const numDays = Number(values.numDays || 0);
        const totalHours = hoursPerDay * numDays;
        if (!hoursPerDay || !numDays || totalHours <= 0) throw new Error('Enter Hours per Day and # of Days for the Auditor.');
        expiresIn = totalHours >= 4 ? '4h' : '1h';
        extraHours = totalHours - (expiresIn === '4h' ? 4 : 1);
        auditorDocs = (values.auditorDocs || []).map(String);
        if (!auditorDocs.length) throw new Error('Select at least one Published document for the Auditor.');
      } else if (primaryRoleKey === 'consultant') {
        consultantDocs = (values.consultantDocs || []).map(String);
        if (!consultantDocs.length) throw new Error('Select at least one In-Review document for the Consultant.');
        company = values.company || null;
        address = values.address || null;
        const siteCheck: string[] = values.site && values.site.length > 0 ? values.site : parseSiteList(member.site);
        if (siteCheck.length === 0) throw new Error('Select at least one Site for the Consultant.');
      }
      // Department is hidden for Auditor / Consultant (external); Site always applies.
      const siteValue = values.site && values.site.length > 0 ? values.site : parseSiteList(member.site);
      if (primaryRoleKey === 'consultant' && siteValue.length === 0) {
        throw new Error('Select at least one Site for the Consultant.');
      }
      if (primaryRoleKey) {
        const roleId = matrix.roles.find((role: any) => role.role_key === primaryRoleKey)?.id;
        if (!roleId) throw new Error('The selected RBAC role is unavailable.');
        await editOrgMember(values.userId, {
          firstName: member.first_name,
          lastName: member.last_name,
          email: member.email,
          role: LEGACY_ROLE_BY_RBAC_ROLE_KEY[primaryRoleKey] || 'viewer',
          roleKey: primaryRoleKey,
          ...(primaryRoleKey === 'temporary_view' ? {
            expiresIn,
            extraHours,
            approvedDocumentId: auditorDocs[0],
            approvedDocumentIds: auditorDocs,
          } : {}),
          ...(primaryRoleKey === 'consultant' ? {
            consultantDocumentId: consultantDocs[0],
            consultantDocumentIds: consultantDocs,
            company,
            address,
          } : {}),
          department: primaryRoleKey === 'consultant' ? null : (values.department !== undefined ? (values.department || null) : (member.department || null)),
          site: siteValue.length > 0 ? JSON.stringify(siteValue) : null,
          status: member.status || 'active',
          template_approver: member.template_approver || 'no',
        });
        for (const key of extraRoleKeys) {
          const extraId = matrix.roles.find((role: any) => role.role_key === key)?.id;
          if (extraId) await assignUserRbacRole(values.userId, { roleId: extraId });
        }
      } else {
        // Tech-support-only selection: sync the member to exactly the picked roles.
        const current = await getUserRbacRoles(values.userId).catch(() => null);
        const currentKeys: string[] = Array.isArray((current as any)?.roles)
          ? (current as any).roles.map((role: any) => role.role_key).filter(Boolean)
          : [];
        for (const key of currentKeys.filter((key) => !picked.includes(key))) {
          const removeId = matrix.roles.find((role: any) => role.role_key === key)?.id;
          if (removeId) await removeUserRbacRole(values.userId, removeId);
        }
      }
      if (wantsTech) {
        const techId = matrix.roles.find((role: any) => role.role_key === 'tech_support')?.id;
        if (!techId) throw new Error('The Tech Support role is unavailable.');
        await assignUserRbacRole(values.userId, { roleId: techId, expiresIn: techExpiresIn });
      }
      message.success('Roles updated. Place 1 shows the same roles from the same user_roles rows.');
      assignForm.resetFields(['userId', 'roleKeys', 'auditorDocs', 'consultantDocs', 'company', 'address', 'hoursPerDay', 'numDays']);
      setAssignMember(null);
      setAssignMemberRoles([]);
      setAssignDocWorkflows({});
      if (values.organizationId) setUsers(await listRbacUsers(values.organizationId));
    } catch (error: any) {
      message.error(error.response?.data?.error || error.message || 'Unable to assign role.');
    } finally {
      setSaving(false);
    }
  };

  const handleOrgChange = async (orgId: any) => {
    assignForm.resetFields(['userId', 'roleKeys']);
    setUsers([]);
    setAssignMember(null);
    setAssignMemberRoles([]);
    setAssignDocWorkflows({});
    setAssignDepartments([]);
    setAssignSites([]);
    setAssignPublishedDocs([]);
    setAssignInReviewDocs([]);
    if (!orgId) return;
    try {
      const [memberUsers, published, allDocs, departments, sites] = await Promise.all([
        listRbacUsers(orgId),
        getPublishedDocuments().catch(() => []),
        getAllDocs().catch(() => []),
        listDepartments(orgId).catch(() => []),
        listSites(orgId).catch(() => []),
      ]);
      setAssignDepartments(Array.isArray(departments) ? departments : []);
      setAssignSites(Array.isArray(sites) ? sites : []);
      setUsers(memberUsers);
      setAssignPublishedDocs((Array.isArray(published) ? published : []).filter((doc: any) => String(doc.status || '').toLowerCase() === 'published'));
      setAssignInReviewDocs((Array.isArray(allDocs) ? allDocs : []).filter((doc: any) => CONSULTANT_DOC_STATUSES.includes(String(doc.status || '').toLowerCase())));
    } catch (error: any) {
      message.error(error.response?.data?.error || 'Unable to load users.');
    }
  };

  const today = new Date().toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric'
  });

  return (
    <>
      {loading ? (
        <div className="flex items-center justify-center py-24"><Spin size="large" /></div>
      ) : !matrix ? (
        <div className="mx-auto max-w-xl py-24 text-center">
          <p className="text-sm font-semibold text-gray-900">RBAC could not be opened</p>
          <p className="mt-2 text-sm text-gray-600">{loadError || 'Unable to load RBAC data.'}</p>
          <Button className="mt-4" onClick={loadAll}>Try again</Button>
        </div>
      ) : (
        <div className="w-full max-w-none space-y-5 py-4">
          <div className="rounded-2xl bg-[#17181d] p-5 text-zinc-200 shadow-xl sm:p-7">
            <p className="text-right text-xs text-zinc-400">{today}</p>
            <p className="mt-2 max-w-2xl text-[15px] leading-6 text-zinc-100">
              Here is an interactive Role-Based Access Control (RBAC) Dashboard Matrix tool
              built using your specific spreadsheet rules to help you visual, manage, audit,
              and design your SaaS permissions.
            </p>
            {myRbac && (
              <p className="mt-3 text-xs text-zinc-400">
                Signed in as {myRbac.role}
                {myRbac.isSuperAdmin ? ' · Super Admin' : ''}
                {` · ${myRbac.permissions.length} permissions`}
              </p>
            )}
            <p className="mt-2 text-xs text-zinc-500">
              Click any cell to grant or revoke it. Yellow-ringed cells are unsaved.
              Nothing changes on the server until you press Save Changes at the bottom.
              Super Admin always has full access, so its column is locked.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="flex h-3 w-3 items-center justify-center rounded-full bg-[#22c55e]">
                  <svg width="8" height="8" viewBox="0 0 12 12" fill="none">
                    <path d="M2.5 6L5 8.5L9.5 3.5" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                Granted
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full border border-[#444]" /> Not granted
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full ring-2 ring-amber-400" /> Unsaved change
              </span>
            </div>

            {(() => {
              const renderMatrixHeaderRow = (colWidths?: number[], stickyFirstCol = false) => (
                <tr className="border-b border-[#2a2a2a] bg-[#1e1e1e]">
                  <th
                    style={colWidths?.[0] ? { width: colWidths[0] } : undefined}
                    className={`${stickyFirstCol ? 'sticky left-0 z-30 ' : ''}w-[280px] bg-[#1e1e1e] px-4 py-3 text-left align-top text-[10px] font-semibold uppercase tracking-wide text-[#6b7280]`}
                  >
                    Capability
                  </th>
                  {visibleRoles.map((role: any, idx: number) => {
                    const display = ROLE_DISPLAY[role.role_key];
                    const colWidth = colWidths?.[idx + 1];
                    return (
                      <th
                        key={role.id}
                        style={colWidth ? { width: colWidth } : undefined}
                        className="border-l border-[#2a2a2a]/50 px-2 py-3 text-center align-top"
                      >
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="whitespace-nowrap text-[11px] font-semibold leading-tight text-white">
                            {display?.label || role.name}
                            {dirtyRoleKeys.includes(role.role_key) && (
                              <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-amber-400 align-middle" />
                            )}
                          </span>
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-zinc-300">
                            {display?.short || role.role_key}
                          </span>
                          {display?.sub ? (
                            <span className="max-w-[110px] text-[10px] font-normal leading-tight text-[#6b7280]">
                              {display.sub}
                            </span>
                          ) : null}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              );

              return (
                <>
                  {stickyHeader.visible && (
                    <div
                      ref={stickyOverlayRef}
                      data-testid="rbac-sticky-header"
                      style={{ top: stickyHeader.top, left: stickyHeader.left, width: stickyHeader.width }}
                      className="fixed z-[750] overflow-hidden rounded-t-[12px] border border-[#2a2a2a] bg-[#1e1e1e] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.65)] pointer-events-none will-change-[top,left]"
                    >
                      <div className="border-b border-[#2a2a2a] bg-[#1e1e1e] px-4 py-2.5">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6b7280]">
                          Feature / Capabilities
                        </span>
                      </div>
                      <div ref={stickyInnerRef} className="overflow-hidden">
                        <table className="w-full min-w-[980px] border-collapse table-fixed text-[11px]">
                          <thead>{renderMatrixHeaderRow(stickyHeader.colWidths)}</thead>
                        </table>
                      </div>
                    </div>
                  )}

                  <div ref={matrixCardRef} className="mt-3 overflow-hidden rounded-[12px] border border-[#2a2a2a] bg-[#1e1e1e]">
                    <div className="border-b border-[#2a2a2a] bg-[#1e1e1e] px-4 py-2.5">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6b7280]">
                        Feature / Capabilities
                      </span>
                    </div>
                    <div ref={tableWrapperRef} className="overflow-x-auto overflow-y-hidden">
                      <table ref={tableRef} className="w-full min-w-[980px] border-collapse text-[11px]">
                        <thead ref={theadRef} className="sticky top-0 z-20 bg-[#1e1e1e]">
                          {renderMatrixHeaderRow(undefined, true)}
                        </thead>
                  <tbody>
                    {rowGroups.map(({ groupKey, rows }) => {
                      const style = GROUP_STYLE[groupKey];
                      const collapsed = isGroupCollapsed(groupKey);
                      const deniedCount = rows.reduce((count: number, row: any) =>
                        count + visibleRoles.filter((role: any) => !isGranted(draft[role.role_key], row)).length, 0);
                      const scopedCount = rows.reduce((count: number, row: any) =>
                        count + visibleRoles.filter((role: any) =>
                          ['temporary_view', 'consultant'].includes(role.role_key) && isGranted(draft[role.role_key], row)
                        ).length, 0);
                      return (
                        <React.Fragment key={groupKey}>
                          <tr className="border-y border-[#2a2a2a] bg-[#1a1a1a]">
                            <td colSpan={visibleRoles.length + 1} className="px-4 py-2.5">
                              <button
                                type="button"
                                onClick={() => toggleGroupCollapsed(groupKey)}
                                aria-expanded={!collapsed}
                                className="flex w-full items-center gap-2 text-left"
                              >
                                <span
                                  className="flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-bold"
                                  style={{ color: style.color, background: style.bg, borderColor: style.border }}
                                >
                                  {style.icon}
                                </span>
                                <span className="text-[11px] font-bold tracking-wide" style={{ color: style.color }}>
                                  {style.label}
                                </span>
                                <span className="text-[10px] text-[#6b7280]">{collapsed ? '▶' : '▼'}</span>
                                <span className="ml-2 text-[10px] text-[#6b7280]">{rows.length} capabilities</span>
                                {deniedCount > 0 && (
                                  <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                                    DENY
                                  </span>
                                )}
                                {scopedCount > 0 && (
                                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                    SCOPED
                                  </span>
                                )}
                              </button>
                            </td>
                          </tr>
                          {!collapsed && rows.map((row: any) => (
                            <tr key={row.key} className="border-b border-[#2a2a2a]/60 transition-colors hover:bg-[#252525]">
                              <td className="sticky left-0 z-10 bg-[#1e1e1e] px-4 py-[9px] text-left align-top">
                                <div className="flex flex-col gap-[2px]">
                                  <div className="flex flex-wrap items-baseline gap-1">
                                    <span className="text-[11px] font-semibold leading-tight text-white">{row.label}</span>
                                    {row.category ? (
                                      <span className="text-[10px] font-normal text-[#6b7280]">{row.category}</span>
                                    ) : null}
                                  </div>
                                  {row.detail ? (
                                    <span className="line-clamp-2 text-[10px] leading-[1.3] text-[#6b7280]">{row.detail}</span>
                                  ) : null}
                                </div>
                              </td>
                              {visibleRoles.map((role: any) => {
                                const granted = isGranted(draft[role.role_key], row);
                                const changed = changedCellKeys.has(`${role.role_key}:${row.key}`);
                                const risky = (perspective === 'strict' || perspective === 'risk') && !granted &&
                                  (draft[role.role_key] || []).length > 0;
                                const mark = granted
                                  ? <GrantedMark changed={changed} />
                                  : <DeniedMark risk={risky} changed={changed} />;
                                const locked = LOCKED_ROLE_KEYS.includes(role.role_key);
                                return (
                                  <td key={role.id} className="border-l border-[#2a2a2a]/40 px-2 py-[9px] text-center align-middle">
                                    {locked ? (
                                      <span title="Super Admin always has full access">{mark}</span>
                                    ) : (
                                      <button
                                        type="button"
                                        aria-pressed={granted}
                                        aria-label={`${row.label} for ${role.name}: ${granted ? 'granted' : 'denied'}. Click to change.`}
                                        title={`Click to ${granted ? 'revoke' : 'grant'} ${row.label} for ${role.name}`}
                                        disabled={savingMatrix || reverting}
                                        onClick={() => toggleCell(role, row)}
                                        className="rounded-full p-1 transition hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                                      >
                                        {mark}
                                      </button>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </React.Fragment>

                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
                </>
              );
            })()}

            <div className="grid grid-cols-3 gap-3 border-b border-white/10 py-4 text-center">
              <div>
                <div className="text-[11px] text-zinc-400">Granted Intersects</div>
                <div className="mt-1 text-sm font-semibold text-zinc-100">
                  {localStats.granted} / {localStats.total}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Audit Violations</div>
                <div className={`mt-1 text-sm font-semibold ${
                  auditViolations ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {auditViolations ? `${auditViolations} detected` : '0 detected'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Restricted Entities</div>
                <div className="mt-1 text-sm font-semibold text-zinc-100">
                  {localStats.restrictedRoles} roles
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-x-8 gap-y-4 pt-4">
              <label className="block">
                <span className="mb-1.5 block text-xs text-zinc-300">Filter Matrix View</span>
                <Select
                  value={roleFilter}
                  onChange={setRoleFilter}
                  className="min-w-[190px]"
                  options={[
                    ...Object.entries(ROLE_FILTER_PRESETS).map(([value, preset]) => ({ value, label: preset.label })),
                    ...orderedRoles.map((role: any) => ({ value: role.id, label: ROLE_DISPLAY[role.role_key]?.label || role.name }))
                  ]}
                />
              </label>
              <div>
                <span className="mb-1.5 block text-xs text-zinc-300">System Roles</span>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-white/[0.06] px-4 py-2 text-xs font-semibold text-zinc-300">
                  <Checkbox checked={showSystemRoles} onChange={(event) => setShowSystemRoles(event.target.checked)} />
                  Show system roles
                </label>
              </div>
              <div>
                <span className="mb-1.5 block text-xs text-zinc-300">Audit Perspective</span>
                <div className="flex rounded-lg bg-white/[0.06] p-1">
                  {[
                    { mode: 'standard', label: 'Standard' },
                    { mode: 'strict', label: 'Strict Compliance' },
                    { mode: 'training', label: 'Training Focus' }
                  ].map(({ mode, label }) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setPerspective(mode)}
                      className={`rounded-md px-4 py-1.5 text-xs font-semibold ${
                        perspective === mode
                          ? 'bg-blue-600 text-white'
                          : 'text-zinc-300 hover:text-white'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="mb-1.5 block text-xs text-zinc-300">Matrix Templates</span>
                <div className="flex gap-2">
                  <Button
                    type={perspective === 'risk' ? 'primary' : 'default'}
                    onClick={() => setPerspective(perspective === 'risk' ? 'standard' : 'risk')}
                  >
                    Risk Scan
                  </Button>
                  <Button onClick={discardChanges} disabled={!dirtyRoleKeys.length || savingMatrix}>
                    Reset Defaults
                  </Button>
                  <Button onClick={() => {
                    const admin = matrix.roles.find((r: any) => r.role_key === 'org_admin');
                    if (admin) setRoleFilter(admin.id);
                  }}>
                    Elevate Admin
                  </Button>
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.04] px-4 py-3">
              <p className="text-sm text-zinc-300" role="status">
                {dirtyRoleKeys.length
                  ? `${changedCellKeys.size} unsaved change(s) across ${dirtyRoleKeys.length} role(s)`
                  : 'No unsaved changes'}
              </p>
              <div className="flex gap-2">
                <Button
                  onClick={discardChanges}
                  disabled={!dirtyRoleKeys.length || savingMatrix || reverting}
                >
                  Discard
                </Button>
                <Button
                  loading={reverting}
                  disabled={savingMatrix || reverting}
                  onClick={revertToDefault}
                >
                  Revert to Default
                </Button>
                <Button
                  type="primary"
                  size="large"
                  loading={savingMatrix}
                  disabled={!dirtyRoleKeys.length || reverting}
                  onClick={saveChanges}
                >
                  Save Changes
                </Button>
              </div>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-xl border border-gray-200 bg-white p-5">
              <h2 className="text-base font-semibold text-gray-900">Create a custom role</h2>
              <Form form={createForm} layout="vertical" onFinish={handleCreateRole} className="mt-3">
                <Form.Item
                  name="name"
                  label="Role name"
                  rules={[{ required: true, whitespace: true, max: 120 }]}
                >
                  <Input maxLength={120} placeholder="e.g. Regional Reviewer" />
                </Form.Item>
                <Form.Item name="description" label="Description">
                  <Input.TextArea rows={2} maxLength={500} />
                </Form.Item>
                <Form.Item
                  name="permissions"
                  label="Permissions"
                  rules={[{ required: true, type: 'array', min: 1, message: 'Select at least one permission.' }]}
                >
                  <Checkbox.Group className="w-full">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {Object.entries(catalogByResource).map(([resource, perms]: [string, any]) => (
                        <div key={resource} className="rounded-lg border border-gray-200 p-3">
                          <div className="text-sm font-medium capitalize text-gray-800">
                            {resource.replace(/_/g, ' ')}
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-1.5">
                            {perms.map((permission: any) => (
                              <Checkbox key={permission.key} value={permission.key}>
                                {permission.action}
                              </Checkbox>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </Checkbox.Group>
                </Form.Item>
                <Button type="primary" htmlType="submit" loading={saving}>
                  Create role
                </Button>
              </Form>
            </section>

            <section className="rounded-xl border border-gray-200 bg-white p-5">
              <h2 className="text-base font-semibold text-gray-900">Assign a role to a user</h2>
              <p className="mt-1 text-sm text-gray-500">
                This updates permissions only. It does not change the user&apos;s password or login.
              </p>
              <Form form={assignForm} layout="vertical" onFinish={handleAssign} className="mt-3">
                <Form.Item name="organizationId" label="Organization" rules={[{ required: true }]}>
                  <Select
                    placeholder="Select an organization"
                    onChange={handleOrgChange}
                    options={organizations.map(org => ({ value: org.id, label: org.name }))}
                  />
                </Form.Item>
                <Form.Item name="userId" label="User" rules={[{ required: true }]}>
                  <Select
                    placeholder="Select a user"
                    disabled={!users.length}
                    onChange={handleAssignUserChange}
                    options={users.map(user => ({
                      value: user.id,
                      label: `${user.first_name} ${user.last_name} (${user.email})`
                    }))}
                  />
                </Form.Item>
                {assignMember && assignMemberRoles.length > 0 && (
                  <p className="mb-2 text-xs text-gray-500">
                    Current roles: {assignMemberRoles.map((key) => matrix.roles.find((role: any) => role.role_key === key)?.name || key).join(', ')}
                  </p>
                )}
                <Form.Item name="roleKeys" label="Roles" rules={[{ required: true, type: 'array', min: 1, message: 'Select at least one role.' }]}>
                  <Select
                    mode="multiple"
                    placeholder="Select roles"
                    maxTagCount="responsive"
                    maxTagPlaceholder={(omitted) => `${omitted.length} roles selected`}
                    options={[
                      ...buildRoleSelectGroups(matrix.roles, myRbac?.isSuperAdmin),
                      ...(myRbac?.isSuperAdmin ? [{ label: 'Restricted', options: [{ value: 'tech_support', label: 'Tech Support (time-boxed)' }] }] : []),
                    ]}
                    style={{ width: '100%' }}
                  />
                </Form.Item>
                {watchedAssignRoles.includes('tech_support') && (
                  <Form.Item name="techExpiresIn" label="Tech Support Duration" rules={[{ required: true, message: 'Select 1h or 4h.' }]}>
                    <Select
                      placeholder="Select duration"
                      options={[
                        { value: '1h', label: '1 hour' },
                        { value: '4h', label: '4 hours' },
                      ]}
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                )}
                {assignIsAuditor && (
                  <>
                    <Form.Item name="auditorDocs" label="Published Documents (Auditor sees only bound docs)" rules={[{ required: true, type: 'array', min: 1, message: 'Select at least one Published document.' }]}>
                      <Select
                        mode="multiple"
                        showSearch
                        placeholder="Select published documents"
                        optionFilterProp="label"
                        maxTagCount="responsive"
                        maxTagPlaceholder={(omitted) => `${omitted.length} docs selected`}
                        options={assignPublishedDocs.map((doc: any) => ({ value: doc.document_id, label: doc.title }))}
                        style={{ width: '100%' }}
                      />
                    </Form.Item>
                    <Form.Item name="hoursPerDay" label="Hours per Day" rules={[{ required: true, message: 'Enter hours per day.' }]}>
                      <InputNumber min={1} max={24} step={1} precision={0} placeholder="e.g. 2" style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item name="numDays" label="# of Days" rules={[{ required: true, message: 'Enter number of days.' }]}>
                      <InputNumber min={1} step={1} precision={0} placeholder="e.g. 4" style={{ width: '100%' }} />
                    </Form.Item>
                    <p className="mb-3 text-xs text-gray-500">Total access time = Hours per Day x # of Days. You choose the time.</p>
                  </>
                )}
                {assignIsConsultant && (
                  <>
                    <Form.Item name="consultantDocs" label="In-Review Documents (Consultant works only on bound docs)" rules={[{ required: true, type: 'array', min: 1, message: 'Select at least one In-Review document.' }]}>
                      <Select
                        mode="multiple"
                        showSearch
                        placeholder="Select in-review documents"
                        optionFilterProp="label"
                        maxTagCount="responsive"
                        maxTagPlaceholder={(omitted) => `${omitted.length} docs selected`}
                        onChange={(checked) => refreshAssignDocWorkflows(checked as string[])}
                        options={assignInReviewDocs.map((doc: any) => ({ value: doc.document_id, label: doc.title }))}
                        style={{ width: '100%' }}
                      />
                    </Form.Item>
                    <Form.Item
                      name="company"
                      label="Company"
                      rules={[{ required: assignIsConsultant, message: 'Enter the company.' }]}
                    >
                      <Input placeholder="Company" />
                    </Form.Item>
                    <Form.Item
                      name="address"
                      label="Address"
                      rules={[{ required: assignIsConsultant, message: 'Enter the address.' }]}
                    >
                      <Input placeholder="Address" />
                    </Form.Item>
                    <ConsultantDoubleCheckWarning
                      docIds={watchedAssignConsultantDocs}
                      memberEmail={assignMember?.email || ''}
                      docWorkflows={assignDocWorkflows}
                      inReviewDocs={assignInReviewDocs}
                    />
                  </>
                )}
                {!assignIsAuditor && !assignIsConsultant && (
                  <Form.Item name="department" label="Department">
                    <Select
                      placeholder="Select department"
                      allowClear
                      options={assignDepartments.map((dept: any) => ({ value: dept.name || dept.id, label: dept.name || dept.id }))}
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                )}
                <Form.Item
                  name="site"
                  label="Site"
                  rules={[{ required: assignIsConsultant, message: 'Select at least one site.' }]}
                >
                  <Select
                    mode="multiple"
                    placeholder="Select sites"
                    allowClear
                    options={assignSites.filter((site: any) => site.status === 'active' || site.status === undefined).map((site: any) => ({ value: site.name || site.id, label: site.name || site.id }))}
                    style={{ width: '100%' }}
                  />
                </Form.Item>
                <Button type="primary" htmlType="submit" loading={saving}>
                  Assign roles
                </Button>
              </Form>

              <h3 className="mt-6 text-sm font-semibold text-gray-900">Roles in this matrix</h3>
              <ul className="mt-2 space-y-1 text-sm text-gray-600">
                {matrix.roles.map((role: any) => (
                  <li key={role.id} className="flex justify-between gap-3">
                    <span>{role.name}</span>
                    <span className="text-gray-400">
                      {role.is_system ? 'Built-in' : 'Custom'} ·{' '}
                      {(draft[role.role_key] || []).length} permissions
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </>
  );
}

export default function RbacDashboardPage() {
  return (
    <MainLayout showSearch={false}>
      <RbacDashboardContent />
    </MainLayout>
  );
}
