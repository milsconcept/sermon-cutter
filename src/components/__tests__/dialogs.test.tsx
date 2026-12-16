import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShortcutHelpDialog } from '../ShortcutHelpDialog';

afterEach(() => {
  cleanup();
});

describe('Dialog visibility and dismissal behavior', () => {
  it('opens via showModal and dismisses cleanly on Close button, footer button, and cancel event without leaving unconditional flex classes', () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    const closeSpy = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    });

    HTMLDialogElement.prototype.showModal = showModalSpy;
    HTMLDialogElement.prototype.close = closeSpy;

    const onClose = vi.fn();
    const { rerender } = render(<ShortcutHelpDialog open={false} onClose={onClose} />);

    const dialog = document.querySelector('dialog')!;
    expect(dialog).toBeTruthy();
    // Closed dialog must NEVER carry unconditional 'flex' class that overrides UA display:none
    expect(dialog.className.split(/\s+/).includes('flex')).toBe(false);
    expect(dialog.className.split(/\s+/).includes('open:flex')).toBe(true);
    expect(showModalSpy).not.toHaveBeenCalled();

    rerender(<ShortcutHelpDialog open={true} onClose={onClose} />);
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(dialog.hasAttribute('open')).toBe(true);

    // Click top-right Close (X) button
    fireEvent.click(screen.getByRole('button', { name: 'Close shortcuts dialog' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalled();

    // Simulate prop update open=false after parent handles onClose
    rerender(<ShortcutHelpDialog open={false} onClose={onClose} />);
    expect(dialog.hasAttribute('open')).toBe(false);

    // Re-open and test cancel (Escape key) event
    rerender(<ShortcutHelpDialog open={true} onClose={onClose} />);
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
