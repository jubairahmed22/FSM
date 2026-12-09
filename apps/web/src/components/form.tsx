import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

/** Labelled field with inline error and hint (PRD 13.4); errors are announced via aria-describedby. */
export function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label font-medium text-primary">
        {label}
      </label>
      {children}
      {hint && !error ? (
        <p id={`${id}-hint`} className="text-caption text-secondary">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-caption font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const control =
  'h-10 rounded-md border border-border-strong bg-surface px-3 text-body text-primary placeholder:text-secondary aria-[invalid=true]:border-danger';

export function TextInput({
  id,
  error,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { id: string; error?: string; hint?: string }) {
  return (
    <input
      id={id}
      name={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
      className={control}
      {...props}
    />
  );
}

export function Select({
  id,
  error,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { id: string; error?: string }) {
  return (
    <select
      id={id}
      name={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      className={control}
      {...props}
    >
      {children}
    </select>
  );
}

export function PrimaryButton({
  children,
  pending,
  ...props
}: { children: ReactNode; pending?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending || undefined}
      className="inline-flex h-10 items-center justify-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover disabled:cursor-wait disabled:opacity-70"
      {...props}
    >
      {children}
    </button>
  );
}

export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-danger/40 bg-danger-subtle px-3 py-2 text-label text-danger"
    >
      {children}
    </div>
  );
}
