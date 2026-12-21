'use client';

import { useEffect } from 'react';

/**
 * Dialogs here are React components that remove their `<dialog>` when they close. Removing an
 * open dialog, unlike `close()`, leaves keyboard focus on the page body, so a keyboard or screen
 * reader user is thrown back to the top. This remembers the last thing focused outside a dialog
 * and puts focus back on it once the last open dialog is gone.
 */
export function DialogFocusReturn() {
  useEffect(() => {
    let opener: HTMLElement | null = null;
    const onFocus = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof HTMLElement && !target.closest('dialog')) opener = target;
    };
    const removedDialog = (records: MutationRecord[]) =>
      records.some((r) =>
        Array.from(r.removedNodes).some(
          (n) => n instanceof Element && (n.matches('dialog') || n.querySelector('dialog')),
        ),
      );
    const observer = new MutationObserver((records) => {
      if (!removedDialog(records)) return;
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        const active = document.activeElement;
        if ((!active || active === document.body) && opener?.isConnected) {
          opener.focus({ preventScroll: true });
        }
      });
    });
    document.addEventListener('focusin', onFocus);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('focusin', onFocus);
      observer.disconnect();
    };
  }, []);
  return null;
}
