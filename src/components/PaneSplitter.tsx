import { useState, type KeyboardEvent, type PointerEvent } from 'react';

interface PaneSplitterProps {
  orientation: 'vertical' | 'horizontal';
  label: string;
  onDelta: (deltaPx: number) => void;
  onDoubleClick?: () => void;
}

/**
 * Accessible pointer + keyboard drag splitter for resizing studio workspace panes.
 */
export function PaneSplitter({
  orientation,
  label,
  onDelta,
  onDoubleClick,
}: PaneSplitterProps) {
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(true);
    let lastPos = orientation === 'vertical' ? e.clientX : e.clientY;

    const onMove = (ev: globalThis.PointerEvent) => {
      const nextPos = orientation === 'vertical' ? ev.clientX : ev.clientY;
      const delta = nextPos - lastPos;
      if (delta !== 0) {
        onDelta(delta);
        lastPos = nextPos;
      }
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 16;
    if (orientation === 'vertical') {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onDelta(-step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onDelta(step);
      }
    } else {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        onDelta(-step);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onDelta(step);
      }
    }
  };

  const isVertical = orientation === 'vertical';

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={label}
      data-dragging={dragging ? 'true' : 'false'}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      onDoubleClick={onDoubleClick}
      title={`${label} (drag or use arrow keys; double-click to reset)`}
      className={`sc-splitter group flex items-center justify-center rounded-full ${
        isVertical
          ? 'w-1.5 cursor-col-resize h-full'
          : 'h-1.5 cursor-row-resize w-full'
      }`}
    >
      <span
        aria-hidden="true"
        className={`rounded-full bg-white/[0.12] group-hover:bg-[#FF6B2B]/80 transition-colors pointer-events-none ${
          isVertical ? 'w-0.5 h-8' : 'h-0.5 w-10'
        }`}
      />
    </div>
  );
}
