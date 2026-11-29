// @ts-nocheck -- ported unchanged from Documents/project.
jest.mock('../api/apiClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn().mockRejectedValue(new Error('no backend in tests')),
    put: jest.fn().mockRejectedValue(new Error('no backend in tests')),
    delete: jest.fn().mockRejectedValue(new Error('no backend in tests')),
  },
}));

import apiClient from '../api/apiClient';
import {
  matrixCatalogStore as store,
  refreshLibrary,
  refreshFromBackend,
  peekLibrary,
  peekSnapshot,
  contentTypeFor,
  methodForContentType,
} from '../lms/matrixCatalogStore';

beforeEach(() => {
  store.reset();
});

// The backend round-trip test waits out the store's write-back drain poll.
jest.setTimeout(30000);

test('specialty CRUD is shared by Matrix tabs and Catalog', () => {
  const id = store.createSpecialty('Test Spec');
  expect(store.curriculaOf(id)).toEqual([]);
  expect(store.classesOf(id)).toEqual([]);
  store.renameSpecialty(id, 'Test Spec 2');
  expect(store.curriculaOf(id)).toEqual([]);
  store.deleteSpecialty(id);
  expect(store.curriculaOf(id)).toEqual([]);
});

test('new specialty starts empty; seed specialties keep their curriculums', () => {
  expect(store.curriculaOf('spec-gq').length).toBe(8);
  const id = store.createSpecialty('Test Empty 1');
  expect(store.curriculaOf(id).length).toBe(0);
});

test('class created in a specialty is visible with no memberships until X is set', () => {
  const specId = store.createSpecialty('S');
  const curId = store.createCurriculum(specId, 'My Curr');
  const classId = store.createClass(specId, { name: 'Test Class' });
  expect(store.classesOf(specId).map((c) => c.name)).toContain('Test Class');
  expect(store.membersOf(curId)).toEqual([]);
  store.setMembership(curId, classId);
  expect(store.membersOf(curId).map((c) => c.id)).toEqual([classId]);
  store.clearMembership(curId, classId);
  expect(store.membersOf(curId)).toEqual([]);
  // Clearing the X keeps the class itself.
  expect(store.classesOf(specId).map((c) => c.id)).toContain(classId);
});

test('class added under a curriculum appears as a row with an X in that curriculum', () => {
  const specId = store.createSpecialty('Test Empty 1');
  const curId = store.createCurriculum(specId, 'My Curr');
  const classId = store.createClass(specId, { name: 'My Class 2' }, [curId]);
  const cls = store.classesOf(specId).find((c) => c.id === classId)!;
  expect(cls.specialtyId).toBe(specId);
  expect(store.membersOf(curId).map((c) => c.id)).toEqual([classId]);
});

test('rename and delete cascade across the shared model', () => {
  const specId = 'spec-gq';
  const cur = store.curriculaOf(specId)[0];
  const cls = store.classesOf(specId)[0];
  store.renameCurriculum(cur.id, 'RENAMED');
  expect(store.curriculaOf(specId)[0].name).toBe('RENAMED');
  store.updateClass(cls.id, { name: 'RENAMED CLASS', documentNumber: 'DOC-1' });
  const updated = store.classesOf(specId).find((c) => c.id === cls.id)!;
  expect(updated.name).toBe('RENAMED CLASS');
  expect(updated.documentNumber).toBe('DOC-1');
  const memberCount = store.membersOf(cur.id).length;
  expect(memberCount).toBeGreaterThan(0);
  store.deleteCurriculum(cur.id);
  expect(store.membersOf(cur.id)).toEqual([]);
  expect(store.classesOf(specId).find((c) => c.id === cls.id)).toBeDefined();
  store.deleteClass(cls.id);
  expect(store.classesOf(specId).find((c) => c.id === cls.id)).toBeUndefined();
});

test('toggleMembership round-trips and seed links X cells to memberships', () => {
  const specId = 'spec-gq';
  const curId = store.curriculaOf(specId)[0].id;
  const seeded = store.membersOf(curId);
  expect(seeded.length).toBeGreaterThan(0);
  const classId = store.createClass(specId, { name: 'Toggle Me' });
  store.toggleMembership(curId, classId);
  expect(store.membersOf(curId).map((c) => c.id)).toContain(classId);
  store.toggleMembership(curId, classId);
  expect(store.membersOf(curId).map((c) => c.id)).not.toContain(classId);
});

test('shared library pool falls back to store titles when backend is unreachable', async () => {
  const specId = store.createSpecialty('Lib Spec');
  store.createCurriculum(specId, 'Lib Curr');
  store.createClass(specId, { name: 'Fallback Class' });
  await refreshLibrary();
  const pool = peekLibrary();
  expect(pool.length).toBeGreaterThan(0);
  const titles = pool.map((e) => e.title);
  expect(titles).toContain('Fallback Class');
  // Sorted A-Z by title.
  expect([...titles].sort((a, b) => a.localeCompare(b))).toEqual(titles);
});

test('new rows for library titles link to their master instead of duplicating it', async () => {
  const post = apiClient.post as unknown as jest.Mock;
  post.mockImplementation((url: string) =>
    String(url).endsWith('/query')
      ? Promise.resolve({ data: [] })
      : Promise.resolve({ data: { id: 'srv-master-1' } })
  );
  try {
    await refreshLibrary(true); // backfills masters for seed titles
    const pool = peekLibrary();
    expect(pool.length).toBeGreaterThan(0);
    const specId = store.createSpecialty('Link Spec');
    const linkedId = store.createClass(specId, { name: 'GMP Training' });
    expect(store.classesOf(specId).find((c) => c.id === linkedId)!.libraryClassId).toBe('srv-master-1');
    const freeId = store.createClass(specId, { name: 'Brand New Title' });
    expect(store.classesOf(specId).find((c) => c.id === freeId)!.libraryClassId).toBeNull();
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
  }
});

test('prerequisites live in the shared store: create, note, update, delete', () => {
  const specId = 'spec-gq';
  const curs = store.curriculaOf(specId);
  const a = curs[0].id;
  const b = curs[1].id;
  const id = store.createPrerequisite({ from: a, to: b, type: 'Must complete first', scope: 'selected', tabIds: [specId], note: 'Why order matters' });
  expect(id).toBeTruthy();
  expect(peekSnapshot().prerequisites.find((p) => p.id === id)).toMatchObject({
    from: a, to: b, note: 'Why order matters', type: 'Must complete first',
  });
  expect(store.prerequisitesOf(specId).map((p) => p.id)).toContain(id);
  expect(store.prerequisitesOf('spec-dc').map((p) => p.id)).not.toContain(id);
  store.updatePrerequisite(id, { note: 'Updated note', type: 'Recommended order' });
  expect(peekSnapshot().prerequisites.find((p) => p.id === id)).toMatchObject({
    note: 'Updated note', type: 'Recommended order', from: a, to: b,
  });
  store.deletePrerequisite(id);
  expect(peekSnapshot().prerequisites.find((p) => p.id === id)).toBeUndefined();
});

test('prerequisite loops, duplicates and self-links are refused', () => {
  const specId = 'spec-gq';
  const [a, b] = store.curriculaOf(specId).map((c) => c.id);
  expect(store.createPrerequisite({ from: a, to: b, tabIds: [specId] })).toBeTruthy();
  expect(store.createPrerequisite({ from: b, to: a, tabIds: [specId] })).toBe('');
  expect(store.createPrerequisite({ from: a, to: b, tabIds: [specId] })).toBe('');
  expect(store.createPrerequisite({ from: a, to: a, tabIds: [specId] })).toBe('');
  expect(peekSnapshot().prerequisites.filter((p) => p.from === a && p.to === b)).toHaveLength(1);
});

test('deleting a curriculum removes its prerequisites', () => {
  const specId = store.createSpecialty('Preq Spec');
  const a = store.createCurriculum(specId, 'Preq A');
  const b = store.createCurriculum(specId, 'Preq B');
  const id = store.createPrerequisite({ from: a, to: b, tabIds: [specId] });
  expect(id).toBeTruthy();
  store.deleteCurriculum(a);
  expect(peekSnapshot().prerequisites.find((p) => p.id === id)).toBeUndefined();
});

test('prerequisite survives a backend reload with its note, and deletes stick', async () => {
  const post = apiClient.post as unknown as jest.Mock;
  const put = apiClient.put as unknown as jest.Mock;
  const del = apiClient.delete as unknown as jest.Mock;
  const uuid = (n: number) => `12345678-1234-1234-1234-${String(n).padStart(12, '0')}`;
  const db: Record<string, any[]> = {
    FieldSpecialty: [{ id: uuid(1), name: 'S' }],
    Curriculum: [
      { id: uuid(2), name: 'A', field_specialty_id: uuid(1), type: 'required', sort_order: 0 },
      { id: uuid(3), name: 'B', field_specialty_id: uuid(1), type: 'required', sort_order: 1 },
    ],
    Class: [],
    MatrixMembership: [],
    MatrixPrerequisite: [],
  };
  let seq = 100;
  const entityOf = (url: string) => {
    const parts = String(url).split('/');
    return parts[parts.indexOf('entities') + 1];
  };
  const idOf = (url: string) => String(url).split('/').pop() as string;
  try {
    post.mockImplementation((url: string, payload?: any) => {
      const ent = entityOf(url);
      if (String(url).endsWith('/query')) return Promise.resolve({ data: [...(db[ent] || [])] });
      if (String(url).endsWith('/delete-many')) return Promise.resolve({ data: {} });
      const rec = { id: uuid(seq++), ...(payload || {}) };
      (db[ent] ||= []).push(rec);
      return Promise.resolve({ data: rec });
    });
    put.mockImplementation((url: string, payload?: any) => {
      const rec = (db[entityOf(url)] || []).find((r) => r.id === idOf(url));
      if (rec) Object.assign(rec, payload || {});
      return Promise.resolve({ data: rec || null });
    });
    del.mockImplementation((url: string) => {
      const ent = entityOf(url);
      db[ent] = (db[ent] || []).filter((r) => r.id !== idOf(url));
      return Promise.resolve({ data: {} });
    });
    await refreshFromBackend();
    expect(peekSnapshot().specialties.map((s) => s.id)).toEqual([uuid(1)]);
    const [a, b] = peekSnapshot().curriculums.map((c) => c.id);
    const pid = store.createPrerequisite({ from: a, to: b, scope: 'selected', tabIds: [uuid(1)], note: 'Reload me' });
    expect(pid).toBeTruthy();
    await refreshFromBackend();
    const again = peekSnapshot().prerequisites;
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ from: a, to: b, note: 'Reload me' });
    expect(db.MatrixPrerequisite).toHaveLength(1);
    store.deletePrerequisite(again[0].id);
    await refreshFromBackend();
    expect(peekSnapshot().prerequisites).toHaveLength(0);
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
    put.mockRejectedValue(new Error('no backend in tests'));
    del.mockRejectedValue(new Error('no backend in tests'));
  }
});

test('library curriculum prerequisite: create with note, refresh, loop block, delete', async () => {
  const post = apiClient.post as unknown as jest.Mock;
  const put = apiClient.put as unknown as jest.Mock;
  const del = apiClient.delete as unknown as jest.Mock;
  const uuid = (n: number) => `12345678-1234-9abc-0000-${String(n).padStart(12, '0')}`;
  const db: Record<string, any[]> = {
    FieldSpecialty: [{ id: uuid(1), name: 'HR' }],
    Curriculum: [
      { id: uuid(2), name: 'HELLO HR', field_specialty_id: uuid(1), type: 'required', sort_order: 0 },
      { id: uuid(3), name: 'CTL HR', field_specialty_id: uuid(1), type: 'required', sort_order: 1 },
    ],
    Class: [],
    MatrixMembership: [],
    MatrixPrerequisite: [],
  };
  let seq = 500;
  const entityOf = (url: string) => {
    const parts = String(url).split('/');
    return parts[parts.indexOf('entities') + 1];
  };
  const idOf = (url: string) => String(url).split('/').pop() as string;
  try {
    post.mockImplementation((url: string, payload?: any) => {
      const ent = entityOf(url);
      if (String(url).endsWith('/query')) return Promise.resolve({ data: [...(db[ent] || [])] });
      if (String(url).endsWith('/delete-many')) return Promise.resolve({ data: {} });
      const rec = { id: uuid(seq++), ...(payload || {}) };
      (db[ent] ||= []).push(rec);
      return Promise.resolve({ data: rec });
    });
    put.mockImplementation((url: string, payload?: any) => {
      const rec = (db[entityOf(url)] || []).find((r) => r.id === idOf(url));
      if (rec) Object.assign(rec, payload || {});
      return Promise.resolve({ data: rec || null });
    });
    del.mockImplementation((url: string) => {
      const ent = entityOf(url);
      db[ent] = (db[ent] || []).filter((r) => r.id !== idOf(url));
      return Promise.resolve({ data: {} });
    });
    await refreshFromBackend();
    const [a, b] = peekSnapshot().curriculums.map((c) => c.id);
    const pid = store.createPrerequisite({ from: a, to: b, type: 'Must complete first', scope: 'selected', tabIds: [uuid(1)], note: 'Library note' });
    expect(pid).toBeTruthy();
    await refreshFromBackend();
    let rows = peekSnapshot().prerequisites;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ from: a, to: b, note: 'Library note' });
    // Loop back is blocked at the store, same rule as Matrix.
    expect(store.createPrerequisite({ from: b, to: a, tabIds: [uuid(1)] })).toBe('');
    expect(peekSnapshot().prerequisites).toHaveLength(1);
    store.deletePrerequisite(rows[0].id);
    await refreshFromBackend();
    expect(peekSnapshot().prerequisites).toHaveLength(0);
    expect(db.MatrixPrerequisite).toHaveLength(0);
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
    put.mockRejectedValue(new Error('no backend in tests'));
    del.mockRejectedValue(new Error('no backend in tests'));
  }
});

test('checkPrerequisiteEdge reports invalid, duplicate and cycle', async () => {
  const { checkPrerequisiteEdge } = await import('../lms/matrixCatalogStore');
  const specId = 'spec-gq';
  const [a, b] = store.curriculaOf(specId).map((c) => c.id);
  expect(checkPrerequisiteEdge(a, a, 'selected', [specId])).toBe('invalid');
  expect(checkPrerequisiteEdge('nope', b, 'selected', [specId])).toBe('invalid');
  expect(checkPrerequisiteEdge(a, b, 'selected', [specId])).toBe(null);
  const id = store.createPrerequisite({ from: a, to: b, tabIds: [specId] });
  expect(id).toBeTruthy();
  expect(checkPrerequisiteEdge(a, b, 'selected', [specId])).toBe('duplicate');
  expect(checkPrerequisiteEdge(b, a, 'selected', [specId])).toBe('cycle');
  expect(checkPrerequisiteEdge(b, a, 'selected', [specId], [], null)).toBe(null);
});

test('batch same window: two specialties saved together, reload keeps both', async () => {
  const post = apiClient.post as unknown as jest.Mock;
  const put = apiClient.put as unknown as jest.Mock;
  const del = apiClient.delete as unknown as jest.Mock;
  const uuid = (n: number) => `12345678-9abc-def0-0000-${String(n).padStart(12, '0')}`;
  const db: Record<string, any[]> = {
    FieldSpecialty: [
      { id: uuid(1), name: 'Alpha' },
      { id: uuid(2), name: 'Beta' },
    ],
    Curriculum: [
      { id: uuid(3), name: 'A-One', field_specialty_id: uuid(1), type: 'required', sort_order: 0 },
      { id: uuid(4), name: 'A-Two', field_specialty_id: uuid(1), type: 'required', sort_order: 1 },
      { id: uuid(5), name: 'B-One', field_specialty_id: uuid(2), type: 'required', sort_order: 0 },
    ],
    Class: [],
    MatrixMembership: [],
    MatrixPrerequisite: [],
  };
  let seq = 700;
  const entityOf = (url: string) => {
    const parts = String(url).split('/');
    return parts[parts.indexOf('entities') + 1];
  };
  const idOf = (url: string) => String(url).split('/').pop() as string;
  try {
    post.mockImplementation((url: string, payload?: any) => {
      const ent = entityOf(url);
      if (String(url).endsWith('/query')) return Promise.resolve({ data: [...(db[ent] || [])] });
      if (String(url).endsWith('/delete-many')) return Promise.resolve({ data: {} });
      const rec = { id: uuid(seq++), ...(payload || {}) };
      (db[ent] ||= []).push(rec);
      return Promise.resolve({ data: rec });
    });
    put.mockImplementation((url: string, payload?: any) => {
      const rec = (db[entityOf(url)] || []).find((r) => r.id === idOf(url));
      if (rec) Object.assign(rec, payload || {});
      return Promise.resolve({ data: rec || null });
    });
    del.mockImplementation((url: string) => {
      const ent = entityOf(url);
      db[ent] = (db[ent] || []).filter((r) => r.id !== idOf(url));
      return Promise.resolve({ data: {} });
    });
    await refreshFromBackend();
    const [aOne, aTwo] = peekSnapshot().curriculums.filter((c) => c.specialtyId === uuid(1)).map((c) => c.id);
    const [bOne] = peekSnapshot().curriculums.filter((c) => c.specialtyId === uuid(2)).map((c) => c.id);
    // Same window: A-Two requires A-One, B-One requires A-One (two specialties, one Save All).
    const id1 = store.createPrerequisite({ from: aOne, to: aTwo, scope: 'selected', tabIds: [uuid(1)], note: 'batch-1' });
    const id2 = store.createPrerequisite({ from: aOne, to: bOne, scope: 'selected', tabIds: [uuid(2)], note: 'batch-2' });
    expect(id1).toBeTruthy();
    expect(id2).toBeTruthy();
    await refreshFromBackend();
    const rows = peekSnapshot().prerequisites;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.note).sort()).toEqual(['batch-1', 'batch-2']);
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
    put.mockRejectedValue(new Error('no backend in tests'));
    del.mockRejectedValue(new Error('no backend in tests'));
  }
});

test('rev lifecycle: approve locks X toggles, unapprove unlocks', async () => {
  const { currentRev, isRevLocked, confirmRevEdit, unassignedMasters, peekSnapshot } = await import('../lms/matrixCatalogStore');
  expect(currentRev().revNumber).toBe(1);
  expect(currentRev().status).toBe('Draft');
  expect(isRevLocked()).toBe(false);
  const realConfirm = window.confirm;
  try {
    window.confirm = jest.fn(() => true) as any;
    // Draft edits pass without any warning.
    expect(confirmRevEdit('Test edit')).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(currentRev().revNumber).toBe(1);
    // Structural change (new curriculum) + 1 placement.
    const specId = store.createSpecialty('Rev Spec');
    const curId = store.createCurriculum(specId, 'Rev Curr');
    const classId = store.createClass(specId, { name: 'Rev Class' }, [curId]);
    expect(peekSnapshot().revTracking.structuralChanged).toBe(true);
    // Approve: structural change makes it Major.
    expect(store.approveRev()).toBe(true);
    expect(currentRev().revNumber).toBe(1);
    expect(currentRev().status).toBe('Approved');
    expect(currentRev().kind).toBe('Major');
    expect(isRevLocked()).toBe(true);
    // X toggles are rejected while Approved.
    const cur2 = store.createCurriculum(specId, 'Rev Curr 2');
    expect(store.toggleMembership(cur2, classId)).toBe(false);
    expect(store.setMembership(cur2, classId)).toBe(false);
    expect(store.clearMembership(curId, classId)).toBe(false);
    expect(peekSnapshot().memberships.some((m) => m.curriculumId === cur2 && m.classId === classId)).toBe(false);
    // Warning gate: Cancel keeps the lock, Continue opens Rev 2 Draft.
    (window.confirm as jest.Mock).mockReturnValueOnce(false);
    expect(confirmRevEdit('Test edit')).toBe(false);
    expect(currentRev().revNumber).toBe(1);
    expect(isRevLocked()).toBe(true);
    (window.confirm as jest.Mock).mockReturnValueOnce(true);
    expect(confirmRevEdit('Test edit')).toBe(true);
    expect(currentRev().revNumber).toBe(2);
    expect(currentRev().status).toBe('Draft');
    expect(isRevLocked()).toBe(false);
    // X toggles work again on the Draft Rev.
    expect(store.setMembership(cur2, classId)).toBe(true);
    // 1 placement change -> Minor at next Approve.
    expect(store.approveRev()).toBe(true);
    expect(currentRev().revNumber).toBe(2);
    expect(currentRev().kind).toBe('Minor');
    // Archive locks like Approve; Unapprove reopens as a new Draft Rev.
    expect(store.archiveRev()).toBe(true);
    expect(currentRev().status).toBe('Archived');
    expect(isRevLocked()).toBe(true);
    expect(store.toggleMembership(cur2, classId)).toBe(false);
    expect(store.unapproveRev()).toBeTruthy();
    expect(currentRev().revNumber).toBe(3);
    expect(currentRev().status).toBe('Draft');
    expect(isRevLocked()).toBe(false);
    // A master with no X anywhere counts as unassigned; adding an X removes it.
    const bareId = store.createClass(specId, { name: 'Bare Master' });
    expect(unassignedMasters().map((c) => c.id)).toContain(bareId);
    expect(store.setMembership(curId, bareId)).toBe(true);
    expect(unassignedMasters().map((c) => c.id)).not.toContain(bareId);
  } finally {
    window.confirm = realConfirm;
  }
});

test('rev rows round-trip through the backend', async () => {
  const post = apiClient.post as unknown as jest.Mock;
  const put = apiClient.put as unknown as jest.Mock;
  const del = apiClient.delete as unknown as jest.Mock;
  const uuid = (n: number) => `12345678-1234-9abc-0000-${String(n).padStart(12, '0')}`;
  const db: Record<string, any[]> = {
    FieldSpecialty: [{ id: uuid(1), name: 'S' }],
    Curriculum: [], Class: [], MatrixMembership: [], MatrixPrerequisite: [], MatrixRev: [],
  };
  let seq = 900;
  const entityOf = (url: string) => String(url).split('/')[String(url).split('/').indexOf('entities') + 1];
  const idOf = (url: string) => String(url).split('/').pop() as string;
  try {
    post.mockImplementation((url: string, payload?: any) => {
      const ent = entityOf(url);
      if (String(url).endsWith('/query')) return Promise.resolve({ data: [...(db[ent] || [])] });
      if (String(url).endsWith('/delete-many')) return Promise.resolve({ data: {} });
      const rec = { id: uuid(seq++), ...(payload || {}) };
      (db[ent] ||= []).push(rec);
      return Promise.resolve({ data: rec });
    });
    put.mockImplementation((url: string, payload?: any) => {
      const rec = (db[entityOf(url)] || []).find((r) => r.id === idOf(url));
      if (rec) Object.assign(rec, payload || {});
      return Promise.resolve({ data: rec || null });
    });
    del.mockImplementation(() => Promise.resolve({ data: {} }));
    await refreshFromBackend();
    expect(peekSnapshot().revisions).toHaveLength(0);
    const { currentRev } = await import('../lms/matrixCatalogStore');
    expect(currentRev().revNumber).toBe(1);
    expect(currentRev().status).toBe('Draft');
    store.beginNextRev('test rev');
    await refreshFromBackend();
    expect(peekSnapshot().revisions).toHaveLength(1);
    expect(peekSnapshot().revisions[0]).toMatchObject({ revNumber: 1, status: 'Draft', note: 'test rev' });
    expect(store.approveRev()).toBe(true);
    await refreshFromBackend();
    expect(peekSnapshot().revisions[0]).toMatchObject({ revNumber: 1, status: 'Approved' });
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
    put.mockRejectedValue(new Error('no backend in tests'));
    del.mockRejectedValue(new Error('no backend in tests'));
  }
});

test('updateClass never rewrites the mirror curriculum on cell save', async () => {
  const post = apiClient.post as unknown as jest.Mock;
  const put = apiClient.put as unknown as jest.Mock;
  const uuid = (n: number) => `12345678-1234-9abc-0000-${String(n).padStart(12, '0')}`;
  const S1 = uuid(1), C1 = uuid(2), C2 = uuid(3), R1 = uuid(4);
  const db: Record<string, any[]> = {
    FieldSpecialty: [{ id: S1, name: 'Safety' }],
    Curriculum: [
      { id: C1, name: 'CTL SAF', field_specialty_id: S1, type: 'required', sort_order: 0 },
      { id: C2, name: 'CTM SAF', field_specialty_id: S1, type: 'required', sort_order: 1 },
    ],
    // Mirror is CTL SAF, but the first membership row points at CTM SAF.
    Class: [{ id: R1, title: 'Row', curriculum_id: C1, content_type: 'pdf', type: 'required' }],
    MatrixMembership: [
      { id: uuid(5), curriculum_id: C2, class_id: R1 },
      { id: uuid(6), curriculum_id: C1, class_id: R1 },
    ],
    MatrixPrerequisite: [],
    MatrixRev: [],
  };
  let lastPut: any = null;
  try {
    post.mockImplementation((url: string, payload?: any) => {
      const parts = String(url).split('/');
      const ent = parts[parts.indexOf('entities') + 1];
      if (String(url).endsWith('/query')) return Promise.resolve({ data: [...(db[ent] || [])] });
      return Promise.resolve({ data: {} });
    });
    put.mockImplementation((url: string, payload?: any) => {
      lastPut = { url, payload };
      return Promise.resolve({ data: {} });
    });
    await refreshFromBackend();
    expect(peekSnapshot().classes.find((c) => c.id === R1)?.curriculumId).toBe(C1);
    store.updateClass(R1, { comment: 'cell edit, no mirror change' });
    await refreshFromBackend();
    expect(lastPut).toBeTruthy();
    expect(String(lastPut.url)).toContain(`/Class/${R1}`);
    expect('curriculum_id' in (lastPut.payload || {})).toBe(false);
    expect(lastPut.payload).toMatchObject({ description: 'cell edit, no mirror change' });
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
    put.mockRejectedValue(new Error('no backend in tests'));
  }
});

test('content-type and training-method mapping stays consistent', () => {
  expect(contentTypeFor('eLearning')).toBe('on_demand_video');
  expect(contentTypeFor('Instructor Led')).toBe('live_class');
  expect(contentTypeFor('Read and understand')).toBe('pdf');
  expect(methodForContentType('pdf')).toBe('Read');
  expect(methodForContentType('live_class')).toBe('Instructor Led');
});

test('library derived view: backend flags survive the shared snapshot', async () => {
  const { buildLibraryViewRows, groupLibraryRowsBySpecialty, isLiveStoreClass } = await import('../lms/matrixCatalogStore');
  const post = apiClient.post as unknown as jest.Mock;
  const uuid = (n: number) => `12345678-1234-9abc-0000-${String(n).padStart(12, '0')}`;
  const S1 = uuid(1), C1 = uuid(2), C2 = uuid(3);
  const M1 = uuid(10), R1 = uuid(11), T1 = uuid(12), P1 = uuid(13);
  const db: Record<string, any[]> = {
    FieldSpecialty: [{ id: S1, name: 'Safety' }],
    Curriculum: [
      { id: C1, name: 'CTL SAF', field_specialty_id: S1, type: 'required', sort_order: 0, status: 'published' },
      { id: C2, name: 'CTM SAF', field_specialty_id: S1, type: 'required', sort_order: 1 },
    ],
    Class: [
      { id: M1, title: 'Master One', description: 'desc', content_type: 'pdf', type: 'required' },
      { id: R1, title: 'Row One', description: '', content_type: 'pdf', type: 'required', curriculum_id: C1 },
      { id: T1, title: 'Gone', content_type: 'pdf', type: 'required', curriculum_id: C1, trashed_at: '2026-01-01T00:00:00.000Z' },
      {
        id: P1, title: 'Master One', description: 'desc', content_type: 'live_class', type: 'required',
        curriculum_id: C2, library_class_id: M1, available_timings: ['2026-02-01T10:00'],
        live_class_date: '2026-02-01T10:00', archived: false, library_approved: true,
      },
    ],
    MatrixMembership: [
      { id: uuid(20), curriculum_id: C1, class_id: R1 },
      { id: uuid(21), curriculum_id: C2, class_id: R1 },
      { id: uuid(22), curriculum_id: C1, class_id: T1 },
    ],
    MatrixPrerequisite: [],
  };
  try {
    post.mockImplementation((url: string, payload?: any) => {
      const parts = String(url).split('/');
      const ent = parts[parts.indexOf('entities') + 1];
      if (String(url).endsWith('/query')) return Promise.resolve({ data: [...(db[ent] || [])] });
      return Promise.resolve({ data: {} });
    });
    await refreshFromBackend();
    // Curriculum publish status is visible to the Library approval derivation.
    expect(peekSnapshot().curriculums.find((c) => c.id === C1)?.status).toBe('published');
    const rows = buildLibraryViewRows(peekSnapshot());
    const byId = new Map(rows.map((r: any) => [r.id, r]));
    // Trashed backend rows never reach the Library view.
    expect([...byId.values()].some((r: any) => r.title === 'Gone')).toBe(false);
    // Master keeps its backend-shaped fields.
    expect(byId.get(M1)).toMatchObject({ title: 'Master One', content_type: 'pdf' });
    // Copy keeps flags + schedule fields.
    expect(byId.get(P1)).toMatchObject({
      library_class_id: M1, curriculum_id: C2, content_type: 'live_class',
      library_approved: true, live_class_date: '2026-02-01T10:00',
    });
    expect((byId.get(P1) as any).availableTimings ?? (byId.get(P1) as any).available_timings).toEqual(['2026-02-01T10:00']);
    // Matrix row keeps its mirror curriculum.
    expect(byId.get(R1)).toMatchObject({ title: 'Row One', curriculum_id: C1 });
    // Every X edge becomes a placement row — including the mirror pair, so a
    // class shows under both its curricula. Only real copies suppress an edge.
    const edge = byId.get(`edge:${R1}:${C2}`) as any;
    expect(edge).toBeTruthy();
    expect(edge).toMatchObject({ curriculum_id: C2, library_class_id: R1, title: 'Row One' });
    const mirrorEdge = byId.get(`edge:${R1}:${C1}`) as any;
    expect(mirrorEdge).toBeTruthy();
    expect(mirrorEdge).toMatchObject({ curriculum_id: C1, library_class_id: R1, title: 'Row One' });
    expect(byId.has(`edge:${P1}:${C2}`)).toBe(false);
    expect(rows).toHaveLength(5); // 3 live class rows + 2 edge rows
    // Trashed rows are hidden from every derived view, never deleted.
    expect(isLiveStoreClass({ trashedAt: '2026-01-01' } as any)).toBe(false);
    expect(isLiveStoreClass({} as any)).toBe(true);
    // Groups are built from the same rows as the filter button: they sum to
    // the input and every specialty gets a group, even when empty.
    const placed = rows.filter((r: any) => !!r.curriculum_id && !r._edge);
    const specOfTest = (id: string) => (id === C2 ? S1 : id === C1 ? S1 : '');
    const groups = groupLibraryRowsBySpecialty(placed, [{ id: S1, name: 'Safety' }], (r: any) => specOfTest(r.curriculum_id));
    expect(groups).toHaveLength(1);
    expect(groups[0].rows).toHaveLength(placed.length);
    expect(placed.length).toBe(2); // R1 own row (C1) + P1 copy (C2)
    const grouped2 = groupLibraryRowsBySpecialty(
      [{ id: 'a', title: 'B', curriculum_id: C1 }, { id: 'b', title: 'A', curriculum_id: C2 }, { id: 'c', title: 'Z', curriculum_id: 'nope' }] as any[],
      [{ id: S1, name: 'Safety' }],
      (r: any) => (r.curriculum_id === C1 || r.curriculum_id === C2 ? S1 : '')
    );
    expect(grouped2.map((g) => g.rows.length).reduce((a, b) => a + b, 0)).toBe(3);
    expect(grouped2.find((g) => g.id === '')?.rows.map((r: any) => r.id)).toEqual(['c']);
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
  }
});

test('dedupeBy keeps first row per key and never merges empty keys', async () => {
  const { dedupeBy } = await import('../lms/matrixCatalogStore');
  expect(dedupeBy([], (r: any) => r.k)).toEqual([]);
  expect(dedupeBy(
    [{ id: 'a', k: 'x' }, { id: 'b', k: '' }, { id: 'c', k: 'x' }, { id: 'd', k: '' }, { id: 'e', k: 'y' }] as any[],
    (r: any) => r.k
  ).map((r: any) => r.id)).toEqual(['a', 'b', 'd', 'e']);
});

test('unassigned counts rows with no X and no copy placement, not mirrors', async () => {
  const { unassignedMasters } = await import('../lms/matrixCatalogStore');
  // m1: bare master. m2: master with a copy. r1: mirror curriculum but no X.
  // r2: mirror curriculum plus an X. c2: the copy carrying a placement.
  const s = {
    classes: [
      { id: 'm1' },
      { id: 'm2' },
      { id: 'c2', libraryClassId: 'm2', curriculumId: 'cur' },
      { id: 'r1', curriculumId: 'cur' },
      { id: 'r2', curriculumId: 'cur' },
    ],
    memberships: [
      { curriculumId: 'cur', classId: 'c2' },
      { curriculumId: 'cur', classId: 'r2' },
    ],
  } as any;
  expect(unassignedMasters(s).map((c: any) => c.id).sort()).toEqual(['m1', 'r1']);
});

test('library backfill never resurrects a trashed-only title', async () => {
  const { refreshLibrary, peekLibrary } = await import('../lms/matrixCatalogStore');
  const post = apiClient.post as unknown as jest.Mock;
  const uuid = (n: number) => `12345678-1234-9abc-0000-${String(n).padStart(12, '0')}`;
  const S1 = uuid(1), T1 = uuid(2);
  const db: Record<string, any[]> = {
    FieldSpecialty: [{ id: S1, name: 'Safety' }],
    Curriculum: [],
    // The only backend row with this title is trashed: backfill must not recreate it.
    Class: [{ id: T1, title: 'Gone Master', trashed_at: '2026-01-01T00:00:00.000Z' }],
    MatrixMembership: [],
    MatrixPrerequisite: [],
    MatrixRev: [],
  };
  const created: any[] = [];
  try {
    post.mockImplementation((url: string, payload?: any) => {
      const parts = String(url).split('/');
      const ent = parts[parts.indexOf('entities') + 1];
      if (String(url).endsWith('/query')) return Promise.resolve({ data: [...(db[ent] || [])] });
      if (String(url).endsWith('/delete-many')) return Promise.resolve({ data: {} });
      created.push({ url, payload });
      const rec = { id: uuid(900 + created.length), ...(payload || {}) };
      (db[ent] ||= []).push(rec);
      return Promise.resolve({ data: rec });
    });
    await refreshFromBackend();
    await refreshLibrary(true);
    expect(created.filter((c) => String(c.url).endsWith('/entities/Class')).length).toBe(0);
    expect(peekLibrary().some((e) => e.title === 'Gone Master')).toBe(false);
  } finally {
    post.mockRejectedValue(new Error('no backend in tests'));
  }
});
