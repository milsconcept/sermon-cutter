import { useEffect, type RefObject } from 'react';

/**
 * Syncs native <dialog> showModal()/close() state and adds a Safari light-dismiss pointer fallback
 * when native closedby="any" is unsupported.
 */
export function useDialogLightDismiss(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  onClose: () => void,
): void {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [dialogRef, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      if (!dialog.open) return;
      pressedOutside = e.target === dialog && isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (!dialog.open) return;
      if (pressedOutside && e.target === dialog && isOutside(e)) {
        dialog.close();
        onClose();
      }
      pressedOutside = false;
    };

    const onCancel = (e: Event) => {
      e.preventDefault();
      dialog.close();
      onClose();
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    dialog.addEventListener('cancel', onCancel);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
      dialog.removeEventListener('cancel', onCancel);
    };
  }, [dialogRef, onClose]);
}
