import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search } from 'lucide-react';
import type { ItemMaster } from '../../types/erp';

interface BidItemComboboxProps {
  items: ItemMaster[];
  itemId: string;
  itemName: string;
  onChange: (next: { itemId: string; itemName: string; unitName?: string }) => void;
  placeholder?: string;
}

/**
 * Allows either manual free-text item entry OR selecting an item from the ERP
 * item master via search filter. Selecting an ERP item returns its unit symbol
 * so the caller can auto-fill the Unit column.
 */
export const BidItemCombobox: React.FC<BidItemComboboxProps> = ({
  items,
  itemId,
  itemName,
  onChange,
  placeholder = 'Type or pick item...',
}) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 280, flipUp: false });
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = itemName.trim().toLowerCase();
    if (!q) return items.slice(0, 60);
    return items
      .filter((it) => `${it.item_code} ${it.item_name} ${it.unit_symbol || ''} ${it.category_name || ''}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [items, itemName]);

  const updatePos = () => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuHeight = 230;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < menuHeight && rect.top > spaceBelow;
    const width = Math.min(Math.max(rect.width, 280), 400, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
    const top = flipUp ? Math.max(12, rect.top - 4) : Math.min(window.innerHeight - 12, rect.bottom + 4);
    setCoords({ top, left, width, flipUp });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onResize = () => updatePos();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  return (
    <div ref={wrapRef} className="relative min-w-[190px]">
      <div className="flex items-center rounded border border-[#d8e2dc] bg-white focus-within:border-emerald-600 focus-within:ring-1 focus-within:ring-emerald-500/30 dark:border-[#1f4236] dark:bg-[#0b1b15]">
        <Search className="ml-2 h-3 w-3 shrink-0 text-slate-400 dark:text-green-300" />
        <input
          type="text"
          value={itemName}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange({ itemId: '', itemName: e.target.value });
            if (!open) setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full bg-transparent px-1.5 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-orange-200/70"
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setOpen((v) => !v)}
          className="px-1.5 py-1 text-slate-400 hover:text-emerald-700 dark:text-green-300"
          aria-label="Toggle item list"
        >
          <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              top: coords.flipUp ? undefined : `${coords.top}px`,
              bottom: coords.flipUp ? `${window.innerHeight - coords.top}px` : undefined,
              zIndex: 75,
            }}
            className="max-h-56 overflow-y-auto rounded-lg border border-[#b9ccc0] bg-white shadow-2xl divide-y divide-[#eef3f0] dark:border-[#2c5a4a] dark:bg-[#0d211a] dark:divide-[#1a382d]"
          >
            <div className="bg-[#f4f7f5] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-[#142d24] dark:text-[#b4c7bd]">
              Select ERP item (auto-fills unit) or keep manual text
            </div>
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-center text-[11px] text-slate-500 dark:text-orange-200">
                No matching master item — manual name will be saved.
              </div>
            ) : (
              filtered.map((it) => {
                const selected = it.id === itemId;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      onChange({
                        itemId: it.id,
                        itemName: it.item_name,
                        unitName: it.unit_symbol || 'PCS',
                      });
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
                      selected
                        ? 'bg-emerald-50 dark:bg-emerald-950/75'
                        : 'hover:bg-[#f4f7f5] dark:hover:bg-[#17352a]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <span className="mr-1.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-green-300">
                        {it.item_code}
                      </span>
                      <span className="truncate font-medium text-slate-900 dark:text-white">{it.item_name}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-slate-600 dark:text-orange-200">
                      {it.unit_symbol}
                    </span>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
