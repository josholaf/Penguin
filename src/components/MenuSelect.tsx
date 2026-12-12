import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface MenuSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/**
 * Custom dropdown with a 16px-radius native-style menu (the OS <select>
 * popup is square and unthemeable). Used for every dropdown in the app.
 */
export function MenuSelect({
  value,
  options,
  onChange,
  ariaLabel,
  triggerClassName,
  wrapperClassName = 'relative inline-block',
  align = 'left',
  direction = 'down',
}: {
  value: string;
  options: MenuSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  triggerClassName?: string;
  wrapperClassName?: string;
  align?: 'left' | 'right';
  direction?: 'down' | 'up';
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const triggerBase = 'inline-flex cursor-pointer items-center justify-between gap-1.5';
  const triggerDefault = 'rounded-lg border border-black/10 bg-white px-2 py-2 text-[13px] dark:border-white/10 dark:bg-[#1d1f24]';

  return (
    <div
      ref={rootRef}
      className={wrapperClassName}
      onKeyDownCapture={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${triggerBase} ${triggerClassName ?? triggerDefault}`}
      >
        <span className="truncate">{selected?.label ?? value}</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute z-[95] max-h-72 w-max min-w-full max-w-[280px] overflow-y-auto rounded-2xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#23252b] ${
            direction === 'up' ? 'bottom-full mb-1.5' : 'mt-1.5'
          } ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {options.map((o) => {
            const isSelected = o.value === value;
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={o.disabled}
                title={o.label}
                onClick={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-[13px] transition-colors disabled:opacity-40 ${
                  isSelected
                    ? 'font-medium text-accent'
                    : 'text-neutral-700 hover:bg-black/[0.05] dark:text-neutral-200 dark:hover:bg-white/[0.08]'
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
