import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, X } from 'lucide-react';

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

/**
 * Direct-type high-speed combobox dropdown:
 * - Click or Tab into the field and start typing immediately (no Enter needed first)
 * - Auto-filters suggestions once 2 characters are typed
 * - ArrowUp/ArrowDown navigate suggestions, Enter or Tab commits & moves smoothly to next input
 */
export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Type 2+ chars or select...',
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
  const [isTyping, setIsTyping] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selected = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const displayLabel = selected ? selected.label : allowCustom && value ? value : '';
  const trimmedQuery = isTyping ? query.trim() : '';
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
        setIsTyping(false);
        setQuery('');
        setActiveIdx(-1);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Automatically highlight the top matching option once auto-filtering triggers (2+ chars)
  useEffect(() => {
    if (!open) return;
    if (isAutoFiltering) {
      setActiveIdx(filtered.length > 0 ? 0 : -1);
    } else if (trimmedQuery.length === 1) {
      setActiveIdx(-1);
    }
  }, [open, trimmedQuery, isAutoFiltering, filtered.length]);

  useEffect(() => {
    if (open && activeIdx >= 0 && optionRefs.current[activeIdx]) {
      optionRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIdx]);

  const closeDropdown = () => {
    setOpen(false);
    setIsTyping(false);
    setQuery('');
    setActiveIdx(-1);
  };

  const selectOption = (val: string, advanceFocus = false) => {
    onChange(val);
    closeDropdown();
    if (advanceFocus && inputRef.current && wrapRef.current) {
      const nextEl = getAdjacentFocusable(inputRef.current, wrapRef.current, 'next');
      if (nextEl) nextEl.focus();
    }
  };

  const commitHighlightedIfAny = () => {
    if (activeIdx >= 0 && filtered[activeIdx]) {
      onChange(filtered[activeIdx].value);
      return true;
    }
    if (isTyping && trimmedQuery && filtered.length === 0 && allowCustom) {
      onChange(trimmedQuery);
      return true;
    }
    if (isTyping && trimmedQuery === '' && allowEmpty && value) {
      onChange('');
      return true;
    }
    return false;
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    if (disabled) return;
    setOpen(true);
    setIsTyping(false);
    setQuery('');
    const selectedIdx = value ? options.findIndex((o) => o.value === value) : -1;
    setActiveIdx(selectedIdx >= 0 && selectedIdx < 60 ? selectedIdx : -1);
    // Select text so user can immediately overwrite by typing
    requestAnimationFrame(() => {
      e.target.select();
    });
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const nextVal = e.target.value;
    setIsTyping(true);
    setQuery(nextVal);
    if (!open) setOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        const selectedIdx = value ? filtered.findIndex((o) => o.value === value) : -1;
        setActiveIdx(selectedIdx >= 0 ? selectedIdx : filtered.length > 0 ? 0 : -1);
      } else if (filtered.length > 0) {
        setActiveIdx((idx) => (idx < 0 ? 0 : Math.min(idx + 1, filtered.length - 1)));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIdx(filtered.length > 0 ? filtered.length - 1 : -1);
      } else if (filtered.length > 0) {
        setActiveIdx((idx) => (idx < 0 ? filtered.length - 1 : Math.max(idx - 1, 0)));
      }
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        if (activeIdx >= 0 && filtered[activeIdx]) {
          selectOption(filtered[activeIdx].value, true);
        } else if (allowCustom && trimmedQuery && filtered.length === 0) {
          selectOption(trimmedQuery, true);
        } else if (isAutoFiltering && filtered.length > 0) {
          selectOption(filtered[0].value, true);
        } else {
          closeDropdown();
        }
      }
    } else if (e.key === 'Tab') {
      if (open) {
        if (!e.shiftKey && (isTyping || activeIdx >= 0)) {
          commitHighlightedIfAny();
        }
        closeDropdown();
      }
      // Let browser native Tab navigation advance smoothly to the next field in one keypress!
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        closeDropdown();
      }
    }
  };

  const isBilty = variant === 'bilty';
  const showQuickAdd = Boolean(onQuickAdd && canQuickAdd && !disabled);
  const inputDisplayValue = isTyping ? query : displayLabel;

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
        <div
          className={`w-full flex items-center justify-between gap-1 bg-white dark:bg-slate-900 transition-all duration-150 ${
            disabled ? 'bg-slate-100 dark:bg-slate-800/70 opacity-75' : ''
          } ${
            isBilty
              ? `rounded-[5px] border ${
                  open
                    ? 'border-blue-600 dark:border-blue-500 ring-2 ring-blue-600/15 bg-blue-50/15 dark:bg-blue-950/25'
                    : 'border-slate-200/90 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-600/15'
                } px-2.5 py-1 min-h-[32px]`
              : `rounded-md border focus-within:ring-2 focus-within:ring-blue-600 ${
                  open
                    ? 'border-blue-600 dark:border-blue-500 ring-2 ring-blue-100 dark:ring-blue-900/40'
                    : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
                } ${compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'}`
          }`}
        >
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            disabled={disabled}
            value={inputDisplayValue}
            placeholder={placeholder}
            onFocus={handleFocus}
            onClick={() => !disabled && !open && setOpen(true)}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            className={`w-full min-w-0 bg-transparent border-0 outline-none focus:ring-0 p-0 ${
              isBilty
                ? 'text-[13px] leading-snug font-semibold text-slate-950 dark:text-slate-100 placeholder:text-xs placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500'
                : 'text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:font-normal placeholder:text-slate-400 dark:placeholder:text-slate-500'
            }`}
          />
          <span className="flex items-center gap-0.5 shrink-0">
            {allowEmpty && Boolean(value || isTyping) && !disabled && (
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                  setQuery('');
                  setIsTyping(false);
                  inputRef.current?.focus();
                }}
                className="p-0.5 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 transition-colors cursor-pointer"
                title="Clear selection"
              >
                <X className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              disabled={disabled}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={() => {
                if (disabled) return;
                if (open) {
                  closeDropdown();
                } else {
                  inputRef.current?.focus();
                  setOpen(true);
                }
              }}
              className="p-0.5 cursor-pointer"
              aria-label="Toggle options"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  open
                    ? 'rotate-180 text-blue-600 dark:text-blue-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
            </button>
          </span>
        </div>

        {open && (
          <div className="absolute left-0 right-0 mt-1 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden min-w-[220px]">
            <div className="px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between text-[10px]">
              {trimmedQuery.length === 1 ? (
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  Type 1 more char to filter ({options.length} total)
                </span>
              ) : isAutoFiltering ? (
                <span className="text-blue-700 dark:text-blue-400 font-medium">
                  {filtered.length} match{filtered.length === 1 ? '' : 'es'} for &ldquo;{trimmedQuery}&rdquo;
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  Start typing (2+ chars) · {options.length} options
                </span>
              )}
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">↑↓ Tab / Enter</span>
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {customOptionAvailable && (
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectOption(trimmedQuery, true)}
                  className={`w-full text-left px-3 py-2 text-xs flex items-center gap-1.5 font-medium cursor-pointer ${
                    filtered.length === 0
                      ? 'bg-blue-100 dark:bg-blue-950/70 text-blue-950 dark:text-blue-100 ring-1 ring-inset ring-blue-300 dark:ring-blue-700'
                      : 'bg-blue-50/60 dark:bg-blue-950/40 hover:bg-blue-100/70 dark:hover:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Use custom value: &ldquo;{trimmedQuery}&rdquo;</span>
                </button>
              )}

              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400 dark:text-slate-500">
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
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => selectOption(opt.value, false)}
                      className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-blue-100/90 dark:bg-blue-950/70 text-blue-950 dark:text-blue-100 ring-1 ring-inset ring-blue-300 dark:ring-blue-700'
                          : isSelected
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                          : 'text-slate-800 dark:text-slate-200 hover:bg-blue-50/50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{opt.label}</div>
                        {opt.subLabel && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {opt.subLabel}
                          </div>
                        )}
                      </div>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                      )}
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
            closeDropdown();
            onQuickAdd?.(q);
          }}
          className={`no-print shrink-0 inline-flex items-center justify-center transition-colors cursor-pointer ${
            isBilty
              ? 'w-[30px] h-[30px] rounded-[5px] border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800 text-slate-500 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:border-blue-300 dark:hover:border-blue-700 hover:text-blue-700 dark:hover:text-blue-300'
              : `rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:border-blue-400 dark:hover:border-blue-600 hover:text-blue-800 dark:hover:text-blue-300 ${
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
