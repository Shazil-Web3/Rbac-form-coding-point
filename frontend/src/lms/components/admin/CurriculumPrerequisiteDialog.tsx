// @ts-nocheck -- ported unchanged from Documents/project (untyped there); add real types file by file later.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../ui/button';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose,
} from '../ui/dialog';
import { Link2, Plus, Undo2, X } from 'lucide-react';
import { toast } from '../ui/use-toast';
import {
  matrixCatalogStore, useMatrixCatalog, checkPrerequisiteEdge, peekSnapshot, confirmRevEdit,
  type Prerequisite,
} from '../../matrixCatalogStore';
import {
  resolveCurriculumPrerequisites, badgeText, toHypotheticalEdges, canAddRow,
  type NewPrereqDraft,
} from '../../lib/curriculumPrerequisites';
import CurriculumCombobox from './CurriculumCombobox';

// Batch prerequisite manager for ONE curriculum (placement row). One window,
// one Save All: current prerequisites on top, any number of new rows below.
// Same shared store + backend as the Matrix Prerequisite row — no local copy
// of the prerequisite list; rows are drafts until Save All commits them.
export default function CurriculumPrerequisiteDialog({ open, onClose, curriculumId, curriculumName, readOnly = false }) {
  const catalog = useMatrixCatalog();
  const [rows, setRows] = useState<NewPrereqDraft[]>([]);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<{ key: number; msg: string }[]>([]);
  const keyCounter = useRef(1);
  // Combobox Escape closes only the list; dialog-level Escape asks to discard.
  // Tracked here (not via propagation) so Radix never closes under us.
  const openCombos = useRef(0);

  const blankRow = (): NewPrereqDraft => ({ key: keyCounter.current++, specId: '', curId: '', type: 'Must complete first', note: '' });

  useEffect(() => {
    if (open) {
      keyCounter.current = 1;
      openCombos.current = 0;
      setRows([{ key: 0, specId: '', curId: '', type: 'Must complete first', note: '' }]);
      setDeletedIds([]);
      setConfirming(false);
      setSaving(false);
      setFailed([]);
    }
  }, [open, curriculumId]);
  const comboOpenChanged = (isOpen: boolean) => {
    openCombos.current = Math.max(0, openCombos.current + (isOpen ? 1 : -1));
  };

  const specNameById = useMemo(
    () => Object.fromEntries(catalog.specialties.map((s) => [s.id, s.name])),
    [catalog.specialties]
  );
  const existing = useMemo(
    () => resolveCurriculumPrerequisites(catalog.specialties, catalog.curriculums, catalog.prerequisites, curriculumId),
    [catalog.specialties, catalog.curriculums, catalog.prerequisites, curriculumId]
  );
  const targetSpec = catalog.curriculums.find((c) => c.id === curriculumId)?.specialtyId || '';
  const tabs = targetSpec ? [targetSpec] : [];
  const currentFromIds = useMemo(() => new Set(existing.map((p) => p.fromId)), [existing]);

  const curNameOf = (id: string) => catalog.curriculums.find((c) => c.id === id)?.name || '…';
  const specOptions = useMemo(
    () => catalog.specialties.map((s) => ({ id: s.id, text: s.name })).sort((a, b) => a.text.localeCompare(b.text)),
    [catalog.specialties]
  );

  function curOptionsFor(rowKey: number, specId: string) {
    const otherPicked = new Set(rows.filter((r) => r.key !== rowKey && r.curId).map((r) => r.curId));
    return catalog.curriculums
      .filter((c) => c.id !== curriculumId)
      .filter((c) => !specId || c.specialtyId === specId)
      .filter((c) => !currentFromIds.has(c.id) && !otherPicked.has(c.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({ id: c.id, text: `${c.name}${specNameById[c.specialtyId] ? ` (${specNameById[c.specialtyId]})` : ''}` }));
  }

  // Live per-row validation against store edges + the window's other rows.
  function rowBlock(row: NewPrereqDraft): { kind: 'duplicate' | 'cycle'; reverse: boolean } | null {
    if (!row.curId) return null;
    const hypothetical = toHypotheticalEdges(rows, catalog.prerequisites, curriculumId, tabs)
      .filter((e) => e.id !== `new-${row.key}`);
    const block = checkPrerequisiteEdge(row.curId, curriculumId, 'selected', tabs, hypothetical);
    if (!block || block === 'invalid') return null;
    const reverse = hypothetical.some((p) => p.from === curriculumId && p.to === row.curId);
    return { kind: block, reverse };
  }

  const readyCount = rows.filter((r) => r.curId && !rowBlock(r)).length;
  const anyBlocked = rows.some((r) => r.curId && rowBlock(r));
  const dirty = rows.some((r) => r.curId || r.note.trim() || r.type !== 'Must complete first') || deletedIds.length > 0;
  const saveDisabled = saving || (readyCount === 0 && deletedIds.length === 0) || anyBlocked;
  // + Add stays locked until the last visible row is complete (both boxes).
  const canAdd = canAddRow(rows);
  const [addHint, setAddHint] = useState(false);
  useEffect(() => { if (canAdd) setAddHint(false); });

  function updateRow(key: number, patch: Partial<NewPrereqDraft>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setFailed((prev) => prev.filter((f) => f.key !== key));
  }

  function requestClose() {
    if (dirty && !confirming) { setConfirming(true); return; }
    onClose();
  }

  async function saveAll() {
    if (saveDisabled) return;
    if (!confirmRevEdit("Edit prerequisites")) return;
    setSaving(true);
    setFailed([]);
    const fails: { key: number; msg: string }[] = [];
    let created = 0;
    const saved: Prerequisite[] = [];
    for (const r of rows) {
      if (!r.curId) continue; // empty rows are ignored, never an error
      const against = [...peekSnapshot().prerequisites, ...saved];
      const block = checkPrerequisiteEdge(r.curId, curriculumId, 'selected', tabs, against);
      if (block) {
        const y = curNameOf(r.curId);
        fails.push({ key: r.key, msg: block === 'cycle' && against.some((p) => p.from === curriculumId && p.to === r.curId)
          ? `Refused - would create cycle: ${curriculumName} -> ${y} -> ${curriculumName}`
          : block === 'duplicate'
            ? `Already added: ${y}.`
            : `Cannot save ${y || 'this row'}.` });
        continue;
      }
      const id = matrixCatalogStore.createPrerequisite({
        from: r.curId, to: curriculumId, type: r.type, scope: 'selected', tabIds: tabs, note: r.note,
      });
      if (!id) {
        fails.push({ key: r.key, msg: `Could not save ${curNameOf(r.curId)} — it changed underneath. Fix or discard the row.` });
        continue;
      }
      created++;
      saved.push({ id, from: r.curId, to: curriculumId, type: r.type, scope: 'selected', tabIds: [...tabs], note: r.note });
    }
    for (const id of deletedIds) matrixCatalogStore.deletePrerequisite(id);
    if (fails.length) {
      setFailed(fails);
      setSaving(false);
      return; // keep window open, rows intact, failures marked
    }
    setSaving(false);
    toast({ title: `Saved ${created} Prerequisites` });
    onClose();
  }

  const failedByKey = new Map(failed.map((f) => [f.key, f.msg]));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) requestClose(); }}>
      <DialogContent
        className="flex max-h-[90vh] max-w-[780px] flex-col"
        onEscapeKeyDown={(e) => e.preventDefault()}
        // The combobox list lives in a body portal (outside Radix content) so it
        // is never clipped. Tell Radix to ignore pointer/focus interactions
        // with it — otherwise a mouse click on an item is treated as an
        // "outside" click and the pick never lands.
        onPointerDownOutside={(e) => { if ((e.target as HTMLElement)?.closest?.('[role="listbox"], [data-combo-ignore]')) e.preventDefault(); }}
        onFocusOutside={(e) => { if ((e.target as HTMLElement)?.closest?.('[role="listbox"]')) e.preventDefault(); }}
        onKeyDown={(e) => { if (e.key === 'Escape' && openCombos.current <= 0) requestClose(); }}
      >
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-1.5">
            To take {curriculumName || '…'}, you must first complete…
          </DialogTitle>
          {!readOnly && (
            <p className="mt-1 text-[13px] text-slate-500">{badgeText(rows.length, readyCount)}</p>
          )}
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5" data-lock-scroll>
          {existing.map((p) => {
            const marked = deletedIds.includes(p.id);
            return (
              <div key={p.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm ${marked ? 'border-slate-200 bg-slate-100 text-slate-400' : 'border-slate-200 bg-slate-50'}`}>
                <Link2 className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1 truncate">
                  Requires: {p.fromName}{p.specName ? ` (${p.specName})` : ''} • {p.type === 'Must complete first' ? 'Must complete first' : 'Recommended'}{p.note ? ` • ${p.note}` : ''}
                </span>
                {!readOnly && (marked ? (
                  <button type="button" onClick={() => setDeletedIds((d) => d.filter((x) => x !== p.id))} className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-slate-600 hover:bg-white">
                    <Undo2 className="h-3.5 w-3.5" /> Undo
                  </button>
                ) : (
                  <button type="button" onClick={() => setDeletedIds((d) => [...d, p.id])} className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-slate-500 hover:bg-rose-50 hover:text-rose-600">
                    Remove saved
                  </button>
                ))}
              </div>
            );
          })}

          {!readOnly && rows.map((r) => {
            const block = rowBlock(r);
            const failMsg = failedByKey.get(r.key);
            const yName = r.curId ? curNameOf(r.curId) : '…';
            const showDiscard = !(rows.length === 1 && !r.curId && !r.note.trim() && r.type === 'Must complete first');
            return (
              <div key={r.key} className="rounded-lg border border-slate-200 bg-white p-2">
                <div className="grid grid-cols-2 gap-2">
                  <CurriculumCombobox
                    onOpenChange={comboOpenChanged}
                    label="Specialty"
                    placeholder="Select specialty... Type to search"
                    ariaLabel={`Specialty for new prerequisite ${r.key + 1}`}
                    valueText={r.specId ? specNameById[r.specId] || '' : ''}
                    options={specOptions}
                    onPick={(id) => updateRow(r.key, { specId: id, curId: '' })}
                  />
                  <CurriculumCombobox
                    onOpenChange={comboOpenChanged}
                    label="Curriculum"
                    placeholder="Select curriculum... Type to search"
                    ariaLabel={`Curriculum for new prerequisite ${r.key + 1}`}
                    valueText={r.curId ? curNameOf(r.curId) : ''}
                    options={curOptionsFor(r.key, r.specId)}
                    onPick={(id) => updateRow(r.key, { curId: id })}
                  />
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <select aria-label={`Order for new prerequisite ${r.key + 1}`} value={r.type} onChange={(e) => updateRow(r.key, { type: e.target.value as NewPrereqDraft['type'] })} className="w-36 shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[13px] text-black outline-none focus:border-emerald-600">
                    <option value="Must complete first">Must complete first</option>
                    <option value="Recommended order">Recommended order</option>
                  </select>
                  <input aria-label={`Note for new prerequisite ${r.key + 1}`} value={r.note} onChange={(e) => updateRow(r.key, { note: e.target.value })} placeholder="Why this order matters…" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[13px] text-black outline-none focus:border-emerald-600" />
                  {showDiscard && (
                    <button type="button" onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))} title="Discard row" className="shrink-0 rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {block && (
                  <p className="mt-1 text-[12px] font-medium text-rose-700">
                    {block.kind === 'cycle' && block.reverse
                      ? `Refused - would create cycle: ${curriculumName} -> ${yName} -> ${curriculumName}`
                      : block.kind === 'cycle'
                        ? 'Refused - this would create a cycle. Remove a prerequisite on that path.'
                        : `Already added: ${yName}.`}
                  </p>
                )}
                {failMsg && (
                  <p className="mt-1 text-[12px] font-medium text-rose-700">{failMsg}</p>
                )}
              </div>
            );
          })}

          {!readOnly && (
            <div>
              <button
                type="button"
                aria-disabled={!canAdd}
                title={canAdd ? 'Add another prerequisite row' : 'Complete this row first'}
                onClick={() => {
                  if (!canAdd) { setAddHint(true); return; }
                  const key = keyCounter.current++;
                  setRows((prev) => [...prev, { key, specId: '', curId: '', type: 'Must complete first', note: '' }]);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-1.5 text-[13px] font-medium ${canAdd ? 'border-slate-300 text-slate-600 hover:border-emerald-500 hover:text-emerald-700' : 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'}`}
              >
                <Plus className="h-4 w-4" /> Add another Prerequisite
              </button>
              {!canAdd && addHint && (
                <p className="mt-1 text-[12px] font-medium text-slate-500">Complete this row first.</p>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 border-t border-slate-200 bg-white px-6 pb-6 pt-3">
          {confirming ? (
            <div className="flex w-full items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-slate-700">Discard changes?</span>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setConfirming(false)}>Keep Editing</Button>
                <Button variant="destructive" onClick={onClose}>Discard</Button>
              </div>
            </div>
          ) : (
            <>
              <DialogClose asChild><Button variant="outline" onClick={requestClose}>Cancel</Button></DialogClose>
              {!readOnly && (
                <Button onClick={saveAll} disabled={saveDisabled}>
                  {saving ? 'Saving...' : 'Save All'}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
