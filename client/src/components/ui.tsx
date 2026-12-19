import {
  forwardRef,
  useEffect,
  type ButtonHTMLAttributes,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X,
} from 'lucide-react';
import { cn } from '../lib/cn';

/* ------------------------------------------------------------------ */
/* Button                                                              */
/* ------------------------------------------------------------------ */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: 'btn-sm',
  md: 'btn-md',
  lg: 'btn-lg',
  icon: 'btn-icon',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading = false, icon, className, children, disabled, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      className={cn('btn', VARIANT_CLASS[variant], SIZE_CLASS[size], className)}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

/* ------------------------------------------------------------------ */
/* Spinner                                                             */
/* ------------------------------------------------------------------ */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-5 w-5 animate-spin text-brand-300', className)} />;
}

/* ------------------------------------------------------------------ */
/* Badge                                                               */
/* ------------------------------------------------------------------ */

export type BadgeTone = 'neutral' | 'brand' | 'green' | 'red' | 'amber' | 'cyan';

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: 'border-white/10 bg-white/[0.05] text-ink-200',
  brand: 'border-brand-400/30 bg-brand-500/15 text-brand-200',
  green: 'border-emerald-400/25 bg-emerald-500/12 text-emerald-200',
  red: 'border-rose-400/25 bg-rose-500/12 text-rose-200',
  amber: 'border-amber-400/25 bg-amber-500/12 text-amber-200',
  cyan: 'border-cyan-400/25 bg-cyan-500/12 text-cyan-200',
};

export function Badge({
  children,
  tone = 'neutral',
  className,
  icon,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
  icon?: ReactNode;
}) {
  return (
    <span className={cn('chip', TONE_CLASS[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* ProgressBar                                                         */
/* ------------------------------------------------------------------ */

export function ProgressBar({
  value,
  tone = 'brand',
  className,
  animated = true,
}: {
  value: number;
  tone?: 'brand' | 'green' | 'amber';
  className?: string;
  animated?: boolean;
}) {
  const clamped = Math.min(100, Math.max(0, value));
  const toneClass =
    tone === 'green'
      ? 'from-emerald-400 to-cyan-300'
      : tone === 'amber'
        ? 'from-amber-400 to-orange-400'
        : 'from-brand-500 via-brand-400 to-cyan-400';
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <div
        className={cn(
          'h-full rounded-full bg-gradient-to-r transition-[width] duration-500 ease-out',
          toneClass,
          animated && clamped > 0 && clamped < 100 && 'relative overflow-hidden',
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Callout                                                             */
/* ------------------------------------------------------------------ */

type CalloutTone = 'info' | 'warn' | 'error' | 'success';

const CALLOUT_STYLE: Record<CalloutTone, { box: string; icon: typeof Info }> = {
  info: { box: 'border-brand-400/20 bg-brand-500/[0.08] text-brand-100', icon: Info },
  warn: { box: 'border-amber-400/25 bg-amber-500/[0.08] text-amber-100', icon: AlertTriangle },
  error: { box: 'border-rose-400/25 bg-rose-500/[0.08] text-rose-100', icon: AlertCircle },
  success: { box: 'border-emerald-400/25 bg-emerald-500/[0.08] text-emerald-100', icon: CheckCircle2 },
};

export function Callout({
  tone = 'info',
  title,
  children,
  className,
  action,
}: {
  tone?: CalloutTone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  const style = CALLOUT_STYLE[tone];
  const Icon = style.icon;
  return (
    <div className={cn('flex gap-3 rounded-xl border p-3.5 text-sm', style.box, className)} role={tone === 'error' ? 'alert' : undefined}>
      <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 opacity-90" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn('text-[13px] leading-relaxed opacity-90', title ? 'mt-0.5' : null)}>{children}</div> : null}
        {action ? <div className="mt-2.5">{action}</div> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Toggle (switch)                                                     */
/* ------------------------------------------------------------------ */

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={cn('flex items-start justify-between gap-3', disabled ? 'opacity-50' : 'cursor-pointer')}>
      {label || description ? (
        <span className="min-w-0">
          {label ? <span className="block text-sm font-medium text-ink-100">{label}</span> : null}
          {description ? <span className="mt-0.5 block text-xs leading-relaxed text-ink-400">{description}</span> : null}
        </span>
      ) : null}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : 'Toggle'}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition duration-200',
          checked
            ? 'border-brand-400/50 bg-brand-500 shadow-[0_0_18px_-4px_rgba(124,92,255,0.9)]'
            : 'border-white/10 bg-white/[0.08]',
        )}
      >
        <span
          className={cn(
            'absolute top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full bg-white shadow transition-all duration-200',
            checked ? 'left-[22px]' : 'left-[2px]',
          )}
        />
      </button>
    </label>
  );
}

/* ------------------------------------------------------------------ */
/* Segmented control                                                   */
/* ------------------------------------------------------------------ */

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  title?: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  size = 'md',
  ariaLabel,
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
  size?: 'sm' | 'md';
  ariaLabel?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex w-full rounded-xl border border-white/[0.07] bg-ink-950/60 p-1',
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg font-semibold transition duration-150',
              size === 'sm' ? 'h-7 px-2 text-xs' : 'h-9 px-3 text-[13px]',
              active
                ? 'bg-white/[0.09] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                : 'text-ink-300 hover:text-ink-100',
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Range control                                                       */
/* ------------------------------------------------------------------ */

export function RangeControl({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  disabled,
  hint,
}: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
  format?: (value: number) => string;
  disabled?: boolean;
  hint?: ReactNode;
}) {
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-200">{label}</span>
        <span className="font-mono text-xs text-ink-300">{format ? format(value) : value}</span>
      </div>
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={typeof label === 'string' ? label : 'Range'}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ '--range-progress': `${percent}%` } as CSSProperties}
      />
      {hint ? <p className="mt-1 text-xs text-ink-400">{hint}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* EmptyState                                                          */
/* ------------------------------------------------------------------ */

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="grid h-12 w-12 place-items-center rounded-2xl border border-white/10 bg-white/[0.04] text-brand-300">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="mt-4 font-display text-base font-semibold text-ink-100">{title}</h3>
      {description ? <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-400">{description}</p> : null}
      {action ? <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ConfirmDialog                                                       */
/* ------------------------------------------------------------------ */

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center p-4 sm:items-center" role="presentation">
      <div
        className="absolute inset-0 animate-fade-in bg-black/70 backdrop-blur-sm"
        onClick={() => {
          if (!busy) onCancel();
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="relative w-full max-w-md animate-scale-in rounded-2xl border border-white/10 bg-ink-850 p-5 shadow-panel"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="confirm-dialog-title" className="font-display text-lg font-semibold text-ink-100">
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onCancel}
            disabled={busy}
            className="grid h-8 w-8 place-items-center rounded-lg text-ink-400 transition hover:bg-white/5 hover:text-ink-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {description ? <div className="mt-2 text-sm leading-relaxed text-ink-300">{description}</div> : null}
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy} autoFocus>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page header                                                         */
/* ------------------------------------------------------------------ */

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  icon,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <p className="eyebrow mb-3">{eyebrow}</p> : null}
        <div className="flex items-center gap-3">
          {icon}
          <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-[32px] sm:leading-tight">
            {title}
          </h1>
        </div>
        {description ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-300">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
