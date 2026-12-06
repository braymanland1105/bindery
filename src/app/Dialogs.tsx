import { useEffect, useRef, useState } from 'react';
import { Icon, Modal } from '../components/ui';
import { settleConfirm, settlePassword, useUiStore } from './uiStore';

function ToastRegion() {
  const toasts = useUiStore((state) => state.toasts);
  const dismissToast = useUiStore((state) => state.dismissToast);
  return (
    <div className="toast-region" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div className="toast" role="status" key={toast.id}>
          <span className="toast__message">{toast.message}</span>
          {toast.actionLabel && toast.onAction ? (
            <button
              type="button"
              className="toast__action"
              onClick={() => {
                dismissToast(toast.id);
                toast.onAction?.();
              }}
            >
              {toast.actionLabel}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function PasswordDialog() {
  const password = useUiStore((state) => state.password);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!password) return;
    setValue('');
    const timer = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, [password?.id]);

  return (
    <Modal
      open={!!password}
      onClose={() => password && settlePassword(password.id, null)}
      label="Unlock password-protected PDF"
    >
      {password ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!value) {
              inputRef.current?.focus();
              return;
            }
            settlePassword(password.id, value);
          }}
        >
          <div className="modal__head">
            <div>
              <h2>Password</h2>
            </div>
            <span className="modal__icon" style={{ margin: 0 }}>
              <Icon name="lock" />
            </span>
          </div>
          <div className="modal__body">
            <p className="modal__copy" style={{ marginBottom: 18 }}>
              “{password.fileName}”
            </p>
            <label className="field">
              <span className="field__label">Password</span>
              <input
                ref={inputRef}
                className="text-field"
                type="password"
                autoComplete="off"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                aria-describedby={password.isRetry ? 'password-retry' : undefined}
              />
            </label>
            {password.isRetry ? (
              <p className="banner banner--error" id="password-retry" style={{ marginTop: 12 }}>
                <Icon name="error" />
                Wrong password.
              </p>
            ) : null}
          </div>
          <div className="modal__foot">
            <button type="button" className="btn btn--text" onClick={() => settlePassword(password.id, null)}>
              Skip
            </button>
            <button className="btn btn--filled" type="submit">
              Unlock
            </button>
          </div>
        </form>
      ) : null}
    </Modal>
  );
}

function ConfirmDialog() {
  const confirm = useUiStore((state) => state.confirm);
  return (
    <Modal open={!!confirm} onClose={() => confirm && settleConfirm(confirm.id, false)} label="Confirm action">
      {confirm ? (
        <>
          <div className="modal__head">
            <div>
              <span className="eyebrow">PLEASE CONFIRM</span>
              <h2>{confirm.title}</h2>
            </div>
          </div>
          <div className="modal__body">
            <p className="modal__copy">{confirm.message}</p>
          </div>
          <div className="modal__foot">
            <button className="btn btn--text" type="button" onClick={() => settleConfirm(confirm.id, false)}>
              {confirm.cancelLabel}
            </button>
            <button
              className={`btn ${confirm.danger ? 'btn--danger' : 'btn--filled'}`}
              type="button"
              onClick={() => settleConfirm(confirm.id, true)}
            >
              {confirm.okLabel}
            </button>
          </div>
        </>
      ) : null}
    </Modal>
  );
}

function HelpDialog() {
  const open = useUiStore((state) => state.helpOpen);
  const setOpen = useUiStore((state) => state.setHelpOpen);
  return (
    <Modal open={open} onClose={() => setOpen(false)} label="How Bindery works" className="modal--wide">
      <div className="modal__head">
        <div>
          <h2>How it works</h2>
        </div>
        <button type="button" className="icon-btn" aria-label="Close help" onClick={() => setOpen(false)}>
          <Icon name="close" />
        </button>
      </div>
      <div className="modal__body">
        <div className="help-grid">
          <article className="help-tile">
            <Icon name="add_box" className="help-tile__icon" />
            <h3>Add</h3>
          </article>
          <article className="help-tile">
            <Icon name="tune" className="help-tile__icon" />
            <h3>Adjust</h3>
          </article>
          <article className="help-tile">
            <Icon name="download" className="help-tile__icon" />
            <h3>Export</h3>
          </article>
        </div>
        <p className="help-summary">
          <Icon name="shield_lock" />
          On-device. Nothing is uploaded.
        </p>
      </div>
      <div className="modal__foot">
        <button className="btn btn--filled" type="button" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
    </Modal>
  );
}

export function DialogHost() {
  return (
    <>
      <ToastRegion />
      <PasswordDialog />
      <ConfirmDialog />
      <HelpDialog />
    </>
  );
}
