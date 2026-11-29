// @ts-nocheck -- ported unchanged from Documents/project.
import { resolveCurriculumPrerequisites, requiresLabel, badgeText, rowIsReady, toHypotheticalEdges, canAddRow } from '../lms/lib/curriculumPrerequisites';
import type { Prerequisite } from '../lms/matrixCatalogStore';

const specialties = [
  { id: 's1', name: 'Alpha', code: 'A' },
  { id: 's2', name: 'Beta', code: 'B' },
];
const curriculums = [
  { id: 'a1', name: 'A-One', specialtyId: 's1', required: true },
  { id: 'a2', name: 'A-Two', specialtyId: 's1', required: true },
  { id: 'b1', name: 'B-One', specialtyId: 's2', required: true },
  { id: 'b2', name: 'B-Two', specialtyId: 's2', required: true },
];

test('resolves direct selected-scope prerequisites with names', () => {
  const out = resolveCurriculumPrerequisites(specialties, curriculums, [
    { id: 'p1', from: 'a1', to: 'a2', type: 'Must complete first', scope: 'selected', tabIds: ['s1'], note: 'Why' },
  ], 'a2');
  expect(out).toEqual([{
    id: 'p1', fromId: 'a1', toId: 'a2', fromName: 'A-One', specName: 'Alpha',
    type: 'Must complete first', note: 'Why',
  }]);
  expect(requiresLabel(out)).toBe('Requires: A-One');
});

test('ignores edges for other curricula and self loops', () => {
  const out = resolveCurriculumPrerequisites(specialties, curriculums, [
    { id: 'p1', from: 'a1', to: 'a1', type: 'Must complete first', scope: 'selected', tabIds: ['s1'], note: '' },
    { id: 'p2', from: 'b1', to: 'b2', type: 'Must complete first', scope: 'selected', tabIds: ['s2'], note: '' },
  ], 'a2');
  expect(out).toEqual([]);
  expect(requiresLabel(out)).toBe('None');
});

test('scope-all edges map by column index into the target family', () => {
  // Store-level edge a1 -> a2 with scope all: in Beta it reads b1 -> b2.
  const out = resolveCurriculumPrerequisites(specialties, curriculums, [
    { id: 'p1', from: 'a1', to: 'a2', type: 'Recommended order', scope: 'all', tabIds: [], note: '' },
  ], 'b2');
  expect(out).toEqual([{
    id: 'p1', fromId: 'b1', toId: 'b2', fromName: 'B-One', specName: 'Beta',
    type: 'Recommended order', note: '',
  }]);
});

test('multiple prerequisites list first name plus count', () => {
  const out = resolveCurriculumPrerequisites(specialties, curriculums, [
    { id: 'p1', from: 'a1', to: 'a2', type: 'Must complete first', scope: 'selected', tabIds: ['s1'], note: '' },
    { id: 'p2', from: 'b1', to: 'a2', type: 'Must complete first', scope: 'selected', tabIds: ['s1'], note: '' },
  ], 'a2');
  expect(out).toHaveLength(2);
  expect(requiresLabel(out)).toBe('Requires: A-One +1');
});

test('unknown curriculum resolves to nothing', () => {
  expect(resolveCurriculumPrerequisites(specialties, curriculums, [], 'nope')).toEqual([]);
});

test('badge counts visible rows and ready rows', () => {
  expect(badgeText(1, 0)).toBe('Adding 1 new • 0 ready to save');
  expect(badgeText(2, 2)).toBe('Adding 2 new • 2 ready to save');
  expect(badgeText(3, 1)).toBe('Adding 3 new • 1 ready to save');
});

test('+ Add unlocks only when the last row has specialty AND curriculum', () => {
  const empty = { key: 0, specId: '', curId: '', type: 'Must complete first' as const, note: '' };
  expect(canAddRow([empty])).toBe(false);
  expect(canAddRow([{ ...empty, specId: 's1' }])).toBe(false);
  expect(canAddRow([{ ...empty, curId: 'a1' }])).toBe(false);
  expect(canAddRow([{ ...empty, specId: 's1', curId: 'a1' }])).toBe(true);
  expect(canAddRow([
    { ...empty, key: 0, specId: 's1', curId: 'a1' },
    { ...empty, key: 1 },
  ])).toBe(false);
});

test('row readiness is curriculum picked', () => {
  expect(rowIsReady({ key: 0, specId: '', curId: '', type: 'Must complete first', note: '' })).toBe(false);
  expect(rowIsReady({ key: 1, specId: 's1', curId: 'a1', type: 'Must complete first', note: '' })).toBe(true);
});

test('hypothetical edges include existing plus each ready new row', () => {
  const existing: Prerequisite[] = [
    { id: 'p0', from: 'a1', to: 'a2', type: 'Must complete first', scope: 'selected', tabIds: ['s1'], note: '' },
  ];
  const out = toHypotheticalEdges([
    { key: 0, specId: 's1', curId: 'b1', type: 'Must complete first', note: 'n1' },
    { key: 1, specId: '', curId: '', type: 'Must complete first', note: 'draft' },
  ], existing, 'a2', ['s1']);
  expect(out).toHaveLength(2);
  expect(out[1]).toMatchObject({ id: 'new-0', from: 'b1', to: 'a2', scope: 'selected', tabIds: ['s1'], note: 'n1' });
});
