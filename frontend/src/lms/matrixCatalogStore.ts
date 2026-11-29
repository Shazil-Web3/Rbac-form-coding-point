import { useSyncExternalStore } from 'react';
import apiClient from '../api/apiClient';

// Single source of truth shared by the Matrix page and the Content Catalog page.
// Both pages read from this store and re-render on change. No copies, no mirrors.
// In-memory only: no backend, no API, no persistence.
//
// Mapping:
//   Specialty  = Matrix family tab
//   Curriculum = Matrix function column
//   Class      = Matrix row / SOP
//   Membership = X cell (class belongs to curriculum)

export type Specialty = { id: string; name: string; code: string };
export type Curriculum = {
  id: string; name: string; specialtyId: string; required: boolean; sortOrder?: number;
  // Backend publish status (e.g. 'published'). Read-only here: the Library
  // derives approval from it, Matrix/Catalog ignore it.
  status?: string;
};
export type MatrixClass = {
  id: string; name: string; documentNumber: string; trainingMethod: string;
  comment: string; specialtyId: string; kind: 'required' | 'elective';
  durationMinutes: number; order: number; hasQuiz: boolean;
  // Backend library master this row is linked to (same title). Lets Matrix
  // rows for library titles persist without tripping the unique-title rule.
  libraryClassId?: string | null;
  // Passive backend passthroughs (read mapping only — never written by the
  // store). Lets the Library render as a pure derived view of this snapshot:
  // no second fetch, no second bucket. Matrix/Catalog never read these.
  curriculumId?: string | null;
  contentType?: string;
  trashedAt?: string | null;
  archived?: boolean;
  archiveStatus?: string | null;
  archivedDate?: string | null;
  libraryApproved?: boolean;
  pendingLibraryUpdate?: boolean;
  pendingChangeNote?: string | null;
  availableTimings?: any[];
  liveClassDate?: string | null;
  liveClassLink?: string | null;
  contentUrl?: string | null;
  documentTitle?: string | null;
  certificateValidityMonths?: number | null;
  retrainingIntervalMonths?: number | null;
};
export type Membership = { curriculumId: string; classId: string };
// A prerequisite edge between two function columns (curriculums): taking `to`
// requires first completing `from`. Same shape the Matrix Links row used;
// now shared so Matrix and Content Catalog read one bucket.
export type PrerequisiteType = 'Must complete first' | 'Recommended order';
// A Matrix revision (approval + lock). One row per Rev; the latest row is the
// current version. No snapshots of data — rows only carry the Rev number,
// status, kind, and change counters. Matrix, Catalog and Library all read the
// same latest row, so one Rev number shows everywhere.
export type RevStatus = 'Draft' | 'Approved' | 'Archived';
export type RevKind = 'Major' | 'Minor';
export type MatrixRev = {
  id: string; revNumber: number; status: RevStatus; kind: RevKind | null; note: string;
  placementChanges: number; structuralChanged: boolean;
};
export type Prerequisite = {
  id: string; from: string; to: string; type: PrerequisiteType;
  scope: 'all' | 'selected'; tabIds: string[]; note: string;
};

export type Method = 'Read and understand' | 'Read' | 'Instructor Led' | 'Instructor Led/Read' | 'eLearning' | 'On-the-Job';
export const METHODS: Method[] = ['Read and understand', 'Read', 'Instructor Led', 'Instructor Led/Read', 'eLearning', 'On-the-Job'];
export const DEFAULT_FUNCTIONS = ['CTL', 'CTM', 'XTM V&V', 'XTM Risk', 'XTM SW Dev', 'XTM R&D', 'XTM Ops', 'XTM S&S'];

// Single shared label for the create-specialty action (Matrix tab bar button
// and Content Catalog button). Specialty = Tab: both call createSpecialty().
export const NEW_SPECIALTY_LABEL = 'New Specialty';

export function contentTypeFor(method: string): 'pdf' | 'on_demand_video' | 'live_class' | 'linked_document' {
  const m = (method || '').toLowerCase();
  if (m.includes('video') || m.includes('elearning') || m.includes('e-learning')) return 'on_demand_video';
  if (m.includes('live') || m.includes('instructor') || m.includes('on-the-job')) return 'live_class';
  if (m.includes('linked')) return 'linked_document';
  return 'pdf';
}

export function methodForContentType(contentType: string): Method {
  switch (contentType) {
    case 'on_demand_video': return 'eLearning';
    case 'live_class': return 'Instructor Led';
    case 'linked_document': return 'Read and understand';
    default: return 'Read';
  }
}

type Snapshot = {
  specialties: Specialty[];
  curriculums: Curriculum[];
  classes: MatrixClass[];
  memberships: Membership[];
  prerequisites: Prerequisite[];
  revisions: MatrixRev[];
  revTracking: { placementChanges: number; structuralChanged: boolean };
};

// One shared Class Library pool for the Matrix and Content Catalog pickers.
// A library entry is the global class (Title / Content Type / Description);
// Matrix rows and Catalog placements are per-specialty copies of it.
export type LibraryEntry = { id: string; title: string; contentType: string; description: string };
export const normTitle = (t: string) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');

let uidCounter = 1000;
// Client-side ids are temp ids (never persisted as-is); the backend returns
// real ids on create and the store rekeys memory to them.
const nid = (prefix: string) => `tmp-${prefix}-${uidCounter++}`;
const isPersistedId = (id: string) => !id.startsWith('tmp-') && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

const buildSeed = (): Snapshot => {
  const specialties: Specialty[] = [
    { id: 'spec-gq', name: 'General Quality', code: 'GQ' },
    { id: 'spec-dc', name: 'Design Control', code: 'DC' },
    { id: 'spec-mfg', name: 'Manufacturing', code: 'MFG' },
    { id: 'spec-sw', name: 'Software', code: 'SW' },
    { id: 'spec-safety', name: 'Safety', code: 'SAF' },
    { id: 'spec-hr', name: 'HR / Ethics', code: 'HR' },
  ];
  const suffixBySpec: Record<string, string> = {
    'spec-gq': 'QUALITY', 'spec-dc': 'DC', 'spec-mfg': 'MFG',
    'spec-sw': 'SW', 'spec-safety': 'SAF', 'spec-hr': 'HR',
  };
  const curriculums: Curriculum[] = [];
  for (const spec of specialties) {
    const suffix = suffixBySpec[spec.id];
    for (const fn of DEFAULT_FUNCTIONS) {
      curriculums.push({
        id: `cur-${spec.id.slice(5)}-${fn.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: `${fn} ${suffix}`, specialtyId: spec.id, required: true,
      });
    }
  }
  const curId = (specId: string, fnName: string) => {
    const found = curriculums.find((c) => c.specialtyId === specId && c.name === fnName);
    if (!found) throw new Error(`seed: missing curriculum ${fnName}`);
    return found.id;
  };
  type SeedRow = { spec: string; name: string; doc: string; method: Method; fns: string[] };
  const seedRows: SeedRow[] = [
    { spec: 'spec-gq', name: 'GMP Training', doc: 'N/A', method: 'Instructor Led', fns: ['CTL QUALITY', 'CTM QUALITY', 'XTM V&V QUALITY', 'XTM Risk QUALITY', 'XTM SW Dev QUALITY', 'XTM R&D QUALITY', 'XTM Ops QUALITY', 'XTM S&S QUALITY'] },
    { spec: 'spec-gq', name: 'Global Quality Manual', doc: 'MAN0001703', method: 'Read and understand', fns: ['CTL QUALITY', 'CTM QUALITY', 'XTM V&V QUALITY', 'XTM Risk QUALITY', 'XTM SW Dev QUALITY', 'XTM R&D QUALITY', 'XTM Ops QUALITY', 'XTM S&S QUALITY'] },
    { spec: 'spec-gq', name: 'Global CAPA Policy', doc: 'POL0000197', method: 'Read', fns: ['CTL QUALITY', 'CTM QUALITY', 'XTM V&V QUALITY', 'XTM Risk QUALITY', 'XTM Ops QUALITY', 'XTM S&S QUALITY'] },
    { spec: 'spec-gq', name: 'Global Competence', doc: 'SOP0006294', method: 'Read and understand', fns: ['CTL QUALITY', 'CTM QUALITY', 'XTM V&V QUALITY', 'XTM Risk QUALITY', 'XTM SW Dev QUALITY', 'XTM R&D QUALITY', 'XTM Ops QUALITY', 'XTM S&S QUALITY'] },
    { spec: 'spec-gq', name: 'Global Electronic Signature', doc: 'POL0000054', method: 'Read', fns: ['CTL QUALITY', 'CTM QUALITY', 'XTM V&V QUALITY', 'XTM R&D QUALITY', 'XTM S&S QUALITY'] },
    { spec: 'spec-gq', name: 'Good Documentation Practices', doc: 'SOP0001928', method: 'Read and understand', fns: ['CTL QUALITY', 'CTM QUALITY', 'XTM V&V QUALITY', 'XTM SW Dev QUALITY', 'XTM R&D QUALITY', 'XTM Ops QUALITY', 'XTM S&S QUALITY'] },
    { spec: 'spec-dc', name: 'Product Commercialization', doc: 'SOP0003105', method: 'Instructor Led/Read', fns: ['CTL DC', 'CTM DC', 'XTM V&V DC', 'XTM R&D DC', 'XTM S&S DC'] },
    { spec: 'spec-dc', name: 'Design Controls', doc: 'N/A', method: 'Instructor Led', fns: ['CTL DC', 'CTM DC', 'XTM V&V DC', 'XTM R&D DC', 'XTM Ops DC', 'XTM S&S DC'] },
    { spec: 'spec-dc', name: 'IPP&S', doc: 'WIN0004139', method: 'Read', fns: ['CTL DC', 'CTM DC'] },
    { spec: 'spec-dc', name: 'Customer Requirements', doc: 'WIN0004137', method: 'Read', fns: ['CTL DC', 'CTM DC', 'XTM V&V DC', 'XTM R&D DC'] },
    { spec: 'spec-dc', name: 'Design Verification', doc: 'WIN0004135', method: 'Read', fns: ['CTL DC', 'CTM DC', 'XTM V&V DC', 'XTM R&D DC'] },
    { spec: 'spec-dc', name: 'Design Transfer', doc: 'WIN0004134', method: 'Read', fns: ['CTL DC', 'CTM DC'] },
    { spec: 'spec-dc', name: 'Traceability Matrix', doc: 'WIN0004138', method: 'Read', fns: ['CTL DC', 'CTM DC', 'XTM V&V DC', 'XTM R&D DC'] },
    { spec: 'spec-dc', name: 'Design Reviews', doc: 'WIN0004140', method: 'Read', fns: ['CTL DC', 'CTM DC', 'XTM R&D DC', 'XTM S&S DC'] },
    { spec: 'spec-mfg', name: 'Cleanroom Practices & Gowning', doc: 'SOP0003412', method: 'Instructor Led', fns: ['CTL MFG', 'CTM MFG', 'XTM Ops MFG', 'XTM S&S MFG'] },
    { spec: 'spec-mfg', name: 'Production Line Clearance', doc: 'SOP0003408', method: 'Instructor Led/Read', fns: ['CTL MFG', 'XTM Ops MFG', 'XTM S&S MFG'] },
    { spec: 'spec-mfg', name: 'Equipment Calibration & Maintenance', doc: 'SOP0003420', method: 'Read and understand', fns: ['CTL MFG', 'CTM MFG', 'XTM Ops MFG', 'XTM R&D MFG'] },
    { spec: 'spec-mfg', name: 'Nonconforming Product Handling', doc: 'SOP0003426', method: 'Read', fns: ['CTL MFG', 'CTM MFG', 'XTM Ops MFG', 'XTM S&S MFG', 'XTM Risk MFG'] },
    { spec: 'spec-mfg', name: 'Batch Records & Traceability', doc: 'SOP0003431', method: 'On-the-Job', fns: ['CTL MFG', 'XTM Ops MFG', 'CTM MFG'] },
    { spec: 'spec-sw', name: 'Software Development Lifecycle', doc: 'SOP0005110', method: 'Read and understand', fns: ['CTL SW', 'CTM SW', 'XTM SW Dev SW', 'XTM R&D SW', 'XTM V&V SW'] },
    { spec: 'spec-sw', name: 'Software Verification & Validation', doc: 'SOP0005114', method: 'Read', fns: ['XTM SW Dev SW', 'XTM V&V SW', 'XTM R&D SW', 'CTL SW'] },
    { spec: 'spec-sw', name: 'Cybersecurity & Data Integrity', doc: 'SOP0005121', method: 'eLearning', fns: ['XTM SW Dev SW', 'CTL SW', 'CTM SW', 'XTM R&D SW', 'XTM Risk SW'] },
    { spec: 'spec-sw', name: 'Change Control for Software', doc: 'SOP0005128', method: 'Read', fns: ['XTM SW Dev SW', 'CTL SW', 'CTM SW', 'XTM V&V SW'] },
    { spec: 'spec-sw', name: 'Electronic Records & Signatures', doc: 'POL0000054', method: 'Read', fns: ['XTM SW Dev SW', 'CTL SW', 'CTM SW', 'XTM V&V SW'] },
    { spec: 'spec-safety', name: 'General Safety & Emergency Response', doc: 'SOP0007201', method: 'Instructor Led', fns: ['CTL SAF', 'CTM SAF', 'XTM V&V SAF', 'XTM Risk SAF', 'XTM SW Dev SAF', 'XTM R&D SAF', 'XTM Ops SAF', 'XTM S&S SAF'] },
    { spec: 'spec-safety', name: 'Chemical Handling & SDS', doc: 'SOP0007206', method: 'Instructor Led', fns: ['XTM Ops SAF', 'XTM S&S SAF', 'CTL SAF', 'CTM SAF'] },
    { spec: 'spec-safety', name: 'Risk Assessment & Hazard Controls', doc: 'SOP0007210', method: 'Read and understand', fns: ['XTM Risk SAF', 'CTL SAF', 'CTM SAF', 'XTM Ops SAF', 'XTM S&S SAF'] },
    { spec: 'spec-safety', name: 'Incident Reporting & Investigation', doc: 'SOP0007214', method: 'Read', fns: ['CTL SAF', 'CTM SAF', 'XTM Ops SAF', 'XTM S&S SAF', 'XTM Risk SAF'] },
    { spec: 'spec-hr', name: 'Code of Conduct & Business Ethics', doc: 'POL0008101', method: 'Read and understand', fns: ['CTL HR', 'CTM HR', 'XTM V&V HR', 'XTM Risk HR', 'XTM SW Dev HR', 'XTM R&D HR', 'XTM Ops HR', 'XTM S&S HR'] },
    { spec: 'spec-hr', name: 'Anti-Harassment & Respectful Workplace', doc: 'POL0008107', method: 'eLearning', fns: ['CTL HR', 'CTM HR', 'XTM V&V HR', 'XTM Risk HR', 'XTM SW Dev HR', 'XTM R&D HR', 'XTM Ops HR', 'XTM S&S HR'] },
    { spec: 'spec-hr', name: 'Data Privacy', doc: 'POL0008112', method: 'Read', fns: ['CTL HR', 'CTM HR', 'XTM R&D HR', 'XTM SW Dev HR'] },
  ];
  const classes: MatrixClass[] = seedRows.map((r, i) => ({
    id: `cls-seed-${i}`, name: r.name, documentNumber: r.doc, trainingMethod: r.method,
    comment: '', specialtyId: r.spec, kind: 'required', durationMinutes: 0, order: i, hasQuiz: false,
  }));
  const byName = new Map(classes.map((c) => [`${c.specialtyId}|${c.name}`, c.id]));
  const memberships: Membership[] = [];
  for (const r of seedRows) {
    const classId = byName.get(`${r.spec}|${r.name}`)!;
    for (const fn of r.fns) memberships.push({ curriculumId: curId(r.spec, fn), classId });
  }
  return { specialties, curriculums, classes, memberships, prerequisites: [], revisions: [], revTracking: { placementChanges: 0, structuralChanged: false } };
};

let snapshot: Snapshot = buildSeed();
const listeners = new Set<() => void>();
const commit = (patch: Partial<Snapshot> | ((s: Snapshot) => Partial<Snapshot>)) => {
  snapshot = { ...snapshot, ...(typeof patch === 'function' ? patch(snapshot) : patch) };
  listeners.forEach((l) => l());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useMatrixCatalog(): Snapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export const matrixCatalogStore = {
  createSpecialty(name: string): string {
    const clean = name.trim() || 'New Specialty';
    const id = nid('spec');
    commit((s) => ({
      specialties: [...s.specialties, { id, name: clean, code: '' }],
    }));
    trackStructuralChange();
    enqueue({
      tempIds: [id],
      run: async () => {
        if (!snapshot.specialties.some((s) => s.id === id)) return;
        const s = snapshot.specialties.find((x) => x.id === id)!;
        const rec = await entCreate(ENT.specialty, specialtyToRecord(s));
        rekeySpecialty(id, rec);
      },
    });
    return id;
  },
  renameSpecialty(id: string, name: string): void {
    const clean = name.trim();
    if (!clean) return;
    commit((s) => ({ specialties: s.specialties.map((x) => (x.id === id ? { ...x, name: clean } : x)) }));
    enqueue({
      tempIds: [id],
      run: async () => {
        const real = resolveId(id);
        const s = snapshot.specialties.find((x) => x.id === real);
        if (!s || !isPersistedId(real)) return;
        await entUpdate(ENT.specialty, real, { name: s.name });
      },
    });
  },
  deleteSpecialty(id: string): void {
    const doomedCurs = snapshot.curriculums.filter((c) => c.specialtyId === id).map((c) => c.id);
    const doomedClasses = snapshot.classes.filter((c) => c.specialtyId === id).map((c) => c.id);
    trackPlacementChange(snapshot.memberships.filter((m) => doomedCurs.includes(m.curriculumId) || doomedClasses.includes(m.classId)).length);
    trackStructuralChange();
    commit((s) => {
      const curIds = new Set(s.curriculums.filter((c) => c.specialtyId === id).map((c) => c.id));
      const classIds = new Set(s.classes.filter((c) => c.specialtyId === id).map((c) => c.id));
      const specOf = new Map(s.curriculums.map((c) => [c.id, c.specialtyId]));
      return {
        specialties: s.specialties.filter((x) => x.id !== id),
        curriculums: s.curriculums.filter((c) => c.specialtyId !== id),
        classes: s.classes.filter((c) => c.specialtyId !== id),
        memberships: s.memberships.filter((m) => !curIds.has(m.curriculumId) && !classIds.has(m.classId)),
        prerequisites: s.prerequisites.filter((p) => {
          if (curIds.has(p.from) || curIds.has(p.to)) return false;
          const fams = new Set([specOf.get(p.from), specOf.get(p.to)]);
          return !(fams.size === 1 && fams.has(id));
        }),
      };
    });
    dropQueuedOpsFor([id, ...doomedCurs, ...doomedClasses]);
    const real = resolveId(id);
    if (!isPersistedId(real)) return;
    const realCurs = doomedCurs.map(resolveId).filter(isPersistedId);
    const realClasses = doomedClasses.map(resolveId).filter(isPersistedId);
    enqueue({
      tempIds: [],
      run: async () => {
        if (realCurs.length) {
          await entDeleteWhere(ENT.membership, { $or: [{ curriculum_id: { $in: realCurs } }, { class_id: { $in: realClasses } }] });
          await entDeleteWhere(ENT.prerequisite, { $or: [{ from_curriculum_id: { $in: realCurs } }, { to_curriculum_id: { $in: realCurs } }] });
          if (realClasses.length) await entDeleteWhere(ENT.class, { id: { $in: realClasses } });
          await entDeleteWhere(ENT.curriculum, { id: { $in: realCurs } });
        }
        await entDelete(ENT.specialty, real);
      },
    });
  },
  createCurriculum(specialtyId: string, name: string): string {
    const clean = name.trim();
    if (!clean) return '';
    const id = nid('cur');
    commit((s) => ({ curriculums: [...s.curriculums, { id, name: clean, specialtyId, required: true }] }));
    trackStructuralChange();
    enqueue({
      tempIds: [id],
      run: async () => {
        const cur = snapshot.curriculums.find((c) => c.id === id);
        if (!cur) return;
        const realSpec = resolveId(cur.specialtyId);
        if (!isPersistedId(realSpec)) return;
        const order = snapshot.curriculums.filter((c) => c.specialtyId === realSpec).findIndex((c) => c.id === id);
        const rec = await entCreate(ENT.curriculum, curriculumToRecord({ ...cur, specialtyId: realSpec }, order < 0 ? 0 : order));
        rekeyCurriculum(id, rec);
      },
    });
    return id;
  },
  renameCurriculum(id: string, name: string): void {
    const clean = name.trim();
    if (!clean) return;
    commit((s) => ({ curriculums: s.curriculums.map((c) => (c.id === id ? { ...c, name: clean } : c)) }));
    enqueue({
      tempIds: [id],
      run: async () => {
        const real = resolveId(id);
        const c = snapshot.curriculums.find((x) => x.id === real);
        if (!c || !isPersistedId(real)) return;
        await entUpdate(ENT.curriculum, real, { name: c.name });
      },
    });
  },
  setCurriculumRequired(id: string, required: boolean): void {
    commit((s) => ({ curriculums: s.curriculums.map((c) => (c.id === id ? { ...c, required } : c)) }));
    enqueue({
      tempIds: [id],
      run: async () => {
        const real = resolveId(id);
        const c = snapshot.curriculums.find((x) => x.id === real);
        if (!c || !isPersistedId(real)) return;
        await entUpdate(ENT.curriculum, real, { type: c.required ? 'required' : 'elective' });
      },
    });
  },
  deleteCurriculum(id: string): void {
    const removedPlacements = snapshot.memberships.filter((m) => m.curriculumId === id).length;
    trackPlacementChange(removedPlacements);
    trackStructuralChange();
    commit((s) => ({
      curriculums: s.curriculums.filter((c) => c.id !== id),
      memberships: s.memberships.filter((m) => m.curriculumId !== id),
      prerequisites: s.prerequisites.filter((p) => p.from !== id && p.to !== id),
    }));
    dropQueuedOpsFor([id]);
    const real = resolveId(id);
    if (!isPersistedId(real)) return;
    enqueue({
      tempIds: [],
      run: async () => {
        await entDeleteWhere(ENT.membership, { curriculum_id: real });
        await entDeleteWhere(ENT.prerequisite, { $or: [{ from_curriculum_id: real }, { to_curriculum_id: real }] });
        await entDelete(ENT.curriculum, real);
      },
    });
  },
  moveCurriculum(id: string, dir: -1 | 1): void {
    commit((s) => {
      const cur = s.curriculums.find((c) => c.id === id);
      if (!cur) return {};
      const ids = s.curriculums.filter((c) => c.specialtyId === cur.specialtyId).map((c) => c.id);
      const pos = ids.indexOf(id);
      const target = pos + dir;
      if (pos < 0 || target < 0 || target >= ids.length) return {};
      const a = s.curriculums.findIndex((c) => c.id === ids[pos]);
      const b = s.curriculums.findIndex((c) => c.id === ids[target]);
      const next = [...s.curriculums];
      [next[a], next[b]] = [next[b], next[a]];
      return { curriculums: next };
    });
    const spec = snapshot.curriculums.find((c) => c.id === id)?.specialtyId || '';
    enqueue({ tempIds: [id], run: () => persistCurriculumOrder(spec) });
  },
  createClass(specialtyId: string, fields: Partial<Pick<MatrixClass, 'name' | 'documentNumber' | 'trainingMethod' | 'comment' | 'kind' | 'durationMinutes' | 'order' | 'hasQuiz'>> = {}, curriculumIds: string[] = [], index?: number): string {
    const id = nid('cls');
    const siblings = snapshot.classes.filter((c) => c.specialtyId === specialtyId);
    const at = index === undefined ? siblings.length : Math.max(0, Math.min(index, siblings.length));
    const name = fields.name ?? 'New training';
    // Link rows for existing library titles to their master so the backend
    // unique-title rule accepts the write (no duplicate library class).
    const libraryClassId = libraryMasterIds.get(normTitle(name)) || null;
    const cls: MatrixClass = {
      id, name, documentNumber: fields.documentNumber ?? '',
      trainingMethod: fields.trainingMethod ?? 'Read', comment: fields.comment ?? '',
      specialtyId, kind: fields.kind ?? 'required', durationMinutes: fields.durationMinutes ?? 0,
      order: fields.order ?? at, hasQuiz: fields.hasQuiz ?? false,
      libraryClassId,
    };
    commit((s) => {
      const next = [...s.classes];
      const positions = next.map((c, i) => (c.specialtyId === specialtyId ? i : -1)).filter((i) => i >= 0);
      next.splice(at >= positions.length ? next.length : positions[at], 0, cls);
      return {
        classes: next,
        memberships: [...s.memberships, ...curriculumIds.map((curriculumId) => ({ curriculumId, classId: id }))],
      };
    });
    trackPlacementChange(curriculumIds.length);
    enqueue({
      tempIds: [id, ...curriculumIds],
      run: async () => {
        const cl = snapshot.classes.find((c) => c.id === id);
        if (!cl) return;
        const realSpec = resolveId(cl.specialtyId);
        if (!isPersistedId(realSpec)) return;
        const mirrorTmp = curriculumIds[0];
        const mirrorReal = mirrorTmp ? resolveId(mirrorTmp) : null;
        const rec = await entCreate(ENT.class, classToRecord(cl, mirrorReal && isPersistedId(mirrorReal) ? mirrorReal : null));
        rekeyClass(id, rec);
        const realClass = resolveId(id);
        for (const tmpCur of curriculumIds) {
          const rc = resolveId(tmpCur);
          if (!isPersistedId(rc)) continue;
          if (!snapshot.memberships.some((m) => m.classId === realClass && m.curriculumId === rc)) continue;
          await entCreate(ENT.membership, { curriculum_id: rc, class_id: realClass });
        }
      },
    });
    return id;
  },
  updateClass(id: string, patch: Partial<Pick<MatrixClass, 'name' | 'documentNumber' | 'trainingMethod' | 'comment' | 'kind' | 'durationMinutes' | 'order' | 'hasQuiz'>>): void {
    commit((s) => ({ classes: s.classes.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
    enqueue({
      tempIds: [id],
      run: async () => {
        const real = resolveId(id);
        const cl = snapshot.classes.find((c) => c.id === real);
        if (!cl || !isPersistedId(real)) return;
        // Cell save: never touch the mirror curriculum. updateClass cannot
        // carry a curriculum change (not in its patch type), so the stored
        // mirror always stays exactly as it was.
        await entUpdate(ENT.class, real, classToRecord(cl, null, false));
      },
    });
  },
  deleteClass(id: string): void {
    const removedPlacements = snapshot.memberships.filter((m) => m.classId === id).length;
    trackPlacementChange(removedPlacements);
    commit((s) => ({
      classes: s.classes.filter((c) => c.id !== id),
      memberships: s.memberships.filter((m) => m.classId !== id),
    }));
    dropQueuedOpsFor([id]);
    const real = resolveId(id);
    if (!isPersistedId(real)) return;
    enqueue({
      tempIds: [],
      run: async () => {
        await entDeleteWhere(ENT.membership, { class_id: real });
        await entDelete(ENT.class, real);
      },
    });
  },
  moveClass(id: string, dir: -1 | 1): void {
    commit((s) => {
      const target = s.classes.find((c) => c.id === id);
      if (!target) return {};
      const idxs = s.classes.map((c, i) => (c.specialtyId === target.specialtyId ? i : -1)).filter((i) => i >= 0);
      const pos = idxs.indexOf(s.classes.findIndex((c) => c.id === id));
      const targetPos = pos + dir;
      if (pos < 0 || targetPos < 0 || targetPos >= idxs.length) return {};
      const next = [...s.classes];
      [next[idxs[pos]], next[idxs[targetPos]]] = [next[idxs[targetPos]], next[idxs[pos]]];
      return { classes: next };
    });
    const spec = snapshot.classes.find((c) => c.id === id)?.specialtyId || '';
    enqueue({ tempIds: [id], run: () => persistClassOrder(spec) });
  },
  reorderClasses(specialtyId: string, orderedIds: string[]): void {
    commit((s) => {
      const rank = new Map(orderedIds.map((id, i) => [id, i]));
      const fam = s.classes
        .filter((c) => c.specialtyId === specialtyId)
        .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
      const firstIdx = s.classes.findIndex((c) => c.specialtyId === specialtyId);
      if (firstIdx < 0) return {};
      const next = [...s.classes];
      next.splice(firstIdx, fam.length, ...fam);
      return { classes: next };
    });
    enqueue({ tempIds: [], run: () => persistClassOrder(specialtyId) });
  },
  // Membership writes are the lock point: while the Matrix is Approved or
  // Archived, X toggles are rejected (false) and nothing is counted.
  // Returns false when rejected, true otherwise (including no-op duplicates).
  setMembership(curriculumId: string, classId: string): boolean {
    if (!curriculumId || !classId) return false;
    if (isRevLocked()) return false;
    if (snapshot.memberships.some((m) => m.curriculumId === curriculumId && m.classId === classId)) return true;
    commit((s) => ({ memberships: [...s.memberships, { curriculumId, classId }] }));
    trackPlacementChange(1);
    enqueue({
      tempIds: [curriculumId, classId],
      run: async () => {
        const rc = resolveId(curriculumId);
        const rl = resolveId(classId);
        if (!isPersistedId(rc) || !isPersistedId(rl)) return;
        if (!snapshot.memberships.some((m) => m.curriculumId === rc && m.classId === rl)) return;
        await entCreate(ENT.membership, { curriculum_id: rc, class_id: rl });
        if (snapshot.classes.some((c) => c.id === rl)) {
          const m = snapshot.memberships.find((x) => x.classId === rl);
          await entUpdate(ENT.class, rl, { curriculum_id: m ? m.curriculumId : null });
        }
      },
    });
    return true;
  },
  clearMembership(curriculumId: string, classId: string): boolean {
    if (isRevLocked()) return false;
    if (!snapshot.memberships.some((m) => m.curriculumId === curriculumId && m.classId === classId)) return true;
    commit((s) => ({ memberships: s.memberships.filter((m) => !(m.curriculumId === curriculumId && m.classId === classId)) }));
    trackPlacementChange(1);
    enqueue({
      tempIds: [curriculumId, classId],
      run: async () => {
        const rc = resolveId(curriculumId);
        const rl = resolveId(classId);
        await entDeleteWhere(ENT.membership, { curriculum_id: rc, class_id: rl });
        if (isPersistedId(rl) && snapshot.classes.some((c) => c.id === rl)) {
          const m = snapshot.memberships.find((x) => x.classId === rl);
          await entUpdate(ENT.class, rl, { curriculum_id: m ? m.curriculumId : null });
        }
      },
    });
    return true;
  },
  toggleMembership(curriculumId: string, classId: string): boolean {
    if (isRevLocked()) return false;
    if (snapshot.memberships.some((m) => m.curriculumId === curriculumId && m.classId === classId)) {
      return matrixCatalogStore.clearMembership(curriculumId, classId);
    }
    return matrixCatalogStore.setMembership(curriculumId, classId);
  },
  createPrerequisite(input: { from: string; to: string; type?: PrerequisiteType; scope?: 'all' | 'selected'; tabIds?: string[]; note?: string }): string {
    const edge = {
      from: resolveId(input.from),
      to: resolveId(input.to),
      type: input.type || 'Must complete first',
      scope: input.scope || 'selected',
      tabIds: (input.tabIds || []).map(resolveId),
      note: (input.note || '').trim(),
    };
    if (!edge.from || !edge.to || edge.from === edge.to) return '';
    if (!snapshot.curriculums.some((c) => c.id === edge.from)) return '';
    if (!snapshot.curriculums.some((c) => c.id === edge.to)) return '';
    // No duplicate edges: same endpoints with overlapping tabs.
    const overlaps = (a: Prerequisite, tabs: string[], scope: 'all' | 'selected') =>
      a.scope === 'all' || scope === 'all' || a.tabIds.some((t) => tabs.includes(t));
    if (snapshot.prerequisites.some((p) => p.from === edge.from && p.to === edge.to && overlaps(p, edge.tabIds, edge.scope))) return '';
    if (prerequisiteCreatesCycle(snapshot, edge.from, edge.to, edge.scope, edge.tabIds, null)) return '';
    const id = nid('preq');
    const rec: Prerequisite = { id, ...edge };
    commit((s) => ({ prerequisites: [...s.prerequisites, rec] }));
    enqueue({
      tempIds: [id, edge.from, edge.to, ...edge.tabIds],
      run: async () => {
        if (!snapshot.prerequisites.some((p) => p.id === id)) return;
        const from = resolveId(edge.from);
        const to = resolveId(edge.to);
        if (!isPersistedId(from) || !isPersistedId(to)) return;
        const tabs = edge.tabIds.map(resolveId).filter(isPersistedId);
        const created = await entCreate(ENT.prerequisite, prerequisiteToRecord({ ...rec, from, to, tabIds: tabs }));
        rekeyPrerequisite(id, created);
      },
    });
    return id;
  },
  updatePrerequisite(id: string, patch: Partial<Pick<Prerequisite, 'from' | 'to' | 'type' | 'scope' | 'tabIds' | 'note'>>): void {
    const cur = snapshot.prerequisites.find((p) => p.id === id);
    if (!cur) return;
    const next: Prerequisite = {
      ...cur,
      from: patch.from !== undefined ? resolveId(patch.from) : cur.from,
      to: patch.to !== undefined ? resolveId(patch.to) : cur.to,
      type: patch.type ?? cur.type,
      scope: patch.scope ?? cur.scope,
      tabIds: patch.tabIds !== undefined ? patch.tabIds.map(resolveId) : cur.tabIds,
      note: patch.note !== undefined ? patch.note : cur.note,
    };
    if (!next.from || !next.to || next.from === next.to) return;
    if (!snapshot.curriculums.some((c) => c.id === next.from)) return;
    if (!snapshot.curriculums.some((c) => c.id === next.to)) return;
    const overlaps = (a: Prerequisite) =>
      a.scope === 'all' || next.scope === 'all' || a.tabIds.some((t) => next.tabIds.includes(t));
    if (snapshot.prerequisites.some((p) => p.id !== id && p.from === next.from && p.to === next.to && overlaps(p))) return;
    if (prerequisiteCreatesCycle(snapshot, next.from, next.to, next.scope, next.tabIds, id)) return;
    commit((s) => ({ prerequisites: s.prerequisites.map((p) => (p.id === id ? next : p)) }));
    enqueue({
      tempIds: [id, next.from, next.to, ...next.tabIds],
      run: async () => {
        const real = resolveId(id);
        const live = snapshot.prerequisites.find((p) => p.id === real);
        if (!live || !isPersistedId(real)) return;
        const from = resolveId(live.from);
        const to = resolveId(live.to);
        if (!isPersistedId(from) || !isPersistedId(to)) return;
        await entUpdate(ENT.prerequisite, real, prerequisiteToRecord({ ...live, from, to, tabIds: live.tabIds.map(resolveId).filter(isPersistedId) }));
      },
    });
  },
  deletePrerequisite(id: string): void {
    if (!snapshot.prerequisites.some((p) => p.id === id)) return;
    commit((s) => ({ prerequisites: s.prerequisites.filter((p) => p.id !== id) }));
    dropQueuedOpsFor([id]);
    const real = resolveId(id);
    if (!isPersistedId(real)) return;
    enqueue({
      tempIds: [],
      run: async () => {
        await entDelete(ENT.prerequisite, real);
      },
    });
  },
  prerequisitesOf(specialtyId: string): Prerequisite[] {
    return snapshot.prerequisites.filter((p) => p.scope === 'all' || p.tabIds.includes(specialtyId));
  },
  curriculaOf(specialtyId: string): Curriculum[] {
    return snapshot.curriculums.filter((c) => c.specialtyId === specialtyId);
  },
  classesOf(specialtyId: string): MatrixClass[] {
    return snapshot.classes.filter((c) => c.specialtyId === specialtyId);
  },
  membersOf(curriculumId: string): MatrixClass[] {
    const ids = new Set(snapshot.memberships.filter((m) => m.curriculumId === curriculumId).map((m) => m.classId));
    return snapshot.classes.filter((c) => ids.has(c.id));
  },
  curriculaOfClass(classId: string): Curriculum[] {
    const ids = new Set(snapshot.memberships.filter((m) => m.classId === classId).map((m) => m.curriculumId));
    return snapshot.curriculums.filter((c) => ids.has(c.id));
  },
  reset(): void {
    dropQueuedOpsFor(snapshot.prerequisites.map((p) => p.id));
    snapshot = buildSeed();
    library = [];
    libraryLive = false;
    libraryMasterIds.clear();
    ensuredLibraryTitles.clear();
    listeners.forEach((l) => l());
  },
  // ---------- Matrix revisions (approval + lock) ----------
  // One row per Rev; the latest row is the current version. Approving the
  // current Draft freezes memberships (X toggles rejected) until a new Draft
  // Rev is opened via warning-Continue, Unapprove, or a fresh edit.
  beginNextRev(note: string): string {
    const cur = currentRev();
    if (cur.status === 'Draft' && cur.id) return cur.id;
    const n = snapshot.revisions.length ? Math.max(...snapshot.revisions.map((r) => r.revNumber)) + 1 : 1;
    const id = nid('rev');
    const rec: MatrixRev = { id, revNumber: n, status: 'Draft', kind: 'Minor', note: note || '', placementChanges: 0, structuralChanged: false };
    commit((s) => ({ revisions: [...s.revisions, rec], revTracking: { placementChanges: 0, structuralChanged: false } }));
    enqueue({
      tempIds: [id],
      run: async () => {
        if (!snapshot.revisions.some((r) => r.id === id)) return;
        const created = await entCreate(ENT.revision, revisionToRecord(rec));
        rekeyRev(id, created);
      },
    });
    return id;
  },
  // Approve the current Draft Rev. Returns false unless a Draft is current.
  // Kind is counted from accumulated changes: structural change or more than
  // 5 placement changes = Major, otherwise Minor.
  approveRev(): boolean {
    const cur = currentRev();
    if (cur.status !== 'Draft') return false;
    const t = snapshot.revTracking;
    const kind: RevKind = (t.structuralChanged || t.placementChanges > 5) ? 'Major' : 'Minor';
    if (!cur.id) {
      const id = nid('rev');
      const rec: MatrixRev = { id, revNumber: 1, status: 'Approved', kind, note: '', placementChanges: t.placementChanges, structuralChanged: t.structuralChanged };
      commit((s) => ({ revisions: [rec], revTracking: { placementChanges: 0, structuralChanged: false } }));
      enqueue({
        tempIds: [id],
        run: async () => {
          if (!snapshot.revisions.some((r) => r.id === id)) return;
          const created = await entCreate(ENT.revision, revisionToRecord(rec));
          rekeyRev(id, created);
        },
      });
      return true;
    }
    const id = cur.id;
    commit((s) => ({
      revisions: s.revisions.map((r) => (r.id === id ? { ...r, status: 'Approved' as RevStatus, kind, placementChanges: t.placementChanges, structuralChanged: t.structuralChanged } : r)),
      revTracking: { placementChanges: 0, structuralChanged: false },
    }));
    enqueue({
      tempIds: [id],
      run: async () => {
        const real = resolveId(id);
        const live = snapshot.revisions.find((r) => r.id === real);
        if (!live || !isPersistedId(real)) return;
        await entUpdate(ENT.revision, real, { status: 'Approved', kind, placement_changes: live.placementChanges, structural_changed: live.structuralChanged });
      },
    });
    return true;
  },
  // Back to Draft: opens Rev X+1 as a working Draft. Never deletes history.
  unapproveRev(note?: string): string {
    const cur = currentRev();
    if (cur.status !== 'Approved' && cur.status !== 'Archived') return '';
    return matrixCatalogStore.beginNextRev(note || `Unapproved from Rev ${cur.revNumber}`);
  },
  // Archive the current Approved Rev. Archived locks like Approved.
  archiveRev(): boolean {
    const cur = currentRev();
    if (cur.status !== 'Approved' || !cur.id) return false;
    const id = cur.id;
    commit((s) => ({ revisions: s.revisions.map((r) => (r.id === id ? { ...r, status: 'Archived' as RevStatus } : r)) }));
    enqueue({
      tempIds: [id],
      run: async () => {
        const real = resolveId(id);
        if (!snapshot.revisions.some((r) => r.id === real) || !isPersistedId(real)) return;
        await entUpdate(ENT.revision, real, { status: 'Archived' });
      },
    });
    return true;
  },
};

// ---------- Matrix revision helpers ----------
// Latest row wins. No rows yet = implicit Rev 1 Draft (nothing to approve from,
// nothing locked).
export function currentRev(s: Snapshot = snapshot): MatrixRev {
  if (!s.revisions.length) {
    return { id: '', revNumber: 1, status: 'Draft', kind: null, note: '', placementChanges: 0, structuralChanged: false };
  }
  return s.revisions.reduce((a, b) => (b.revNumber > a.revNumber ? b : a));
}
export function isRevLocked(s: Snapshot = snapshot): boolean {
  const st = currentRev(s).status;
  return st === 'Approved' || st === 'Archived';
}
// Live masters with no curriculum and no copies: excluded from a Rev.
export function unassignedMasters(s: Snapshot = snapshot): MatrixClass[] {
  // Unassigned = no Curriculum placement AND no Matrix X in any tab.
  // Assigned = at least one X OR at least one Curriculum placement (a copy's
  // placement assigns its master too). Counted from membership edges, never
  // from the mirror field, so the count cannot drift when mirrors do.
  const live = s.classes.filter((c) => !c.trashedAt);
  const withX = new Set(s.memberships.map((m) => m.classId));
  const placed = new Set<string>();
  for (const c of live) if (c.libraryClassId) placed.add(c.libraryClassId);
  return live.filter((c) => !withX.has(c.id) && !placed.has(c.id));
}
function trackPlacementChange(n: number): void {
  if (n <= 0) return;
  commit((s) => ({ revTracking: { placementChanges: s.revTracking.placementChanges + n, structuralChanged: s.revTracking.structuralChanged } }));
  void persistRevTracking();
}
function trackStructuralChange(): void {
  commit((s) => ({ revTracking: { placementChanges: s.revTracking.placementChanges, structuralChanged: true } }));
  void persistRevTracking();
}
// Mirror the change counters onto the latest Draft row so a reload keeps them.
async function persistRevTracking(): Promise<void> {
  const rev = currentRev();
  if (rev.status !== 'Draft' || !rev.id) return;
  if (!isPersistedId(resolveId(rev.id))) return;
  enqueue({
    tempIds: [rev.id],
    run: async () => {
      const r = resolveId(rev.id);
      const live = snapshot.revisions.find((x) => x.id === r);
      if (!live || !isPersistedId(r)) return;
      const cur = snapshot.revTracking;
      await entUpdate(ENT.revision, r, { placement_changes: cur.placementChanges, structural_changed: cur.structuralChanged });
    },
  });
}
// Shared warning gate for all three views. Editing an Approved/Archived Matrix
// (or its curriculums/specialties) warns with Continue/Cancel; Continue opens
// Rev X+1 as a working Draft and allows the edit. Draft matrices pass through.
export function confirmRevEdit(action: string): boolean {
  const cur = currentRev();
  if (cur.status !== 'Approved' && cur.status !== 'Archived') return true;
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
  const ok = window.confirm(`You are editing an ${cur.status} Matrix - Rev ${cur.revNumber}. This will create Rev ${cur.revNumber + 1} / Minor change. Continue?`);
  if (!ok) return false;
  matrixCatalogStore.beginNextRev(`${action} on Rev ${cur.revNumber}`);
  return true;
}

// ---------- Backend persistence ----------
// Reuses the exact generic entity backend the Content Catalog already saves
// through: Postgres table lms_records behind /api/lms/entities/:entity
// (see backend/src/training/b44Entities.ts). Specialty -> FieldSpecialty,
// Curriculum -> Curriculum, Class -> Class, Membership -> MatrixMembership
// (the join the M:N mapping needs; same backend type, no new backend code).
// Memory commits first for instant UI; the same change is then written back.
// A failed write keeps the in-memory change, surfaces status 'error', and
// waits for retry — nothing is silently lost.

const ENT = {
  specialty: 'FieldSpecialty',
  curriculum: 'Curriculum',
  class: 'Class',
  membership: 'MatrixMembership',
  prerequisite: 'MatrixPrerequisite',
  revision: 'MatrixRev',
} as const;
const entUrl = (e: string) => `/api/lms/entities/${e}`;

async function entList(e: string): Promise<any[]> {
  const { data } = await apiClient.post(`${entUrl(e)}/query`, {});
  return data?.items || data || [];
}
async function entCreate(e: string, payload: any): Promise<any> {
  const { data } = await apiClient.post(entUrl(e), payload);
  return data;
}
async function entUpdate(e: string, id: string, patch: any): Promise<any> {
  const { data } = await apiClient.put(`${entUrl(e)}/${id}`, patch);
  return data;
}
async function entDelete(e: string, id: string): Promise<void> {
  await apiClient.delete(`${entUrl(e)}/${id}`);
}
async function entDeleteWhere(e: string, query: any): Promise<void> {
  await apiClient.post(`${entUrl(e)}/delete-many`, { query });
}

function specialtyToRecord(s: Specialty): any {
  return { name: s.name, ...(s.code ? { code: s.code } : {}) };
}
function curriculumToRecord(c: Curriculum, sortOrder: number): any {
  return {
    name: c.name,
    field_specialty_id: c.specialtyId,
    type: c.required ? 'required' : 'elective',
    sort_order: sortOrder,
  };
}
function classToRecord(c: MatrixClass, mirrorCurriculumId: string | null, includeMirror = true): any {
  return {
    title: c.name,
    description: c.comment,
    // Cell saves must never touch the mirror: it is written only where a
    // curriculum is explicitly assigned (create, place, membership sync).
    // Rewriting it to the first membership on every save teleports the row.
    ...(includeMirror ? { curriculum_id: mirrorCurriculumId } : {}),
    document_id: c.documentNumber,
    training_method: c.trainingMethod,
    content_type: contentTypeFor(c.trainingMethod),
    type: c.kind,
    duration_minutes: c.durationMinutes,
    order: c.order,
    has_quiz: c.hasQuiz,
    ...(c.libraryClassId ? { library_class_id: c.libraryClassId } : {}),
  };
}
function prerequisiteToRecord(p: Prerequisite): any {
  return {
    from_curriculum_id: p.from,
    to_curriculum_id: p.to,
    type: p.type,
    scope: p.scope,
    tab_ids: p.tabIds,
    note: p.note || '',
  };
}
function prerequisiteFromRecord(r: any): Prerequisite {
  const tabs = Array.isArray(r.tab_ids) ? r.tab_ids.map(String) : [];
  return {
    id: String(r.id),
    from: String(r.from_curriculum_id || ''),
    to: String(r.to_curriculum_id || ''),
    type: r.type === 'Recommended order' ? 'Recommended order' : 'Must complete first',
    scope: r.scope === 'all' ? 'all' : 'selected',
    tabIds: tabs,
    note: r.note || '',
  };
}
function revisionToRecord(r: MatrixRev): any {
  return {
    rev_number: r.revNumber,
    status: r.status,
    kind: r.kind || '',
    note: r.note || '',
    placement_changes: r.placementChanges || 0,
    structural_changed: !!r.structuralChanged,
  };
}
function revisionFromRecord(r: any): MatrixRev {
  const status = r.status === 'Approved' ? 'Approved' : r.status === 'Archived' ? 'Archived' : 'Draft';
  const kind = r.kind === 'Major' ? 'Major' : r.kind === 'Minor' ? 'Minor' : null;
  return {
    id: String(r.id),
    revNumber: Number(r.rev_number) || 0,
    status,
    kind,
    note: typeof r.note === 'string' ? r.note : '',
    placementChanges: Number(r.placement_changes) || 0,
    structuralChanged: !!r.structural_changed,
  };
}
// Why a hypothetical edge is refused, for live per-row messages in pickers.
// Same rules as createPrerequisite, checked against a caller-supplied edge
// list (so one window can validate several unsaved rows together).
export type PrerequisiteBlock = 'invalid' | 'duplicate' | 'cycle';
export function checkPrerequisiteEdge(
  from: string, to: string, scope: 'all' | 'selected', tabIds: string[],
  against: Prerequisite[] = snapshot.prerequisites, ignoreId: string | null = null,
): PrerequisiteBlock | null {
  const f = resolveId(from);
  const t = resolveId(to);
  const tabs = tabIds.map(resolveId);
  if (!f || !t || f === t) return 'invalid';
  if (!snapshot.curriculums.some((c) => c.id === f)) return 'invalid';
  if (!snapshot.curriculums.some((c) => c.id === t)) return 'invalid';
  const overlaps = (a: Prerequisite) =>
    a.scope === 'all' || scope === 'all' || a.tabIds.some((x) => tabs.includes(x));
  if (against.some((p) => p.id !== ignoreId && p.from === f && p.to === t && overlaps(p))) return 'duplicate';
  if (prerequisiteCreatesCycle({ ...snapshot, prerequisites: against }, f, t, scope, tabs, ignoreId)) return 'cycle';
  return null;
}
// Loop guard: would adding from -> to (ignoring one existing edge under edit)
// create a cycle in any affected family tab? Same per-family rule the Matrix
// enforces: scope 'all' edges apply everywhere, endpoints remap by column
// index into families that do not own them.
function prerequisiteCreatesCycle(
  s: Snapshot, from: string, to: string,
  scope: 'all' | 'selected', tabIds: string[], ignoreId: string | null,
): boolean {
  const specOf = new Map(s.curriculums.map((c) => [c.id, c.specialtyId]));
  const colsOf = (fid: string) => s.curriculums.filter((c) => c.specialtyId === fid).map((c) => c.id);
  const affected = scope === 'all' ? s.specialties.map((x) => x.id) : tabIds;
  const mapInto = (curId: string, fid: string): string | null => {
    if (specOf.get(curId) === fid) return curId;
    const own = specOf.get(curId);
    const idx = own ? colsOf(own).indexOf(curId) : -1;
    if (idx < 0) return null;
    return colsOf(fid)[idx] || null;
  };
  const edges = s.prerequisites.filter((p) => p.id !== ignoreId);
  for (const fid of affected) {
    const cols = colsOf(fid);
    if (!cols.length) continue;
    const g = new Map<string, string[]>();
    for (const c of cols) g.set(c, []);
    const add = (a: string | null, b: string | null) => {
      if (!a || !b || a === b) return;
      if (!g.has(a)) g.set(a, []);
      if (!g.get(a)!.includes(b)) g.get(a)!.push(b);
    };
    for (const p of edges) {
      if (p.scope !== 'all' && !p.tabIds.includes(fid)) continue;
      add(mapInto(p.from, fid), mapInto(p.to, fid));
    }
    add(mapInto(from, fid), mapInto(to, fid));
    const visited = new Set<string>();
    const onStack = new Set<string>();
    const dfs = (n: string): boolean => {
      visited.add(n);
      onStack.add(n);
      for (const m of g.get(n) || []) {
        if (!visited.has(m)) { if (dfs(m)) return true; }
        else if (onStack.has(m)) return true;
      }
      onStack.delete(n);
      return false;
    };
    for (const n of g.keys()) if (!visited.has(n) && dfs(n)) return true;
  }
  return false;
}
function specialtyFromRecord(r: any): Specialty {
  return { id: String(r.id), name: r.name || 'Untitled', code: r.code || '' };
}
function curriculumFromRecord(r: any, index: number): Curriculum {
  return {
    id: String(r.id),
    name: r.name || 'Untitled',
    specialtyId: String(r.field_specialty_id || ''),
    required: (r.type || 'required') !== 'elective',
    sortOrder: Number(r.sort_order ?? index) || 0,
    status: typeof r.status === 'string' ? r.status : undefined,
  };
}
function classFromRecord(r: any, specialtyByCurriculum: (curId: string) => string): MatrixClass {
  const method = typeof r.training_method === 'string' && r.training_method
    ? r.training_method
    : methodForContentType(r.content_type || 'pdf');
  return {
    id: String(r.id),
    name: r.title || 'Untitled',
    documentNumber: r.document_id || '',
    trainingMethod: method,
    comment: r.description || '',
    specialtyId: specialtyByCurriculum(String(r.curriculum_id || '')),
    kind: r.type === 'elective' ? 'elective' : 'required',
    durationMinutes: Number(r.duration_minutes) || 0,
    order: Number(r.order) || 0,
    hasQuiz: !!r.has_quiz,
    libraryClassId: r.library_class_id ? String(r.library_class_id) : null,
    curriculumId: r.curriculum_id ? String(r.curriculum_id) : null,
    contentType: typeof r.content_type === 'string' && r.content_type ? r.content_type : undefined,
    trashedAt: r.trashed_at ? String(r.trashed_at) : null,
    archived: !!r.archived,
    archiveStatus: r.archive_status ? String(r.archive_status) : null,
    archivedDate: r.archived_date ? String(r.archived_date) : null,
    libraryApproved: !!r.library_approved,
    pendingLibraryUpdate: !!r.pending_library_update,
    pendingChangeNote: r.pending_change_note ? String(r.pending_change_note) : null,
    availableTimings: Array.isArray(r.available_timings) ? r.available_timings : undefined,
    liveClassDate: r.live_class_date ? String(r.live_class_date) : null,
    liveClassLink: r.live_class_link ? String(r.live_class_link) : null,
    contentUrl: r.content_url ? String(r.content_url) : null,
    documentTitle: r.document_title ? String(r.document_title) : null,
    certificateValidityMonths: r.certificate_validity_months ?? null,
    retrainingIntervalMonths: r.retraining_interval_months ?? null,
  };
}
// One backend-shaped Library row from a store class. Same field names the
// Class Library page always read from its own backend fetch, so the page
// renders unchanged — only the source moves into this shared snapshot.
export function libraryRowFromClass(c: MatrixClass): any {
  return {
    id: c.id,
    title: c.name,
    description: c.comment || '',
    content_type: c.contentType || contentTypeFor(c.trainingMethod),
    training_method: c.trainingMethod,
    curriculum_id: c.curriculumId || '',
    curriculum_name: '',
    library_class_id: c.libraryClassId || null,
    document_id: c.documentNumber || '',
    document_title: c.documentTitle || '',
    type: c.kind,
    duration_minutes: c.durationMinutes || 0,
    order: c.order || 0,
    has_quiz: !!c.hasQuiz,
    archived: !!c.archived,
    archive_status: c.archiveStatus || '',
    archived_date: c.archivedDate || '',
    library_approved: !!c.libraryApproved,
    pending_library_update: !!c.pendingLibraryUpdate,
    pending_change_note: c.pendingChangeNote || '',
    available_timings: c.availableTimings || [],
    live_class_date: c.liveClassDate || '',
    live_class_link: c.liveClassLink || '',
    content_url: c.contentUrl || '',
    certificate_validity_months: c.certificateValidityMonths ?? null,
    retraining_interval_months: c.retrainingIntervalMonths ?? null,
    trashed_at: c.trashedAt || '',
  };
}
// The Class Library as a derived view: every live store class as its row,
// plus one placement row per X edge (membership) not already covered by a
// real row. No second fetch, no second bucket — Matrix, Catalog and Library
// read the same memberships, so the counts always agree.
export function buildLibraryViewRows(s: Snapshot): any[] {
  const live = s.classes.filter((c) => !c.trashedAt);
  const liveIds = new Set(live.map((c) => c.id));
  const validCur = new Set(s.curriculums.map((c) => c.id));
  // Only real copies cover a pair. A matrix row's own mirror pair still gets
  // an edge row, so every X appears as a placement row — including the
  // mirror curriculum (e.g. General Safety under both CTL SAF and CTM SAF).
  const covered = new Set<string>();
  for (const c of live) {
    if (c.curriculumId && c.libraryClassId) covered.add(`${c.id}|${c.curriculumId}`);
  }
  const rows: any[] = live.map((c) => libraryRowFromClass(c));
  for (const m of s.memberships) {
    if (!liveIds.has(m.classId) || !validCur.has(m.curriculumId)) continue;
    if (covered.has(`${m.classId}|${m.curriculumId}`)) continue;
    covered.add(`${m.classId}|${m.curriculumId}`);
    const c = live.find((x) => x.id === m.classId)!;
    rows.push({
      ...libraryRowFromClass(c),
      id: `edge:${m.classId}:${m.curriculumId}`,
      curriculum_id: m.curriculumId,
      library_class_id: m.classId,
      _edge: true,
      _classId: m.classId,
    });
  }
  return rows;
}
// A store class the Library (and, after the trashed-hiding change, Matrix
// tabs) may render: trashed backend rows are hidden, never deleted.
export function isLiveStoreClass(c: MatrixClass): boolean {
  return !c.trashedAt;
}
// ===== Shared Trash (one trash for Library + Matrix + Catalog) =====
// Every trashed store class (masters and copies alike), read from the same
// snapshot all three pages render. Same list, same count, everywhere.
export function trashedStoreClasses(s: Snapshot = snapshot): MatrixClass[] {
  return s.classes.filter((c) => c.trashedAt);
}
// Shared Restore used by the Trash view on all three pages: clears trashed_at
// on the picked class and every class linked to it (backend PUT per id,
// nothing deleted), then reloads the snapshot so all views update together.
export async function restoreStoreClass(classId: string): Promise<void> {
  const ids = new Set<string>([classId]);
  for (const c of snapshot.classes) {
    if (c.libraryClassId && c.libraryClassId === classId) ids.add(c.id);
  }
  for (const id of ids) {
    await entUpdate(ENT.class, id, { trashed_at: '', trashed_by_name: '' });
  }
  await refreshFromBackend();
}
// Specialty Only grouping: every input row lands in exactly one group, so
// the groups always sum to the filter button count built from the same rows.
// Rows whose specialty cannot be resolved fall into a trailing Other group.
export function groupLibraryRowsBySpecialty(
  rows: any[],
  groups: { id: string; name: string }[],
  specIdOf: (row: any) => string
): { id: string; name: string; rows: any[] }[] {
  const byId = new Map<string, { id: string; name: string; rows: any[] }>();
  for (const s of groups) byId.set(s.id, { id: s.id, name: s.name, rows: [] });
  for (const r of rows) {
    const id = specIdOf(r);
    if (id && byId.has(id)) byId.get(id)!.rows.push(r);
  }
  const known = [...byId.values()];
  const unknown = rows.filter((r) => {
    const id = specIdOf(r);
    return !id || !byId.has(id);
  }).sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
  if (unknown.length) known.push({ id: '', name: 'Other', rows: unknown });
  for (const g of known) g.rows.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
  return known;
}
// Keep the first row per key, preserving order. Rows with an empty key are
// never merged, so no row is hidden by accident.
export function dedupeBy<T>(rows: T[], keyOf: (r: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    const k = keyOf(r);
    if (!k) { out.push(r); continue; }
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

async function loadSnapshot(): Promise<Snapshot> {
  const [sRecs, cRecs, clRecs, mRecs, pRecs, rRecs] = await Promise.all([
    entList(ENT.specialty), entList(ENT.curriculum), entList(ENT.class), entList(ENT.membership),
    entList(ENT.prerequisite), entList(ENT.revision),
  ]);
  const specialties = sRecs.map(specialtyFromRecord);
  const specOrder = new Map(specialties.map((s, i) => [s.id, i]));
  const curriculums = cRecs.map(curriculumFromRecord).sort((a, b) =>
    (specOrder.get(a.specialtyId) ?? 0) - (specOrder.get(b.specialtyId) ?? 0) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const curById = new Map(curriculums.map((c) => [c.id, c]));
  const specialtyByCurriculum = (curId: string) => curById.get(curId)?.specialtyId || '';
  const classes = clRecs.map((r) => classFromRecord(r, specialtyByCurriculum))
    .sort((a, b) => (specOrder.get(a.specialtyId) ?? 0) - (specOrder.get(b.specialtyId) ?? 0) || a.order - b.order);
  const classIds = new Set(classes.map((c) => c.id));
  const memberships: Membership[] = [];
  const seen = new Set<string>();
  const pushMember = (curriculumId: string, classId: string) => {
    if (!curriculumId || !classId || !curById.has(curriculumId) || !classIds.has(classId)) return;
    const k = `${classId}|${curriculumId}`;
    if (seen.has(k)) return;
    seen.add(k);
    memberships.push({ curriculumId, classId });
  };
  for (const m of mRecs) pushMember(String(m.curriculum_id || ''), String(m.class_id || ''));
  // Legacy single-FK classes (saved by the old Catalog before memberships
  // existed) count as members of their curriculum.
  for (const r of clRecs) {
    if (r.curriculum_id) pushMember(String(r.curriculum_id), String(r.id));
  }
  const prerequisites: Prerequisite[] = [];
  const seenPreq = new Set<string>();
  for (const r of pRecs) {
    const p = prerequisiteFromRecord(r);
    if (!p.from || !p.to || p.from === p.to) continue;
    if (!curById.has(p.from) || !curById.has(p.to)) continue;
    const tabs = p.scope === 'all' ? [] : p.tabIds.filter((t) => specialties.some((s) => s.id === t));
    const norm: Prerequisite = { ...p, tabIds: tabs };
    const key = `${norm.from}|${norm.to}|${norm.scope}|${[...norm.tabIds].sort().join(',')}`;
    if (seenPreq.has(key)) continue;
    seenPreq.add(key);
    prerequisites.push(norm);
  }
  const revisions = rRecs.map(revisionFromRecord)
    .filter((r) => r.revNumber > 0)
    .sort((a, b) => a.revNumber - b.revNumber);
  // Change counters live on the latest Draft row so a reload keeps them.
  const latest = revisions.length ? revisions[revisions.length - 1] : null;
  const revTracking = latest && latest.status === 'Draft'
    ? { placementChanges: latest.placementChanges, structuralChanged: latest.structuralChanged }
    : { placementChanges: 0, structuralChanged: false };
  return { specialties, curriculums, classes, memberships, prerequisites, revisions, revTracking };
}

async function seedBackend(seed: Snapshot): Promise<void> {
  for (const s of seed.specialties) {
    await entCreate(ENT.specialty, specialtyToRecord(s));
  }
  const specs = await entList(ENT.specialty);
  const specIdByName = new Map(specs.map((r) => [r.name, String(r.id)]));
  let ci = 0;
  for (const c of seed.curriculums) {
    await entCreate(ENT.curriculum, {
      ...curriculumToRecord({ ...c, specialtyId: specIdByName.get(seed.specialties.find((s) => s.id === c.specialtyId)?.name || '') || '' }, ci++),
    });
  }
  const curs = await entList(ENT.curriculum);
  const curIdByName = new Map(curs.map((r) => [`${r.field_specialty_id}|${r.name}`, String(r.id)]));
  for (const cl of seed.classes) {
    const first = seed.memberships.find((m) => m.classId === cl.id);
    const realSpecId = specIdByName.get(seed.specialties.find((s) => s.id === cl.specialtyId)?.name || '') || '';
    const mirror = first ? curIdByName.get(`${realSpecId}|${seed.curriculums.find((c) => c.id === first.curriculumId)?.name}`) || null : null;
    await entCreate(ENT.class, classToRecord(cl, mirror));
  }
  const clss = await entList(ENT.class);
  const clsIdByTitle = new Map(clss.map((r) => [r.title, String(r.id)]));
  for (const m of seed.memberships) {
    const fn = seed.curriculums.find((c) => c.id === m.curriculumId);
    const cl = seed.classes.find((c) => c.id === m.classId);
    if (!fn || !cl) continue;
    const realSpecId = specIdByName.get(seed.specialties.find((s) => s.id === fn.specialtyId)?.name || '') || '';
    await entCreate(ENT.membership, {
      curriculum_id: curIdByName.get(`${realSpecId}|${fn.name}`) || '',
      class_id: clsIdByTitle.get(cl.name) || '',
    });
  }
}

export type SaveStatus = 'saving' | 'saved' | 'error';
let saveStatus: SaveStatus = 'saving';
let saveError: string | null = null;
let saveReady = false;
function notify() {
  listeners.forEach((l) => l());
}
let saveSnapshot = { status: saveStatus as SaveStatus, error: saveError as string | null, ready: saveReady };
function setSaveStatus(status: SaveStatus, error: string | null) {
  saveStatus = status;
  saveError = error;
  saveSnapshot = { status, error, ready: saveReady };
  notify();
}
function errMsg(e: any): string {
  return e?.response?.data?.error || e?.message || 'Save failed';
}

export function useMatrixSaveStatus() {
  useSyncExternalStore(subscribe, () => saveSnapshot);
  return { ...saveSnapshot, retry: retrySave };
}

type Op = { tempIds: string[]; run: () => Promise<void> };
let opQueue: Op[] = [];
let processing = false;
function enqueue(op: Op) {
  opQueue.push(op);
  void processQueue();
}
function dropQueuedOpsFor(ids: string[]) {
  if (!ids.length) return;
  opQueue = opQueue.filter((o) => !o.tempIds.some((t) => ids.includes(t)));
}
async function processQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  setSaveStatus('saving', null);
  while (opQueue.length) {
    const op = opQueue[0];
    try {
      await op.run();
      opQueue.shift();
    } catch (e) {
      setSaveStatus('error', errMsg(e));
      processing = false;
      return;
    }
  }
  setSaveStatus('saved', null);
  processing = false;
}
function retrySave() {
  if (!saveReady) {
    void hydrate();
    return;
  }
  if (!opQueue.length) {
    setSaveStatus('saved', null);
    return;
  }
  void processQueue();
}

// Temp id -> real server id, filled in as creates persist.
const idMap = new Map<string, string>();
const resolveId = (id: string) => idMap.get(id) || id;
function rekeySpecialty(tempId: string, rec: any) {
  const realId = String(rec.id);
  if (realId && realId !== tempId) {
    idMap.set(tempId, realId);
    snapshot = {
      ...snapshot,
      specialties: snapshot.specialties.map((s) => (s.id === tempId ? { ...s, id: realId, code: rec.code || s.code } : s)),
      curriculums: snapshot.curriculums.map((c) => (c.specialtyId === tempId ? { ...c, specialtyId: realId } : c)),
      classes: snapshot.classes.map((c) => (c.specialtyId === tempId ? { ...c, specialtyId: realId } : c)),
      prerequisites: snapshot.prerequisites.map((p) => ({
        ...p,
        tabIds: p.tabIds.map((t) => (t === tempId ? realId : t)),
      })),
    };
    notify();
  }
}
function rekeyCurriculum(tempId: string, rec: any) {
  const realId = String(rec.id);
  if (realId && realId !== tempId) {
    idMap.set(tempId, realId);
    snapshot = {
      ...snapshot,
      curriculums: snapshot.curriculums.map((c) => (c.id === tempId ? { ...c, id: realId } : c)),
      memberships: snapshot.memberships.map((m) => (m.curriculumId === tempId ? { ...m, curriculumId: realId } : m)),
      prerequisites: snapshot.prerequisites.map((p) => ({
        ...p,
        from: p.from === tempId ? realId : p.from,
        to: p.to === tempId ? realId : p.to,
      })),
    };
    notify();
  }
}
function rekeyPrerequisite(tempId: string, rec: any) {
  const realId = String(rec.id);
  if (realId && realId !== tempId) {
    idMap.set(tempId, realId);
    snapshot = {
      ...snapshot,
      prerequisites: snapshot.prerequisites.map((p) => (p.id === tempId ? { ...p, id: realId } : p)),
    };
    notify();
  }
}
function rekeyRev(tempId: string, rec: any) {
  const realId = String(rec.id);
  if (realId && realId !== tempId) {
    idMap.set(tempId, realId);
    snapshot = {
      ...snapshot,
      revisions: snapshot.revisions.map((r) => (r.id === tempId ? { ...r, id: realId } : r)),
    };
    notify();
  }
}
function rekeyClass(tempId: string, rec: any) {
  const realId = String(rec.id);
  if (realId && realId !== tempId) {
    idMap.set(tempId, realId);
    snapshot = {
      ...snapshot,
      classes: snapshot.classes.map((c) => (c.id === tempId ? { ...c, id: realId } : c)),
      memberships: snapshot.memberships.map((m) => (m.classId === tempId ? { ...m, classId: realId } : m)),
    };
    notify();
  }
}
async function persistCurriculumOrder(specialtyId: string) {
  const realSpec = resolveId(specialtyId);
  const fams = snapshot.curriculums.filter((c) => c.specialtyId === realSpec);
  let i = 0;
  for (const c of fams) {
    if (!isPersistedId(c.id)) { i++; continue; }
    await entUpdate(ENT.curriculum, c.id, { sort_order: i++ });
  }
}
async function persistClassOrder(specialtyId: string) {
  const realSpec = resolveId(specialtyId);
  const fams = snapshot.classes.filter((c) => c.specialtyId === realSpec);
  let i = 0;
  for (const c of fams) {
    if (!isPersistedId(c.id)) { i++; continue; }
    await entUpdate(ENT.class, c.id, { order: i++ });
  }
}
// Shared library pool (one list for the Matrix and Catalog pickers).
let library: LibraryEntry[] = [];
let libraryLive = false;
const ensuredLibraryTitles = new Set<string>();
// Backend master id by normalized title (real masters only, never fallback
// or copy records). Lets new Matrix/Catalog rows for library titles link to
// their master instead of tripping the unique-title rule.
const libraryMasterIds = new Map<string, string>();

export function useLibrary(): LibraryEntry[] {
  return useSyncExternalStore(subscribe, () => library);
}
export function peekLibrary(): LibraryEntry[] {
  return library;
}

// Reload the pool from the Class Library backend (same records the Library
// page shows), sorted A-Z. With backfill=true, store rows whose title has no
// library master are added to the Library so the dropdowns stay complete.
// When the backend is unreachable, fall back to titles known to the store so
// the pickers keep working offline (no backfill in that case).
export async function refreshLibrary(backfill = false): Promise<void> {
  const sortAZ = (list: LibraryEntry[]) => list.sort((a, b) => a.title.localeCompare(b.title));
  try {
    const recs = await entList(ENT.class);
    const items = Array.isArray(recs) ? recs : (((recs as any)?.items || []) as any[]);
    const byTitle = new Map<string, LibraryEntry>();
    const isMaster = (r: any) => !r.curriculum_id && !r.library_class_id;
    // Never resurrect a trashed title: if every backend row with this title
    // is trashed, backfill must not recreate its master (Delete 13 guard).
    const trashedTitles = new Set<string>();
    for (const r of items) {
      if (r && r.trashed_at && typeof r.title === 'string' && r.title.trim()) trashedTitles.add(normTitle(r.title));
    }
    libraryMasterIds.clear();
    for (let pass = 0; pass < 2; pass++) {
      for (const r of items) {
        if (!r || r.trashed_at) continue;
        const title = String(r.title || '').trim();
        if (!title) continue;
        const key = normTitle(title);
        if (byTitle.has(key)) continue;
        if (pass === 0 && !isMaster(r)) continue;
        if (pass === 1 && isMaster(r)) continue;
        if (pass === 0) libraryMasterIds.set(key, String(r.id));
        byTitle.set(key, {
          id: String(r.id),
          title,
          contentType: r.content_type || 'pdf',
          description: r.description || '',
        });
      }
    }
    if (backfill) {
      for (const c of snapshot.classes) {
        const key = normTitle(c.name);
        if (!key || byTitle.has(key) || ensuredLibraryTitles.has(key) || trashedTitles.has(key)) continue;
        ensuredLibraryTitles.add(key);
        try {
          const rec = await entCreate(ENT.class, {
            title: c.name.trim(),
            description: c.comment || '',
            content_type: contentTypeFor(c.trainingMethod),
            type: c.kind,
            curriculum_id: '',
            curriculum_name: '',
            order: 0,
          });
          libraryMasterIds.set(key, String(rec.id));
          byTitle.set(key, {
            id: String(rec.id),
            title: c.name.trim(),
            contentType: contentTypeFor(c.trainingMethod),
            description: c.comment || '',
          });
        } catch {
          // Backend unique-title race or rule: skip, the row itself is untouched.
        }
      }
    }
    library = sortAZ([...byTitle.values()]);
    libraryLive = true;
    notify();
  } catch {
    const byTitle = new Map<string, LibraryEntry>();
    for (const c of snapshot.classes) {
      const key = normTitle(c.name);
      if (!key || byTitle.has(key)) continue;
      byTitle.set(key, {
        id: `store-${c.id}`,
        title: c.name.trim(),
        contentType: contentTypeFor(c.trainingMethod),
        description: c.comment || '',
      });
    }
    library = sortAZ([...byTitle.values()]);
    libraryLive = false;
    notify();
  }
}

let hydrated = false;
let hydratePromise: Promise<void> | null = null;
export async function hydrate(): Promise<void> {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;
  setSaveStatus('saving', null);
  hydratePromise = (async () => {
    const [sRecs, cRecs, clRecs] = await Promise.all([
      entList(ENT.specialty), entList(ENT.curriculum), entList(ENT.class),
    ]);
    if (!sRecs.length && !cRecs.length && !clRecs.length) {
      await seedBackend(buildSeed());
    }
    snapshot = await loadSnapshot();
    notify();
    await refreshLibrary(true);
    hydrated = true;
    saveReady = true;
    setSaveStatus(opQueue.length ? 'saving' : 'saved', null);
    void processQueue();
  })().catch((e) => {
    hydratePromise = null;
    setSaveStatus('error', errMsg(e));
  });
  return hydratePromise;
}

export function peekSnapshot(): Snapshot {
  return snapshot;
}

// Reload the whole catalog snapshot from the backend (same load as hydrate,
// without reseeding). Call after backend writes that bypass the store queue —
// e.g. Class Library place/unplace — so Matrix and Catalog update immediately.
// In-flight store writes drain first so nothing just-written is lost.
export async function refreshFromBackend(): Promise<void> {
  const t0 = Date.now();
  while (opQueue.length && Date.now() - t0 < 5000) {
    await new Promise((r) => setTimeout(r, 200));
  }
  setSaveStatus('saving', null);
  try {
    const [sRecs, cRecs, clRecs] = await Promise.all([
      entList(ENT.specialty), entList(ENT.curriculum), entList(ENT.class),
    ]);
    if (!sRecs.length && !cRecs.length && !clRecs.length) {
      await seedBackend(buildSeed());
    }
    snapshot = await loadSnapshot();
    notify();
    await refreshLibrary(false);
    hydrated = true;
    saveReady = true;
    setSaveStatus(opQueue.length ? 'saving' : 'saved', null);
    void processQueue();
  } catch (e) {
    setSaveStatus('error', errMsg(e));
  }
}

export async function resetToSeed(): Promise<void> {
  setSaveStatus('saving', null);
  try {
    opQueue = [];
    await entDeleteWhere(ENT.membership, {});
    await entDeleteWhere(ENT.class, {});
    await entDeleteWhere(ENT.curriculum, {});
    await entDeleteWhere(ENT.specialty, {});
    await entDeleteWhere(ENT.revision, {});
    await seedBackend(buildSeed());
    snapshot = await loadSnapshot();
    notify();
    setSaveStatus('saved', null);
  } catch (e) {
    setSaveStatus('error', errMsg(e));
  }
}
