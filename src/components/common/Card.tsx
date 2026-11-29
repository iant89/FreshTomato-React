import type { HTMLAttributes, ReactNode } from 'react';
import { Link } from './Link';

interface CardProps extends HTMLAttributes<HTMLElement> {
  elevated?: boolean;
  danger?: boolean;
  flush?: boolean;
  as?: 'section' | 'div' | 'article';
}

export function Card({ elevated, danger, flush, as: Tag = 'section', className, children, ...rest }: CardProps) {
  const cls = ['card', elevated && 'card--elevated', danger && 'card--danger', flush && 'card--flush', className]
    .filter(Boolean)
    .join(' ');
  return (
    <Tag className={cls} {...rest}>
      {children}
    </Tag>
  );
}

export function LinkCard({ to, children, label }: { to: string; children: ReactNode; label: string }) {
  return (
    <Link to={to} className="card card--link" aria-label={label}>
      {children}
    </Link>
  );
}

export function CardHead({
  label,
  title,
  desc,
  icon,
  actions,
  tight,
}: {
  label?: ReactNode;
  title?: ReactNode;
  desc?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  tight?: boolean;
}) {
  return (
    <div className={`card-head${tight ? ' card-head--tight' : ''}`}>
      <div className="grow">
        {label && (
          <div className="card-label">
            {icon}
            {label}
          </div>
        )}
        {title && <h2 className="card-title">{title}</h2>}
        {desc && <p className="card-desc">{desc}</p>}
      </div>
      {actions && <div className="flex items-center gap-8">{actions}</div>}
    </div>
  );
}

export function Row({ label, hint, children, id }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <div className="row">
      <div className="row-label" id={id}>
        <span>{label}</span>
        {hint && <span className="row-hint">{hint}</span>}
      </div>
      <div className="row-value">{children}</div>
    </div>
  );
}

export function PageHeader({
  title,
  desc,
  actions,
  breadcrumb,
}: {
  title: string;
  desc?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {breadcrumb && <nav className="breadcrumb" aria-label="Breadcrumb">{breadcrumb}</nav>}
        <h1 className="page-title">{title}</h1>
        {desc && <p className="page-desc">{desc}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Callout({
  tone = 'info',
  icon,
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`callout callout--${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      {icon}
      <div>{children}</div>
    </div>
  );
}
