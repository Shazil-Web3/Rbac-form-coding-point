// @ts-nocheck -- ported unchanged from Documents/project (untyped there); add real types file by file later.
/* eslint-disable no-restricted-globals */ // native confirm() kept as in the Base44 original
import React, { useEffect, useMemo, useState } from 'react';
import { lmsApi } from '../lmsClient';
import { getCurrentUser } from '../lib/training';
import { useToast } from '../components/ui/use-toast';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Plus, Search, ListTree, ArrowLeftRight, Trash2 } from 'lucide-react';
import ContentTree from '../components/admin/ContentTree';
import ContentEditDialog from '../components/admin/ContentEditDialog';
import ClassFindReplaceDialog from '../components/admin/ClassFindReplaceDialog';
import PickLibraryClassDialog from '../components/admin/PickLibraryClassDialog';
import ArchiveCurriculumDialog from '../components/admin/ArchiveCurriculumDialog';
import ArchiveSpecialtyDialog from '../components/admin/ArchiveSpecialtyDialog';
import PublishCurriculumDialog from '../components/admin/PublishCurriculumDialog';
import PublishPendingWarningDialog from '../components/admin/PublishPendingWarningDialog';
import ArchivePendingWarningDialog from '../components/admin/ArchivePendingWarningDialog';
import InProgressActionsPanel from '../components/admin/InProgressActionsPanel';
import QuizPreviewDialog from '../components/admin/QuizPreviewDialog';
import ApprovalChoiceDialog from '../components/admin/ApprovalChoiceDialog';
import { approveArchiveRequest, approvePublishRequest } from '../lib/approvals';
import {
  useMatrixCatalog, matrixCatalogStore, contentTypeFor, methodForContentType, NEW_SPECIALTY_LABEL,
  useLibrary, refreshLibrary, normTitle, confirmRevEdit, currentRev,
  trashedStoreClasses, restoreStoreClass, libraryRowFromClass,
} from '../matrixCatalogStore';
import LibraryTrashDialog from '../components/admin/LibraryTrashDialog';

export default function AdminContent() {
  const { toast } = useToast();
  const [user, setUser] = useState<any>(null);
  const catalog = useMatrixCatalog();
  const matrixRev = currentRev(catalog);
  const library = useLibrary();
  const specialties = useMemo(() => catalog.specialties.map((s) => ({ ...s, description: '', status: 'draft' })), [catalog.specialties]);
  const curriculums = useMemo(() => catalog.curriculums.map((c) => ({
    id: c.id,
    name: c.name,
    description: '',
    field_specialty_id: c.specialtyId,
    field_specialty_name: catalog.specialties.find((s) => s.id === c.specialtyId)?.name || '',
    type: c.required ? 'required' : 'elective',
    status: c.status || 'draft',
    code: null,
  })), [catalog.curriculums, catalog.specialties]);
  const classes = useMemo(() => {
    const toRow = (c: (typeof catalog.classes)[number], curriculum_id: string | null, order: number) => ({
      id: c.id,
      specialty_id: c.specialtyId,
      title: c.name,
      description: c.comment,
      curriculum_id,
      curriculum_name: curriculum_id ? (catalog.curriculums.find((x) => x.id === curriculum_id)?.name || '') : '',
      content_type: contentTypeFor(c.trainingMethod),
      trainingMethod: c.trainingMethod,
      documentNumber: c.documentNumber,
      document_id: c.documentNumber,
      document_title: '',
      type: c.kind,
      live_class_date: '',
      live_class_link: '',
      content_url: '',
      duration_minutes: c.durationMinutes,
      order,
      has_quiz: c.hasQuiz,
      archived: false,
      pending_operation: 'none',
    });
    // X is the only membership: a class appears in the Catalog ONLY under the
    // curriculums it has an X in. Rows with no X anywhere are Matrix-only
    // drafts and are never listed here (not even under NOT IN ANY CURRICULUM).
    const rows: any[] = [];
    catalog.memberships.forEach((m, i) => {
      const c = catalog.classes.find((x) => x.id === m.classId);
      if (c) rows.push(toRow(c, m.curriculumId, i));
    });
    return rows;
  }, [catalog]);
  const [expanded, setExpanded] = useState(new Set());
  const [quizzesByClass, setQuizzesByClass] = useState<any>({});
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState('tree'); // 'tree' | 'table'
  const [statusFilter, setStatusFilter] = useState('all');
  const [findOpen, setFindOpen] = useState(false);
  const [archiving, setArchiving] = useState<any>(null);
  const [archivingSpecialty, setArchivingSpecialty] = useState<any>(null);
  const [publishing, setPublishing] = useState<any>(null);
  const [publishWarning, setPublishWarning] = useState<any>(null);
  const [checkingPublish, setCheckingPublish] = useState(false);
  const [archiveWarning, setArchiveWarning] = useState<any>(null);
  const [checkingArchive, setCheckingArchive] = useState(false);
  const [pendingChangeRequests, setPendingChangeRequests] = useState([]);
  const [pendingPublishCurriculumIds, setPendingPublishCurriculumIds] = useState(new Set());
  const [pendingClassArchiveIds, setPendingClassArchiveIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any>(null); // { type, data, parentId? }
  const [pickingFor, setPickingFor] = useState<any>(null); // curriculum being added to
  // Reload the shared Library pool whenever the Add dialog opens so a class
  // just created in Class Library appears immediately, no refresh.
  useEffect(() => {
    if (pickingFor) void refreshLibrary();
  }, [pickingFor]);
  const [quizClassIds, setQuizClassIds] = useState(new Set());
  const [uploading, setUploading] = useState(false);
  const [feedbackKey, setFeedbackKey] = useState(0);
  const [previewQuiz, setPreviewQuiz] = useState<any>(null);
  const [approvalChoice, setApprovalChoice] = useState<any>(null); // { kind, target, count? }
  // Shared Trash: same store bucket as the Class Library and Matrix. One
  // list, one count; Restore untrashes in the store so every view updates.
  const [trashOpen, setTrashOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const trashedRows = useMemo(
    () => trashedStoreClasses(catalog).map((c) => libraryRowFromClass(c)),
    [catalog]
  );
  const restoreTrashed = async (row: any) => {
    if (!confirmRevEdit('Restore class')) return;
    setRestoring(true);
    try {
      await restoreStoreClass(row.id);
      toast({ title: 'Restored', description: `"${row.title}" is back in the library.` });
    } finally {
      setRestoring(false);
    }
  };
  const focusCurriculumId = useState(() => new URLSearchParams(window.location.search).get('curriculum'))[0];

  useEffect(() => {
    (async () => {
      const me = await getCurrentUser();
      setUser(me);
      const { specs, curs } = await reloadAll();
      if (focusCurriculumId) {
        const cur = curs.find((c) => c.id === focusCurriculumId);
        if (cur) {
          setExpanded((prev) => new Set(prev).add(cur.field_specialty_id).add(cur.id));
        }
      }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function reloadAll() {
    const [changes, pubReqs, classArchReqs] = await Promise.all([
      lmsApi.entities.ChangeRequest.filter({ status: 'pending' }),
      lmsApi.entities.PublishRequest.filter({ status: 'pending' }),
      lmsApi.entities.ArchiveRequest.filter({ target_type: 'class', status: 'pending' }),
    ]);
    setPendingChangeRequests(changes.items || changes);
    setPendingPublishCurriculumIds(new Set((pubReqs.items || pubReqs).map((r) => r.curriculum_id)));
    setPendingClassArchiveIds(new Set((classArchReqs.items || classArchReqs).map((r) => r.class_id)));
    setQuizClassIds(new Set());
    return { specs: specialties, curs: curriculums };
  }

  // An approved class (one in a published curriculum) cannot be deleted — it can
  // only be archived. Archiving marks the copy so it leaves the active catalog;
  // the admin then sends it for manager approval to permanently remove it.
  async function archiveClassCopy(cl) {
    if (!confirmRevEdit("Archive class")) return;
    if (!confirm(`Archive "${cl.title}"? It will be removed once the manager approves.`)) return;
    await lmsApi.entities.Class.update(cl.id, { archived: true });
    await reloadAll();
  }

  // Revert a pending archival on a single curriculum copy: unarchive it and
  // withdraw its pending archive request so the manager no longer sees it.
  async function revertClassArchive(cl) {
    if (!confirmRevEdit("Revert class archival")) return;
    if (!confirm(`Revert the archival of "${cl.title}"? It returns to this curriculum.`)) return;
    await lmsApi.entities.Class.update(cl.id, { archived: false });
    await lmsApi.entities.ArchiveRequest.deleteMany({
      target_type: 'class', status: 'pending', class_id: cl.id,
    });
    await reloadAll();
  }

  // Opens the "send for review / approve myself" choice for one archived class.
  function sendClassArchiveApproval(cl) {
    setApprovalChoice({ kind: 'class', target: cl });
  }

  async function submitClassArchive(cl, opts = {} as any) {
    const request = await lmsApi.entities.ArchiveRequest.create({
      target_type: 'class',
      class_id: cl.id,
      class_name: cl.title,
      curriculum_id: cl.curriculum_id || '',
      curriculum_name: cl.curriculum_name || '',
      reason: '',
      requested_by_id: user?.id || '',
      requested_by_name: user?.full_name || user?.email || '',
      status: 'pending',
    });
    if (opts.self) await approveArchiveRequest(request, user, { self: true });
    await reloadAll();
  }

  // Send every archived (not-yet-sent) class under a curriculum for archive
  // approval in one batch, so several removals go through a single
  // curriculum-level action instead of one send per class.
  function sendCurriculumArchiveApproval(cur) {
    const unsent = classes.filter((c) => c.curriculum_id === cur.id && c.archived && !pendingClassArchiveIds.has(c.id));
    if (unsent.length === 0) {
      toast({ title: 'Nothing to send', description: 'No archived classes are awaiting approval.' });
      return;
    }
    setApprovalChoice({ kind: 'curriculum-classes', target: cur, count: unsent.length });
  }

  async function submitCurriculumArchive(cur, opts = {} as any) {
    const unsent = classes.filter((c) => c.curriculum_id === cur.id && c.archived && !pendingClassArchiveIds.has(c.id));
    if (unsent.length === 0) return;
    const created = await lmsApi.entities.ArchiveRequest.bulkCreate(
      unsent.map((cl) => ({
        target_type: 'class',
        class_id: cl.id,
        class_name: cl.title,
        curriculum_id: cl.curriculum_id || '',
        curriculum_name: cl.curriculum_name || cur.name,
        reason: '',
        requested_by_id: user?.id || '',
        requested_by_name: user?.full_name || user?.email || '',
        status: 'pending',
      }))
    );
    if (opts.self) for (const request of created) await approveArchiveRequest(request, user, { self: true });
    await reloadAll();
  }

  async function openQuizPreview(cl) {
    const quizzes = await lmsApi.entities.Quiz.filter({ class_id: cl.id });
    if (quizzes.length > 0) setPreviewQuiz(quizzes[0]);
  }

  async function loadQuizForClass(classId) {
    try {
      const quizzes = await lmsApi.entities.Quiz.filter({ class_id: classId });
      if (quizzes.length === 0) {
        setQuizzesByClass((p) => ({ ...p, [classId]: null }));
        return;
      }
      const quiz = quizzes[0];
      const questionCount = await lmsApi.entities.QuizQuestion.count({ quiz_id: quiz.id });
      setQuizzesByClass((p) => ({ ...p, [classId]: { quiz, questionCount } }));
    } catch {
      setQuizzesByClass((p) => ({ ...p, [classId]: null }));
    }
  }

  function toggleExpand(id) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        if (classes.some((c) => c.id === id) && quizzesByClass[id] === undefined) {
          loadQuizForClass(id);
        }
      }
      return next;
    });
  }

  async function handleUploadPdf(file) {
    setUploading(true);
    try {
      const { file_url } = await lmsApi.integrations.Core.UploadPublicFile({ file });
      return file_url;
    } finally {
      setUploading(false);
    }
  }

  // Add a Class Library entry under a curriculum. Titles come from the Library
  // only: if this specialty already has a row with that title, attach it to
  // the curriculum (the Matrix X); otherwise create the specialty row as a
  // copy carrying the Library's type and description.
  function addLibraryClassToCurriculum(entry) {
    const cur = pickingFor;
    if (!cur || !entry) return;
    if (!confirmRevEdit("Place class in curriculum")) return;
    const specId = catalog.curriculums.find((c) => c.id === cur.id)?.specialtyId || cur.field_specialty_id;
    const key = normTitle(entry.title);
    const existing = catalog.classes.find((c) => c.specialtyId === specId && normTitle(c.name) === key);
    if (existing) {
      if (catalog.memberships.some((m) => m.curriculumId === cur.id && m.classId === existing.id)) {
        toast({
          title: 'Already in this curriculum',
          description: `"${entry.title}" is already part of "${cur.name}". A class can only appear once per curriculum.`,
          variant: 'destructive',
        });
      } else {
        matrixCatalogStore.setMembership(cur.id, existing.id);
      }
      setPickingFor(null);
      return;
    }
    matrixCatalogStore.createClass(specId, {
      name: entry.title,
      documentNumber: '',
      trainingMethod: methodForContentType(entry.contentType),
      comment: entry.description || '',
    }, [cur.id]);
    setPickingFor(null);
  }

  function saveItem() {
    if (!confirmRevEdit("Edit Catalog")) return;
    const { type, data, parentId } = editing;
    if (type === 'specialty') {
      if (data.id) {
        matrixCatalogStore.renameSpecialty(data.id, data.name);
      } else {
        matrixCatalogStore.createSpecialty(data.name || 'New Specialty');
      }
    } else if (type === 'curriculum') {
      if (data.id) {
        matrixCatalogStore.renameCurriculum(data.id, data.name);
        matrixCatalogStore.setCurriculumRequired(data.id, (data.type || 'required') === 'required');
      } else if (parentId) {
        const id = matrixCatalogStore.createCurriculum(parentId, data.name || 'New Curriculum');
        if (id) matrixCatalogStore.setCurriculumRequired(id, (data.type || 'required') === 'required');
      }
    } else if (type === 'class') {
      // Single shared Training Method field: keep the stored method unless the
      // Content Type select was changed to a different method family.
      const unchangedMethod = !data.trainingMethod || data.content_type === contentTypeFor(data.trainingMethod);
      const method = unchangedMethod ? (data.trainingMethod || methodForContentType(data.content_type)) : methodForContentType(data.content_type);
      const fields = {
        name: data.title || 'New class',
        documentNumber: data.documentNumber ?? '',
        trainingMethod: method,
        comment: data.description ?? '',
        kind: (data.type === 'elective' ? 'elective' : 'required') as 'required' | 'elective',
        durationMinutes: Number(data.duration_minutes) || 0,
        order: Number(data.order) || 0,
        hasQuiz: !!data.has_quiz,
      };
      if (data.id) {
        matrixCatalogStore.updateClass(data.id, fields);
        setQuizzesByClass((p) => { const n = { ...p }; delete n[data.id]; return n; });
      } else if (parentId) {
        const cur = catalog.curriculums.find((c) => c.id === parentId);
        if (cur) {
          matrixCatalogStore.createClass(cur.specialtyId, fields, [parentId]);
        } else if (catalog.specialties.some((s) => s.id === parentId)) {
          matrixCatalogStore.createClass(parentId, fields, []);
        }
      }
      setEditing(null);
      return;
    }
    setEditing(null);
  }

  function deleteItem(type, id, curriculumId?) {
    if (!confirmRevEdit("Delete Catalog item")) return;
    if (type === 'specialty') {
      const s = catalog.specialties.find((x) => x.id === id);
      const nCur = catalog.curriculums.filter((c) => c.specialtyId === id).length;
      const nCls = catalog.classes.filter((c) => c.specialtyId === id).length;
      if (!confirm(`Delete "${s?.name}" and its ${nCur} curriculum(s) and ${nCls} class(es)? The Matrix tab will be deleted too. This cannot be undone.`)) return;
      matrixCatalogStore.deleteSpecialty(id);
      return;
    }
    if (type === 'curriculum') {
      const c = catalog.curriculums.find((x) => x.id === id);
      const n = catalog.memberships.filter((m) => m.curriculumId === id).length;
      if (!confirm(`Delete "${c?.name}"? Its ${n} class assignment(s) (X marks) will be removed from the Matrix. Classes stay in the specialty. This cannot be undone.`)) return;
      matrixCatalogStore.deleteCurriculum(id);
      return;
    }
    if (type === 'class') {
      const cl = catalog.classes.find((c) => c.id === id);
      if (curriculumId) {
        const cur = catalog.curriculums.find((c) => c.id === curriculumId);
        if (!confirm(`Remove "${cl?.name}" from "${cur?.name}"? The X will be cleared in the Matrix. The class stays in the specialty.`)) return;
        matrixCatalogStore.clearMembership(curriculumId, id);
        return;
      }
      if (!confirm(`Delete "${cl?.name}"? This cannot be undone.`)) return;
      matrixCatalogStore.deleteClass(id);
    }
  }

  async function requestArchive(c) {
    if (!c) return;
    setCheckingArchive(true);
    try {
      const pending = await lmsApi.entities.ArchiveRequest.filter({
        curriculum_id: c.id, status: 'pending',
      });
      if (pending.length > 0) {
        const latest = pending.sort((a, b) => new Date(b.created_date).getTime() - new Date(a.created_date).getTime())[0];
        setArchiveWarning({
          request_id: latest.id,
          item_name: c.name,
          curriculum_name: c.name,
          sent_on: latest.created_date,
          requested_by_name: latest.requested_by_name,
        });
        return;
      }
      setArchiving(c);
    } finally {
      setCheckingArchive(false);
    }
  }

  async function requestArchiveSpecialty(s) {
    if (!s) return;
    setCheckingArchive(true);
    try {
      const pending = await lmsApi.entities.ArchiveRequest.filter({
        target_type: 'specialty', specialty_id: s.id, status: 'pending',
      });
      if (pending.length > 0) {
        const latest = pending.sort((a, b) => new Date(b.created_date).getTime() - new Date(a.created_date).getTime())[0];
        setArchiveWarning({
          request_id: latest.id,
          item_name: s.name,
          sent_on: latest.created_date,
          requested_by_name: latest.requested_by_name,
        });
        return;
      }
      setArchivingSpecialty(s);
    } finally {
      setCheckingArchive(false);
    }
  }

  async function withdrawArchiveRequest() {
    if (!archiveWarning?.request_id) return;
    if (!confirm('Withdraw this archive request? The manager will no longer see it for review.')) return;
    await lmsApi.entities.ArchiveRequest.delete(archiveWarning.request_id);
    setArchiveWarning(null);
    setFeedbackKey((k) => k + 1);
    await reloadAll();
  }

  async function archiveCurriculum(reason, opts = {} as any) {
    if (!archiving) return;
    const request = await lmsApi.entities.ArchiveRequest.create({
      target_type: 'curriculum',
      curriculum_id: archiving.id,
      curriculum_name: archiving.name,
      reason: reason || '',
      requested_by_id: user?.id || '',
      requested_by_name: user?.full_name || user?.email || '',
      status: 'pending',
    });
    if (opts.self) await approveArchiveRequest(request, user, { self: true });
    setArchiving(null);
    setFeedbackKey((k) => k + 1);
    await reloadAll();
  }

  async function archiveSpecialty(reason, opts = {} as any) {
    if (!archivingSpecialty) return;
    const request = await lmsApi.entities.ArchiveRequest.create({
      target_type: 'specialty',
      specialty_id: archivingSpecialty.id,
      specialty_name: archivingSpecialty.name,
      reason: reason || '',
      requested_by_id: user?.id || '',
      requested_by_name: user?.full_name || user?.email || '',
      status: 'pending',
    });
    if (opts.self) await approveArchiveRequest(request, user, { self: true });
    setArchivingSpecialty(null);
    setFeedbackKey((k) => k + 1);
    await reloadAll();
  }

  async function requestPublish(c) {
    if (!c) return;
    setCheckingPublish(true);
    try {
      const pending = await lmsApi.entities.PublishRequest.filter({
        curriculum_id: c.id, status: 'pending',
      });
      if (pending.length > 0) {
        const latest = pending.sort((a, b) => new Date(b.created_date).getTime() - new Date(a.created_date).getTime())[0];
        setPublishWarning({
          request_id: latest.id,
          curriculum_name: c.name,
          sent_on: latest.created_date,
          requested_by_name: latest.requested_by_name,
        });
        return;
      }
      setPublishing(c);
    } finally {
      setCheckingPublish(false);
    }
  }

  async function withdrawPublishRequest() {
    if (!publishWarning?.request_id) return;
    if (!confirm('Withdraw this publish request? The manager will no longer see it for review.')) return;
    await lmsApi.entities.PublishRequest.delete(publishWarning.request_id);
    setPublishWarning(null);
    setFeedbackKey((k) => k + 1);
    await reloadAll();
  }

  async function publishCurriculum(reason, opts = {} as any) {
    if (!publishing) return;
    const publishRequest = await lmsApi.entities.PublishRequest.create({
      curriculum_id: publishing.id,
      curriculum_name: publishing.name,
      reason: reason || '',
      requested_by_id: user?.id || '',
      requested_by_name: user?.full_name || user?.email || '',
      status: 'pending',
    });
    // Bundle unsent archived classes into the same approval send so a
    // curriculum has a single "Send for approval" action covering both
    // pending structure changes and archived class removals.
    const unsentArchived = classes.filter((c) => c.curriculum_id === publishing.id && c.archived && !pendingClassArchiveIds.has(c.id));
    let archiveRequests = [];
    if (unsentArchived.length > 0) {
      archiveRequests = await lmsApi.entities.ArchiveRequest.bulkCreate(
        unsentArchived.map((cl) => ({
          target_type: 'class',
          class_id: cl.id,
          class_name: cl.title,
          curriculum_id: cl.curriculum_id || '',
          curriculum_name: cl.curriculum_name || publishing.name,
          reason: '',
          requested_by_id: user?.id || '',
          requested_by_name: user?.full_name || user?.email || '',
          status: 'pending',
        }))
      );
    }
    if (opts.self) {
      // Same steps a manager would take: remove the archived classes first, then publish.
      for (const request of archiveRequests) await approveArchiveRequest(request, user, { self: true });
      await approvePublishRequest(publishRequest, user, { self: true });
    }
    setPublishing(null);
    setFeedbackKey((k) => k + 1);
    await reloadAll();
  }

  if (loading) {
    return <div className="flex items-center justify-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-indigo-600" /></div>;
  }

  if (user && user.role !== 'admin') {
    return <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">You don't have access to this page.</div>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <InProgressActionsPanel refreshKey={feedbackKey} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Content Catalog</h1>
          <p className="text-sm text-slate-500">
            Expand a specialty to see its curriculums, a curriculum to see its classes, and a class to see its quiz.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            <button
              onClick={() => setViewMode('tree')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${viewMode === 'tree' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <ListTree className="h-4 w-4" /> Tree
            </button>
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[140px]"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="published">Published</SelectItem>
              <SelectItem value="archived">Archived</SelectItem>
            </SelectContent>
          </Select>
          {viewMode === 'tree' && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search classes…" className="w-56 pl-8" />
            </div>
          )}
          <Button onClick={() => setEditing({ type: 'specialty', data: { name: '', description: '' } })}>
            <Plus className="mr-1.5 h-4 w-4" /> {NEW_SPECIALTY_LABEL}
          </Button>
          <Button onClick={() => setFindOpen(true)} variant="outline">
            <ArrowLeftRight className="mr-1.5 h-4 w-4" /> Find & Replace
          </Button>
          <Button onClick={() => setTrashOpen(true)} variant="outline" className="relative shrink-0">
            <Trash2 className="h-4 w-4" />
            <span className="hidden sm:inline">Trash</span>
            {trashedRows.length > 0 && (
              <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-xs font-semibold text-white">
                {trashedRows.length}
              </span>
            )}
          </Button>
        </div>
      </div>

      <ContentTree
        specialties={specialties}
        curriculums={curriculums}
        classes={classes}
        quizzesByClass={quizzesByClass}
        expanded={expanded}
        onToggle={toggleExpand}
        search={search}
        onEdit={setEditing}
        onDelete={deleteItem}
        onArchive={requestArchive}
        onArchiveSpecialty={requestArchiveSpecialty}
        onPublish={requestPublish}
        statusFilter={statusFilter}
        pendingChangeRequests={pendingChangeRequests}
        pendingPublishCurriculumIds={pendingPublishCurriculumIds}
        onPickClass={setPickingFor}
        onViewQuiz={openQuizPreview}
        onArchiveClass={archiveClassCopy}
        onSendClassArchiveApproval={sendClassArchiveApproval}
        onSendCurriculumArchiveApproval={sendCurriculumArchiveApproval}
        onRevertArchive={revertClassArchive}
        pendingClassArchiveIds={pendingClassArchiveIds}
        matrixRev={matrixRev}
      />

      <ContentEditDialog
        editing={editing}
        setEditing={setEditing}
        uploading={uploading}
        onUploadFile={handleUploadPdf}
        onSave={saveItem}
      />

      <ClassFindReplaceDialog
        open={findOpen}
        onOpenChange={setFindOpen}
        classes={classes}
        curriculums={curriculums}
        specialties={specialties}
        onDone={reloadAll}
      />

      <ArchiveCurriculumDialog
        curriculum={archiving}
        onClose={() => setArchiving(null)}
        onConfirm={archiveCurriculum}
        onApproveSelf={(reason) => archiveCurriculum(reason, { self: true })}
      />

      <ArchiveSpecialtyDialog
        specialty={archivingSpecialty}
        onClose={() => setArchivingSpecialty(null)}
        onConfirm={archiveSpecialty}
        onApproveSelf={(reason) => archiveSpecialty(reason, { self: true })}
      />

      <PublishCurriculumDialog
        curriculum={publishing}
        onClose={() => setPublishing(null)}
        onConfirm={publishCurriculum}
        onApproveSelf={(reason) => publishCurriculum(reason, { self: true })}
      />

      <PublishPendingWarningDialog
        warning={publishWarning}
        onClose={() => setPublishWarning(null)}
        onWithdraw={withdrawPublishRequest}
      />

      <ArchivePendingWarningDialog
        warning={archiveWarning}
        onClose={() => setArchiveWarning(null)}
        onWithdraw={withdrawArchiveRequest}
      />

      <PickLibraryClassDialog
        open={!!pickingFor}
        onClose={() => setPickingFor(null)}
        library={library}
        usedTitles={
          pickingFor ? classes.filter((c) => c.curriculum_id === pickingFor.id).map((c) => c.title) : []
        }
        curriculumName={pickingFor?.name}
        onPick={addLibraryClassToCurriculum}
      />

      <QuizPreviewDialog quiz={previewQuiz} onClose={() => setPreviewQuiz(null)} />

      <ApprovalChoiceDialog
        open={!!approvalChoice}
        title="Archive approval"
        description={approvalChoice?.kind === 'class'
          ? `Send "${approvalChoice.target.title}" for archive approval? A manager reviews the removal, or you can approve it yourself.`
          : approvalChoice ? `Send ${approvalChoice.count} archived class(es) from "${approvalChoice.target.name}" for approval? A manager reviews the removal, or you can approve it yourself.` : ''}
        onClose={() => setApprovalChoice(null)}
        onSend={() => (approvalChoice.kind === 'class' ? submitClassArchive(approvalChoice.target) : submitCurriculumArchive(approvalChoice.target))}
        onApproveSelf={() => (approvalChoice.kind === 'class' ? submitClassArchive(approvalChoice.target, { self: true }) : submitCurriculumArchive(approvalChoice.target, { self: true }))}
      />

      <LibraryTrashDialog
        open={trashOpen}
        trashed={trashedRows}
        busy={restoring}
        onClose={() => setTrashOpen(false)}
        onRestore={restoreTrashed}
      />
    </div>
  );
}