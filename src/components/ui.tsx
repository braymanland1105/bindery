import { useEffect, useRef, type ReactNode } from 'react';

export function Icon({
  name,
  className = '',
  filled = false,
  style
}: {
  name: string;
  className?: string;
  filled?: boolean;
  style?: React.CSSProperties;
}) {
  return (
    <span
      aria-hidden="true"
      className={`icon ${filled ? 'icon--filled' : ''} ${className}`.trim()}
      style={style}
    >
      {name}
    </span>
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  className = '',
  filled,
  type = 'button'
}: {
  icon: string;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  filled?: boolean;
  type?: 'button' | 'submit';
}) {
  return (
    <button
      type={type}
      className={`icon-btn ${className}`.trim()}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon name={icon} filled={filled} />
    </button>
  );
}

export function SwitchRow({
  id,
  title,
  description,
  checked,
  onChange
}: {
  id: string;
  title: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="switch-row" htmlFor={id}>
      <span className="switch-row__copy">
        <b>{title}</b>
        {description ? <span>{description}</span> : null}
      </span>
      <span className="switch">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="switch__track" />
        <span className="switch__thumb" />
      </span>
    </label>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; icon?: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="segmented__button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          disabled={disabled}
        >
          {option.icon ? <Icon name={option.icon} /> : null}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  children,
  className = '',
  label
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  label: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const sync = () => {
      document.body.classList.toggle('dialog-open', !!document.querySelector('dialog[open]'));
    };
    sync();
    return () => {
      window.setTimeout(sync, 0);
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`modal ${className}`.trim()}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open ? children : null}
    </dialog>
  );
}

export function ProgressBar({
  value,
  className = '',
  label
}: {
  value: number;
  className?: string;
  label?: string;
}) {
  return (
    <div
      className={`progress ${className}`.trim()}
      role="progressbar"
      aria-label={label ?? 'Progress'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      style={{ '--progress': `${Math.max(0, Math.min(100, value))}%` } as React.CSSProperties}
    >
      <span className="progress__bar" />
    </div>
  );
}

export function ProgressRing({
  value,
  label,
  className = ''
}: {
  value: number;
  label?: string;
  className?: string;
}) {
  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.max(0, Math.min(100, value)) / 100);
  return (
    <div className={`progress-ring ${className}`.trim()} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? 'Progress'}>
      <svg viewBox="0 0 112 112">
        <circle className="progress-ring__track" cx="56" cy="56" r={radius} />
        <circle
          className="progress-ring__value"
          cx="56"
          cy="56"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="progress-ring__label">{Math.round(value)}%</span>
    </div>
  );
}
