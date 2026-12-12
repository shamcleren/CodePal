import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Use the browser's focus trap and restore focus to the invoking control on close. */
export function WorkspaceDialog({ className, label, onDismiss, children }: {
  className: string;
  label: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className={className} aria-label={label}
      onCancel={(event) => { event.preventDefault(); onDismiss(); }}
      onClick={(event) => {
        if (event.target !== ref.current) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onDismiss();
      }}>
      {children}
    </dialog>
  );
}
