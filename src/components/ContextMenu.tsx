import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  icon?: ReactNode;
  onSelect: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

/**
 * Floating viewport-clamped context menu used for right-click actions across the app.
 */
export function ContextMenu({ menu, onClose }: ContextMenuProps) {
  useEffect(() => {
    if (!menu) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-sc-context-menu]')) return;
      onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menu, onClose]);

  if (!menu || typeof document === 'undefined') return null;

  const estHeight = Math.min(420, menu.items.length * 32 + (menu.title ? 32 : 12));
  const estWidth = 224;
  const maxX = Math.max(8, (window.innerWidth || 1280) - estWidth - 8);
  const maxY = Math.max(8, (window.innerHeight || 720) - estHeight - 8);
  const left = Math.max(8, Math.min(menu.x, maxX));
  const top = Math.max(8, Math.min(menu.y, maxY));

  return createPortal(
    <div
      data-sc-context-menu
      role="menu"
      aria-label={menu.title || 'Context menu'}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: `${left}px`, top: `${top}px`, width: `${estWidth}px` }}
      className="fixed z-[9999] rounded-xl border border-white/15 bg-[#16161B]/98 backdrop-blur-md shadow-2xl py-1.5 text-xs text-[#E4E4E7] select-none"
    >
      {menu.title && (
        <div className="px-3 py-1 mb-1 border-b border-white/[0.08] text-[10px] font-semibold uppercase tracking-wider text-[#A1A1AA] truncate">
          {menu.title}
        </div>
      )}
      {menu.items.map((item) => (
        <div key={item.id}>
          {item.separatorBefore && <div className="my-1 border-t border-white/[0.08]" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors disabled:opacity-40 disabled:pointer-events-none ${
              item.danger
                ? 'text-rose-300 hover:bg-rose-500/20 hover:text-rose-200'
                : 'text-[#E4E4E7] hover:bg-[#FF6B2B]/20 hover:text-white'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0 truncate">
              {item.icon && <span className="shrink-0 opacity-85">{item.icon}</span>}
              <span className="truncate">{item.label}</span>
            </span>
            {item.shortcut && (
              <span className="text-[10px] font-mono text-[#71717A] shrink-0">{item.shortcut}</span>
            )}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
