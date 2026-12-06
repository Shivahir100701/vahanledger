import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  subLabel?: string;
}

function normAlpha(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getAdjacentFocusable(
  current: HTMLElement,
  excludeContainer: HTMLElement,
  direction: 'next' | 'prev'
): HTMLElement | null {
  const scope =
    (excludeContainer.closest('[role="dialog"], .fixed') as HTMLElement | null) ||
    document.body;
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');

  const focusables = Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (el !== current && excludeContainer.contains(el)) return false;
    if (el.tabIndex < 0) return false;
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.getClientRects().length === 0) return false;
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    return true;
  });

  const idx = focusables.indexOf(current);
  if (idx === -1) return null;
  return direction === 'next' ? focusables[idx + 1] || null : focusables[idx - 1] || null;
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Select or type 2+ chars...',
  compact = false,
  required = false,
  allowEmpty = true,
  allowCustom = false,
  disabled = false,
  onQuickAdd,
  quickAddTitle = 'Quick Add New Record',
  canQuickAdd = true,
  variant = 'default',
}: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  compact?: boolean;
  required?: boolean;
  allowEmpty?: boolean;
  allowCustom?: boolean;
  disabled?: boolean;
  onQuickAdd?: (searchText?: string) => void;
  quickAddTitle?: string;
  canQuickAdd?: boolean;
  variant?: 'default' | 'bilty';
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selected = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const trimmedQuery = query.trim();
  const isAutoFiltering = trimmedQuery.length >= 2;

  const filtered = useMemo(() => {
    if (!isAutoFiltering) return options.slice(0, 60);
    const qLower = trimmedQuery.toLowerCase();
    const qAlpha = normAlpha(trimmedQuery);
    return options
      .filter((o) => {
        const hay = `${o.label} ${o.subLabel || ''} ${o.value}`.toLowerCase();
        if (hay.includes(qLower)) return true;
        if (qAlpha.length >= 2 && normAlpha(hay).includes(qAlpha)) return true;
        return false;
      })
      .slice(0, 80);
  }, [options, trimmedQuery, isAutoFiltering]);

  const exactCustomMatch = useMemo(() => {
    if (!trimmedQuery) return true;
    return options.some(
      (o) =>
        o.label.toLowerCase() === trimmedQuery.toLowerCase() ||
        o.value.toLowerCase() === trimmedQuery.toLowerCase()
    );
  }, [options, trimmedQuery]);

  const customOptionAvailable = allowCustom && isAutoFiltering && !exactCustomMatch;

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useLayoutEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
      const len = inputRef.current.value.length;
      inputRef.current.setSelectionRange(len, len);
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIdx(-1);
    }
  }, [open]);

  // Automatically highlight the top matching option once auto-filtering triggers (2+ chars)
  useEffect(() => {
    if (!open) return;
    if (isAutoFiltering) {
      if (filtered.length > 0) {
        setActiveIdx(0);
      } else {
        setActiveIdx(-1);
      }
    } else if (trimmedQuery.length === 1) {
      setActiveIdx(-1);
    }
  }, [open, trimmedQuery, isAutoFiltering, filtered.length]);

  useEffect(() => {
    if (open && activeIdx >= 0 && optionRefs.current[activeIdx]) {
      optionRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIdx]);

  const selectOption = (val: string, focusTrigger = false) => {
    onChange(val);
    setOpen(false);
    setQuery('');
    setActiveIdx(-1);
    if (focusTrigger) {
      triggerRef.current?.focus();
    }
  };

  const commitHighlightedIfAny = () => {
    if (activeIdx >= 0 && filtered[activeIdx]) {
      onChange(filtered[activeIdx].value);
      return true;
    }
    if (filtered.length === 0 && customOptionAvailable) {
      onChange(trimmedQuery);
      return true;
    }
    return false;
  };

  const moveFocusOut = (direction: 'next' | 'prev') => {
    if (!triggerRef.current || !wrapRef.current) return;
    const nextEl = getAdjacentFocusable(triggerRef.current, wrapRef.current, direction);
    if (nextEl) {
      nextEl.focus();
    } else {
      triggerRef.current.focus();
    }
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const selectedIdx = value ? filtered.findIndex((o) => o.value === value) : -1;
      setActiveIdx(selectedIdx >= 0 ? selectedIdx : filtered.length > 0 ? 0 : -1);
      setOpen(true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const selectedIdx = value ? filtered.findIndex((o) => o.value === value) : -1;
      setActiveIdx(selectedIdx >= 0 ? selectedIdx : filtered.length > 0 ? filtered.length - 1 : -1);
      setOpen(true);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      setActiveIdx(-1);
      setOpen((v) => !v);
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && !open && allowEmpty && value) {
      e.preventDefault();
      onChange('');
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Allow immediate typing on focused dropdown just like a native combobox
      e.preventDefault();
      setQuery(e.key);
      setActiveIdx(-1);
      setOpen(true);
    }
  };

  const handleOpenKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIdx((idx) => (idx < 0 ? 0 : Math.min(idx + 1, filtered.length - 1)));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIdx((idx) => (idx < 0 ? filtered.length - 1 : Math.max(idx - 1, 0)));
      }
    } else if (e.key === 'Enter') {
      // Always prevent accidental form submission while navigating suggestions
      e.preventDefault();
      e.stopPropagation();
      if (activeIdx >= 0 && filtered[activeIdx]) {
        selectOption(filtered[activeIdx].value, true);
      } else if (filtered.length === 0 && customOptionAvailable) {
        selectOption(trimmedQuery, true);
      } else if (allowCustom && trimmedQuery && filtered.length === 0) {
        selectOption(trimmedQuery, true);
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.shiftKey) {
        commitHighlightedIfAny();
      }
      setOpen(false);
      setQuery('');
      setActiveIdx(-1);
      moveFocusOut(e.shiftKey ? 'prev' : 'next');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery('');
      setActiveIdx(-1);
      triggerRef.current?.focus();
    }
  };

  const displayLabel = selected ? selected.label : allowCustom && value ? value : '';
  const isBilty = variant === 'bilty';

  const showQuickAdd = Boolean(onQuickAdd && canQuickAdd && !disabled);

  return (
    <div ref={wrapRef} className="flex items-center gap-1.5 w-full min-w-0">
      <div className="relative flex-1 min-w-0">
        {required && (
          <input
            tabIndex={-1}
            value={value}
            onChange={() => {}}
            required
            aria-hidden="true"
            className="sr-only"
          />
        )}
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => !disabled && setOpen((v) => !v)}
          onKeyDown={handleTriggerKeyDown}
          className={`w-full flex items-center justify-between gap-2 text-left bg-white transition-all duration-150 focus:outline-none disabled:bg-slate-100 cursor-pointer ${
            isBilty
              ? `rounded-[5px] border ${
                  open
                    ? 'border-blue-600 ring-2 ring-blue-600/15 bg-blue-50/15'
                    : 'border-slate-200/90 hover:border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15'
                } px-2.5 py-1.5 min-h-[32px]`
              : `rounded-md border focus:ring-2 focus:ring-blue-600 ${
                  open ? 'border-blue-600 ring-2 ring-blue-100' : 'border-slate-300 hover:border-slate-400'
                } ${compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'}`
          }`}
        >
          <span
            className={`truncate ${
              isBilty
                ? displayLabel
                  ? 'text-[13px] leading-snug font-semibold text-slate-950 tracking-[-0.005em]'
                  : 'text-xs font-normal text-slate-300'
                : displayLabel
                ? 'text-slate-900 font-medium'
                : 'text-slate-400'
            }`}
          >
            {displayLabel || placeholder}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {allowEmpty && Boolean(value) && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                }}
                className={`p-0.5 transition-colors ${
                  isBilty ? 'text-slate-300 hover:text-slate-600' : 'text-slate-400 hover:text-slate-700'
                }`}
                title="Clear selection"
              >
                <X className="w-3 h-3" />
              </span>
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${
                open ? 'rotate-180 text-blue-600' : isBilty ? 'text-slate-300' : 'text-slate-400'
              }`}
            />
          </span>
        </button>

        {open && (
          <div
            onKeyDown={handleOpenKeyDown}
            className="absolute left-0 right-0 mt-1 z-50 bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden min-w-[220px]"
          >
            <div className="p-2 border-b border-slate-100 bg-slate-50/70">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Type 2+ chars to auto-filter..."
                  className="w-full pl-8 pr-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
              <div className="mt-1 flex items-center justify-between text-[10px] px-0.5">
                {trimmedQuery.length === 1 ? (
                  <span className="text-amber-700 font-medium">
                    Type 1 more character to auto-filter ({options.length} total)
                  </span>
                ) : isAutoFiltering ? (
                  <span className="text-blue-700 font-medium">
                    Showing {filtered.length} filtered match{filtered.length === 1 ? '' : 'es'}
                  </span>
                ) : (
                  <span className="text-slate-500">
                    Auto-filters after 2 characters · {options.length} available
                  </span>
                )}
                <span className="text-slate-400 hidden sm:inline">↑↓ Tab / Enter</span>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {customOptionAvailable && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => selectOption(trimmedQuery, true)}
                  className={`w-full text-left px-3 py-2 text-xs flex items-center gap-1.5 font-medium cursor-pointer ${
                    filtered.length === 0
                      ? 'bg-blue-100 text-blue-950 ring-1 ring-inset ring-blue-300'
                      : 'bg-blue-50/60 hover:bg-blue-100/70 text-blue-800'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Use custom value: &ldquo;{trimmedQuery}&rdquo;</span>
                </button>
              )}

              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  No matching records found for &ldquo;{trimmedQuery}&rdquo;
                </div>
              ) : (
                filtered.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isActive = idx === activeIdx;
                  return (
                    <button
                      key={opt.value}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      tabIndex={-1}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => selectOption(opt.value, true)}
                      className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-blue-100/90 text-blue-950 ring-1 ring-inset ring-blue-300'
                          : isSelected
                          ? 'bg-blue-50 text-blue-900'
                          : 'text-slate-800 hover:bg-blue-50/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{opt.label}</div>
                        {opt.subLabel && (
                          <div className="text-[11px] text-slate-500 truncate">{opt.subLabel}</div>
                        )}
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-blue-700 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {showQuickAdd && (
        <button
          type="button"
          tabIndex={-1}
          title={quickAddTitle}
          aria-label={quickAddTitle}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const q = trimmedQuery || undefined;
            setOpen(false);
            onQuickAdd?.(q);
          }}
          className={`no-print shrink-0 inline-flex items-center justify-center transition-colors cursor-pointer ${
            isBilty
              ? 'w-[30px] h-[30px] rounded-[5px] border border-slate-200/90 bg-slate-50/80 text-slate-400 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700'
              : `rounded-md border border-slate-300 bg-slate-50 text-blue-700 hover:bg-blue-50 hover:border-blue-400 hover:text-blue-800 ${
                  compact ? 'w-[30px] h-[30px]' : 'w-[34px] h-[34px]'
                }`
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
