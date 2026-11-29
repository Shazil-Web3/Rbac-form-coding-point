// @ts-nocheck -- ported unchanged from Documents/project (untyped there); add real types file by file later.
import React, { useEffect, useMemo, useState } from 'react';
import { refreshLibrary } from '../../matrixCatalogStore';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose,
} from '../ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import { FileText, Video, Radio, Search, Check } from 'lucide-react';

const TYPE_META = {
  pdf: { label: 'PDF', icon: FileText, tone: 'text-rose-600 bg-rose-50' },
  on_demand_video: { label: 'Video', icon: Video, tone: 'text-indigo-600 bg-indigo-50' },
  live_class: { label: 'Live', icon: Radio, tone: 'text-emerald-600 bg-emerald-50' },
  linked_document: { label: 'Doc Link', icon: FileText, tone: 'text-amber-600 bg-amber-50' },
};

export default function PickLibraryClassDialog({ open, onClose, library, usedTitles, curriculumName, onPick }) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<any>(null);

  // The pool lives in the shared store: reload it whenever the dialog opens
  // so a class just created in Class Library appears immediately, no refresh.
  useEffect(() => {
    if (open) void refreshLibrary();
  }, [open]);

  // Titles already placed in this curriculum are hidden, not disabled: a
  // class can be picked only once per curriculum (but in many curricula).
  const norm = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const used = useMemo(() => {
    const s = new Set();
    (usedTitles || []).forEach((t) => s.add(norm(t)));
    return s;
  }, [usedTitles]);

  const filtered = useMemo(() => {
    return (library || [])
      .filter((c) => !used.has(norm(c.title)))
      .filter((c) => {
        if (typeFilter !== 'all' && c.contentType !== typeFilter) return false;
        if (search && !c.title?.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      });
  }, [library, used, typeFilter, search]);

  function close() {
    setSearch('');
    setTypeFilter('all');
    setSelectedId(null);
    onClose();
  }

  function confirm() {
    const entry = (library || []).find((c) => c.id === selectedId);
    if (!entry) return;
    onPick(entry);
    close();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add Class from Library to "{curriculumName || ''}"</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search classes…" className="pl-8" />
          </div>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-[170px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All content types</SelectItem>
              <SelectItem value="pdf">PDF</SelectItem>
              <SelectItem value="on_demand_video">On-demand video</SelectItem>
              <SelectItem value="live_class">Live class</SelectItem>
              <SelectItem value="linked_document">Linked document</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="max-h-[420px] overflow-y-auto rounded-lg border border-slate-200">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-slate-400">No classes match. New classes are created in Class Library.</div>
          ) : filtered.map((c) => {
            const meta = TYPE_META[c.contentType] || TYPE_META.pdf;
            const Icon = meta.icon;
            const selected = selectedId === c.id;
            return (
              <button
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`flex w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left transition last:border-0 ${selected ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}
              >
                <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${meta.tone}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">{c.title}</p>
                  <p className="truncate text-xs text-slate-400">{meta.label}</p>
                </div>
                {selected && <Check className="h-4 w-4 text-indigo-600" />}
              </button>
            );
          })}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" onClick={close}>Cancel</Button></DialogClose>
          <Button onClick={confirm} disabled={!selectedId}>Add to Curriculum</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}