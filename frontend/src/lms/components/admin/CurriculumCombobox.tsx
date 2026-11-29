import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export type ComboOption = { id: string; text: string };

// ONE combined searchable dropdown: click opens the list, typing in the same
// box filters live. No separate search box. Keyboard: Down/Up moves,
// Enter picks, Esc closes the list only. The list renders in a portal above
// everything (never clipped by dialog overflow) and flips upward when there
// is not enough room below. Only one combobox list is open at a time.
let comboSeq = 0;

export default function CurriculumCombobox({ label, placeholder, valueText, options, onPick, ariaLabel, onOpenChange }: {
  label: string;
  placeholder: string;
  valueText: string;
  options: ComboOption[];
  onPick: (id: string) => void;
  ariaLabel: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [coords, setCoords] = useState<{ left: number; top: number; width: number; maxH: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const myId = useRef(++comboSeq);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const closeList = useCallback((revert: boolean) => {
    setOpen(false);
    onOpenChangeRef.current?.(false);
    if (revert) setQuery('');
  }, []);

  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent).detail !== myId.current) closeList(false); };
    window.addEventListener('combo-open', h);
    return () => window.removeEventListener('combo-open', h);
  }, [closeList]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.text.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => { if (open) setHighlight(0); }, [query, open ]);
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${highlight}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight, open]);

  // Lock the surrounding scroll container while open so only the list scrolls.
  useEffect(() => {
    if (!open) return;
    const scope = wrapRef.current?.closest('[data-lock-scroll]') as HTMLElement | null;
    const target = scope || document.body;
    const prev = target.style.overflow;
    target.style.overflow = 'hidden';
    return () => { target.style.overflow = prev; };
  }, [open ]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => closeList(false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, closeList]);

  function openList(clearQuery: boolean) {
    const el = wrapRef.current;
    if (!el) return;
    window.dispatchEvent(new CustomEvent('combo-open', { detail: myId.current }));
    const r = el.getBoundingClientRect();
    const rowH = 36;
    const want = Math.min(Math.max(options.length, 1), 8) * rowH + 16;
    const below = window.innerHeight - r.bottom;
    const above = r.top;
    const up = below < want && above > below;
    const maxH = Math.max(120, Math.min(want, (up ? above : below) - 12));
    const width = Math.max(r.width, 200);
    setCoords({
      left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
      top: up ? r.top - maxH - 4 : r.bottom + 4,
      width,
      maxH,
    });
    if (clearQuery) setQuery('');
    setHighlight(0);
    setOpen(true);
    onOpenChangeRef.current?.(true);
  }

  function pick(id: string) {
    onPick(id);
    setQuery('');
    closeList(false);
  }

  function onInputKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' && open) { e.preventDefault(); setHighlight((h) => Math.min(h + 1, filtered.length - 1)); }
    else if (e.key === 'ArrowUp' && open) { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
    else if (e.key === 'Enter' && open) {
      e.preventDefault();
      const opt = filtered[highlight];
      if (opt) pick(opt.id);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      closeList(true);
    }
  }

  // 6 or fewer items: no scrollbar at all. More: one thin spring-green scrollbar.
  const needsScroll = filtered.length > 6;

  return (
    <label className="block text-xs font-semibold text-slate-700">{label}
      <div
        ref={wrapRef}
        tabIndex={-1}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) closeList(true); }}
        className="relative mt-1"
      >
        <input
          aria-label={ariaLabel}
          value={open ? query : valueText}
          placeholder={placeholder}
          onClick={() => { if (!open) openList(true); }}
          onChange={(e) => { setQuery(e.target.value); if (!open) openList(false); }}
          onKeyDown={onInputKey}
          className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-3 pr-8 text-[13px] font-normal text-black outline-none focus:border-emerald-600"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Toggle ${label} list`}
          onClick={() => (open ? closeList(true) : openList(true))}
          className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600"
        >
          <ChevronDown className="h-4 w-4" />
        </button>
        {open && coords && createPortal(
          <ul
            ref={listRef}
            role="listbox"
            aria-label={label}
            // Radix modal sets pointer-events:none on <body>; re-enable here or
            // no mouse click can ever land on a portal-rendered list item.
            className={`pointer-events-auto fixed z-[100] rounded-lg border border-slate-200 bg-white py-1 shadow-xl ${needsScroll ? 'overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#16a34a_#f0fdf4] [&::-webkit-scrollbar]:w-[10px] [&::-webkit-scrollbar-track]:bg-[#f0fdf4] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#16a34a]' : 'overflow-visible'}`}
            style={{ left: coords.left, top: coords.top, width: coords.width, maxHeight: needsScroll ? coords.maxH : undefined }}
          >
            {filtered.length === 0 && (
              <li className="px-3 py-2 text-[13px] text-slate-400">No matches — keep typing.</li>
            )}
            {filtered.map((o, i) => (
              <li key={o.id} role="option" aria-selected={i === highlight} data-idx={i}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(o.id)}
                  onMouseEnter={() => setHighlight(i)}
                  className={`flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[13px] font-normal ${i === highlight ? 'bg-emerald-50 text-emerald-900' : 'text-slate-800'}`}
                >
                  <span className="min-w-0 flex-1 truncate">{o.text}</span>
                  {valueText === o.text && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                </button>
              </li>
            ))}
          </ul>,
          document.body
        )}
      </div>
    </label>
  );
}
