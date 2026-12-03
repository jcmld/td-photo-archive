import { createContext, useCallback, useContext, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes,
  type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Icon } from './Icons';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({ variant = 'secondary', icon, className, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; icon?: string }) {
  const styles: Record<BtnVariant, string> = {
    primary: 'bg-gold text-bg font-semibold hover:brightness-110',
    secondary: 'border border-line bg-card text-text hover:border-gold/60',
    ghost: 'text-muted hover:text-text hover:bg-white/5',
    danger: 'border border-red-900/70 bg-red-950/40 text-red-200 hover:bg-red-900/50',
  };
  return (
    <button type="button" className={cx('inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-40', styles[variant], className)} {...rest}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, active, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string; label: string; active?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={active}
      className={cx('rounded-md p-2 transition hover:bg-white/5 disabled:opacity-30', active ? 'text-gold' : 'text-muted hover:text-text', className)} {...rest}>
      <Icon name={icon} size={18} />
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-lg border border-line bg-card', className)}>{children}</div>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-wide text-text">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block text-sm', className)}>
      <span className="mb-1 block text-xs font-medium uppercase tracking-wider text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const inputCls = 'w-full rounded-md border border-line bg-bg2 px-3 py-2 text-sm text-text placeholder:text-muted/60 focus:border-gold focus:outline-none';
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, p.className)} />;
export const TextArea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={3} {...p} className={cx(inputCls, p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, 'pr-8', p.className)} />;

export function Badge({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'gold' | 'warn' | 'ok' | 'danger'; title?: string }) {
  const t = {
    neutral: 'border-line text-muted', gold: 'border-gold/50 text-gold', warn: 'border-amber-700/60 text-amber-300',
    ok: 'border-emerald-800/60 text-emerald-300', danger: 'border-red-800/60 text-red-300',
  }[tone];
  return <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] leading-none', t)}>{children}</span>;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-gold" />
      {label}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line px-6 py-12 text-center">
      <p className="font-medium text-text">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose(): void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:items-center" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        className={cx('w-full rounded-lg border border-line bg-bg2 shadow-2xl', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Stars({ value }: { value?: number | null }) {
  if (value === null || value === undefined || value <= 0) return null;
  return <span className="text-[11px] tracking-tight text-gold" title={`Lightroom rating ${value}`}>{'★'.repeat(value)}</span>;
}

// ---------------------------------------------------------------- toasts
interface Toast { id: number; text: string; tone: 'ok' | 'error' | 'info' }
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 8000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={cx('pointer-events-auto max-w-sm rounded-md border px-4 py-2 text-sm shadow-lg',
            t.tone === 'error' ? 'border-red-800 bg-red-950 text-red-100' : t.tone === 'info' ? 'border-line bg-card text-text' : 'border-gold/40 bg-card text-text')}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null; loading: boolean; reload(): void } {
  const [state, setState] = useState<{ data?: T; error: string | null; loading: boolean }>({ error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then((data) => alive && setState({ data, error: null, loading: false }), (e) => alive && setState({ error: (e as Error).message, loading: false }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data: state.data, error: state.error, loading: state.loading, reload: () => setN((x) => x + 1) };
}

export function formatBytes(n: number): string {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

/** Formats a capture time in the offset it was recorded in (or as recorded, if no offset). */
export function formatCapture(iso?: string | null, opts: { time?: boolean } = { time: true }): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  const d = new Date(iso);
  if (!m || isNaN(d.getTime())) return iso;
  // Show wall-clock time as recorded by the camera, not converted to the viewer's zone.
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}`;
  return opts.time ? `${date}, ${m[4]}:${m[5]}` : date;
}

/** Postgres returns timestamptz in UTC; re-apply the recorded offset for display. */
export function captureIso(p: { capture_at?: string | null; capture_at_corrected?: string | null; metadata?: Record<string, any> }): string | null {
  const iso = p.capture_at_corrected ?? p.capture_at;
  if (!iso) return null;
  const off: string | undefined = p.metadata?.exif?.offset_time_original;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  let mins = 0;
  if (off && /^[+-]\d{2}:\d{2}$/.test(off)) mins = (off[0] === '-' ? -1 : 1) * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6)));
  const local = new Date(d.getTime() + mins * 60000);
  return local.toISOString().replace('Z', off ?? '');
}

export function formatDateRange(a?: string | null, b?: string | null) {
  if (!a) return '';
  const f = (s: string) => formatCapture(`${s}T00:00`, { time: false });
  return b && b !== a ? `${f(a)} – ${f(b)}` : f(a);
}

/** System timestamps (imported, changed) in the viewer's own time zone. */
export function formatLocal(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** "Canon" + "Canon EOS R5" -> "Canon EOS R5" */
export function cameraName(make?: string | null, model?: string | null): string {
  if (!model) return make ?? '';
  if (!make || model.toLowerCase().startsWith(make.toLowerCase().split(' ')[0])) return model;
  return `${make} ${model}`;
}
