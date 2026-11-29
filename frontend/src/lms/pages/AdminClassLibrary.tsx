// @ts-nocheck -- ported unchanged from Documents/project (untyped there); add real types file by file later.
/* eslint-disable no-restricted-globals */ // native confirm() kept as in the Base44 original
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { lmsApi } from '../lmsClient';
import { getCurrentUser } from '../lib/training';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { FileText, Video, Radio, HelpCircle, Search, Library, Plus, Pencil, History, Send, RefreshCw, ArrowUp, ArrowDown, ArrowUpDown, BookOpen, Layers, Trash2, Archive, Undo2, CheckCircle2, Link2, MoreHorizontal } from 'lucide-react';
import { Button } from '../components/ui/button';
import { useToast } from '../components/ui/use-toast';
import AddClassDialog from '../components/admin/AddClassDialog';
import EditClassDialog from '../components/admin/EditClassDialog';
import ClassRevisionHistoryDialog from '../components/admin/ClassRevisionHistoryDialog';
import SubmitLibraryBatchDialog from '../components/admin/SubmitLibraryBatchDialog';
import InProgressActionsPanel from '../components/admin/InProgressActionsPanel';
import PlaceClassInCurriculaDialog from '../components/admin/PlaceClassInCurriculaDialog';
import ConfirmTrashClassDialog from '../components/admin/ConfirmTrashClassDialog';
import LibraryTrashDialog from '../components/admin/LibraryTrashDialog';
import ApprovalChoiceDialog from '../components/admin/ApprovalChoiceDialog';
import { approveBatchReviewRequest, approveArchiveRequest } from '../lib/approvals';
import { matrixCatalogStore, peekSnapshot, refreshFromBackend, normTitle as normStoreTitle, useMatrixCatalog, useMatrixSaveStatus, buildLibraryViewRows, libraryRowFromClass, groupLibraryRowsBySpecialty, dedupeBy, confirmRevEdit, currentRev } from '../matrixCatalogStore';
import { resolveCurriculumPrerequisites, requiresLabel } from '../lib/curriculumPrerequisites';
import CurriculumPrerequisiteDialog from '../components/admin/CurriculumPrerequisiteDialog';

const TYPE_META = {
  pdf: { label: 'PDF', icon: FileText, tone: 'text-rose-600 bg-rose-50' },
  on_demand_video: { label: 'Video', icon: Video, tone: 'text-indigo-600 bg-indigo-50' },
  live_class: { label: 'Live', icon: Radio, tone: 'text-emerald-600 bg-emerald-50' },
  linked_document: { label: 'Doc Link', icon: FileText, tone: 'text-amber-600 bg-amber-50' },
};

function formatLiveDate(iso) {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function AdminClassLibrary() {
  const { toast } = useToast();
  const [user, setUser] = useState<any>(null);
  // Library rows, curriculums, quiz and approval flags are derived below
  // from the shared store snapshot — no local copies.
  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [historyClass, setHistoryClass] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [batchRefresh, setBatchRefresh] = useState(0);
  const [curriculumFilter, setCurriculumFilter] = useState('all');
  const [sortKey, setSortKey] = useState<any>(null);
  const [sortDir, setSortDir] = useState('asc');
  const [statusFilter, setStatusFilter] = useState('active'); // active = Draft + Approved
  const [viewMode, setViewMode] = useState(() => { try { const v = sessionStorage.getItem('classLibrary.viewMode'); return (v === 'parents' || v === 'placements' || v === 'specialties') ? v : 'all'; } catch { return 'all'; } });
  const cycleViewMode = () => setViewMode((m) => {
    const next = m === 'all' ? 'parents' : m === 'parents' ? 'placements' : m === 'placements' ? 'specialties' : 'all';
    try { sessionStorage.setItem('classLibrary.viewMode', next); } catch {}
    return next;
  });
  const [placing, setPlacing] = useState<any>(null);
  const [prereqFor, setPrereqFor] = useState<string | null>(null); // curriculumId whose prerequisites are managed
  const [menuFor, setMenuFor] = useState<{ id: string; left: number; top: number } | null>(null);
  const navigate = useNavigate();

  // Row action menu (⋯): one floating dropdown per row, opened below the
  // button (flips above when there is no room), closed on mouse-leave or when
  // an action runs. Covers every action the old inline buttons had.
  const menuRow = (id: string) => (Array.isArray(classes) ? classes : []).find((c: any) => c.id === id) || null;
  const actionItems = (c) => {
    const child = isChild(c);
    if (child) {
      return [
        { key: 'view', label: 'View placement', Icon: BookOpen, danger: false, run: () => navigate(`/training/class/${c._edge ? c._classId : c.id}`) },
        { key: 'prereq', label: 'Prerequisites / Layers', Icon: Link2, danger: false, run: () => setPrereqFor(c.curriculum_id) },
        { key: 'delete', label: 'Delete', Icon: Trash2, danger: true, run: () => removePlacement(c) },
      ];
    }
    const items = [];
    if (!isArchivedFinal(c)) items.push({ key: 'edit', label: 'Edit', Icon: Pencil, danger: false, run: () => setEditing(c) });
    items.push({ key: 'history', label: 'History / Rev', Icon: History, danger: false, run: () => setHistoryClass(c) });
    if (!isArchivedFinal(c)) items.push({ key: 'place', label: 'Prerequisites / Layers', Icon: Layers, danger: false, run: () => setPlacing(c) });
    if ((c.pending_library_update || statusOf(c) === 'draft') && !c.archived && !isArchivedFinal(c)) {
      items.push({ key: 'approve', label: 'Send for review', Icon: CheckCircle2, danger: false, run: () => setApproving({ kind: 'update', cls: c }) });
    }
    if (!canTrash(c) && !c.archived && !isArchivedFinal(c)) {
      items.push({ key: 'deactivate', label: 'Deactivate', Icon: Archive, danger: true, run: () => archiveClass(c) });
    }
    if (canTrash(c) && !isArchivedFinal(c)) {
      items.push({ key: 'delete', label: 'Delete', Icon: Trash2, danger: true, run: () => setTrashTarget(c) });
    }
    if (isArchivedFinal(c)) {
      items.push({ key: 'restore', label: 'Restore from archive', Icon: Undo2, danger: false, run: () => restoreArchived(c) });
    }
    if (!canTrash(c) && c.archived && !isArchivedFinal(c)) {
      items.push({ key: 'revert', label: 'Revert archival', Icon: Undo2, danger: false, run: () => revertArchive(c) });
    }
    return items;
  };
  const openRowMenu = (id: string, rect: DOMRect) => {
    if (menuFor && menuFor.id === id) { setMenuFor(null); return; }
    const c = menuRow(id);
    const count = c ? actionItems(c).length : 5;
    const w = 232;
    const estH = count * 38 + 16;
    const left = Math.max(8, Math.min(rect.right - w, window.innerWidth - w - 8));
    const below = window.innerHeight - rect.bottom;
    const top = below < estH && rect.top > estH ? Math.max(8, rect.top - estH - 4) : rect.bottom + 4;
    setMenuFor({ id, left, top });
  };
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    let t: ReturnType<typeof setTimeout> | null = null;
    // Moving the cursor away closes the menu by itself (hover intent with a
    // short grace period so button -> menu travel doesn't flicker it shut).
    const onMove = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && el.closest && (el.closest('[data-rowmenu]') || el.closest('[data-rowmenu-btn]'))) {
        if (t) { clearTimeout(t); t = null; }
        return;
      }
      if (!t) t = setTimeout(close, 250);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      if (t) clearTimeout(t);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menuFor]);
  const [approving, setApproving] = useState<any>(null); // { kind: 'update' | 'archive', cls }
  const [placingBusy, setPlacingBusy] = useState(false);
  const [trashTarget, setTrashTarget] = useState<any>(null);
  const [trashing, setTrashing] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);

  // THE derived view: rows, curriculums, quiz and approval flags all come
  // from the shared store snapshot (same bucket as Matrix / Catalog).
  // No separate fetch, no separate copy. Mutations converge the store via
  // refreshFromBackend (see reloadClasses).
  // (Hooks must stay above the early returns below.)
  const catalog = useMatrixCatalog();
  const save = useMatrixSaveStatus();
  useEffect(() => {
    (async () => {
      try { setUser(await getCurrentUser()); } catch { /* role gate stays open */ }
    })();
  }, []);
  const classes = useMemo(() => {
    if (save.error) return [];
    return buildLibraryViewRows(catalog);
  }, [catalog, save.error]);
  const curriculums = useMemo(() => catalog.curriculums.map((c) => ({
    id: c.id,
    name: c.name,
    description: '',
    field_specialty_id: c.specialtyId,
    field_specialty_name: catalog.specialties.find((s) => s.id === c.specialtyId)?.name || '',
    type: c.required ? 'required' : 'elective',
    status: c.status || '',
    code: null,
  })), [catalog]);
  const quizClassIds = useMemo(
    () => new Set(classes.filter((c) => c.has_quiz).map((c) => c.id)),
    [classes]
  );
  const approvedClassIds = useMemo(() => {
    // A class is "approved" (archive-only) when it — or any of its linked
    // copies — belongs to a published curriculum. Publishing a curriculum
    // doesn't create a ClassRevision, so membership is the authoritative
    // signal, not revision history.
    const publishedCurriculumIds = new Set(
      curriculums.filter((c) => c.status === 'published').map((c) => c.id)
    );
    const approved = new Set();
    classes.forEach((c) => {
      if (c.curriculum_id && publishedCurriculumIds.has(c.curriculum_id)) {
        approved.add(c.id);
        if (c.library_class_id) approved.add(c.library_class_id);
      }
    });
    return approved;
  }, [classes, curriculums]);
  const trashedClasses = useMemo(
    () => catalog.classes.filter((c) => c.trashedAt).map((c) => libraryRowFromClass(c)),
    [catalog]
  );

  // Prerequisites live in the shared store (same bucket as Matrix). Resolved
  // per curriculum for the read-only Requires text; no local copy.
  const catalogNameById = useMemo(
    () => new Map(catalog.curriculums.map((c) => [c.id, c.name])),
    [catalog.curriculums]
  );
  const specNameById = useMemo(
    () => Object.fromEntries(catalog.specialties.map((s) => [s.id, s.name])),
    [catalog.specialties]
  );
  const prereqByCur = useMemo(() => {
    const m = new Map();
    const list = ((curriculums as any).items || curriculums || []) as any[];
    for (const c of list) {
      m.set(c.id, resolveCurriculumPrerequisites(catalog.specialties, catalog.curriculums, catalog.prerequisites, c.id));
    }
    return m;
  }, [curriculums, catalog.specialties, catalog.curriculums, catalog.prerequisites]);

  if (!save.ready && !save.error) {
    return <div className="flex items-center justify-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-indigo-600" /></div>;
  }

  if (user && user.role !== 'admin') {
    return <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">You don't have access to this page.</div>;
  }

  // Map each library master to the curricula its copies belong to, so a curriculum
  // filter can surface the master classes used by that curriculum.
  const masterToCurricula = new Map();
  classes.forEach((c) => {
    if (c.library_class_id && c.curriculum_id) {
      if (!masterToCurricula.has(c.library_class_id)) masterToCurricula.set(c.library_class_id, new Set());
      masterToCurricula.get(c.library_class_id).add(c.curriculum_id);
    }
  });
  const classMatchesCurriculum = (c, filterId) =>
    c.curriculum_id === filterId || (masterToCurricula.get(c.id) || new Set()).has(filterId);

  const curName = (id) => curriculums.find((c) => c.id === id)?.name || catalogNameById.get(id) || '—';
  const backendCurriculums = ((curriculums as any).items || curriculums || []) as any[];
  // Single shared bucket: specialties come from the store (Matrix tabs),
  // backend rows only carry the specialty id. Never a second list.
  const specOf = (curriculumId) => {
    if (!curriculumId) return { id: '', name: '' };
    const cur = backendCurriculums.find((c) => c.id === curriculumId)
      || catalog.curriculums.find((c) => c.id === curriculumId);
    if (!cur) return { id: '', name: '' };
    const sid = cur.field_specialty_id || cur.specialtyId || '';
    return { id: sid, name: sid ? (specNameById[sid] || cur.field_specialty_name || '') : '' };
  };
  const specNameOf = (curriculumId) => specOf(curriculumId).name || '—';
  // A master has no curriculum of its own: show the specialties of the
  // curricula it is placed in (joined; never blank when placed).
  const specNamesForMaster = (masterId) => {
    const curIds = [...(masterToCurricula.get(masterId) || new Set())];
    const seen: string[] = [];
    for (const cid of curIds) {
      const { id, name } = specOf(cid);
      if (id && name && !seen.some((s) => s === name)) seen.push(name);
    }
    return seen.length ? seen.join(', ') : '—';
  };
  // One rule for every row: own curriculum first (placements and placed
  // masters), otherwise the master's placements; never blank when a
  // specialty exists anywhere on the row.
  const rowSpec = (c) => {
    if (isChild(c)) return specNameOf(c.curriculum_id);
    const own = specOf(c.curriculum_id);
    if (own.name) return own.name;
    return specNamesForMaster(c.id);
  };

  // A "child" is a copy placed in a curriculum (points at its library class); only library classes own a quiz.
  const isChild = (c) => !!c.library_class_id;
  const normTitle = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
  // Library classes must have unique names (copies keep their parent's name, so they are ignored).
  const isTitleTaken = (title, ignoreId) => {
    const t = normTitle(title);
    return !!t && classes.some((c) => !c.library_class_id && !c.curriculum_id && !c.trashed_at && c.id !== ignoreId && normTitle(c.title) === t);
  };
  const showError = (error, fallback) => toast({
    title: 'Could not save',
    description: error?.response?.data?.error || fallback,
    variant: 'destructive',
  });

  const pendingClasses = classes.filter((c) => c.pending_library_update && !c.trashed_at);

  const liveClasses = classes.filter((c) => !c.trashed_at && !c.archived);
  // The library table keeps archived classes visible (marked "To be archived")
  // so admins can still see them while removal awaits manager approval.
  const tableClasses = classes.filter((c) => !c.trashed_at);
  const isArchivedFinal = (c) => c.archive_status === 'archived';
  const rev = currentRev(catalog);
  const revApproved = rev.status === 'Approved';
  const isAssigned = (c) => !!c.curriculum_id || (masterToCurricula.get(c.id)?.size > 0);
  const statusOf = (c) => (isArchivedFinal(c) ? 'archived' : (c.library_approved || approvedClassIds.has(c.id) || (revApproved && isAssigned(c))) ? 'approved' : 'draft');
  const STATUS_STYLE = {
    draft: 'bg-slate-100 text-slate-600',
    approved: 'bg-emerald-50 text-emerald-700',
    archived: 'bg-amber-50 text-amber-700',
  };

  const filtered = tableClasses.filter((c) => {
    if (typeFilter !== 'all' && c.content_type !== typeFilter) return false;
    const st = statusOf(c);
    if (statusFilter === 'active' ? st === 'archived' : statusFilter !== 'all' && st !== statusFilter) return false;
    if (curriculumFilter !== 'all' && !classMatchesCurriculum(c, curriculumFilter)) return false;
    if (search && !c.title?.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const sortValue = (c) => {
    if (sortKey === 'title') return c.title?.toLowerCase() || '';
    if (sortKey === 'content_type') return c.content_type || '';
    if (sortKey === 'curriculum') return curName(c.curriculum_id).toLowerCase();
    return '';
  };
  // View toggle: parents = masters only, placements = child rows only,
  // specialties = placed rows grouped by specialty, all = grouped tree.
  const viewFiltered = filtered.filter((c) => {
    if (viewMode === 'parents') return !isChild(c);
    if (viewMode === 'placements') return isChild(c);
    if (viewMode === 'specialties') return !!c.curriculum_id && !c._edge;
    return true;
  });
  // Only-views count distinct values: Curriculum Only = distinct curricula,
  // Specialty Only = distinct specialties. Classes Only and All show rows.
  // Empty keys never merge, so nothing is hidden by accident.
  const viewRows = (() => {
    if (viewMode === 'all') return viewFiltered;
    if (viewMode === 'parents') return viewFiltered;
    if (viewMode === 'placements') return dedupeBy(viewFiltered, (c) => c.curriculum_id || '');
    return dedupeBy(viewFiltered, (c) => specOf(c.curriculum_id).id);
  })();
  // Groups are built from the very same rows as the filter button count, so
  // the groups always sum to the button. Curriculum Only groups every catalog
  // curriculum (empty ones show no rows); Specialty Only groups by specialty.
  const specialtySections = viewMode === 'specialties'
    ? groupLibraryRowsBySpecialty(viewRows, catalog.specialties, (c) => specOf(c.curriculum_id).id)
    : null;
  const curriculumSections = viewMode === 'placements'
    ? groupLibraryRowsBySpecialty(viewRows, catalog.curriculums.map((c) => ({ id: c.id, name: c.name })), (c) => c.curriculum_id || '')
    : null;
  const sections = viewMode === 'specialties' ? specialtySections : viewMode === 'placements' ? curriculumSections : null;
  const viewCount = sections ? sections.length : viewRows.length;

  const sorted = [...viewRows].sort((a, b) => {
    if (!sortKey) return 0;
    if (sortKey === 'curriculum') {
      // OPTION A: real curricula group first (A-Z asc), Parents last; desc reverses.
      const aP = !isChild(a), bP = !isChild(b);
      if (aP !== bP) {
        if (sortDir === 'asc') return aP ? 1 : -1;
        return aP ? -1 : 1;
      }
      const va = sortValue(a), vb = sortValue(b);
      if (va < vb) return sortDir === 'asc' ? -1 : 1;
      if (va > vb) return sortDir === 'asc' ? 1 : -1;
      return 0;
    }
    const va = sortValue(a), vb = sortValue(b);
    if (va < vb) return sortDir === 'asc' ? -1 : 1;
    if (va > vb) return sortDir === 'asc' ? 1 : -1;
    return 0;
  });

  // Grouped view (default + class/type sorts): each master followed by its children.
  // Class/Type sorts order masters by the master's value; children stay underneath.
  const kidsByParent = {} as any;
  viewRows.filter(isChild).forEach((k) => { (kidsByParent[k.library_class_id] ||= []).push(k); });
  const mastersInView = viewRows.filter((c) => !isChild(c));
  const sortedMasters = [...mastersInView].sort((a, b) => {
    if (!sortKey || sortKey === 'curriculum') return 0;
    const va = sortValue(a), vb = sortValue(b);
    if (va < vb) return sortDir === 'asc' ? -1 : 1;
    if (va > vb) return sortDir === 'asc' ? 1 : -1;
    return 0;
  });
  const masterIds = new Set(mastersInView.map((c) => c.id));
  const groupedRows = [
    ...sortedMasters.flatMap((m) => [m, ...(kidsByParent[m.id] || [])]),
    ...viewRows.filter((c) => isChild(c) && !masterIds.has(c.library_class_id)),
  ];
  // Curriculum-sort mode flattens by curriculum value (children show "Linked from" parent).
  const treeRows = sortKey === 'curriculum' ? sorted : (viewMode === 'placements' ? sorted : groupedRows);

  const toggleSort = (key) => {
    if (key === 'curriculum') {
      if (sortKey !== 'curriculum') { setSortKey('curriculum'); setSortDir('asc'); }
      else if (sortDir === 'asc') setSortDir('desc');
      else { setSortKey(null); setSortDir('asc'); }
      return;
    }
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir('asc'); }
  };
  const sortIcon = (col) => {
    if (sortKey !== col) return <ArrowUpDown className="ml-1 inline h-3 w-3 text-slate-300" />;
    return sortDir === 'asc'
      ? <ArrowUp className="ml-1 inline h-3 w-3 text-indigo-600" />
      : <ArrowDown className="ml-1 inline h-3 w-3 text-indigo-600" />;
  };

  // When a curriculum filter is active, the submission dialog only offers the
  // pending classes associated with that curriculum.
  const dialogPendingClasses = curriculumFilter === 'all'
    ? pendingClasses
    : pendingClasses.filter((c) => classMatchesCurriculum(c, curriculumFilter));

  async function handleUploadPdf(file) {
    setUploading(true);
    try {
      const { file_url } = await lmsApi.integrations.Core.UploadPublicFile({ file });
      return file_url;
    } finally {
      setUploading(false);
    }
  }

  // The snapshot is the only copy: reloading re-reads it from the backend.
  async function reloadClasses() {
    await refreshFromBackend();
  }

  async function addClass(payload) {
    if (!confirmRevEdit("Add class")) return false;
    const { curriculum_ids = [], ...classData } = payload;
    let master;
    try {
      master = await lmsApi.entities.Class.create({
        ...classData,
        curriculum_id: '',
        curriculum_name: '',
        order: 0,
      });
    } catch (error) {
      showError(error, 'The class could not be added.');
      return false;
    }
    // Create linked copies in each selected curriculum (specialty inferred from the curriculum).
    if (curriculum_ids.length > 0) {
      const copies = curriculum_ids.map((curId, idx) => {
        const cur = curriculums.find((c) => c.id === curId);
        return {
          title: master.title,
          description: master.description || '',
          curriculum_id: curId,
          curriculum_name: cur?.name || '',
          library_class_id: master.id,
          content_type: master.content_type,
          type: master.type || 'required',
          content_url: master.content_url || '',
          document_id: master.document_id || '',
          document_title: master.document_title || '',
          live_class_date: master.live_class_date || '',
          live_class_link: master.live_class_link || '',
          available_timings: master.available_timings || [],
          duration_minutes: master.duration_minutes || 0,
          certificate_validity_months: master.certificate_validity_months ?? null,
          retraining_interval_months: master.retraining_interval_months ?? null,
          order: idx,
          has_quiz: !!master.has_quiz,
          ...(cur?.status === 'published' ? { pending_operation: 'add' } : {}),
        };
      });
      await lmsApi.entities.Class.bulkCreate(copies);
      // Mark published curricula as having unpublished changes.
      const publishedAffected = curriculum_ids
        .map((id) => curriculums.find((c) => c.id === id))
        .filter((c) => c && c.status === 'published');
      if (publishedAffected.length > 0) {
        await lmsApi.entities.Curriculum.bulkUpdate(
          publishedAffected.map((c) => ({ id: c.id, has_unpublished_changes: true }))
        );
      }
    }
    setAddOpen(false);
    await reloadClasses();
  }

  async function placeInCurricula(chosenCurricula) {
    if (!placing || placing.library_class_id) return; // only library classes can be placed
    if (!confirmRevEdit("Place class")) return;
    setPlacingBusy(true);
    try {
      const existingIds = new Set();
      const existingByCur = new Map();
      classes.forEach((c) => {
        if (c.library_class_id === placing.id && c.curriculum_id) { existingIds.add(c.curriculum_id); existingByCur.set(c.curriculum_id, c); }
      });
      const chosenIds = new Set(chosenCurricula.map((c) => c.id));
      // Remove placements that were unchecked: backend copies plus shared
      // store memberships (Matrix X / Catalog entries) for the same title.
      const toRemove = [...existingByCur.entries()].filter(([id]) => !chosenIds.has(id)).map(([, c]) => c);
      for (const c of toRemove) {
        try { await lmsApi.entities.Class.delete(c.id); } catch (e) { /* already gone */ }
      }
      const snap = peekSnapshot();
      const titleKey = normStoreTitle(placing.title);
      const sameTitle = snap.classes.filter((c) => normStoreTitle(c.name) === titleKey);
      for (const m of [...snap.memberships]) {
        if (chosenIds.has(m.curriculumId)) continue;
        const c = sameTitle.find((x) => x.id === m.classId);
        if (c) matrixCatalogStore.clearMembership(m.curriculumId, m.classId);
      }
      const copies = [];
      chosenCurricula.forEach((cur, idx) => {
        if (existingIds.has(cur.id)) return;
        // A same-title row already in this specialty just gets the X: no
        // duplicate copy, no duplicate library class.
        const specId = cur.field_specialty_id || snap.curriculums.find((x) => x.id === cur.id)?.specialtyId || '';
        const dup = specId && sameTitle.find((c) => c.specialtyId === specId);
        if (dup) {
          if (!snap.memberships.some((m) => m.curriculumId === cur.id && m.classId === dup.id)) {
            matrixCatalogStore.setMembership(cur.id, dup.id);
          }
          return;
        }
        copies.push({
          title: placing.title,
          description: placing.description || '',
          curriculum_id: cur.id,
          curriculum_name: cur.name,
          library_class_id: placing.id,
          content_type: placing.content_type,
          type: placing.type || 'required',
          content_url: placing.content_url || '',
          document_id: placing.document_id || '',
          document_title: placing.document_title || '',
          live_class_date: placing.live_class_date || '',
          live_class_link: placing.live_class_link || '',
          available_timings: placing.available_timings || [],
          duration_minutes: placing.duration_minutes || 0,
          certificate_validity_months: placing.certificate_validity_months ?? null,
          retraining_interval_months: placing.retraining_interval_months ?? null,
          order: idx,
          has_quiz: !!placing.has_quiz,
          ...(cur.status === 'published' ? { pending_operation: 'add' } : {}),
        });
      });
      if (copies.length > 0) {
        await lmsApi.entities.Class.bulkCreate(copies);
        const publishedAffected = chosenCurricula.filter((c) => c.status === 'published');
        if (publishedAffected.length > 0) {
          await lmsApi.entities.Curriculum.bulkUpdate(
            publishedAffected.map((c) => ({ id: c.id, has_unpublished_changes: true }))
          );
        }
      }
      setPlacing(null);
      // Converge the shared store so Matrix X and Catalog update immediately.
      await reloadClasses();
    } catch (error) {
      showError(error, 'The class could not be placed.');
      await reloadClasses();
    } finally {
      setPlacingBusy(false);
    }
  }

  async function updateClass(cls, payload, note) {
    if (!confirmRevEdit("Edit class")) return false;
    // The prior live state is archived as a revision only when the update is
    // approved in Manager Tasks, so rejected or unsubmitted edits leave no
    // revision behind. Here we just stage the new content and the admin's note.
    try {
      await lmsApi.entities.Class.update(cls.id, {
        ...payload,
        pending_library_update: true,
        pending_change_note: note || '',
      });
    } catch (error) {
      showError(error, 'The class could not be updated.');
      return false;
    }
    setEditing(null);
    await reloadClasses();
    // Library classes are shared, so offer the approval choice right after saving.
    if (!cls.library_class_id) {
      try { setApproving({ kind: 'update', cls: await lmsApi.entities.Class.get(cls.id) }); } catch (e) { /* the row's approve icon stays available */ }
    }
  }


  // When a curriculum filter is active, the dialog lists every class in that
  // curriculum (masters used by it + its copies) so the admin can select all
  // or pick specific ones, including quiz-bearing classes.
  const curriculumClasses = curriculumFilter === 'all'
    ? null
    : liveClasses.filter((c) => classMatchesCurriculum(c, curriculumFilter));
  const listedClasses = curriculumClasses || dialogPendingClasses;
  const filteredCurriculumName = curriculumFilter === 'all'
    ? null
    : curriculums.find((c) => c.id === curriculumFilter)?.name || null;

  async function submitBatch(selected, opts = {} as any) {
    setSubmitting(true);
    try {
      const { cleanQuestion } = await import('../lib/training');
      // Recompute affected curricula from the selected subset only.
      const selectedCurriculumIds = new Set();
      selected.forEach((pc) => {
        classes.filter((c) => c.library_class_id === pc.id).forEach((c) => {
          if (c.curriculum_id) selectedCurriculumIds.add(c.curriculum_id);
        });
      });
      const selectedAffectedCurricula = curriculums.filter((c) => selectedCurriculumIds.has(c.id));
      // Snapshot each selected library class's current content + quiz.
      const changedItems = [];
      for (const cls of selected) {
        const contentSnapshot = {
          title: cls.title,
          description: cls.description || '',
          content_type: cls.content_type,
          content_url: cls.content_url || '',
          document_id: cls.document_id || '',
          document_title: cls.document_title || '',
          available_timings: cls.available_timings || [],
          live_class_link: cls.live_class_link || '',
          live_class_date: cls.live_class_date || '',
          duration_minutes: cls.duration_minutes || 0,
          certificate_validity_months: cls.certificate_validity_months ?? null,
          retraining_interval_months: cls.retraining_interval_months ?? null,
          has_quiz: !!cls.has_quiz,
        };
        let quizSnapshot: any = null;
        if (cls.has_quiz) {
          const quizzes = await lmsApi.entities.Quiz.filter({ class_id: cls.id });
          if (quizzes.length > 0) {
            const quiz = quizzes[0];
            const qsPage = await lmsApi.entities.QuizQuestion.filter({ quiz_id: quiz.id });
            quizSnapshot = {
              passing_score: quiz.passing_score ?? 70,
              questions: (qsPage.items || qsPage).map(cleanQuestion),
            };
          }
        }
        changedItems.push({
          class_id: cls.id,
          class_title: cls.title,
          change_type: quizSnapshot ? 'both' : 'content',
          content_snapshot: contentSnapshot,
          quiz_snapshot: quizSnapshot,
        });
      }

      const batch = await lmsApi.entities.LibraryBatch.create({
        status: 'pending',
        changed_items: changedItems,
        requested_by_id: user?.id || '',
        requested_by_name: user?.full_name || user?.email || '',
        summary: `${changedItems.length} class update(s) affecting ${selectedAffectedCurricula.length} curriculum/curricula`,
      });

      // Create one review request per affected curriculum (or one for the library itself when the class is not placed anywhere).
      const reviews = [];
      const reviewTargets = selectedAffectedCurricula.length > 0
        ? selectedAffectedCurricula.map((cur) => ({ id: cur.id, name: cur.name }))
        : [{ id: '', name: 'Class Library (not placed in a curriculum)' }];
      for (const cur of reviewTargets) {
        reviews.push(await lmsApi.entities.LibraryBatchReview.create({
          batch_id: batch.id,
          curriculum_id: cur.id,
          curriculum_name: cur.name,
          status: 'pending',
        }));
      }

      // Clear the pending flag on the submitted library classes. Generated
      // edge rows share their class's flags: write the real class id once.
      if (selected.length > 0) {
        await lmsApi.entities.Class.bulkUpdate(
          [...new Set(selected.map((c) => (c._edge ? c._classId : c.id)))]
            .map((id) => ({ id, pending_library_update: false }))
        );
      }

      // "Approve myself": do what the manager would do — roll the update out to every affected curriculum.
      if (opts.self) {
        for (const review of reviews) await approveBatchReviewRequest(review, user, { self: true });
      }

      setSubmitOpen(false);
      await reloadClasses();
      setBatchRefresh((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  }

  // A class may only be trashed from the library if it has never been approved
  // (no revision history exists for it yet).
  const canTrash = (c) => !c.library_approved && !approvedClassIds.has(c.id) && !c.trashed_at;

  const parentTitleOf = (c) => classes.find((m) => m.id === c.library_class_id)?.title || '';
  async function removePlacement(child) {
    if (!confirmRevEdit("Remove placement")) return;
    if (!confirm(`Remove "${child.title}" from "${curName(child.curriculum_id)}"? The Parent class stays in the library.`)) return;
    if (child._edge) {
      // Generated placement row: no backend copy exists, the X edge is the placement.
      matrixCatalogStore.clearMembership(child.curriculum_id, child._classId);
      await reloadClasses();
      toast({ title: 'Removed from curriculum', description: `"${child.title}" was removed from "${curName(child.curriculum_id)}".` });
      return;
    }
    try { await lmsApi.entities.Class.delete(child.id); } catch (e) { /* fall through to reload */ }
    await reloadClasses();
    toast({ title: 'Removed from curriculum', description: `"${child.title}" was removed from "${curName(child.curriculum_id)}".` });
  }

  const placementCurriculaOf = (cls) => classes.filter((c) => c.library_class_id === cls.id && c.curriculum_id).map((c) => curName(c.curriculum_id));

  async function trashClass(cls) {
    if (!confirmRevEdit("Trash class")) return;
    setTrashing(true);
    try {
      const now = new Date().toISOString();
      const byName = user?.full_name || user?.email || '';
      // Trash the master plus any linked copies so they leave curricula too.
      // Generated edge rows are not backend rows: never send their ids.
      const toTrash = classes.filter(
        (c) => !c._edge && (c.id === cls.id || c.library_class_id === cls.id)
      );
      await lmsApi.entities.Class.bulkUpdate(
        toTrash.map((c) => ({ id: c.id, trashed_at: now, trashed_by_name: byName }))
      );
      setTrashTarget(null);
      await reloadClasses();
      toast({ title: 'Moved to trash', description: `"${cls.title}" will be permanently deleted in 30 days.` });
    } finally {
      setTrashing(false);
    }
  }

  // An approved class (one that has been published within a curriculum) cannot
  // be deleted from the library — it can only be archived. Archiving marks the
  // master and its linked copies so they leave active lists; the admin then
  // sends each copy for manager approval from the Content Catalog.
  async function archiveClass(cls) {
    if (!confirmRevEdit("Archive class")) return;
    const toArchive = classes.filter(
      (c) => !c._edge && (c.id === cls.id || c.library_class_id === cls.id)
    );
    await lmsApi.entities.Class.bulkUpdate(
      toArchive.map((c) => ({ id: c.id, archived: true }))
    );
    await reloadClasses();
    setApproving({ kind: 'archive', cls });
  }

  // Archive approval for a library class: one request per curriculum copy plus one for the library class itself,
  // so a manager can approve them all in Tasks. "Approve myself" approves every request right away.
  async function submitArchive(cls, opts = {} as any) {
    if (!confirmRevEdit("Archive class")) return;
    const targets = [
      ...classes.filter((c) => !c._edge && c.library_class_id === cls.id && c.curriculum_id),
      cls,
    ];
    for (const t of targets) {
      const request = await lmsApi.entities.ArchiveRequest.create({
        target_type: 'class',
        class_id: t.id,
        class_name: t.title,
        curriculum_id: t.curriculum_id || '',
        curriculum_name: t.curriculum_id ? (t.curriculum_name || curName(t.curriculum_id)) : 'Class Library',
        reason: '',
        requested_by_id: user?.id || '',
        requested_by_name: user?.full_name || user?.email || '',
        status: 'pending',
      });
      if (opts.self) await approveArchiveRequest(request, user, { self: true });
    }
    await reloadClasses();
    setBatchRefresh((k) => k + 1);
    toast({
      title: opts.self ? 'Archived' : 'Sent for review',
      description: opts.self ? `"${cls.title}" is now in the Archived list.` : 'A manager will review the archive request in Tasks.',
    });
  }

  // Revert a pending archival: unarchive the master and its linked copies, and
  // withdraw any pending archive requests so the manager no longer sees them.
  async function revertArchive(cls) {
    if (!confirmRevEdit("Revert class archival")) return;
    if (!confirm(`Revert the archival of "${cls.title}"? It returns to the library and its curricula.`)) return;
    const toRevert = classes.filter(
      (c) => !c._edge && (c.id === cls.id || c.library_class_id === cls.id)
    );
    const classIds = toRevert.map((c) => c.id);
    await lmsApi.entities.Class.bulkUpdate(
      toRevert.map((c) => ({ id: c.id, archived: false }))
    );
    await lmsApi.entities.ArchiveRequest.deleteMany({
      target_type: 'class', status: 'pending', class_id: { $in: classIds },
    });
    await reloadClasses();
    toast({ title: 'Archival reverted', description: `"${cls.title}" is back in the library.` });
  }

  async function restoreArchived(cls) {
    if (!confirmRevEdit("Restore class")) return;
    await lmsApi.entities.Class.update(cls.id, { archive_status: '', archived_date: '' });
    await reloadClasses();
    toast({ title: 'Restored', description: `"${cls.title}" is back in the library as a draft. Place it in a curriculum again if needed.` });
  }

  async function restoreClass(cls) {
    if (!confirmRevEdit("Restore class")) return;
    setRestoring(true);
    try {
      // Trashed rows live outside the derived view: search both lists so the
      // master and every linked copy come back, wherever each one sits.
      const restoreIds = new Set<string>();
      [...trashedClasses, ...classes].forEach((c) => {
        if (!c._edge && (c.id === cls.id || c.library_class_id === cls.id)) restoreIds.add(c.id);
      });
      restoreIds.add(cls.id);
      await lmsApi.entities.Class.bulkUpdate(
        [...restoreIds].map((id) => ({ id, trashed_at: '', trashed_by_name: '' }))
      );
      await reloadClasses();
      toast({ title: 'Restored', description: `"${cls.title}" is back in the library.` });
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Library className="h-5 w-5 text-indigo-600" />
            <h1 className="text-xl font-semibold text-slate-900">Class Library</h1>
          </div>
          <p className="text-sm text-slate-500">Every available class in one place, across PDFs, videos, and live sessions.</p>
        </div>
        <Button onClick={() => setTrashOpen(true)} variant="outline" className="relative shrink-0">
          <Trash2 className="h-4 w-4" />
          <span className="hidden sm:inline">Trash</span>
          {trashedClasses.length > 0 && (
            <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-xs font-semibold text-white">
              {trashedClasses.length}
            </span>
          )}
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search classes…" className="pl-8" />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All content types</SelectItem>
            <SelectItem value="pdf">PDF</SelectItem>
            <SelectItem value="on_demand_video">On-demand video</SelectItem>
            <SelectItem value="live_class">Live class</SelectItem>
            <SelectItem value="linked_document">Linked document</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Draft + Approved</SelectItem>
            <SelectItem value="draft">Draft</SelectItem>
            <SelectItem value="approved">Approved</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
            <SelectItem value="all">All statuses</SelectItem>
          </SelectContent>
        </Select>
        <Select value={curriculumFilter} onValueChange={setCurriculumFilter}>
          <SelectTrigger className="w-[220px]"><span className="flex items-center gap-1.5"><BookOpen className="h-3.5 w-3.5 text-slate-400" /><SelectValue placeholder="All curricula" /></span></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All curricula</SelectItem>
            {curriculums.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <button
          onClick={cycleViewMode}
          aria-label={`Showing: ${viewMode === 'all' ? 'All' : viewMode === 'parents' ? 'Classes Only' : viewMode === 'placements' ? 'Curriculum Only' : 'Specialty Only'}`}
          title="Cycle view: All, Classes Only, Curriculum Only, Specialty Only"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${viewMode === 'all' ? 'border-[#93C5FD] bg-[#DBEAFE] text-[#1E40AF]' : viewMode === 'parents' ? 'border-[#7C3AED] bg-[#7C3AED] text-white' : viewMode === 'placements' ? 'border-[#059669] bg-[#059669] text-white' : 'border-[#F59E0B] bg-[#F59E0B] text-white'}`}
        >
          {viewMode === 'all' ? <Layers className="h-4 w-4" /> : viewMode === 'parents' ? <FileText className="h-4 w-4" /> : viewMode === 'placements' ? <BookOpen className="h-4 w-4" /> : <Library className="h-4 w-4" />}
          Showing: {viewMode === 'all' ? 'All' : viewMode === 'parents' ? 'Classes Only' : viewMode === 'placements' ? 'Curriculum Only' : 'Specialty Only'} ({viewCount})
        </button>
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> Add Class
        </Button>
        <Button onClick={() => setSubmitOpen(true)} disabled={listedClasses.length === 0} variant="default">
          <Send className="mr-1.5 h-4 w-4" /> Submit for Review
          {dialogPendingClasses.length > 0 && (
            <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/20 px-1.5 text-xs font-semibold">
              {dialogPendingClasses.length}
            </span>
          )}
        </Button>
      </div>

      <InProgressActionsPanel refreshKey={batchRefresh} />

      <div className={`rounded-lg border px-3 py-2 text-sm font-medium ${viewMode === 'all' ? 'border-[#93C5FD] bg-[#DBEAFE] text-[#1E40AF]' : viewMode === 'parents' ? 'border-[#7C3AED] bg-[#7C3AED]/10 text-[#7C3AED]' : viewMode === 'placements' ? 'border-[#059669] bg-[#059669]/10 text-[#059669]' : 'border-[#F59E0B] bg-[#F59E0B]/10 text-[#92400E]'}`}>
        {viewMode === 'all' ? 'Viewing All - Parents + Curriculum placements' : viewMode === 'parents' ? 'Viewing Classes Only - Master classes' : viewMode === 'placements' ? 'Viewing Curriculum Only - Placed classes' : 'Viewing Specialty Only - Rows grouped by specialty'}
      </div>
      <div className={`overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm ${viewMode === 'all' ? 'border-t-2 border-t-[#93C5FD]' : viewMode === 'parents' ? 'border-t-2 border-t-[#7C3AED]' : viewMode === 'placements' ? 'border-t-2 border-t-[#059669]' : 'border-t-2 border-t-[#F59E0B]'}`}>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="cursor-pointer select-none px-4 py-3 hover:text-slate-700" onClick={() => toggleSort('title')}>Class {sortIcon('title')}</th>
              <th className="cursor-pointer select-none px-4 py-3 hover:text-slate-700" onClick={() => toggleSort('content_type')}>Type {sortIcon('content_type')}</th>
              <th className="cursor-pointer select-none px-4 py-3 hover:text-slate-700" onClick={() => toggleSort('curriculum')} title="Sort: A-Z, then Z-A, then clear">Curriculum {sortKey === 'curriculum' ? (sortDir === 'asc' ? <span className="ml-1 text-xs text-indigo-600">▲ A-Z</span> : <span className="ml-1 text-xs text-indigo-600">▼ Z-A</span>) : sortIcon('curriculum')}</th>
              <th className="px-4 py-3">Prerequisite</th>
              <th className="px-4 py-3">Specialty</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Schedule</th>
              <th className="px-4 py-3 text-right">Quiz Builder</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(sections ? !sections.length || sections.every((s) => s.rows.length === 0) : treeRows.length === 0) ? (
              <tr>
                <td colSpan={9} className="px-4 py-12 text-center text-sm text-slate-400">
                  No classes match this filter.
                </td>
              </tr>
            ) : (sections ? sections.flatMap((s) => [{ __subheader: s.name, subCount: s.rows.length, id: `subheader-${s.name}` }, ...s.rows]) : treeRows).map((c: any) => {
              if (c.__subheader) {
                return (<tr key={c.id} className="bg-slate-100/70"><td colSpan={9} className="px-4 py-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">{c.__subheader} ({c.subCount})</td></tr>);
              }
              const meta = TYPE_META[c.content_type] || TYPE_META.pdf;
              const Icon = meta.icon;
              const child = isChild(c);
              const hasQuiz = child ? (quizClassIds.has(c.library_class_id) || quizClassIds.has(c.id)) : quizClassIds.has(c.id);
              return (
                <tr key={c.id} className={`hover:bg-slate-50/60 ${child ? 'bg-sky-50/30' : ''}`}>
                  <td className={`py-3 ${child ? 'border-l-2 border-sky-200 pl-9 pr-4 font-normal text-slate-500' : 'px-4 font-bold text-slate-900'}`}>
                    <div className="flex items-center gap-1.5">
                      {(c.pending_library_update || c.archived) && (
                        <RefreshCw className="h-3.5 w-3.5 text-rose-500" />
                      )}
                      {child && <span className="text-sky-300">└</span>}
                      <span className={c.archived ? 'line-through text-slate-500' : ''}>{c.title}</span>
                      {child && viewMode === 'placements' && (
                        <span className="block w-full whitespace-nowrap text-xs text-slate-400">Parent: {parentTitleOf(c)}</span>
                      )}
                      {child && sortKey === 'curriculum' && viewMode !== 'placements' && (
                        <span className="whitespace-nowrap text-xs text-slate-400" title={`Linked from Parent "${parentTitleOf(c)}"`}>Linked from: {parentTitleOf(c)}</span>
                      )}
                      {c.archived && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600" title="To be archived — awaiting manager approval">
                          <Archive className="h-3 w-3" /> To be archived
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${meta.tone}`}>
                      <Icon className="h-3.5 w-3.5" />
                      {meta.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {child ? (
                      <span title={`Linked from Parent "${parentTitleOf(c)}"`} className="inline-flex rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-sky-200">{curName(c.curriculum_id)}</span>
                    ) : (
                      <span title="Source-of-truth class. Not a curriculum. Use Place in curricula to add it to a curriculum." className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">Parent</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {child ? (
                      <button type="button" onClick={() => setPrereqFor(c.curriculum_id)} title="Manage prerequisites for this curriculum" className="text-left text-xs hover:underline">
                        {(prereqByCur.get(c.curriculum_id) || []).length > 0 ? (
                          <span className="inline-flex items-center gap-1 font-medium text-slate-700"><Link2 className="h-3.5 w-3.5 text-slate-400" />{requiresLabel(prereqByCur.get(c.curriculum_id) || [])}</span>
                        ) : (
                          <span className="text-slate-400">None</span>
                        )}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    <span title={rowSpec(c) === '—' ? 'No specialty on this row yet' : `Specialty: ${rowSpec(c)}`} className="text-xs">{rowSpec(c)}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium capitalize ${STATUS_STYLE[statusOf(c)]}`}>{statusOf(c)}</span>
                    {revApproved && isAssigned(c) && !isArchivedFinal(c) && (
                      <span className="ml-1.5 inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200" title={`Part of Approved Matrix Rev ${rev.revNumber}`}>Rev {rev.revNumber}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {c.content_type === 'live_class' ? (
                      (c.available_timings && c.available_timings.length > 0) ? (
                        <ul className="space-y-0.5">
                          {c.available_timings.map((t, i) => (
                            <li key={i} className="text-xs text-slate-600">{formatLiveDate(t)}</li>
                          ))}
                        </ul>
                      ) : (formatLiveDate(c.live_class_date) || <span className="text-slate-400">Not scheduled</span>)
                    ) : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {child ? (
                      <span className="text-xs text-slate-400" title="Quiz is managed on the Parent class">—</span>
                    ) : (
                      <Link to={`/training/quiz/${c.id}`} state={{ from: 'library' }} className="inline-flex items-center gap-1 rounded-lg bg-violet-50 px-2.5 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100">
                        <HelpCircle className="h-3.5 w-3.5" /> {hasQuiz ? 'Edit' : 'Build'}
                      </Link>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" data-rowmenu-btn={c.id} onClick={(e) => openRowMenu(c.id, e.currentTarget.getBoundingClientRect())} title="Row actions" aria-label={`Row actions for ${c.title}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"><MoreHorizontal className="h-4 w-4" /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {menuFor && (() => {
        const c = menuRow(menuFor.id);
        if (!c) return null;
        const items = actionItems(c);
        return createPortal(
          <div data-rowmenu className="fixed z-[100] w-[232px] rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl" style={{ left: menuFor.left, top: menuFor.top }} onMouseLeave={() => setMenuFor(null)} role="menu" aria-label={`Row actions for ${c.title}`}>
            {items.map((it) => (
              <button key={it.key} type="button" role="menuitem" title={it.label} onClick={() => { setMenuFor(null); it.run(); }} className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] ${it.danger ? 'text-rose-600 hover:bg-rose-50' : 'text-slate-700 hover:bg-slate-50'}`}>
                <it.Icon className="h-4 w-4 shrink-0 text-slate-400" /> {it.label}
              </button>
            ))}
          </div>,
          document.body
        );
      })()}

      <AddClassDialog
        isTitleTaken={(t) => isTitleTaken(t, null)}
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSave={addClass}
        uploading={uploading}
        onUploadFile={handleUploadPdf}
        curriculums={curriculums}
      />
      <EditClassDialog
        isTitleTaken={(t, id) => isTitleTaken(t, id)}
        open={!!editing}
        cls={editing}
        onClose={() => setEditing(null)}
        onSave={updateClass}
        uploading={uploading}
        onUploadFile={handleUploadPdf}
      />
      <ClassRevisionHistoryDialog cls={historyClass} onClose={() => setHistoryClass(null)} />
      <PlaceClassInCurriculaDialog
        open={!!placing}
        onClose={() => setPlacing(null)}
        cls={placing}
        curriculums={curriculums}
        classes={classes}
        onConfirm={placeInCurricula}
        busy={placingBusy}
      />
      <CurriculumPrerequisiteDialog
        open={!!prereqFor}
        onClose={() => setPrereqFor(null)}
        curriculumId={prereqFor}
        curriculumName={prereqFor ? curName(prereqFor) : ''}
      />
      <SubmitLibraryBatchDialog
        open={submitOpen}
        onClose={() => setSubmitOpen(false)}
        onConfirm={submitBatch}
        onApproveSelf={(selected) => submitBatch(selected, { self: true })}
        listedClasses={listedClasses}
        allClasses={classes}
        curriculums={curriculums}
        curriculumName={filteredCurriculumName}
        busy={submitting}
      />
      <ApprovalChoiceDialog
        open={!!approving}
        title={approving?.kind === 'archive' ? 'Archive class' : 'Approve class update'}
        description={approving?.kind === 'archive'
          ? `"${approving?.cls?.title}" will be removed from all curricula once approved. A manager can review it, or you can approve it yourself.`
          : `"${approving?.cls?.title}" has changes waiting. A manager can review them, or you can approve them yourself and roll them out right away.`}
        onClose={() => setApproving(null)}
        onSend={() => (approving.kind === 'archive' ? submitArchive(approving.cls) : submitBatch([approving.cls]))}
        onApproveSelf={() => (approving.kind === 'archive' ? submitArchive(approving.cls, { self: true }) : submitBatch([approving.cls], { self: true }))}
      />
      <ConfirmTrashClassDialog
        open={!!trashTarget}
        cls={trashTarget}
        busy={trashing}
        curricula={trashTarget ? placementCurriculaOf(trashTarget) : []}
        onClose={() => setTrashTarget(null)}
        onConfirm={() => trashClass(trashTarget)}
      />
      <LibraryTrashDialog
        open={trashOpen}
        trashed={trashedClasses}
        busy={restoring}
        onClose={() => setTrashOpen(false)}
        onRestore={restoreClass}
      />
    </div>
  );
}