'use client';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  loading?: boolean;
  loadingText?: string;
  full?: boolean;
  children: ReactNode;
};

export function Button({ variant = 'primary', loading = false, loadingText, full = false, children, disabled, className, ...rest }: Props) {
  const classes = ['btn', `btn-${variant}`, full ? 'btn-full' : '', className].filter(Boolean).join(' ');
  return (
    <button {...rest} className={classes} disabled={disabled || loading} aria-busy={loading}>
      {loading && <span className="spinner" aria-hidden="true" />}
      <span>{loading ? (loadingText ?? children) : children}</span>
    </button>
  );
}
