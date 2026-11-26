import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Generic modal on the native <dialog> element (focus trap + Esc built in). Content is unmounted while closed. */
export function Modal({ open, onClose, title, description, children, footer, className }: {
  open: boolean; onClose: () => void; title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode; className?: string;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={cn('w-[min(94vw,40rem)] max-h-[90vh] overflow-hidden rounded-3xl border border-border/60 bg-card p-0 text-card-foreground shadow-float', className)}>
      {open && (
        <div className="flex max-h-[90vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-border/60 px-6 py-4">
            <div><h2 className="text-base font-semibold">{title}</h2>{description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}</div>
            <button onClick={onClose} aria-label="Close" className="rounded-full bg-muted p-1.5 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
          </div>
          <div className="overflow-y-auto p-6">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-border/60 bg-muted/30 px-6 py-4">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
