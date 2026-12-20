import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`bg-surface border border-line rounded-xl ${className}`}>
      {children}
    </div>
  );
}

export function PrimaryButton({
  children,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-forest-900 hover:bg-forest-800 active:scale-[0.99] transition-colors transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-900 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${className}`}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2.5 rounded-lg text-sm font-medium text-ink bg-surface border border-line hover:bg-canvas active:scale-[0.99] transition-colors transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-900 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${className}`}
    >
      {children}
    </button>
  );
}

export function DangerButton({
  children,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-red-700 hover:bg-red-800 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${className}`}
    >
      {children}
    </button>
  );
}

export function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-line">
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-ink">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 text-sm text-ink-secondary max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex items-center gap-3 shrink-0">{action}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  primaryAction,
  secondaryAction,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  primaryAction?: ReactNode;
  secondaryAction?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-14 sm:py-16">
      <div className="w-12 h-12 rounded-xl bg-forest-50 border border-line flex items-center justify-center text-forest-900 mb-4">
        {icon}
      </div>
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <p className="mt-1.5 text-sm text-ink-secondary max-w-md leading-relaxed">
        {description}
      </p>
      {(primaryAction || secondaryAction) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {primaryAction}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

export function SkeletonRow() {
  return (
    <div className="flex items-center justify-between gap-4 py-4 px-5 border-b border-line-subtle animate-pulse">
      <div className="space-y-2 flex-1">
        <div className="h-4 w-44 rounded bg-slate-200/80" />
        <div className="h-3 w-72 max-w-full rounded bg-slate-100" />
      </div>
      <div className="h-4 w-20 rounded bg-slate-200/70" />
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/40 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full sm:max-w-lg bg-surface border border-line rounded-t-2xl sm:rounded-xl overflow-hidden shadow-lg max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-line shrink-0">
          <h2 className="text-base font-semibold text-ink truncate">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-w-[40px] min-h-[40px] -mr-2 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-canvas transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-6 py-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function Toast({
  message,
  tone = 'success',
  onDismiss,
}: {
  message: string | null;
  tone?: 'success' | 'error';
  onDismiss: () => void;
}) {
  if (!message) return null;
  return (
    <div className="fixed bottom-20 md:bottom-6 right-4 left-4 sm:left-auto z-50 flex items-center justify-between gap-4 sm:max-w-sm px-4 py-3 rounded-lg bg-surface border border-line shadow-md text-sm">
      <span className={tone === 'error' ? 'text-red-700 font-medium' : 'text-forest-900 font-medium'}>
        {message}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="text-ink-muted hover:text-ink p-1"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
