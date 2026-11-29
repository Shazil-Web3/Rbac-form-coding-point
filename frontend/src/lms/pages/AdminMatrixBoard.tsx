import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, Plus, Eye, Link2, Copy, GripVertical, X, RotateCcw, AlertTriangle, Layers, GraduationCap, Table2, Trash2 } from "lucide-react";
import {
  useMatrixCatalog, useMatrixSaveStatus, matrixCatalogStore, resetToSeed, peekSnapshot, METHODS, NEW_SPECIALTY_LABEL,
  useLibrary, refreshLibrary, normTitle, methodForContentType, isLiveStoreClass, confirmRevEdit, currentRev, unassignedMasters,
  trashedStoreClasses, restoreStoreClass, libraryRowFromClass,
  type Specialty, type Curriculum, type MatrixClass, type LibraryEntry, type Prerequisite,
} from "../matrixCatalogStore";
import LibraryTrashDialog from "../components/admin/LibraryTrashDialog";

type ColKind = "builtin" | "function" | "text";
type BuiltinKey = "name" | "doc" | "method" | "comment";
interface Column { id: string; name: string; kind: ColKind; builtin?: BuiltinKey; familyId?: string; }
// Prerequisite edges live in the shared store (one bucket for Matrix + Catalog),
// persisted to the backend. This is only a local alias — no second copy.
type Link = Prerequisite;

let uid = 1000;
const nid = (p = "id") => `${p}-${uid++}-${Math.floor(Math.random() * 10000)}`;

function findCycle(graph: Map<string, string[]>): string[] | null {
  const visited = new Set<string>(); const stack: string[] = []; const onStack = new Set<string>();
  const dfs = (n: string): string[] | null => {
    visited.add(n); stack.push(n); onStack.add(n);
    for (const m of graph.get(n) || []) {
      if (!visited.has(m)) { const r = dfs(m); if (r) return r; }
      else if (onStack.has(m)) { const i = stack.indexOf(m); return [...stack.slice(i), m]; }
    }
    stack.pop(); onStack.delete(n); return null;
  };
  for (const n of graph.keys()) if (!visited.has(n)) { const r = dfs(n); if (r) return r; }
  return null;
}
function closure(graph: Map<string, string[]>, start: string, reverse = false): string[] {
  const out: string[] = []; const seen = new Set([start]); const q = [start];
  const adj = new Map<string, string[]>();
  if (reverse) { for (const [a, bs] of graph) for (const b of bs) { if (!adj.has(b)) adj.set(b, []); adj.get(b)!.push(a); } }
  else { for (const [a, bs] of graph) adj.set(a, [...bs]); }
  while (q.length) { const n = q.shift()!; for (const m of adj.get(n) || []) if (!seen.has(m)) { seen.add(m); out.push(m); q.push(m); } }
  return out;
}

type MenuAnchor = { left: number; top: number; bottom: number; right: number };
function ClampedMenu({ anchor, align, children }: { anchor: MenuAnchor; align: "left" | "right"; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    let left = align === "left" ? anchor.left : anchor.right - r.width;
    left = Math.max(pad, Math.min(left, window.innerWidth - r.width - pad));
    let top = anchor.bottom + 4;
    if (top + r.height > window.innerHeight - pad) {
      const above = anchor.top - r.height - 4;
      top = above >= pad ? above : Math.max(pad, window.innerHeight - r.height - pad);
    }
    top = Math.max(pad, Math.min(top, window.innerHeight - r.height - pad));
    setPos({ left, top });
  }, [anchor, align]);
  return (
    <div ref={ref} style={pos ? { left: pos.left, top: pos.top } : { left: anchor.left, top: anchor.bottom + 4, visibility: "hidden" }} className="fixed z-[45] w-max max-w-[200px] overflow-hidden rounded-lg border border-[#d9dedb] bg-white p-1 text-left text-[13px] text-black shadow-xl">
      {children}
    </div>
  );
}

// Library title picker panel. Rendered in a body-level portal so no table,
// scroll container, or sticky cell can clip it. Anchored to the triggering
// cell: opens below it, flips above when space is short, shifts left to stay
// on screen, and follows the cell while the table scrolls.
function NamePickerPortal({ triggerEl, minWidth = 280, onClose, children }: { triggerEl: HTMLElement; minWidth?: number; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH?: number } | null>(null);
  useEffect(() => {
    const update = () => {
      if (!triggerEl.isConnected) { onClose(); return; }
      const r = triggerEl.getBoundingClientRect();
      const pad = 8;
      const vh = window.innerHeight;
      const width = Math.min(Math.max(r.width, minWidth), window.innerWidth - pad * 2);
      let left = Math.min(r.left, window.innerWidth - width - pad);
      left = Math.max(pad, left);
      const ph = ref.current?.offsetHeight || 340;
      let top = r.bottom + 4;
      let maxH: number | undefined;
      if (top + ph > vh - pad && r.top - ph - 4 >= pad) {
        top = r.top - ph - 4;
      } else if (top + ph > vh - pad) {
        // Neither side fits the full list: pin to the viewport and let the
        // list scroll inside the panel.
        top = pad;
        maxH = vh - pad * 2;
      } else {
        top = Math.max(pad, Math.min(top, vh - ph - pad));
      }
      setPos({ left, top, width, maxH });
    };
    update();
    const onPointer = (e: PointerEvent) => {
      const panel = ref.current;
      if (!panel) return;
      if (!panel.contains(e.target as Node) && !triggerEl.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [triggerEl, minWidth, onClose, children]);
  return (
    <div ref={ref} style={pos ? { left: pos.left, top: pos.top, width: pos.width, ...(pos.maxH ? { maxHeight: pos.maxH } : {}) } : { visibility: "hidden" }} className="fixed z-[70] flex flex-col overflow-hidden rounded-lg border border-[#d9dedb] bg-white shadow-xl">
      {children}
    </div>
  );
}

const BUILTIN_DEFS: { id: string; name: string; builtin: BuiltinKey }[] = [
  { id: "col-name", name: "Training Description or Procedure Name", builtin: "name" },
  { id: "col-doc", name: "Document Number", builtin: "doc" },
  { id: "col-method", name: "Training Method", builtin: "method" },
  { id: "col-comment", name: "Comment", builtin: "comment" },
];

// Sentinel id for the trailing blank entry row. It is UI-only: never stored,
// never counted, never synced to the Catalog. Editing it creates a real Class.
const BLANK_ROW_ID = "__blank";

export default function AdminMatrixBoard() {
  const catalog = useMatrixCatalog();
  const families: Specialty[] = catalog.specialties;

  const [view, setView] = useState<"matrix" | "preview">("matrix");
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState<string[]>([]);
  const [widths, setWidths] = useState<Record<string, number>>({ "col-name": 268, "col-doc": 132, "col-method": 158, "col-comment": 230 });
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [textCols, setTextCols] = useState<Column[]>([]);
  const [textVals, setTextVals] = useState<Record<string, Record<string, string>>>({});
  const [builtinOrder, setBuiltinOrder] = useState<string[]>(BUILTIN_DEFS.map((b) => b.id));
  const [builtinNames, setBuiltinNames] = useState<Record<string, string>>({});
  const [activeFamily, setActiveFamily] = useState("spec-gq");
  const [renamingFamily, setRenamingFamily] = useState<string | null>(null);
  const [familyDraft, setFamilyDraft] = useState("");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const [canScrollX, setCanScrollX] = useState(false);
  const holdTimerRef = useRef<number | null>(null);
  const holdRafRef = useRef<number | null>(null);
  const stopHoldScroll = () => {
    if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
    if (holdRafRef.current !== null) { cancelAnimationFrame(holdRafRef.current); holdRafRef.current = null; }
  };
  const startHoldScroll = (dir: -1 | 1) => {
    const el = tableWrapRef.current; if (!el) return;
    stopHoldScroll();
    el.scrollBy({ left: dir * 300 });
    holdTimerRef.current = window.setTimeout(() => {
      const step = () => { el.scrollBy({ left: dir * 14 }); holdRafRef.current = requestAnimationFrame(step); };
      holdRafRef.current = requestAnimationFrame(step);
    }, 280);
  };
  useEffect(() => {
    const el = tableWrapRef.current; if (!el) return;
    const update = () => setCanScrollX(el.scrollWidth > el.clientWidth + 1);
    update();
    window.addEventListener("resize", update);
    el.addEventListener("scroll", update);
    return () => { window.removeEventListener("resize", update); el.removeEventListener("scroll", update); stopHoldScroll(); };
  }, [catalog, activeFamily, view, hidden]);
  const openMenuAt = (e: React.MouseEvent<HTMLButtonElement>, id: string) => {
    if (openMenu === id) { setOpenMenu(null); setMenuAnchor(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    setMenuAnchor({ left: r.left, top: r.top, bottom: r.bottom, right: r.right });
    setOpenMenu(id);
  };
  useEffect(() => {
    if (!openMenu) return;
    const close = () => { setOpenMenu(null); setMenuAnchor(null); };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [openMenu]);
  const [editing, setEditing] = useState<{ rowId: string; key: string } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editingMethod, setEditingMethod] = useState<string | null>(null);
  // Draft values for the trailing blank entry row (UI-only, never a stored Class).
  const [blankName, setBlankName] = useState("");
  const [blankDoc, setBlankDoc] = useState("");
  const [blankComment, setBlankComment] = useState("");
  const [blankMethod, setBlankMethod] = useState("");
  const resetBlankRow = () => { setBlankName(""); setBlankDoc(""); setBlankComment(""); setBlankMethod(""); };
  // Library title picker (Training Description comes from the Class Library
  // only — no free typing). pendingCols remembers X cells clicked in the blank
  // row so picking a title also sets those Xs.
  const library = useLibrary();
  const [namePicker, setNamePicker] = useState<{ rowId: string; el: HTMLElement } | null>(null);
  const [nameQuery, setNameQuery] = useState("");
  const [blankPending, setBlankPending] = useState<string[]>([]);
  const closeNamePicker = () => { setNamePicker(null); setBlankPending([]); };
  const openNamePicker = (rowId: string, current: string, pendingCols: string[] = [], el?: HTMLElement | null) => {
    const trigger = el || (typeof document !== "undefined" ? (document.querySelector(`[data-name-cell="${rowId}"]`) as HTMLElement | null) : null);
    if (!trigger) return;
    setNamePicker({ rowId, el: trigger });
    setNameQuery(current);
    setBlankPending(rowId === BLANK_ROW_ID ? pendingCols : []);
    void refreshLibrary();
  };
  const pickName = (rowId: string, entry: LibraryEntry) => {
    if (!confirmRevEdit("Add Matrix row")) return;
    const method = methodForContentType(entry.contentType);
    if (rowId === BLANK_ROW_ID) {
      matrixCatalogStore.createClass(activeFamily, {
        name: entry.title, documentNumber: blankDoc, trainingMethod: method, comment: entry.description,
      }, blankPending);
      resetBlankRow();
      touch(`Row created from "${entry.title}".`);
    } else {
      matrixCatalogStore.updateClass(rowId, { name: entry.title, trainingMethod: method, comment: entry.description });
      touch("Row updated from the Class Library.");
    }
    closeNamePicker();
  };
  const [notice, setNotice] = useState("Loading shared catalog…");
  const [resetConfirm, setResetConfirm] = useState(false);
  // Shared Trash: same store bucket as the Class Library and Content Catalog.
  // One list, one count; Restore untrashes in the store so every view updates.
  const [trashOpen, setTrashOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const trashedRows = useMemo(
    () => trashedStoreClasses(catalog).map((c) => libraryRowFromClass(c)),
    [catalog]
  );
  const restoreTrashed = async (row: any) => {
    if (!confirmRevEdit("Restore class")) return;
    setRestoring(true);
    try {
      await restoreStoreClass(row.id);
      touch(`Restored "${row.title}".`);
    } finally {
      setRestoring(false);
    }
  };
  const save = useMatrixSaveStatus();
  const [dragRow, setDragRow] = useState<string | null>(null);
  const [dragOverRow, setDragOverRow] = useState<string | null>(null);
  const [previewFn, setPreviewFn] = useState("CTL QUALITY");
  const [linkOpen, setLinkOpen] = useState<string | null>(null);
  const [manageLinks, setManageLinks] = useState(false);
  const [copyOpen, setCopyOpen] = useState<string | null>(null);
  const [deleteCol, setDeleteCol] = useState<string | null>(null);
  const [deleteRowId, setDeleteRowId] = useState<string | null>(null);
  const [deleteFamilyId, setDeleteFamilyId] = useState<string | null>(null);
  const [addColAt, setAddColAt] = useState<{ anchor: string; side: "left" | "right" } | null>(null);
  const [addColName, setAddColName] = useState("");
  const [renameCol, setRenameCol] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [linksRowExpanded, setLinksRowExpanded] = useState(true);
  interface LinkRow { id: string; familyId: string; functionId: string; linkIds: string[]; origNote: string; origType: "Must complete first" | "Recommended order"; }
  const [linkForm, setLinkForm] = useState<{ rows: LinkRow[]; type: "Must complete first" | "Recommended order"; note: string; noteTouched: boolean; typeTouched: boolean; notesDiffer: boolean; deletedLinkIds: string[] }>({ rows: [{ id: "link-row-1", familyId: "all", functionId: "", linkIds: [], origNote: "", origType: "Must complete first" }], type: "Must complete first", note: "", noteTouched: false, typeTouched: false, notesDiffer: false, deletedLinkIds: [] });
  const [confirmDialogRowDelete, setConfirmDialogRowDelete] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [copyForm, setCopyForm] = useState<{ targets: string[]; scope: "current" | "all" | "select"; tabs: string[]; mode: "overwrite" | "fill" }>({ targets: [], scope: "current", tabs: [], mode: "overwrite" });

  const activeFam = families.find((f) => f.id === activeFamily) || families[0];
  const allFunctionCols: Column[] = useMemo(
    () => catalog.curriculums.map((c) => ({ id: c.id, name: c.name, kind: "function" as ColKind, familyId: c.specialtyId })),
    [catalog.curriculums]
  );
  const columns: Column[] = useMemo(() => {
    const ordered = builtinOrder
      .map((id) => BUILTIN_DEFS.find((b) => b.id === id)!)
      .filter(Boolean)
      .map((b) => ({ id: b.id, name: builtinNames[b.id] || b.name, kind: "builtin" as ColKind, builtin: b.builtin }));
    const fns = catalog.curriculums
      .filter((c) => c.specialtyId === activeFamily)
      .map((c) => ({ id: c.id, name: c.name, kind: "function" as ColKind, familyId: c.specialtyId }));
    return [...ordered, ...fns, ...textCols];
  }, [builtinOrder, builtinNames, catalog.curriculums, activeFamily, textCols]);
  const visibleCols = columns.filter((c) => !hidden.includes(c.id));
  const colById = useMemo(() => Object.fromEntries(columns.map((c) => [c.id, c])), [columns]);
  const allColById = useMemo(() => {
    const m: Record<string, Column> = { ...colById };
    for (const c of allFunctionCols) if (!m[c.id]) m[c.id] = c;
    return m;
  }, [colById, allFunctionCols]);
  const famById = useMemo(() => Object.fromEntries(families.map((f) => [f.id, f])), [families]);
  const functionColFor = (fid: string, name: string) => allFunctionCols.find((c) => c.familyId === fid && c.name === name);
  const functionColsFor = (fid: string) => allFunctionCols.filter((c) => c.familyId === fid);

  const resolveLinkEndpoint = (value: string, familyId?: string): string => {
    if (!value) return value;
    if (allColById[value]) return value;
    if (familyId) {
      const inFamily = allFunctionCols.find((c) => c.familyId === familyId && c.name === value);
      if (inFamily) return inFamily.id;
    }
    const anywhere = allFunctionCols.find((c) => c.name === value);
    return anywhere ? anywhere.id : value;
  };
  // Single bucket: prerequisites come from the shared store (persisted to the
  // backend), never from local state.
  const links: Link[] = catalog.prerequisites;
  const resolvedLinks = useMemo(() => links.map((l) => {
    const fam = l.scope === "selected" && l.tabIds.length ? l.tabIds[0] : undefined;
    return { ...l, from: resolveLinkEndpoint(l.from, fam), to: resolveLinkEndpoint(l.to, fam) };
  }), [links, allFunctionCols]);

  const linksForFamily = (fid: string) => resolvedLinks.filter((l) => l.scope === "all" || l.tabIds.includes(fid));
  const graphFor = (fid: string, extra: Link[] = []): Map<string, string[]> => {
    const g = new Map<string, string[]>();
    for (const c of functionColsFor(fid)) g.set(c.id, []);
    for (const l of [...linksForFamily(fid), ...extra.filter((e) => e.scope === "all" || e.tabIds.includes(fid))]) { if (!g.has(l.from)) g.set(l.from, []); g.get(l.from)!.push(l.to); }
    return g;
  };
  const requiresOf = (fid: string, fn: string) => { const g = graphFor(fid); const rev = new Map<string, string[]>(); for (const [a, bs] of g) for (const b of bs) { if (!rev.has(b)) rev.set(b, []); rev.get(b)!.push(a); } return rev.get(fn) || []; };
  const unlocksOf = (fid: string, fn: string) => graphFor(fid).get(fn) || [];

  // Tabs show live rows only: trashed backend rows stay in the shared bucket
  // (never deleted here) but are hidden from tab rows and tab counts.
  const familyRows: MatrixClass[] = useMemo(
    () => catalog.classes.filter((r) => r.specialtyId === activeFamily && isLiveStoreClass(r)),
    [catalog.classes, activeFamily]
  );
  const memberSet = useMemo(
    () => new Set(catalog.memberships.map((m) => `${m.classId}:${m.curriculumId}`)),
    [catalog.memberships]
  );
  const filteredRows = familyRows.filter((r) => !search.trim() || [r.name, r.documentNumber, r.trainingMethod, r.comment].join(" ").toLowerCase().includes(search.toLowerCase()));
  // Excel rule: always one trailing blank entry row when not searching. It is
  // not a real row: not counted, not stored, not synced until edited.
  const showBlankRow = !search.trim();
  const blankRow: MatrixClass = { id: BLANK_ROW_ID, name: blankName, documentNumber: blankDoc, trainingMethod: blankMethod, comment: blankComment, specialtyId: activeFamily, kind: "required", durationMinutes: 0, order: familyRows.length, hasQuiz: false };
  const totalRequired = (fid: string, fn: string) => catalog.memberships.filter((m) => m.curriculumId === fn && catalog.classes.some((c) => c.id === m.classId && c.specialtyId === fid && isLiveStoreClass(c))).length;

  const touch = (msg: string) => setNotice(msg);
  const rev = currentRev(catalog);
  const approveMatrix = () => {
    // Always confirm, showing the live unassigned count (0 included).
    const un = unassignedMasters(catalog);
    const ok = window.confirm(`${un.length} unassigned classes will not be included in this Rev. Approve anyway?`);
    if (!ok) return;
    if (matrixCatalogStore.approveRev()) touch(`Rev ${currentRev(catalog).revNumber} Approved.`);
    else touch("Nothing to approve — Matrix is not a Draft.");
  };
  const unapproveMatrix = () => {
    if (matrixCatalogStore.unapproveRev()) touch(`Back to Draft — Rev ${currentRev(catalog).revNumber}.`);
  };
  const archiveMatrix = () => {
    if (matrixCatalogStore.archiveRev()) touch(`Rev ${currentRev(catalog).revNumber} Archived.`);
  };
  useEffect(() => {
    if (save.ready) setNotice("Loaded from database.");
  }, [save.ready]);
  useEffect(() => {
    if (!families.some((f) => f.id === activeFamily) && families.length) setActiveFamily(families[0].id);
  }, [families, activeFamily]);
  const colWidth = (c: Column) => widths[c.id] ?? (c.kind === "function" ? 128 : c.builtin === "doc" ? 132 : c.builtin === "method" ? 158 : c.builtin === "comment" ? 230 : 160);

  const startColResize = (e: React.MouseEvent, colId: string) => {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX; const startW = colWidth(allColById[colId] || colById[colId]);
    const move = (ev: MouseEvent) => setWidths((w) => ({ ...w, [colId]: Math.max(56, startW + ev.clientX - startX) }));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  const startRowResize = (e: React.MouseEvent, rowId: string) => {
    e.preventDefault(); e.stopPropagation();
    const startY = e.clientY; const startH = rowHeights[rowId] ?? 38;
    const move = (ev: MouseEvent) => setRowHeights((h) => ({ ...h, [rowId]: Math.max(30, startY + ev.clientY - startY) }));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  const autofitCol = (c: Column) => {
    if (c.kind === "function") { setWidths((w) => ({ ...w, [c.id]: 128 })); return; }
    let max = 0;
    for (const r of familyRows) {
      const v = c.builtin === "name" ? r.name : c.builtin === "doc" ? r.documentNumber : c.builtin === "method" ? r.trainingMethod : c.builtin === "comment" ? r.comment : ((textVals[r.id] || {})[c.id] || "");
      max = Math.max(max, v.length);
    }
    max = Math.max(max, c.name.length);
    setWidths((w) => ({ ...w, [c.id]: Math.min(440, Math.max(110, max * 7 + 36)) }));
    touch(`Auto-fit ${c.name}.`);
  };

  const cycleCell = (rowId: string, colId: string, el?: HTMLElement | null) => {
    if (rowId === BLANK_ROW_ID) {
      // Titles come from the Library only: remember the X and open the title
      // picker. Picking a title creates the Class with this X set.
      openNamePicker(BLANK_ROW_ID, "", [...blankPending, colId], el);
      return;
    }
    if (!matrixCatalogStore.toggleMembership(colId, rowId)) {
      const locked = currentRev(catalog);
      touch(`Matrix is ${locked.status} (Rev ${locked.revNumber}) — placements are locked. Unapprove to change X.`);
      return;
    }
    touch("Cell updated: Blank → X → Blank.");
  };
  const commitEdit = () => {
    if (!editing) return;
    const { rowId, key } = editing;
    if (rowId === BLANK_ROW_ID) {
      // Titles come from the Library only: doc/comment edits in the blank row
      // are kept as drafts for the row the title picker will create. Creating
      // nothing here, ever.
      if (key === "doc") setBlankDoc(editDraft);
      else if (key === "comment") setBlankComment(editDraft);
      setEditing(null);
      return;
    }
    if (!confirmRevEdit("Edit Matrix row")) return;
    if (key === "doc") matrixCatalogStore.updateClass(rowId, { documentNumber: editDraft });
    else if (key === "comment") matrixCatalogStore.updateClass(rowId, { comment: editDraft });
    else if (key.startsWith("text:")) {
      const colId = key.slice(5);
      setTextVals((v) => ({ ...v, [rowId]: { ...(v[rowId] || {}), [colId]: editDraft } }));
    }
    setEditing(null); touch("Row text updated.");
  };
  const insertRow = (rowId: string, where: "above" | "below") => {
    if (rowId === BLANK_ROW_ID) {
      // Titles come from the Library only: adding from the blank row opens
      // the title picker instead of creating a free-typed row.
      openNamePicker(BLANK_ROW_ID, "");
      return;
    }
    if (!confirmRevEdit("Add Matrix row")) return;
    const idx = familyRows.findIndex((r) => r.id === rowId); if (idx < 0) return;
    const base = familyRows[idx];
    matrixCatalogStore.createClass(activeFamily, { name: "New training", trainingMethod: "Read" }, [], where === "above" ? idx : idx + 1);
    touch(`Inserted 1 row ${where} ${base.name}.`);
  };
  const duplicateRow = (rowId: string) => {
    if (rowId === BLANK_ROW_ID) {
      // Titles come from the Library only: duplicating the blank row opens
      // the title picker instead of creating a free-typed row.
      openNamePicker(BLANK_ROW_ID, "");
      return;
    }
    const r = familyRows.find((x) => x.id === rowId); if (!r) return;
    if (!confirmRevEdit("Duplicate Matrix row")) return;
    const idx = familyRows.findIndex((x) => x.id === rowId);
    const memberCurIds = catalog.memberships.filter((m) => m.classId === rowId).map((m) => m.curriculumId);
    matrixCatalogStore.createClass(activeFamily, {
      name: `${r.name} (copy)`, documentNumber: r.documentNumber, trainingMethod: r.trainingMethod as MatrixClass["trainingMethod"],
      comment: r.comment, kind: r.kind, durationMinutes: r.durationMinutes, order: idx + 1, hasQuiz: r.hasQuiz,
    }, memberCurIds, idx + 1);
    touch("Row duplicated.");
  };
  const moveRow = (rowId: string, dir: -1 | 1) => {
    matrixCatalogStore.moveClass(rowId, dir);
    touch(dir < 0 ? "Row moved up." : "Row moved down.");
  };
  const moveCol = (colId: string, dir: -1 | 1) => {
    const col = allColById[colId] || colById[colId];
    if (col?.kind === "function") { matrixCatalogStore.moveCurriculum(colId, dir); touch("Column moved."); return; }
    if (col?.kind === "text") {
      setTextCols((cs) => {
        const i = cs.findIndex((c) => c.id === colId); const j = i + dir;
        if (i < 0 || j < 0 || j >= cs.length) return cs;
        const n = [...cs]; [n[i], n[j]] = [n[j], n[i]]; return n;
      });
      touch("Column moved."); return;
    }
    setBuiltinOrder((order) => {
      const i = order.indexOf(colId); const j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) return order;
      const n = [...order]; [n[i], n[j]] = [n[j], n[i]]; return n;
    });
    touch("Column moved.");
  };
  const addFamily = () => {
    if (!confirmRevEdit("Add Specialty")) return;
    const id = matrixCatalogStore.createSpecialty("New Family");
    setActiveFamily(id); setView("matrix"); setSearch(""); setEditing(null); setEditingMethod(null); resetBlankRow(); closeNamePicker(); setRenamingFamily(id); setFamilyDraft("New Family");
    touch("New family tab added — double-click its name to rename it.");
  };
  const confirmDeleteFamily = () => {
    if (!deleteFamilyId) return;
    if (!confirmRevEdit("Delete Specialty")) return;
    matrixCatalogStore.deleteSpecialty(deleteFamilyId);
    if (activeFamily === deleteFamilyId) {
      const rest = families.filter((f) => f.id !== deleteFamilyId);
      setActiveFamily(rest[0]?.id || "");
    }
    setDeleteFamilyId(null); touch("Family tab deleted.");
  };
  const confirmDeleteRow = () => {
    if (!deleteRowId) return;
    if (!confirmRevEdit("Delete Matrix row")) return;
    matrixCatalogStore.deleteClass(deleteRowId); setDeleteRowId(null); touch("Row deleted.");
  };
  const confirmDeleteCol = () => {
    if (!deleteCol) return;
    const col = allColById[deleteCol] || colById[deleteCol];
    if (col?.kind === "function") {
      if (!confirmRevEdit("Delete curriculum")) return;
      matrixCatalogStore.deleteCurriculum(deleteCol);
    } else if (col?.kind === "text") {
      setTextCols((cs) => cs.filter((c) => c.id !== deleteCol));
      setTextVals((v) => { const n: Record<string, Record<string, string>> = {}; for (const [rk, rv] of Object.entries(v)) { const { [deleteCol]: _drop, ...rest } = rv; n[rk] = rest; } return n; });
    }
    setHidden((h) => h.filter((x) => x !== deleteCol));
    setDeleteCol(null); touch("Column deleted.");
  };
  const createColumn = () => {
    if (!addColAt || !addColName.trim()) return;
    if (!confirmRevEdit("Add curriculum")) return;
    matrixCatalogStore.createCurriculum(activeFamily, addColName.trim());
    setAddColAt(null); setAddColName("");
    touch(`Function column “${addColName.trim()}” added with X cells.`);
  };
  const applyCopyPattern = () => {
    if (!copyOpen) return;
    const sourceName = allColById[copyOpen]?.name || colById[copyOpen]?.name;
    if (!sourceName) return;
    const targetTabs = copyForm.scope === "current" ? [activeFamily] : copyForm.scope === "all" ? families.map((f) => f.id) : copyForm.tabs;
    if (!copyForm.targets.length) { touch("Select at least one target function."); return; }
    if (!targetTabs.length) { touch("Select at least one family tab."); return; }
    let changed = 0;
    if (!confirmRevEdit("Copy X pattern")) return;
    for (const fid of targetTabs) {
      const sourceCol = functionColFor(fid, sourceName);
      if (!sourceCol) continue;
      for (const r of catalog.classes.filter((x) => x.specialtyId === fid)) {
        const srcOn = memberSet.has(`${r.id}:${sourceCol.id}`);
        for (const tName of copyForm.targets) {
          if (tName === sourceName) continue;
          const targetCol = functionColFor(fid, tName);
          if (!targetCol) continue;
          const tOn = memberSet.has(`${r.id}:${targetCol.id}`);
          if (srcOn) {
            if (copyForm.mode === "fill" && tOn) continue;
            if (!tOn) { matrixCatalogStore.setMembership(targetCol.id, r.id); changed++; }
          } else {
            if (copyForm.mode === "fill") continue;
            if (tOn) { matrixCatalogStore.clearMembership(targetCol.id, r.id); changed++; }
          }
        }
      }
    }
    setCopyOpen(null); touch(`Copy pattern applied to ${copyForm.targets.length} function(s) across ${targetTabs.length} tab(s) — ${changed} cell(s) updated.`);
  };

  const openLinkDialog = (fnId: string) => {
    const sourceCol = allColById[fnId];
    const sourceFamilyId = sourceCol?.familyId ?? activeFamily;
    const sourceCols = functionColsFor(sourceFamilyId);
    const sourceIndex = sourceCols.findIndex((c) => c.id === fnId);
    const mapToFamily = (value: string, fid: string): string => {
      const col = allColById[value];
      if (!col) return value;
      if (col.familyId === fid) return col.id;
      const srcCols = col.familyId ? functionColsFor(col.familyId) : [];
      const idx = srcCols.findIndex((c) => c.id === col.id);
      if (idx >= 0) { const target = functionColsFor(fid)[idx]; if (target) return target.id; }
      const byName = functionColsFor(fid).find((c) => c.name === col.name);
      return byName ? byName.id : col.id;
    };
    type Candidate = { familyId: string; functionId: string; linkId: string; type: Link["type"]; note: string };
    const candidates: Candidate[] = [];
    const pushCandidate = (c: Candidate) => { if (!candidates.some((x) => x.familyId === c.familyId && x.functionId === c.functionId)) candidates.push(c); };
    for (const l of resolvedLinks) {
      const toInSource = l.to === fnId || (l.scope === "all" && mapToFamily(l.to, sourceFamilyId) === fnId);
      if (!toInSource) continue;
      if (l.scope === "all") {
        pushCandidate({ familyId: "all", functionId: mapToFamily(l.from, sourceFamilyId), linkId: l.id, type: l.type, note: l.note || "" });
      } else {
        const tabs = l.tabIds.length ? l.tabIds : [sourceFamilyId];
        for (const fid of tabs) pushCandidate({ familyId: fid, functionId: mapToFamily(l.from, fid), linkId: l.id, type: l.type, note: l.note || "" });
      }
    }
    const perFamily = candidates.filter((c) => c.familyId !== "all");
    const allScope = candidates.filter((c) => c.familyId === "all");
    const byPrereq = new Map<number, Candidate[]>();
    for (const c of perFamily) {
      const idx = functionColsFor(c.familyId).findIndex((col) => col.id === c.functionId);
      if (idx < 0) continue;
      if (!byPrereq.has(idx)) byPrereq.set(idx, []);
      byPrereq.get(idx)!.push(c);
    }
    const coalescedFamilies = new Set<string>();
    const coalesced: Candidate[] = [];
    for (const [idx, group] of byPrereq) {
      const covered = new Set(group.map((g) => g.familyId));
      const sameType = group.every((g) => g.type === group[0].type);
      const sameNote = group.every((g) => g.note === group[0].note);
      if (group.length === families.length && covered.size === families.length && sameType && sameNote && sourceCols[idx]) {
        coalesced.push({ familyId: "all", functionId: sourceCols[idx].id, linkId: "", type: group[0].type, note: group[0].note });
        (coalesced[coalesced.length - 1] as Candidate & { allLinkIds?: string[] }).allLinkIds = group.map((g) => g.linkId);
        group.forEach((g) => coalescedFamilies.add(`${g.familyId}:${g.functionId}`));
      }
    }
    const remaining = perFamily.filter((c) => !coalescedFamilies.has(`${c.familyId}:${c.functionId}`));
    const mergedCandidates: (Candidate & { allLinkIds?: string[] })[] = [...allScope, ...coalesced, ...remaining];
    const familyOrder = (fid: string) => fid === "all" ? -1 : families.findIndex((f) => f.id === fid);
    mergedCandidates.sort((a, b) => (familyOrder(a.familyId) - familyOrder(b.familyId)) || (functionColsFor(a.familyId === "all" ? sourceFamilyId : a.familyId).findIndex((c) => c.id === a.functionId) - functionColsFor(b.familyId === "all" ? sourceFamilyId : b.familyId).findIndex((c) => c.id === b.functionId)));
    const rows: LinkRow[] = mergedCandidates.map((c) => ({ id: nid("link-row"), familyId: c.familyId, functionId: c.functionId, linkIds: c.allLinkIds && c.allLinkIds.length ? c.allLinkIds : (c.linkId ? [c.linkId] : []), origNote: c.note, origType: c.type }));
    const firstNote = rows.length ? rows[0].origNote : "";
    const notesDiffer = new Set(mergedCandidates.map((c) => c.note)).size > 1;
    const firstType = rows.length ? rows[0].origType : "Must complete first" as const;
    setLinkOpen(fnId);
    setLinkForm({ rows: rows.length ? rows : [{ id: nid("link-row"), familyId: "all", functionId: "", linkIds: [], origNote: "", origType: "Must complete first" }], type: firstType, note: firstNote, noteTouched: false, typeTouched: false, notesDiffer, deletedLinkIds: [] });
    setLinkError(null); setOpenMenu(null); setConfirmDialogRowDelete(null);
  };
  type ProposedEdge = { from: string; to: string; familyId: string; tabs: string[]; scope: "all" | "selected"; rowId: string; linkId?: string; origNote: string; origType: Link["type"] };
  const proposedEdgesWithRow = (): ProposedEdge[] => {
    if (!linkOpen) return [];
    const sourceCol = allColById[linkOpen];
    if (!sourceCol) return [];
    const sourceFamilyId = sourceCol.familyId ?? activeFamily;
    const sourceCols = functionColsFor(sourceFamilyId);
    const sourceIndex = sourceCols.findIndex((c) => c.id === linkOpen);
    if (sourceIndex < 0) return [];
    const out: ProposedEdge[] = [];
    for (const r of linkForm.rows.filter((x) => x.functionId)) {
      const tabs = r.familyId === "all" ? families.map((f) => f.id) : [r.familyId];
      const oldByFamily = new Map<string, string>();
      for (const lid of r.linkIds) {
        const old = resolvedLinks.find((l) => l.id === lid);
        if (!old) continue;
        const fam = old.scope === "all" ? "all" : (old.tabIds[0] || sourceFamilyId);
        if (!oldByFamily.has(fam)) oldByFamily.set(fam, lid);
      }
      for (const fid of tabs) {
        const targetFamilyCols = functionColsFor(fid);
        const dependentCol = fid === sourceFamilyId ? sourceCol : targetFamilyCols[sourceIndex];
        if (!dependentCol) continue;
        let prerequisiteCol: Column | undefined;
        if (r.familyId === "all") {
          let selectedIndex = sourceCols.findIndex((c) => c.id === r.functionId);
          if (selectedIndex < 0) selectedIndex = sourceCols.findIndex((c) => c.name === r.functionId);
          if (selectedIndex < 0) continue;
          prerequisiteCol = targetFamilyCols[selectedIndex];
        } else {
          prerequisiteCol = allColById[r.functionId] && allColById[r.functionId].familyId === fid ? allColById[r.functionId] : targetFamilyCols.find((c) => c.name === r.functionId);
        }
        if (!prerequisiteCol || prerequisiteCol.id === dependentCol.id) continue;
        let linkId = oldByFamily.get(fid);
        let origNote = r.origNote;
        let origType: Link["type"] = r.origType;
        if (!linkId && oldByFamily.has("all")) { linkId = oldByFamily.get("all"); oldByFamily.delete("all"); }
        if (linkId) {
          const old = resolvedLinks.find((l) => l.id === linkId);
          if (old) { origNote = old.note || ""; origType = old.type; }
        } else {
          origNote = r.linkIds.length ? r.origNote : linkForm.note;
          origType = r.linkIds.length ? r.origType : linkForm.type;
        }
        out.push({ from: prerequisiteCol.id, to: dependentCol.id, familyId: fid, tabs: [fid], scope: "selected" as const, rowId: r.id, linkId, origNote, origType });
      }
    }
    return out;
  };
  const proposedEdges = (): { from: string; to: string; familyId: string; tabs: string[]; scope: "all" | "selected" }[] => proposedEdgesWithRow();
  const linkPreviewText = () => {
    const edges = proposedEdges();
    if (!edges.length) return "Select a function in at least one row to preview the prerequisites.";
    const typeLabel = linkForm.type === "Must complete first" ? "Must" : "Recommended";
    return "This creates: " + edges.map((e) => `To take ${allColById[e.to]?.name || e.to}, you must first complete ${allColById[e.from]?.name || e.from} (${typeLabel}, ${famById[e.familyId]?.name || "—"})`).join("\n");
  };
  const createLinks = () => {
    if (!linkOpen) return;
    const incompleteExisting = linkForm.rows.find((r) => r.linkIds.length > 0 && !r.functionId);
    if (incompleteExisting) { setLinkError("Select a function for each existing prerequisite, or delete that row, before saving."); return; }
    const edges = proposedEdgesWithRow();
    const deletedIds = linkForm.deletedLinkIds;
    if (!edges.length && !deletedIds.length) { setLinkError("Select at least one function."); return; }
    const updatedIds = edges.filter((e) => e.linkId).map((e) => e.linkId!) as string[];
    const seen: { from: string; to: string; tabs: string[]; scope: "all" | "selected" }[] = [];
    for (const e of edges) {
      const overlaps = (aTabs: string[], aScope: "all" | "selected", bTabs: string[], bScope: "all" | "selected") => aScope === "all" || bScope === "all" || aTabs.some((t) => bTabs.includes(t));
      const dupExisting = resolvedLinks.find((l) => !updatedIds.includes(l.id) && !deletedIds.includes(l.id) && l.from === e.from && l.to === e.to && overlaps(e.tabs, e.scope, l.tabIds, l.scope));
      const dupBatch = seen.find((s) => s.from === e.from && s.to === e.to && overlaps(e.tabs, e.scope, s.tabs, s.scope));
      const dup = dupExisting || dupBatch;
      if (dup) { setLinkError(`Prerequisite already exists: To take ${allColById[e.to]?.name}, first complete ${allColById[e.from]?.name} (${e.familyId === "all" ? "All Family tabs" : famById[e.familyId]?.name || "selected tabs"}). No duplicate was created.`); return; }
      seen.push(e);
    }
    const affected = Array.from(new Set([...edges.flatMap((e) => e.tabs), ...resolvedLinks.filter((l) => updatedIds.includes(l.id) || deletedIds.includes(l.id)).flatMap((l) => l.scope === "all" ? families.map((f) => f.id) : l.tabIds)]));
    for (const fid of affected) {
      const g = new Map<string, string[]>();
      for (const c of functionColsFor(fid)) g.set(c.id, []);
      for (const l of resolvedLinks.filter((l) => !updatedIds.includes(l.id) && !deletedIds.includes(l.id) && (l.scope === "all" || l.tabIds.includes(fid)))) { if (!g.has(l.from)) g.set(l.from, []); if (!(g.get(l.from) || []).includes(l.to)) g.get(l.from)!.push(l.to); }
      for (const e of edges.filter((e) => e.tabs.includes(fid))) { if (!g.has(e.from)) g.set(e.from, []); if (!(g.get(e.from) || []).includes(e.to)) g.get(e.from)!.push(e.to); }
      const cyc = findCycle(g);
      if (cyc) { setLinkError(`Refused — this would create a cycle in ${famById[fid]?.name || "this family"}: ${cyc.map((id) => allColById[id]?.name || id).join(" → ")}. Remove a prerequisite on that path.`); return; }
    }
    if (!confirmRevEdit("Edit prerequisites")) return;
    for (const id of deletedIds) matrixCatalogStore.deletePrerequisite(id);
    for (const e of edges) {
      const payload = { from: e.from, to: e.to, type: linkForm.typeTouched ? linkForm.type : e.origType, scope: e.scope, tabIds: e.scope === "all" ? [] : e.tabs, note: linkForm.noteTouched ? linkForm.note.trim() : e.origNote };
      if (e.linkId) matrixCatalogStore.updatePrerequisite(e.linkId, payload);
      else matrixCatalogStore.createPrerequisite(payload);
    }
    const savedLinks: Link[] = edges.map((e) => ({ id: e.linkId || nid("link"), from: e.from, to: e.to, type: linkForm.typeTouched ? linkForm.type : e.origType, scope: e.scope, tabIds: e.scope === "all" ? [] : e.tabs, note: linkForm.noteTouched ? linkForm.note.trim() : e.origNote }));
    const createdCount = edges.filter((e) => !e.linkId).length;
    const updatedCount = edges.filter((e) => e.linkId).length;
    setLinkOpen(null); setLinkError(null); setConfirmDialogRowDelete(null);
    touch(`Saved ${savedLinks.length} prerequisite${savedLinks.length !== 1 ? "s" : ""} (${createdCount} new, ${updatedCount} updated, ${deletedIds.length} deleted). Immediate prerequisites only are stored.`);
  };

  type PreviewItem = MatrixClass & { family: Specialty; previewColId: string };
  const previewItems: PreviewItem[] = useMemo(() => {
    return families.flatMap((f) => {
      const col = functionColFor(f.id, previewFn); if (!col) return [];
      const memberIds = new Set(catalog.memberships.filter((m) => m.curriculumId === col.id).map((m) => m.classId));
      return catalog.classes.filter((r) => r.specialtyId === f.id && memberIds.has(r.id)).map((r) => ({ ...r, family: f, previewColId: col.id }));
    }).filter((r) => !search.trim() || [r.name, r.documentNumber, r.trainingMethod, r.comment].join(" ").toLowerCase().includes(search.toLowerCase()));
  }, [families, catalog.memberships, catalog.classes, previewFn, search]);
  const previewFnName = previewFn;

  type LinkChainEdge = { link: Link; fromId: string; toId: string };
  interface LinkChain { nodes: string[]; edges: LinkChainEdge[] }
  const [confirmLinkDelete, setConfirmLinkDelete] = useState<string | null>(null);
  const deleteLink = (id: string) => { matrixCatalogStore.deletePrerequisite(id); touch("Prerequisite deleted."); };
  const mapLinkEndpointToFamily = (value: string, fid: string): string => {
    const col = allColById[value];
    if (!col) return value;
    if (col.familyId === fid) return col.id;
    const sourceCols = col.familyId ? functionColsFor(col.familyId) : [];
    const idx = sourceCols.findIndex((c) => c.id === col.id);
    if (idx >= 0) { const target = functionColsFor(fid)[idx]; if (target) return target.id; }
    const byName = functionColsFor(fid).find((c) => c.name === col.name);
    return byName ? byName.id : col.id;
  };
  const buildLinkChains = () => {
    return families.map((fam) => {
      const fid = fam.id;
      const order = new Map(functionColsFor(fid).map((c, i) => [c.id, i]));
      const byOrder = (id: string) => order.has(id) ? order.get(id)! : 999;
      const mapped: LinkChainEdge[] = resolvedLinks.filter((l) => l.scope === "all" || l.tabIds.includes(fid)).map((l) => ({ link: l, fromId: mapLinkEndpointToFamily(l.from, fid), toId: mapLinkEndpointToFamily(l.to, fid) })).filter((e) => e.fromId && e.toId && e.fromId !== e.toId);
      const seenEdge = new Set<string>();
      const deduped = mapped.filter((e) => { const k = `${e.fromId}→${e.toId}`; if (seenEdge.has(k)) return false; seenEdge.add(k); return true; });
      const outByFrom = new Map<string, LinkChainEdge[]>();
      const indegree = new Map<string, number>();
      const nodes = new Set<string>();
      for (const e of deduped) { nodes.add(e.fromId); nodes.add(e.toId); if (!outByFrom.has(e.fromId)) outByFrom.set(e.fromId, []); outByFrom.get(e.fromId)!.push(e); indegree.set(e.toId, (indegree.get(e.toId) || 0) + 1); if (!indegree.has(e.fromId)) indegree.set(e.fromId, indegree.get(e.fromId) || 0); }
      for (const list of outByFrom.values()) list.sort((a, b) => byOrder(a.toId) - byOrder(b.toId));
      const chains: LinkChain[] = [];
      const covered = new Set<string>();
      const walk = (nodeId: string, nodesSoFar: string[], edgesSoFar: LinkChainEdge[], visited: Set<string>) => {
        const next = outByFrom.get(nodeId) || [];
        if (!next.length) { if (edgesSoFar.length) chains.push({ nodes: nodesSoFar, edges: edgesSoFar }); return; }
        for (const edge of next) {
          if (visited.has(edge.toId)) { if (edgesSoFar.length) chains.push({ nodes: nodesSoFar, edges: edgesSoFar }); continue; }
          covered.add(edge.link.id);
          const nextVisited = new Set(visited); nextVisited.add(edge.toId);
          walk(edge.toId, [...nodesSoFar, edge.toId], [...edgesSoFar, edge], nextVisited);
        }
      };
      const roots = Array.from(nodes).filter((id) => (indegree.get(id) || 0) === 0).sort((a, b) => byOrder(a) - byOrder(b));
      for (const root of roots) walk(root, [root], [], new Set([root]));
      for (const e of deduped) { if (!covered.has(e.link.id)) chains.push({ nodes: [e.fromId, e.toId], edges: [e] }); }
      const chainKey = (c: LinkChain) => c.nodes.join("→") + "|" + c.edges.map((e) => e.link.id).join(",");
      const uniqueChains = Array.from(new Map(chains.map((c) => [chainKey(c), c])).values());
      uniqueChains.sort((a, b) => { const len = Math.min(a.nodes.length, b.nodes.length); for (let i = 0; i < len; i++) { const d = byOrder(a.nodes[i]) - byOrder(b.nodes[i]); if (d) return d; } return a.nodes.length - b.nodes.length; });
      return { family: fam, chains: uniqueChains };
    }).filter((t) => t.chains.length > 0);
  };
  const renderLinkChain = (chain: LinkChain, key: string): React.ReactNode => {
    const lastEdge = chain.edges[chain.edges.length - 1];
    return (
      <div key={key} className="group rounded-lg border border-[#d9dedb] bg-gray-50/60 p-2">
        <div className="overflow-x-auto">
          <div className="flex w-max min-w-full items-center gap-1">
            <div className="flex w-max flex-1 items-center gap-1">
              {chain.nodes.map((nodeId, idx) => {
                const edge = idx < chain.edges.length ? chain.edges[idx] : undefined;
                return (
                  <React.Fragment key={`${key}-${nodeId}-${idx}`}>
                    <span className="whitespace-nowrap rounded-lg border border-[#d9dedb] bg-white px-3 py-1.5 text-[13px] font-semibold shadow-sm">{allColById[nodeId]?.name || nodeId}</span>
                    {edge && (
                      <button type="button" onClick={() => setConfirmLinkDelete(edge.link.id)} title={`Delete this prerequisite: ${allColById[edge.fromId]?.name || edge.fromId} → ${allColById[edge.toId]?.name || edge.toId}${edge.link.note ? ` — Note: ${edge.link.note}` : ""}`} aria-label={`Delete prerequisite ${allColById[edge.fromId]?.name || edge.fromId} to ${allColById[edge.toId]?.name || edge.toId}${edge.link.note ? ` — Note: ${edge.link.note}` : ""}`} className="flex max-w-[260px] shrink-0 flex-col items-start gap-0.5 rounded-lg px-1 py-1 hover:bg-red-50 focus:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-300">
                        <span className="flex items-center gap-1">
                          <span aria-hidden="true" className="text-[#66706a]">—</span>
                          <span className="rounded-full bg-[#f2f8f4] px-2 py-0.5 text-[11px] font-bold text-[#174e30]">{edge.link.type === "Must complete first" ? "Must" : "Recommended"}</span>
                          <span aria-hidden="true" className="text-[16px] font-bold leading-none text-[#217346]">→</span>
                        </span>
                        {edge.link.note ? <span className="max-w-full truncate text-left text-[11px] text-gray-500" title={edge.link.note}>📝 {edge.link.note}</span> : null}
                      </button>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
            {lastEdge && (
              <button type="button" onClick={() => deleteLink(lastEdge.link.id)} title={`Delete last prerequisite in this row: ${allColById[lastEdge.fromId]?.name || lastEdge.fromId} → ${allColById[lastEdge.toId]?.name || lastEdge.toId}`} aria-label={`Delete last prerequisite in this row: ${allColById[lastEdge.fromId]?.name || lastEdge.fromId} to ${allColById[lastEdge.toId]?.name || lastEdge.toId}`} className="ml-2 shrink-0 rounded-full border border-[#d9dedb] bg-white px-2 py-1 text-[13px] leading-none text-gray-500 hover:bg-red-50 hover:text-red-600 focus:bg-red-50 focus:text-red-600">✕</button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderCellEditor = (r: MatrixClass, key: string, value: string) => {
    if (editing?.rowId === r.id && editing.key === key) {
      return <input autoFocus value={editDraft} onChange={(e) => setEditDraft(e.target.value)} onBlur={commitEdit} onKeyDown={(e) => { if (e.key === "Enter") commitEdit(); if (e.key === "Escape") setEditing(null); }} className="w-full rounded border border-[#217346] bg-white px-1.5 py-1 text-[13px] text-black outline-none" />;
    }
    // The "—" placeholder is only for real rows with empty values; the blank
    // entry row stays truly empty until edited.
    const placeholder = r.id === BLANK_ROW_ID ? null : <span className="text-[#66706a] italic">—</span>;
    return <button type="button" onClick={() => { setEditing({ rowId: r.id, key }); setEditDraft(value); }} className="w-full min-h-[26px] rounded px-1.5 py-1 text-left hover:bg-[#e8f3ec]" title="Click to edit">{value || placeholder}</button>;
  };

  // Training Description comes from the Class Library only. Titles already
  // used as rows in this tab are hidden (same title may be used in other tabs).
  const renderNameCell = (r: MatrixClass) => {
    const isBlank = r.id === BLANK_ROW_ID;
    const placeholder = isBlank ? null : <span className="text-[#66706a] italic">—</span>;
    const open = namePicker?.rowId === r.id;
    const q = nameQuery.trim().toLowerCase();
    const used = new Set<string>();
    for (const row of familyRows) if (row.id !== r.id) used.add(normTitle(row.name));
    const options = library.filter((e) => !used.has(normTitle(e.title)) && (!q || e.title.toLowerCase().includes(q)));
    return (
      <>
        <button type="button" data-name-cell={r.id} onClick={(e) => openNamePicker(r.id, r.name, [], e.currentTarget)} className="w-full min-h-[26px] rounded px-1.5 py-1 text-left font-medium hover:bg-[#e8f3ec]" title="Pick from Class Library">{r.name || placeholder}</button>
        {open && namePicker && createPortal(
          <NamePickerPortal triggerEl={namePicker.el} onClose={closeNamePicker}>
            <div className="shrink-0 border-b border-[#d9dedb] p-1.5">
              <input autoFocus value={nameQuery} onChange={(e) => setNameQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") closeNamePicker(); if (e.key === "Enter") { const exact = options.find((o) => normTitle(o.title) === normTitle(nameQuery)); if (exact) pickName(r.id, exact); } }} placeholder="Search Class Library…" aria-label="Search Class Library" className="w-full rounded border border-[#d9dedb] px-2 py-1.5 text-[13px] font-normal text-black outline-none focus:border-[#217346]" />
            </div>
            <ul className="max-h-[300px] min-h-0 flex-1 overflow-y-auto py-1">
              {options.map((o) => (
                <li key={o.id}><button type="button" onClick={() => pickName(r.id, o)} className="block w-full truncate px-3 py-1.5 text-left text-[13px] font-normal text-black hover:bg-[#e8f3ec]" title={o.title}>{o.title}</button></li>
              ))}
            </ul>
            {options.length === 0 && <p className="px-3 py-3 text-[12px] text-[#66706a]">Not in the Library — create it in Class Library first.</p>}
          </NamePickerPortal>,
          document.body
        )}
      </>
    );
  };

  const confirmResetSeed = async () => {
    if (!confirmRevEdit("Reset Matrix to seed")) return;
    setResetConfirm(false);
    setHidden([]);
    await resetToSeed();
    const snap = peekSnapshot();
    setActiveFamily((prev) => (snap.specialties.some((s) => s.id === prev) ? prev : snap.specialties[0]?.id || ""));
    setNotice("Seed matrix restored and saved.");
  };
  const doRenameCol = () => {
    const name = renameDraft.trim();
    if (!renameCol || !name) return;
    const col = allColById[renameCol] || colById[renameCol];
    if (col?.kind === "function") { if (!confirmRevEdit("Rename curriculum")) return; matrixCatalogStore.renameCurriculum(renameCol, name); }
    else if (col?.kind === "text") setTextCols((cs) => cs.map((c) => (c.id === renameCol ? { ...c, name } : c)));
    else if (col?.kind === "builtin") setBuiltinNames((m) => ({ ...m, [renameCol]: name }));
    setRenameCol(null); touch("Column renamed.");
  };

  return (
    <div className="min-h-full text-[#17211a]">
      <header className="border-b border-[#d9dedb] bg-[#ffffff]">
        <div className="mx-auto max-w-[1500px] px-3 py-4 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="grid h-9 w-9 place-items-center rounded bg-[#217346] text-white"><Table2 size={20} /></span>
                <h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-[26px]">Matrix</h1>
              </div>
              <p className="mt-1 max-w-[720px] text-[13px] text-[#66706a]">One tab per Training Family. Rows = SOPs, Columns = Functions, X = Required</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-full border border-[#d9dedb] bg-[#f2f8f4] p-1" role="tablist" aria-label="View">
                <button onClick={() => setView("matrix")} className={`rounded-full px-3 py-1.5 text-[13px] font-semibold ${view === "matrix" ? "bg-[#217346] text-white shadow" : "text-[#17211a]"}`}>Matrix Sheets</button>
                <button onClick={() => setView("preview")} className={`rounded-full px-3 py-1.5 text-[13px] font-semibold ${view === "preview" ? "bg-[#217346] text-white shadow" : "text-[#17211a]"}`}>Curriculum Preview</button>
              </div>
              {!save.ready || save.status === 'saving' ? (
                <div className="flex items-center gap-2 rounded-full border border-[#d9dedb] bg-[#ffffff] px-3 py-2">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" aria-hidden />
                  <span className="text-[12px] font-medium">{!save.ready ? 'Loading…' : 'Saving…'}</span>
                </div>
              ) : save.status === 'error' ? (
                <button onClick={() => save.retry()} title={save.error || 'Save failed'} className="flex items-center gap-2 rounded-full border border-red-300 bg-white px-3 py-2 hover:bg-red-50">
                  <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden />
                  <span className="text-[12px] font-medium text-red-700">Save failed – retry</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 rounded-full border border-[#d9dedb] bg-[#ffffff] px-3 py-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
                  <span className="text-[12px] font-medium">Saved</span>
                </div>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d9dedb] bg-[#f2f8f4] px-3 py-2 text-[13px] font-semibold" title={`Matrix Rev ${rev.revNumber} · ${rev.status}${rev.kind ? ` · ${rev.kind}` : ""}`}>Rev {rev.revNumber} · {rev.status}{rev.kind ? ` · ${rev.kind}` : ""}</span>
              {rev.status === "Draft" ? (
                <button onClick={approveMatrix} className="inline-flex items-center gap-1.5 rounded-full bg-[#217346] px-3 py-2 text-[13px] font-semibold text-white shadow hover:bg-[#174e30]">Approve Rev {rev.revNumber}</button>
              ) : (
                <button onClick={unapproveMatrix} className="inline-flex items-center gap-1.5 rounded-full border border-[#d9dedb] bg-white px-3 py-2 text-[13px] font-medium hover:bg-[#f2f8f4]">Back to Draft</button>
              )}
              {rev.status === "Approved" && (
                <button onClick={archiveMatrix} className="inline-flex items-center gap-1.5 rounded-full border border-[#d9dedb] bg-white px-3 py-2 text-[13px] font-medium hover:bg-[#f2f8f4]">Archive</button>
              )}
              <button onClick={() => setResetConfirm(true)} className="flex items-center gap-1.5 rounded-full border border-[#d9dedb] px-3 py-2 text-[13px] font-medium hover:bg-[#f2f8f4]"><RotateCcw size={14} /> Reset to seed</button>
              <button onClick={() => setTrashOpen(true)} className="relative flex shrink-0 items-center gap-1.5 rounded-full border border-[#d9dedb] bg-white px-3 py-2 text-[13px] font-medium hover:bg-[#f2f8f4]">
                <Trash2 size={14} /> Trash
                {trashedRows.length > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-rose-500 px-1.5 text-xs font-semibold text-white">{trashedRows.length}</span>
                )}
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="relative min-w-[220px] flex-1 sm:max-w-[420px]">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#66706a]" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={view === "matrix" ? `Search in ${activeFam?.name || ""}…` : "Search curriculum items…"} className="w-full rounded-full border border-[#d9dedb] bg-white py-2 pl-9 pr-8 text-[13px] text-black outline-none focus:border-[#217346]" />
              {search && <button onClick={() => setSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 hover:bg-gray-100" aria-label="Clear search"><X size={14} /></button>}
            </label>
            {hidden.length > 0 && <button onClick={() => { setHidden([]); touch("Hidden columns restored."); }} className="flex items-center gap-1.5 rounded-full border border-[#d9dedb] bg-white px-3 py-2 text-[13px] font-medium hover:bg-[#f2f8f4]"><Eye size={14} /> Show hidden columns ({hidden.length})</button>}
            <button onClick={() => setManageLinks(true)} className="flex items-center gap-1.5 rounded-full border border-[#d9dedb] bg-white px-3 py-2 text-[13px] font-medium hover:bg-[#f2f8f4]"><Link2 size={14} /> Manage prerequisites ({links.length})</button>
            <span className="text-[12px] text-[#66706a]" role="status">{notice}</span>
          </div>
        </div>
      </header>

      <div className="border-b border-[#d9dedb] bg-[#ffffff]">
        <div className="tab-scroll mx-auto flex max-w-[1500px] items-end gap-1 overflow-x-auto px-3 pt-2 sm:px-5">
          {families.map((f) => {
            const active = f.id === activeFamily;
            const count = catalog.classes.filter((r) => r.specialtyId === f.id && isLiveStoreClass(r)).length;
            if (renamingFamily === f.id) return <span key={f.id} className="mb-1 flex items-center gap-1 rounded-t-lg border border-[#d9dedb] bg-white px-2 py-1.5"><input autoFocus value={familyDraft} onChange={(e) => setFamilyDraft(e.target.value)} onBlur={() => { if (familyDraft.trim()) { if (!confirmRevEdit("Rename Specialty")) return; matrixCatalogStore.renameSpecialty(f.id, familyDraft.trim()); } setRenamingFamily(null); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setRenamingFamily(null); }} className="w-[160px] rounded border border-[#217346] px-1.5 py-1 text-[13px] text-black outline-none" aria-label="Rename family" /><button onClick={() => setRenamingFamily(null)} className="p-1"><X size={14} /></button></span>;
            return (
              <div key={f.id} className={`flex shrink-0 items-center gap-1 rounded-t-lg border px-2 py-2 ${active ? "border-b-white border-[#d9dedb] bg-[#f2f8f4] font-semibold text-[#174e30]" : "border-transparent hover:bg-[#f2f8f4]"}`}>
                <button onClick={() => { setActiveFamily(f.id); setView("matrix"); setSearch(""); setEditing(null); setEditingMethod(null); resetBlankRow(); closeNamePicker(); }} onDoubleClick={() => { setRenamingFamily(f.id); setFamilyDraft(f.name); }} className="flex items-center gap-1.5 whitespace-nowrap text-[13px]" title="Double-click to rename">{f.name} <span className="ml-1 rounded-full bg-[#d9dedb] px-1.5 py-0.5 text-[11px]">{count}</span></button>
                <button onClick={() => setDeleteFamilyId(f.id)} className="rounded p-0.5 hover:bg-white" aria-label={`Delete ${f.name} tab`} title="Delete tab"><X size={13} /></button>
              </div>
            );
          })}
          <button onClick={addFamily} className="mb-1 flex shrink-0 items-center gap-1 rounded-full bg-[#217346] px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-[#174e30]"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M2 14 L11 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><path d="M6.5 5 H11 V9.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><path d="M14 11 V16 M11.5 13.5 H16.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg> {NEW_SPECIALTY_LABEL}</button>
          <span className="mb-2 ml-2 hidden whitespace-nowrap text-[12px] text-[#66706a] md:inline">Double-click a tab to rename it.</span>
        </div>
      </div>

      <main className="mx-auto max-w-[1500px] px-3 py-4 sm:px-5">
        {view === "matrix" ? (
          <section className="overflow-hidden rounded-xl border border-[#d9dedb] bg-[#ffffff] shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d9dedb] px-3 py-2.5">
              <div><h2 className="text-[15px] font-bold">{activeFam?.name}</h2><p className="text-[12px] text-[#66706a]">{filteredRows.length} row{filteredRows.length !== 1 ? "s" : ""} shown · Click an X cell to cycle Blank → X → Blank · Click text to edit · Drag a column edge to resize</p></div>
              {canScrollX ? (
                <div className="mr-auto flex items-center gap-1.5" aria-label="Scroll table">
                  <button type="button" aria-label="Scroll table left — hold to keep scrolling" title="Scroll left — hold to keep scrolling" onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { } startHoldScroll(-1); }} onPointerUp={stopHoldScroll} onPointerCancel={stopHoldScroll} onPointerLeave={stopHoldScroll} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tableWrapRef.current?.scrollBy({ left: -300 }); } }} className="grid h-8 w-8 touch-none select-none place-items-center rounded-full bg-black text-[14px] font-bold text-white shadow-lg ring-2 ring-white hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-white active:bg-gray-900">◀</button>
                  <button type="button" aria-label="Scroll table right — hold to keep scrolling" title="Scroll right — hold to keep scrolling" onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { } startHoldScroll(1); }} onPointerUp={stopHoldScroll} onPointerCancel={stopHoldScroll} onPointerLeave={stopHoldScroll} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tableWrapRef.current?.scrollBy({ left: 300 }); } }} className="grid h-8 w-8 touch-none select-none place-items-center rounded-full bg-black text-[14px] font-bold text-white shadow-lg ring-2 ring-white hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-white active:bg-gray-900">▶</button>
                </div>
              ) : null}
            </div>
            <div className="relative">
              <div ref={tableWrapRef} className="table-wrap overflow-x-auto">
                <table className="border-collapse" style={{ width: "max-content", minWidth: "100%", tableLayout: "auto" }}>
                  <thead>
                    <tr className="bg-[#217346] text-white">
                      <th className="sticky left-0 z-10 w-[84px] border-r border-white/20 bg-[#217346] px-1 py-2 text-left text-[12px] font-semibold">
                        <div className="flex flex-col items-start gap-1">
                          <span>Row</span>
                          <button type="button" onClick={() => setLinksRowExpanded((v) => !v)} aria-expanded={linksRowExpanded} aria-label={linksRowExpanded ? "Hide prerequisite row" : "Show prerequisite row"} className="whitespace-nowrap rounded bg-white/20 px-1.5 py-0.5 text-[11px] font-semibold hover:bg-white/30 focus:outline-none focus:ring-2 focus:ring-white/60">🔗 Prerequisite {linksRowExpanded ? "▾" : "▸"}</button>
                        </div>
                      </th>
                      {visibleCols.map((c) => (
                        <th key={c.id} className="relative border-r border-white/20 px-2 py-2 align-top" style={{ width: colWidth(c), minWidth: c.kind === "function" ? 120 : 56 }}>
                          <div className="flex items-start justify-between gap-1">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 whitespace-normal text-left text-[12px] font-bold leading-tight"><span className="min-w-0">{c.name}</span>{c.kind === "function" && (requiresOf(activeFamily, c.id).length > 0 || unlocksOf(activeFamily, c.id).length > 0) && <span title="Prerequisite — see Prerequisite row" aria-label="Prerequisite — see Prerequisite row" className="shrink-0 text-[14px] leading-none opacity-80">🔗</span>}</div>
                              {c.builtin === "method" && <div className="mt-1 text-left text-[10px] font-normal text-white/80">Pick-only</div>}
                            </div>
                            <button onClick={(e) => openMenuAt(e, `col:${c.id}`)} className="shrink-0 rounded p-1 hover:bg-white/20" aria-label={`Column menu for ${c.name}`}>▼</button>
                          </div>
                          <div onMouseDown={(e) => startColResize(e, c.id)} onDoubleClick={() => autofitCol(c)} className="absolute -right-1 top-0 z-20 h-full w-[8px] cursor-col-resize hover:bg-white/40" title="Drag to resize · Double-click to auto-fit" />
                        </th>
                      ))}
                    </tr>
                    {linksRowExpanded ? (
                      <tr className="bg-[#f2f8f4]">
                        <th className="sticky left-0 z-10 w-[84px] border-r border-b border-[#d9dedb] bg-[#f2f8f4] px-1 py-2 text-left align-top">
                        </th>
                        {visibleCols.map((c) => (
                          <th key={c.id} className="border-r border-b border-[#d9dedb] px-2 py-2 align-top text-left" style={{ width: colWidth(c), minWidth: c.kind === "function" ? 120 : 56 }}>
                            {c.kind === "function" ? (() => {
                              const req = requiresOf(activeFamily, c.id); const unl = unlocksOf(activeFamily, c.id); return (
                                <div className="space-y-1 text-left">
                                  {req.length > 0 && <div className="flex flex-wrap gap-1">{req.map((id) => <span key={id} className="rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10px] font-semibold text-[#b45309]" title={`Requires ${allColById[id]?.name}`}>🔗 Requires: {allColById[id]?.name}</span>)}</div>}
                                  {unl.length > 0 && <div className="flex flex-wrap gap-1">{unl.map((id) => <span key={id} className="rounded bg-[#217346] px-1.5 py-0.5 text-[10px] font-semibold text-white" title={`Unlocks ${allColById[id]?.name}`}>↗ Unlocks: {allColById[id]?.name}</span>)}</div>}
                                  {req.length === 0 && unl.length === 0 && <div className="text-[10px] text-[#66706a]">No prerequisites</div>}
                                </div>);
                            })() : null}
                          </th>
                        ))}
                      </tr>
                    ) : null}
                  </thead>
                  <tbody>
                    {(showBlankRow ? [...filteredRows, blankRow] : filteredRows).map((r, rowIdx) => (
                      <tr key={r.id} className={`border-b border-[#d9dedb] ${dragOverRow === r.id ? "bg-[#e8f3ec]" : ""} ${rowIdx % 2 ? "bg-[#fafcfb]" : "bg-white"}`} style={{ height: rowHeights[r.id] ?? undefined }}>
                        <td className="sticky left-0 z-10 border-r border-[#d9dedb] px-1 py-1" style={{ background: rowIdx % 2 ? "#fafcfb" : "white" }}>
                          <div className="relative flex h-full items-center gap-1">
                            <span draggable onDragStart={() => setDragRow(r.id)} onDragEnd={() => { setDragRow(null); setDragOverRow(null); }} onDragOver={(e) => { e.preventDefault(); setDragOverRow(r.id); }} onDrop={(e) => {
                              e.preventDefault();
                              if (dragRow && dragRow !== r.id) {
                                const ids = familyRows.map((x) => x.id);
                                const from = ids.indexOf(dragRow); const to = ids.indexOf(r.id);
                                if (from >= 0 && to >= 0) {
                                  const copy = [...ids]; const [mv] = copy.splice(from, 1); copy.splice(to, 0, mv);
                                  matrixCatalogStore.reorderClasses(activeFamily, copy); touch("Row reordered by drag.");
                                }
                              }
                              setDragRow(null); setDragOverRow(null);
                            }} className="cursor-grab rounded p-1 text-[#66706a] hover:bg-[#e8f3ec] active:cursor-grabbing" title="Drag to reorder"><GripVertical size={15} /></span>
                            <button onClick={(e) => openMenuAt(e, `row:${r.id}`)} className="rounded border border-[#d9dedb] bg-white px-1.5 py-1 text-[11px] hover:bg-[#f2f8f4]" aria-label={`Row menu for ${r.id === BLANK_ROW_ID ? "blank row" : r.name}`}>▼</button>
                            <div onMouseDown={(e) => startRowResize(e, r.id)} onDoubleClick={() => { setRowHeights((h) => { const n = { ...h }; delete n[r.id]; return n; }); }} className="absolute -bottom-1 left-0 h-[7px] w-full cursor-row-resize hover:bg-[#217346]/40" title="Drag to resize row · Double-click to auto-fit" />
                          </div>
                        </td>
                        {visibleCols.map((c) => {
                          if (c.builtin === "name") return <td key={c.id} className="border-r border-[#d9dedb] px-1 py-1 align-top text-[13px] font-medium">{renderNameCell(r)}</td>;
                          if (c.builtin === "doc") return <td key={c.id} className="border-r border-[#d9dedb] px-1 py-1 align-top text-[13px]">{renderCellEditor(r, "doc", r.documentNumber)}</td>;
                          if (c.builtin === "method") return <td key={c.id} className="border-r border-[#d9dedb] px-1 py-1 align-top text-[13px]">{editingMethod === r.id ? <select autoFocus value={r.trainingMethod} onChange={(e) => { matrixCatalogStore.updateClass(r.id, { trainingMethod: e.target.value }); setEditingMethod(null); touch("Training Method updated."); }} onBlur={() => setEditingMethod(null)} className="w-full rounded border border-[#217346] bg-white px-1 py-1 text-[13px] text-black outline-none">{METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</select> : <button onClick={(e) => { if (r.id === BLANK_ROW_ID) openNamePicker(r.id, r.name, [], e.currentTarget); else setEditingMethod(r.id); }} className="w-full rounded px-1.5 py-1 text-left hover:bg-[#e8f3ec]" title={r.id === BLANK_ROW_ID ? "Pick from Class Library" : "Click to edit"}>{r.trainingMethod}</button>}</td>;
                          if (c.builtin === "comment") return <td key={c.id} className="border-r border-[#d9dedb] px-1 py-1 align-top text-[13px]">{renderCellEditor(r, "comment", r.comment)}</td>;
                          if (c.kind === "text") return <td key={c.id} className="border-r border-[#d9dedb] px-1 py-1 align-top text-[13px]">{r.id === BLANK_ROW_ID ? <span className="block min-h-[26px] px-1.5 py-1" /> : renderCellEditor(r, `text:${c.id}`, (textVals[r.id] || {})[c.id] || "")}</td>;
                          const on = memberSet.has(`${r.id}:${c.id}`) || (r.id === BLANK_ROW_ID && blankPending.includes(c.id));
                          return <td key={c.id} className="border-r border-[#d9dedb] px-1 py-1 text-center align-top">
                            <button onClick={(e) => cycleCell(r.id, c.id, e.currentTarget)} className="h-[30px] min-w-[52px] rounded px-2 text-center text-[13px] font-bold text-[#17211a] transition hover:bg-gray-100" aria-label={`${r.name} — ${c.name}: ${on ? "X" : "Blank"}. Click to cycle.`}>{on ? "X" : ""}</button>
                          </td>;
                        })}
                      </tr>
                    ))}
                    {search.trim() !== "" && filteredRows.length === 0 && <tr><td colSpan={visibleCols.length + 1} className="px-4 py-10 text-center text-[13px] text-[#66706a]">No rows match “{search}”. Clear the search or add a row from a row menu.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="border-t border-[#d9dedb] px-3 py-2 text-[12px] text-[#66706a]">Tip: Use a row’s ▼ menu to insert a row — there is no “+” button. Drag the handle to reorder. Double-click a column edge to auto-fit.</div>
          </section>
        ) : (
          <section className="rounded-xl border border-[#d9dedb] bg-[#ffffff] p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><h2 className="flex items-center gap-2 text-[18px] font-bold"><GraduationCap className="text-[#217346]" /> Curriculum Preview</h2><p className="mt-1 text-[13px] text-[#66706a]">Every required item for one function, across all families.</p></div>
              <label className="text-[13px] font-semibold">Pick a function <select value={previewFn} onChange={(e) => setPreviewFn(e.target.value)} className="ml-2 rounded-lg border border-[#d9dedb] bg-white px-3 py-2 text-black outline-none focus:border-[#217346]">{Array.from(new Set(allFunctionCols.map((c) => c.name))).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-full bg-[#e8f3ec] px-3 py-1.5 text-[13px] font-semibold">{previewItems.length} required items for {previewFnName}</span>
              {(() => { const col = functionColFor(activeFamily, previewFn); const req = col ? requiresOf(activeFamily, col.id) : []; const unl = col ? unlocksOf(activeFamily, col.id) : []; return <><span className="rounded-full border border-[#d9dedb] px-3 py-1.5 text-[13px]">In {activeFam?.name}: Requires {req.length ? req.map((id) => allColById[id]?.name).join(", ") : "—"}</span><span className="rounded-full border border-[#d9dedb] px-3 py-1.5 text-[13px]">Unlocks {unl.length ? unl.map((id) => allColById[id]?.name).join(", ") : "—"}</span></>; })()}
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {families.map((f) => {
                const items = previewItems.filter((r) => r.family.id === f.id);
                if (!items.length) return null;
                return <article key={f.id} className="rounded-xl border border-[#d9dedb]"><header className="flex items-center justify-between border-b border-[#d9dedb] bg-[#f2f8f4] px-3 py-2"><h3 className="flex items-center gap-1.5 font-bold text-[14px]">{f.name}</h3><span className="text-[12px] text-[#66706a]">{items.length} items</span></header><ul className="divide-y divide-[#d9dedb]">{items.map((r) => (<li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2.5"><div><div className="flex items-center gap-1.5 text-[13px] font-semibold">{r.name}</div><div className="mt-0.5 text-[12px] text-[#66706a]">{r.documentNumber} · {r.trainingMethod}{r.comment ? ` · Comment: ${r.comment}` : ""}</div></div><span className="shrink-0 rounded bg-[#dbeafe] px-2 py-1 text-[12px] font-bold text-[#1d4ed8]">X — Required</span></li>))}</ul></article>;
              })}
            </div>
            {previewItems.length === 0 && <p className="mt-6 rounded-lg bg-[#f2f8f4] px-4 py-6 text-center text-[13px]">No required items for {previewFnName} match the current search.</p>}
          </section>
        )}
      </main>

      {linkOpen && (() => { const fn = allColById[linkOpen]; const sourceFamilyId = fn?.familyId ?? activeFamily; const sourceCols = functionColsFor(sourceFamilyId); const sourceIndex = sourceCols.findIndex((c) => c.id === linkOpen); const g = graphFor(sourceFamilyId); const pg = new Map([...g.entries()].map(([k, v]) => [k, [...v]])); for (const e of proposedEdges().filter((e) => e.tabs.includes(sourceFamilyId))) { if (!pg.has(e.from)) pg.set(e.from, []); if (!pg.get(e.from)!.includes(e.to)) pg.get(e.from)!.push(e.to); } const up = closure(pg, linkOpen, true); const down = closure(pg, linkOpen, false); return (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true" aria-label={`To take ${fn?.name}, you must first complete…`}><div className="max-h-[92vh] w-full max-w-[640px] overflow-y-auto rounded-2xl bg-white p-5 text-black shadow-2xl">
          <div className="flex items-start justify-between"><div><h2 className="flex flex-wrap items-center gap-1.5 text-[18px] font-bold">To take {fn?.name}, you must first complete…</h2><p className="mt-1 text-[13px] text-gray-600">In order to take {fn?.name}, you must first fulfill Y. Immediate prerequisites only — the full tree is calculated, never stored as duplicate prerequisites.</p></div><button onClick={() => setLinkOpen(null)} className="rounded p-1 hover:bg-gray-100"><X /></button></div>
          <div className="mt-4"><p className="font-semibold">Prerequisites to create</p><p className="mt-1 text-[12px] text-gray-600">Pick a Family first, then a Function. Each Function you pick is a prerequisite (Y) of {fn?.name}. The Family is the scope: “All Family tabs” applies everywhere, a specific Family applies only there.</p><div className="mt-2 space-y-2">{linkForm.rows.map((row, idx) => (
            <div key={row.id} className="flex items-end gap-2">
              <label className="flex-1 text-[12px] font-semibold">Family<span className="sr-only"> for prerequisite {idx + 1}</span><select aria-label={`Family for prerequisite ${idx + 1}`} value={row.familyId} onChange={(e) => { const v = e.target.value; setLinkForm((f) => ({ ...f, rows: f.rows.map((r) => r.id === row.id ? { ...r, familyId: v, functionId: "" } : r) })); }} className="mt-1 w-full rounded-lg border border-[#d9dedb] bg-white px-2 py-2 text-[13px] font-normal text-black outline-none focus:border-[#217346]"><option value="all">All Family tabs</option>{families.map((fam) => (<option key={fam.id} value={fam.id}>{fam.name}</option>))}</select></label>
              <label className="flex-1 text-[12px] font-semibold">Function<span className="sr-only"> for prerequisite {idx + 1}</span><select aria-label={`Function for prerequisite ${idx + 1}`} value={row.functionId} disabled={!row.familyId} onChange={(e) => { const v = e.target.value; setLinkForm((f) => ({ ...f, rows: f.rows.map((r) => r.id === row.id ? { ...r, functionId: v } : r) })); }} className="mt-1 w-full rounded-lg border border-[#d9dedb] bg-white px-2 py-2 text-[13px] font-normal text-black outline-none focus:border-[#217346] disabled:bg-gray-100 disabled:text-gray-500"><option value="">{row.familyId ? "Select a function" : "Select a Family first"}</option>{row.familyId === "all" ? sourceCols.filter((o) => o.id !== linkOpen).map((o) => (<option key={o.id} value={o.id}>{o.name}</option>)) : functionColsFor(row.familyId).filter((o) => o.id !== (row.familyId === sourceFamilyId ? linkOpen : functionColsFor(row.familyId)[sourceIndex]?.id)).map((o) => (<option key={o.id} value={o.id}>{o.name}</option>))}</select></label>
              <button type="button" onClick={() => { if (row.linkIds.length) setConfirmDialogRowDelete(row.id); else setLinkForm((f) => ({ ...f, rows: f.rows.filter((r) => r.id !== row.id) })); }} aria-label={row.linkIds.length ? `Delete prerequisite ${idx + 1}` : `Remove prerequisite ${idx + 1}`} title={row.linkIds.length ? "Delete this prerequisite" : "Remove this prerequisite"} className="mb-0.5 shrink-0 rounded-full border border-[#d9dedb] p-2 text-[13px] hover:bg-gray-100">✕</button>
            </div>))}</div>
            <button type="button" onClick={() => setLinkForm((f) => ({ ...f, rows: [...f.rows, { id: nid("link-row"), familyId: "all", functionId: "", linkIds: [], origNote: "", origType: f.type }] }))} className="mt-2 flex items-center gap-1 rounded-full border border-[#d9dedb] px-3 py-1.5 text-[13px] font-medium hover:bg-[#f2f8f4]"><Plus size={14} /> Add another link</button>
          </div>
          <div className="mt-4"><p className="font-semibold">Type</p><div className="mt-2 space-y-2"><label className="flex gap-2"><input type="radio" name="type" checked={linkForm.type === "Must complete first"} onChange={() => setLinkForm((f) => ({ ...f, type: "Must complete first", typeTouched: true }))} /> Must complete first</label><label className="flex gap-2"><input type="radio" name="type" checked={linkForm.type === "Recommended order"} onChange={() => setLinkForm((f) => ({ ...f, type: "Recommended order", typeTouched: true }))} /> Recommended order</label></div></div>
          <label className="mt-4 block font-semibold">Note (optional)<input value={linkForm.note} onChange={(e) => setLinkForm((f) => ({ ...f, note: e.target.value, noteTouched: true }))} placeholder="Why this order matters…" className="mt-1 w-full rounded-lg border px-3 py-2 text-black outline-none focus:border-[#217346]" />{linkForm.notesDiffer && !linkForm.noteTouched && <span className="mt-1 block text-[12px] font-normal text-gray-500">Notes differ per prerequisite — editing here applies to all prerequisites in this dialog.</span>}</label>
          <div className="mt-4 rounded-xl bg-[#f2f8f4] p-3 text-[13px]"><div className="font-bold">Live preview</div><div className="mt-1 whitespace-pre-line">{linkPreviewText()}</div><div className="mt-2 text-gray-700">Full tree for {fn?.name} in {famById[sourceFamilyId]?.name || activeFam?.name}: <br />Upstream (must come first): {up.length ? up.map((id) => `${allColById[id]?.name}`).join(" → ") : "None"}<br />Downstream (unlocked next): {down.length ? down.map((id) => `${allColById[id]?.name}`).join(" → ") : "None"}</div><div className="mt-1 text-[12px] text-gray-500">Existing functions are grandfathered — prerequisites do not retroactively block them.</div></div>
          {linkError && <div className="mt-3 flex gap-2 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"><AlertTriangle size={16} className="shrink-0" />{linkError}</div>}
          <div className="mt-5 flex justify-end gap-2"><button onClick={() => { setLinkOpen(null); setConfirmDialogRowDelete(null); }} className="rounded-full border px-4 py-2">Cancel</button><button onClick={createLinks} disabled={!proposedEdges().length && !linkForm.deletedLinkIds.length} className="rounded-full bg-[#217346] px-4 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">Save prerequisites</button></div>
        </div></div>); })()}

      {confirmDialogRowDelete && (() => { const row = linkForm.rows.find((r) => r.id === confirmDialogRowDelete); const fnName = linkOpen ? (allColById[linkOpen]?.name || "") : ""; const prereqName = row ? (allColById[row.functionId]?.name || row.functionId) : ""; return <div className="fixed inset-0 z-[60] grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true" aria-label="Delete this prerequisite?"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Delete this prerequisite?</h2><p className="mt-2 text-[13px] text-gray-600"><span className="font-semibold">{prereqName}</span> → <span className="font-semibold">{fnName}</span></p><p className="mt-1 text-[12px] text-gray-500">It will be removed when you save this dialog.</p><div className="mt-4 flex justify-end gap-2"><button onClick={() => setConfirmDialogRowDelete(null)} className="rounded-full border px-4 py-2">Keep prerequisite</button><button onClick={() => { if (row) setLinkForm((f) => ({ ...f, rows: f.rows.filter((r) => r.id !== row.id), deletedLinkIds: [...f.deletedLinkIds, ...row.linkIds] })); setConfirmDialogRowDelete(null); }} className="rounded-full bg-red-600 px-4 py-2 font-semibold text-white">Delete prerequisite</button></div></div></div>; })()}

      {manageLinks && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true" aria-label={`Manage prerequisites (${links.length})`}><div className="max-h-[92vh] w-full max-w-[720px] overflow-y-auto rounded-2xl bg-white p-5 text-black shadow-2xl"><div className="flex items-start justify-between"><div><h2 className="text-[18px] font-bold">Manage prerequisites ({links.length})</h2><p className="mt-1 text-[13px] text-gray-600">Immediate prerequisites only. {links.length} prerequisite{links.length !== 1 ? "s" : ""} stored. Click an arrow to delete that prerequisite.</p></div><button onClick={() => setManageLinks(false)} className="rounded p-1 hover:bg-gray-100"><X /></button></div>
        {resolvedLinks.length === 0 ? <p className="mt-4 rounded-lg bg-gray-50 p-4 text-[13px]">No prerequisites yet. Open a Function column header ▼ and choose Prerequisite…</p> : (() => { const groups = buildLinkChains(); return (<div className="mt-4 space-y-5">{groups.map((t) => (<section key={t.family.id}><h3 className="border-b border-[#d9dedb] pb-1 text-[14px] font-bold">{t.family.name}</h3><div className="mt-2 space-y-2">{t.chains.map((chain, i) => renderLinkChain(chain, `${t.family.id}-chain-${i}`))}</div></section>))}</div>); })()}
        <div className="mt-4 flex justify-end"><button onClick={() => setManageLinks(false)} className="rounded-full bg-[#217346] px-4 py-2 font-semibold text-white">Done</button></div></div></div>}
      {confirmLinkDelete && (() => { const target = links.find((l) => l.id === confirmLinkDelete) || resolvedLinks.find((l) => l.id === confirmLinkDelete); const fromName = target ? (allColById[mapLinkEndpointToFamily(target.from, target.scope === "selected" && target.tabIds.length ? target.tabIds[0] : activeFamily)]?.name || allColById[target.from]?.name || target.from) : ""; const toName = target ? (allColById[mapLinkEndpointToFamily(target.to, target.scope === "selected" && target.tabIds.length ? target.tabIds[0] : activeFamily)]?.name || allColById[target.to]?.name || target.to) : ""; return <div className="fixed inset-0 z-[60] grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true" aria-label="Delete this prerequisite?"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Delete this prerequisite?</h2><p className="mt-2 text-[13px] text-gray-600"><span className="font-semibold">{fromName}</span> → <span className="font-semibold">{toName}</span></p><div className="mt-4 flex justify-end gap-2"><button onClick={() => setConfirmLinkDelete(null)} className="rounded-full border px-4 py-2">Keep prerequisite</button><button onClick={() => { deleteLink(confirmLinkDelete); setConfirmLinkDelete(null); }} className="rounded-full bg-red-600 px-4 py-2 font-semibold text-white">Delete prerequisite</button></div></div></div>; })()}

      {copyOpen && (() => { const src = allColById[copyOpen]; return <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true" aria-label={`Copy ${src?.name} pattern`}><div className="max-h-[92vh] w-full max-w-[600px] overflow-y-auto rounded-2xl bg-white p-5 text-black shadow-2xl"><div className="flex justify-between"><h2 className="text-[18px] font-bold">Copy {src?.name} pattern to…</h2><button onClick={() => setCopyOpen(null)} className="rounded p-1 hover:bg-gray-100"><X /></button></div><p className="mt-1 text-[13px] text-gray-600">Copies, row by row, which rows require {src?.name}.</p>
        <p className="mt-4 font-semibold">Copy to functions</p><div className="mt-2 grid grid-cols-2 gap-2">{functionColsFor(activeFamily).filter((c) => c.id !== copyOpen).map((c) => (<label key={c.id} className="flex gap-2 rounded-lg border px-3 py-2"><input type="checkbox" checked={copyForm.targets.includes(c.name)} onChange={(e) => setCopyForm((f) => ({ ...f, targets: e.target.checked ? [...f.targets, c.name] : f.targets.filter((x) => x !== c.name) }))} />{c.name}</label>))}</div>
        <p className="mt-4 font-semibold">Copy to which Family tabs</p><div className="mt-2 space-y-2"><label className="flex gap-2"><input type="radio" name="copy-scope" checked={copyForm.scope === "current"} onChange={() => setCopyForm((f) => ({ ...f, scope: "current" }))} /> Current tab — {activeFam?.name}</label><label className="flex gap-2"><input type="radio" name="copy-scope" checked={copyForm.scope === "all"} onChange={() => setCopyForm((f) => ({ ...f, scope: "all" }))} /> All</label><label className="flex gap-2"><input type="radio" name="copy-scope" checked={copyForm.scope === "select"} onChange={() => setCopyForm((f) => ({ ...f, scope: "select" }))} /> Select tabs</label>{copyForm.scope === "select" && <div className="ml-6 grid grid-cols-2 gap-2">{families.map((fam) => (<label key={fam.id} className="flex gap-2 text-[13px]"><input type="checkbox" checked={copyForm.tabs.includes(fam.id)} onChange={(e) => setCopyForm((f) => ({ ...f, tabs: e.target.checked ? [...f.tabs, fam.id] : f.tabs.filter((x) => x !== fam.id) }))} />{fam.name}</label>))}</div>}</div>
        <p className="mt-4 font-semibold">If target already has a value</p><div className="mt-2 space-y-2"><label className="flex gap-2"><input type="radio" name="mode" checked={copyForm.mode === "overwrite"} onChange={() => setCopyForm((f) => ({ ...f, mode: "overwrite" }))} /> Overwrite — replace target values (blank source clears the target)</label><label className="flex gap-2"><input type="radio" name="mode" checked={copyForm.mode === "fill"} onChange={() => setCopyForm((f) => ({ ...f, mode: "fill" }))} /> Fill blanks only — leave existing values alone</label></div>
        <div className="mt-5 flex justify-end gap-2"><button onClick={() => setCopyOpen(null)} className="rounded-full border px-4 py-2">Cancel</button><button onClick={applyCopyPattern} className="flex items-center gap-1 rounded-full bg-[#217346] px-4 py-2 font-semibold text-white"><Copy size={15} /> Apply copy</button></div></div></div>; })()}

      {deleteCol && (() => { const c = allColById[deleteCol] || colById[deleteCol]; return <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Delete this column?</h2><p className="mt-2 text-[13px] text-gray-600">“{c?.name}”{c?.kind === "function" ? " and its X marks will be removed from this session." : " and its cell values will be removed from this session."}</p><div className="mt-4 flex justify-end gap-2"><button onClick={() => setDeleteCol(null)} className="rounded-full border px-4 py-2">Keep column</button><button onClick={confirmDeleteCol} className="rounded-full bg-red-600 px-4 py-2 font-semibold text-white">Delete column</button></div></div></div>; })()}
      {deleteRowId && (() => { const r = catalog.classes.find((x) => x.id === deleteRowId); const n = catalog.memberships.filter((m) => m.classId === deleteRowId).length; return <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Delete this row?</h2><p className="mt-2 text-[13px] text-gray-600">“{r?.name}” will be removed everywhere — including its {n} X mark{n !== 1 ? "s" : ""} in function columns and its listing in Content Catalog.</p><div className="mt-4 flex justify-end gap-2"><button onClick={() => setDeleteRowId(null)} className="rounded-full border px-4 py-2">Keep row</button><button onClick={confirmDeleteRow} className="rounded-full bg-red-600 px-4 py-2 font-semibold text-white">Delete row</button></div></div></div>; })()}
      {deleteFamilyId && (() => { const f = families.find((x) => x.id === deleteFamilyId); const nCur = catalog.curriculums.filter((c) => c.specialtyId === deleteFamilyId).length; const nCls = catalog.classes.filter((c) => c.specialtyId === deleteFamilyId).length; return <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Delete this family tab?</h2><p className="mt-2 text-[13px] text-gray-600">“{f?.name}” and its {nCur} curriculum{nCur !== 1 ? "s" : ""} and {nCls} class{nCls !== 1 ? "es" : ""} will be removed from the Matrix and from Content Catalog.</p><div className="mt-4 flex justify-end gap-2"><button onClick={() => setDeleteFamilyId(null)} className="rounded-full border px-4 py-2">Keep tab</button><button onClick={confirmDeleteFamily} className="rounded-full bg-red-600 px-4 py-2 font-semibold text-white">Delete tab</button></div></div></div>; })()}
      {addColAt && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Add column {addColAt.side} “{(allColById[addColAt.anchor] || colById[addColAt.anchor])?.name}”</h2><label className="mt-3 block text-[13px] font-semibold">Column name<input autoFocus value={addColName} onChange={(e) => setAddColName(e.target.value)} placeholder="e.g. XTM Quality" className="mt-1 w-full rounded-lg border px-3 py-2 text-black outline-none focus:border-[#217346]" /></label><p className="mt-3 rounded-lg bg-[#f2f8f4] px-3 py-2 text-[12px] text-[#66706a]">New columns are function columns: blank cells that toggle X, with the same Rename / Move / Copy pattern / Prerequisite / Hide / Delete menu, Prerequisite-row entry, and Curriculum Preview as every other function.</p><div className="mt-4 flex justify-end gap-2"><button onClick={() => setAddColAt(null)} className="rounded-full border px-4 py-2">Cancel</button><button onClick={createColumn} disabled={!addColName.trim()} className="rounded-full bg-[#217346] px-4 py-2 font-semibold text-white disabled:opacity-50">Add column</button></div></div></div>}
      {renameCol && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Rename column</h2><input autoFocus value={renameDraft} onChange={(e) => setRenameDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") doRenameCol(); }} className="mt-3 w-full rounded-lg border px-3 py-2 text-black outline-none focus:border-[#217346]" /><div className="mt-4 flex justify-end gap-2"><button onClick={() => setRenameCol(null)} className="rounded-full border px-4 py-2">Cancel</button><button onClick={doRenameCol} className="rounded-full bg-[#217346] px-4 py-2 font-semibold text-white">Rename</button></div></div></div>}

      {resetConfirm && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-3" role="dialog" aria-modal="true"><div className="w-full max-w-[420px] rounded-2xl bg-white p-5 text-black shadow-2xl"><h2 className="text-[17px] font-bold">Reset to seed data?</h2><p className="mt-2 text-[13px] text-gray-600">This will replace saved data with the seed matrix. Continue?</p><div className="mt-4 flex justify-end gap-2"><button onClick={() => setResetConfirm(false)} className="rounded-full border px-4 py-2">Cancel</button><button onClick={confirmResetSeed} className="rounded-full bg-[#217346] px-4 py-2 font-semibold text-white">Reset and save</button></div></div></div>}

      <LibraryTrashDialog
        open={trashOpen}
        trashed={trashedRows}
        busy={restoring}
        onClose={() => setTrashOpen(false)}
        onRestore={restoreTrashed}
      />

      {openMenu && menuAnchor && createPortal((() => {
        const closeMenu = () => { setOpenMenu(null); setMenuAnchor(null); };
        const itemCls = "block w-full whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]";
        if (openMenu.startsWith("col:")) {
          const c = allColById[openMenu.slice(4)] || colById[openMenu.slice(4)];
          if (!c) return null;
          return (
            <ClampedMenu anchor={menuAnchor} align="right">
              <div className="whitespace-normal break-words border-b border-gray-100 px-[10px] py-[6px] font-bold">{c.name}</div>
              <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]" onClick={() => { setRenameCol(c.id); setRenameDraft(c.name); closeMenu(); }}><span aria-hidden="true" className="shrink-0 text-[15px] leading-none text-blue-600">✏️</span>Rename</button>
              <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]" onClick={() => { setAddColAt({ anchor: c.id, side: "left" }); setAddColName(""); closeMenu(); }}><span aria-hidden="true" className="relative inline-grid h-[18px] w-[18px] shrink-0 place-items-center text-[15px] leading-none">⬅️<span className="absolute -right-0.5 -top-0.5 grid h-[11px] w-[11px] place-items-center rounded-full bg-[#217346] text-[9px] font-black leading-none text-white">+</span></span>Add left</button>
              <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]" onClick={() => { setAddColAt({ anchor: c.id, side: "right" }); setAddColName(""); closeMenu(); }}><span aria-hidden="true" className="relative inline-grid h-[18px] w-[18px] shrink-0 place-items-center text-[15px] leading-none">➡️<span className="absolute -right-0.5 -top-0.5 grid h-[11px] w-[11px] place-items-center rounded-full bg-[#217346] text-[9px] font-black leading-none text-white">+</span></span>Add right</button>
              <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]" onClick={() => { moveCol(c.id, -1); closeMenu(); }}><span aria-hidden="true" className="shrink-0 text-[15px] leading-none">⬅️</span>Move left</button>
              <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]" onClick={() => { moveCol(c.id, 1); closeMenu(); }}><span aria-hidden="true" className="shrink-0 text-[15px] leading-none">➡️</span>Move right</button>
              {c.kind === "function" && <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]" onClick={() => { setCopyOpen(c.id); setCopyForm({ targets: [], scope: "current", tabs: [], mode: "overwrite" }); closeMenu(); }}><span aria-hidden="true" className="shrink-0 text-[15px] leading-none">📋</span>Copy pattern</button>}
              {c.kind === "function" && <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left font-semibold text-[#217346] hover:bg-[#f2f8f4]" onClick={() => openLinkDialog(c.id)}><span aria-hidden="true" className="shrink-0 text-[15px] leading-none">🔗</span>Prerequisite</button>}
              {(c.kind !== "builtin" || c.builtin === "method") && <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left hover:bg-[#f2f8f4]" onClick={() => { setHidden((h) => [...h, c.id]); touch(`Hid column ${c.name}. Use “Show hidden columns” to restore it.`); closeMenu(); }}><span aria-hidden="true" className="shrink-0 text-[15px] leading-none">🙈</span>Hide</button>}
              {c.kind !== "builtin" && <button className="flex w-full items-center gap-2 whitespace-nowrap px-[10px] py-[6px] text-left text-red-600 hover:bg-red-50" onClick={() => { setDeleteCol(c.id); closeMenu(); }}><span aria-hidden="true" className="shrink-0 text-[15px] leading-none">🗑️</span>Delete</button>}
            </ClampedMenu>
          );
        }
        const menuRowId = openMenu.slice(4);
        const r = menuRowId === BLANK_ROW_ID ? blankRow : catalog.classes.find((x) => x.id === menuRowId);
        if (!r) return null;
        return (
          <ClampedMenu anchor={menuAnchor} align="left">
            <button className={itemCls} onClick={() => { insertRow(r.id, "above"); closeMenu(); }}>Insert 1 row above</button>
            <button className={itemCls} onClick={() => { insertRow(r.id, "below"); closeMenu(); }}>Insert 1 row below</button>
            <button className={itemCls} onClick={() => { moveRow(r.id, -1); closeMenu(); }}>Move row up</button>
            <button className={itemCls} onClick={() => { moveRow(r.id, 1); closeMenu(); }}>Move row down</button>
            <button className={itemCls} onClick={() => { duplicateRow(r.id); closeMenu(); }}>Duplicate row</button>
            <button className={`${itemCls} text-red-600 hover:bg-red-50`} onClick={() => { if (r.id === BLANK_ROW_ID) { resetBlankRow(); setEditing(null); setEditingMethod(null); touch("Blank row cleared."); } else { setDeleteRowId(r.id); } closeMenu(); }}>Delete row</button>
          </ClampedMenu>
        );
      })(), document.body)}

      <footer className="mx-auto max-w-[1500px] px-3 pb-8 pt-2 text-[12px] text-[#66706a] sm:px-5"><span className="inline-flex items-center gap-1"><Layers size={13} /> Function chains are calculated live from immediate prerequisites — no duplicates stored, no cycles.</span></footer>
    </div>
  );
}
