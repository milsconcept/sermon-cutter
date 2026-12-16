import { useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useDialogLightDismiss } from '../hooks/useDialogLightDismiss';

interface ShortcutHelpDialogProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: 'Space', action: 'Play / Pause preview (or play from dashed pointer line)' },
  { keys: 'P', action: 'Skim line: preview under the mouse without moving the playhead; Play or ← / → jumps there' },
  { keys: 'K', action: 'Pause and reset speed to 1x' },
  { keys: 'L', action: 'Play / cycle shuttle speed (1x → 1.5x → 2x)' },
  { keys: 'J', action: 'Step backward 5s (or slow down speed)' },
  { keys: '← / →', action: 'Nudge playhead backward / forward by 1 word' },
  { keys: 'Shift + ← / →', action: 'Jump backward / forward 5 seconds' },
  { keys: 'I / O', action: 'Set Clip Range Start (In) / End (Out) at playhead' },
  { keys: 'S', action: 'Split selected clip at playhead' },
  { keys: 'Delete / Backspace', action: 'Delete selected clip' },
  { keys: 'Esc', action: 'Deselect active clip/cut (return to Inspector overview)' },
  { keys: 'Cmd / Ctrl + Z', action: 'Undo timeline edit' },
  { keys: 'Cmd / Ctrl + Shift + Z', action: 'Redo timeline edit' },
  { keys: '?', action: 'Show this keyboard shortcuts reference' },
];

export function ShortcutHelpDialog({ open, onClose }: ShortcutHelpDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useDialogLightDismiss(dialogRef, open, onClose);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="shortcuts-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="w-full max-w-md bg-[#12141e] text-[#f4f2eb] border border-white/15 rounded-2xl shadow-2xl open:flex open:flex-col overflow-hidden max-h-[88vh]"
      style={{ overflow: 'hidden' }}
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2">
          <Keyboard className="w-4 h-4 text-[#FF6B2B]" aria-hidden="true" />
          <h1 id="shortcuts-title" className="text-base font-semibold">
            Keyboard Shortcuts
          </h1>
        </div>
        <button
          type="button"
          onClick={() => {
            dialogRef.current?.close();
            onClose();
          }}
          aria-label="Close shortcuts dialog"
          className="p-2 rounded-lg text-[#989ab0] hover:text-white hover:bg-white/10"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-5 space-y-2 text-xs overflow-y-auto flex-1 min-h-0 sc-scroll">
        {SHORTCUTS.map((s) => (
          <div
            key={s.keys}
            className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] px-3 py-2"
          >
            <span className="text-[#d4d6e4]">{s.action}</span>
            <kbd className="shrink-0 rounded border border-white/20 bg-[#090a0f] px-2 py-0.5 font-mono text-[11px] text-[#FF6B2B]">
              {s.keys}
            </kbd>
          </div>
        ))}
      </div>

      <div className="px-5 py-3 border-t border-white/10 flex items-center justify-between text-[11px] text-[#989ab0] shrink-0">
        <span>Press Esc or click outside to close</span>
        <button
          type="button"
          onClick={() => {
            dialogRef.current?.close();
            onClose();
          }}
          className="rounded-lg bg-white/10 hover:bg-white/20 text-white px-3 py-1 font-medium"
        >
          Close
        </button>
      </div>
    </dialog>
  );
}
