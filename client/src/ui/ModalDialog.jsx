import React, { useEffect, useId, useRef } from 'react';

function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  const list = container.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  return Array.from(list);
}

export default function ModalDialog({
  open,
  title,
  description = '',
  busy = false,
  onClose,
  titleId,
  maxWidth,
  children
}) {
  const generatedId = useId();
  const resolvedTitleId = titleId || `ui-modal-${generatedId}`;
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  onCloseRef.current = onClose;
  busyRef.current = busy;

  // Capture trigger focus before React commit-phase autoFocus moves activeElement inside the dialog.
  if (open && !wasOpenRef.current) {
    previousFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null;
  }
  wasOpenRef.current = Boolean(open);

  useEffect(() => {
    if (!open) return undefined;

    const alreadyFocusedInside =
      typeof document !== 'undefined' &&
      dialogRef.current &&
      typeof dialogRef.current.contains === 'function' &&
      dialogRef.current.contains(document.activeElement);

    if (!alreadyFocusedInside) {
      const focusable = getFocusableElements(dialogRef.current);
      if (focusable.length > 0 && typeof focusable[0].focus === 'function') {
        focusable[0].focus();
      }
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !busyRef.current) {
        onCloseRef.current?.();
        return;
      }
      if (e.key === 'Tab') {
        const items = getFocusableElements(dialogRef.current);
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus?.();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus?.();
        }
      }
    };

    const target = typeof document !== 'undefined' ? document : null;
    target?.addEventListener('keydown', handleKeyDown);
    return () => {
      target?.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
        previousFocusRef.current.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="ui-modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!busy) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        className="ui-modal"
        style={maxWidth ? { width: `min(${maxWidth}, 100%)` } : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={resolvedTitleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ui-modal-header">
          <div id={resolvedTitleId} className="ui-modal-title">{title}</div>
          {description ? <div className="ui-modal-desc">{description}</div> : null}
        </div>
        {children}
      </div>
    </div>
  );
}
