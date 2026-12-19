import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';
import type { ItemMaster } from '../../types/erp';
import { formatNumber } from '../../utils/formatters';

export interface ItemFifoRateInfo {
  fifoRate: number;
  source: 'FIFO_LAYER' | 'LAST_GRN' | 'OPENING' | 'STANDARD';
  availableQty: number;
  batchNumber: string | null;
  layerDate: string | null;
}

interface SearchableItemSelectProps {
  items: ItemMaster[];
  value: string;
  onChange: (itemId: string) => void;
  fifoRates?: Record<string, ItemFifoRateInfo>;
  placeholder?: string;
  displayMode?: 'code-name' | 'code' | 'name';
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

const SOURCE_LABEL: Record<ItemFifoRateInfo['source'], string> = {
  FIFO_LAYER: 'FIFO',
  LAST_GRN: 'GRN',
  OPENING: 'OPN',
  STANDARD: 'STD',
};

export const SearchableItemSelect: React.FC<SearchableItemSelectProps> = ({
  items,
  value,
  onChange,
  fifoRates,
  placeholder = 'Search item code or name...',
  displayMode = 'code-name',
  className = '',
  disabled = false,
  ariaLabel = 'Select item',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; flipUp: boolean }>({
    top: 0,
    left: 0,
    width: 340,
    flipUp: false,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selectedItem = useMemo(() => items.find((i) => i.id === value) || null, [items, value]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 80);
    return items
      .filter((it) => {
        const hay = `${it.item_code} ${it.item_name} ${it.unit_symbol || ''} ${it.category_name || ''} ${it.hsn_code || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 80);
  }, [items, query]);

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuHeight = 290;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < menuHeight && rect.top > spaceBelow;
    const width = Math.min(Math.max(rect.width, 340), 460, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
    const top = flipUp ? Math.max(12, rect.top - 4) : Math.min(window.innerHeight - 12, rect.bottom + 4);
    setCoords({ top, left, width, flipUp });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const handleScrollOrResize = () => updatePosition();
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const id = window.setTimeout(() => {
      searchRef.current?.focus();
    }, 0);
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const commitSelection = (itemId: string) => {
    onChange(itemId);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => Math.min(filteredItems.length - 1, prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = filteredItems[activeIndex];
      if (item) commitSelection(item.id);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  const triggerText = useMemo(() => {
    if (!selectedItem) return '';
    if (displayMode === 'code') return selectedItem.item_code;
    if (displayMode === 'name') return selectedItem.item_name;
    return `${selectedItem.item_code} — ${selectedItem.item_name}`;
  }, [selectedItem, displayMode]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
        title={selectedItem ? `${selectedItem.item_code} — ${selectedItem.item_name}` : placeholder}
        className={`flex w-full items-center justify-between gap-1.5 rounded-lg border border-[#cfdcd4] bg-white px-2.5 py-1.5 text-left text-xs transition-colors hover:border-emerald-500 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#2a5445] dark:bg-[#0b1b15] dark:text-white dark:hover:border-emerald-400 ${className}`}
      >
        <span
          className={`min-w-0 flex-1 truncate ${
            selectedItem
              ? displayMode === 'code'
                ? 'font-mono font-semibold text-[#0f241d] dark:text-green-300'
                : 'font-medium text-[#0f241d] dark:text-white'
              : 'text-slate-400 dark:text-orange-200/80'
          }`}
        >
          {selectedItem ? triggerText : placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {selectedItem && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear item"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:text-orange-200 dark:hover:bg-[#19382d] dark:hover:text-red-300"
            >
              <X className="h-3 w-3" />
            </span>
          )}
          <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform dark:text-green-300 ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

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
              zIndex: 70,
            }}
            className="overflow-hidden rounded-xl border border-[#b9ccc0] bg-white shadow-2xl dark:border-[#2c5a4a] dark:bg-[#0d211a]"
          >
            <div className="flex items-center gap-2 border-b border-[#d8e2dc] bg-[#f4f7f5] px-2.5 py-2 dark:border-[#1f4236] dark:bg-[#142d24]">
              <Search className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-green-300" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Filter by code, name, category, unit, HSN..."
                className="w-full bg-transparent text-xs text-[#0f241d] placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-orange-200/70"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:text-orange-200 dark:hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="max-h-60 overflow-y-auto divide-y divide-[#eef3f0] dark:divide-[#1a382d]">
              {filteredItems.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-slate-500 dark:text-orange-200">
                  No items match &ldquo;{query}&rdquo;
                </div>
              ) : (
                filteredItems.map((it, idx) => {
                  const info = fifoRates?.[it.id];
                  const isSelected = it.id === value;
                  const isHighlighted = idx === activeIndex;
                  const rate = info ? info.fifoRate : it.standard_rate || 0;
                  const sourceTag = info ? SOURCE_LABEL[info.source] : 'STD';

                  return (
                    <button
                      key={it.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => commitSelection(it.id)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                        isSelected
                          ? 'bg-emerald-50 dark:bg-emerald-950/75'
                          : isHighlighted
                            ? 'bg-[#f4f7f5] dark:bg-[#17352a]'
                            : 'bg-white dark:bg-[#0d211a]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-emerald-800 dark:text-green-300">
                            {it.item_code}
                          </span>
                          <span className="truncate font-medium text-[#0f241d] dark:text-white">{it.item_name}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10px] text-slate-500 dark:text-orange-200/90">
                          <span>Unit: {it.unit_symbol}</span>
                          {it.category_name && <span className="truncate">{it.category_name}</span>}
                          {info && info.availableQty > 0 && (
                            <span className="text-emerald-700 dark:text-green-300">
                              Stock: {formatNumber(info.availableQty)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono">
                        <span className="block text-[11px] font-semibold text-[#0f241d] dark:text-green-300">
                          {formatNumber(rate)}
                        </span>
                        <span className="block text-[9px] font-bold uppercase tracking-wide text-emerald-700 dark:text-orange-300">
                          {sourceTag}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
