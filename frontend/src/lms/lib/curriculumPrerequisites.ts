import type { Curriculum, Prerequisite, Specialty } from '../matrixCatalogStore';

// Display mapping for curriculum prerequisites. Same rule the Matrix uses:
// a scope-'all' edge applies in every family tab with endpoints remapped by
// column index into families that do not own them. Library rows show the
// resolved prerequisite as read-only text; all writes go through the shared
// store (no local copy, no store changes here).
export type ResolvedPrerequisite = {
  id: string;
  fromId: string;
  toId: string;
  fromName: string;
  specName: string;
  type: Prerequisite['type'];
  note: string;
};

function mapInto(curId: string, fid: string, specOf: Map<string, string>, colsOf: (fid: string) => string[]): string | null {
  if (specOf.get(curId) === fid) return curId;
  const own = specOf.get(curId);
  const idx = own ? colsOf(own).indexOf(curId) : -1;
  if (idx < 0) return null;
  return colsOf(fid)[idx] || null;
}

export function resolveCurriculumPrerequisites(
  specialties: Specialty[],
  curriculums: Curriculum[],
  prerequisites: Prerequisite[],
  curriculumId: string,
): ResolvedPrerequisite[] {
  const specOf = new Map(curriculums.map((c) => [c.id, c.specialtyId]));
  const colsOf = (fid: string) => curriculums.filter((c) => c.specialtyId === fid).map((c) => c.id);
  const nameOf = new Map(curriculums.map((c) => [c.id, c.name]));
  const specNameOf = new Map(specialties.map((s) => [s.id, s.name]));
  const fid = specOf.get(curriculumId);
  if (!fid) return [];
  const seen = new Set<string>();
  const out: ResolvedPrerequisite[] = [];
  for (const p of prerequisites) {
    if (p.scope === 'all') {
      const from = mapInto(p.from, fid, specOf, colsOf);
      const to = mapInto(p.to, fid, specOf, colsOf);
      if (to !== curriculumId || !from || from === curriculumId) continue;
      const key = `${from}|${to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: p.id, fromId: from, toId: curriculumId,
        fromName: nameOf.get(from) || '—',
        specName: specNameOf.get(fid) || '',
        type: p.type, note: p.note || '',
      });
    } else if (p.tabIds.includes(fid) && p.to === curriculumId && p.from !== curriculumId) {
      const key = `${p.from}|${p.to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: p.id, fromId: p.from, toId: curriculumId,
        fromName: nameOf.get(p.from) || '—',
        specName: specNameOf.get(specOf.get(p.from) || '') || '',
        type: p.type, note: p.note || '',
      });
    }
  }
  return out;
}

// Short read-only label for table cells and employee cards.
export function requiresLabel(list: ResolvedPrerequisite[]): string {
  if (!list.length) return 'None';
  if (list.length === 1) return `Requires: ${list[0].fromName}`;
  return `Requires: ${list[0].fromName} +${list.length - 1}`;
}

// Batch-dialog row helpers (pure; the dialog keeps no other copy).
export type NewPrereqDraft = {
  key: number;
  specId: string; // '' = all specialties
  curId: string; // '' = nothing picked yet
  type: Prerequisite['type'];
  note: string;
};
export function rowIsReady(row: NewPrereqDraft): boolean {
  return row.curId !== '';
}
// + Add stays locked until the last visible row has BOTH specialty and
// curriculum picked. Clicking it while locked only shows a hint.
export function canAddRow(rows: NewPrereqDraft[]): boolean {
  const last = rows[rows.length - 1];
  return !!last && last.specId !== '' && last.curId !== '';
}
// Badge: X = visible rows (empty included), Y = rows with a curriculum picked.
export function badgeText(visibleCount: number, readyCount: number): string {
  return `Adding ${visibleCount} new • ${readyCount} ready to save`;
}
// Hypothetical edges for the whole window: existing store edges stay as-is,
// each ready new row becomes an edge so rows validate against each other.
export function toHypotheticalEdges(
  rows: NewPrereqDraft[], existing: Prerequisite[], toId: string, tabIds: string[],
): Prerequisite[] {
  const out = [...existing];
  rows.forEach((r, i) => {
    if (!r.curId) return;
    out.push({
      id: `new-${r.key}`, from: r.curId, to: toId,
      type: r.type, scope: 'selected', tabIds: [...tabIds], note: r.note,
    });
  });
  return out;
}
