import type { ReactNode } from 'react';

export interface InspectorSubTab<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  /** Small dot to show the tab has active settings (e.g. keyframes present). */
  dot?: boolean;
}

/**
 * Sub-tab strip shown under the "Inspector" tab when an item is selected. Sticks to the top of the
 * scrolling panel so you can switch sections without scrolling back up.
 */
export function InspectorSubTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: Array<InspectorSubTab<T>>;
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div className="sticky -top-3.5 z-20 -mx-3.5 -mt-3.5 mb-1 px-3.5 pt-2.5 pb-2 bg-[#131316]/95 backdrop-blur border-b border-white/[0.06]">
      <div role="tablist" aria-label={label} className="flex flex-wrap gap-1">
        {tabs.map((t) => {
          const active = t.id === value;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(t.id)}
              className={`relative inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors ${
                active
                  ? 'bg-[#FF6B2B] text-[#140803] shadow-sm'
                  : 'bg-[#0B0B0D] border border-white/[0.06] text-[#A1A1AA] hover:text-white hover:bg-[#1F1F24]'
              }`}
            >
              {t.icon}
              {t.label}
              {t.dot && !active && (
                <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-[#FF6B2B]" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
