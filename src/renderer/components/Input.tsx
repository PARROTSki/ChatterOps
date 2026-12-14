import clsx from 'clsx';
import { ChevronDown, Eye, EyeOff, type LucideIcon } from 'lucide-react';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';

/** The look shared by text fields, selects and text areas. */
export const controlClass =
  'w-full rounded-control border border-border bg-surface text-text placeholder:text-text-3 ' +
  'transition-[border-color,box-shadow] duration-150 hover:border-border-strong ' +
  'focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/20 focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/20';

export interface FieldProps {
  label?: ReactNode;
  /** A short help line under the field. */
  hint?: ReactNode;
  /** What's wrong, in words (replaces the hint). */
  error?: ReactNode;
  htmlFor?: string;
  /** Right of the label, e.g. a "Copy" link. */
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A label, the control, and a hint or an error under it. */
export function Field({ label, hint, error, htmlFor, aside, className, children }: FieldProps) {
  return (
    <div className={clsx('flex flex-col gap-1.5', className)}>
      {label || aside ? (
        <div className="flex items-baseline justify-between gap-3">
          {label ? (
            <label htmlFor={htmlFor} className="text-[13px] font-medium text-text">
              {label}
            </label>
          ) : (
            <span />
          )}
          {aside}
        </div>
      ) : null}
      {children}
      {error ? (
        <p id={htmlFor ? `${htmlFor}-message` : undefined} role="alert" className="text-xs text-danger-ink">
          {error}
        </p>
      ) : hint ? (
        <p id={htmlFor ? `${htmlFor}-message` : undefined} className="text-xs text-text-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

type Size = 'sm' | 'md' | 'lg';
const HEIGHT: Record<Size, string> = { sm: 'h-8 text-[13px]', md: 'h-9 text-sm', lg: 'h-11 text-[15px]' };

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  aside?: ReactNode;
  icon?: LucideIcon;
  /** Something inside the field on the right (a button). */
  trailing?: ReactNode;
  size?: Size;
  /** Classes for the wrapping Field. */
  fieldClassName?: string;
}

export function Input({
  label,
  hint,
  error,
  aside,
  icon: Icon,
  trailing,
  size = 'md',
  id,
  className,
  fieldClassName,
  ...rest
}: InputProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const input = (
    <div className="relative">
      {Icon ? (
        <Icon size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-3" />
      ) : null}
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${inputId}-message` : undefined}
        className={clsx(controlClass, HEIGHT[size], Icon ? 'pl-9' : 'pl-3', trailing ? 'pr-10' : 'pr-3', className)}
        {...rest}
      />
      {trailing ? <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div> : null}
    </div>
  );
  if (!label && !hint && !error && !aside) return input;
  return (
    <Field label={label} hint={hint} error={error} aside={aside} htmlFor={inputId} className={fieldClassName}>
      {input}
    </Field>
  );
}

/** A password field with a show / hide eye. */
export function PasswordInput(props: Omit<InputProps, 'type' | 'trailing'>) {
  const [shown, setShown] = useState(false);
  return (
    <Input
      {...props}
      type={shown ? 'text' : 'password'}
      autoComplete={props.autoComplete ?? 'current-password'}
      spellCheck={false}
      trailing={
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          className="inline-flex size-8 items-center justify-center rounded-lg text-text-3 transition-colors hover:bg-surface-2 hover:text-text"
        >
          {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
        </button>
      }
    />
  );
}

export interface TextareaProps extends ComponentProps<'textarea'> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  fieldClassName?: string;
}

export function Textarea({ label, hint, error, id, className, fieldClassName, rows = 3, ...rest }: TextareaProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const area = (
    <textarea
      id={inputId}
      rows={rows}
      aria-invalid={error ? true : undefined}
      aria-describedby={error || hint ? `${inputId}-message` : undefined}
      className={clsx(controlClass, 'resize-y px-3 py-2 text-sm leading-relaxed', className)}
      {...rest}
    />
  );
  if (!label && !hint && !error) return area;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={inputId} className={fieldClassName}>
      {area}
    </Field>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<ComponentProps<'select'>, 'onChange' | 'size'> {
  options: SelectOption[];
  onChange?: (value: string) => void;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  size?: Size;
  fieldClassName?: string;
}

/** The system's own drop-down list, dressed like the other fields. */
export function Select({ options, onChange, label, hint, error, size = 'md', id, className, fieldClassName, ...rest }: SelectProps) {
  const auto = useId();
  const selectId = id ?? auto;
  const select = (
    <div className={clsx('relative', className)}>
      <select
        id={selectId}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange?.(e.target.value)}
        className={clsx(controlClass, HEIGHT[size], 'cursor-pointer appearance-none pr-9 pl-3')}
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown size={16} aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-text-3" />
    </div>
  );
  if (!label && !hint && !error) return select;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={selectId} className={fieldClassName}>
      {select}
    </Field>
  );
}
