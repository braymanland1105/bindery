import { create } from 'zustand';

export type ToastOptions = {
  actionLabel?: string;
  onAction?: () => void;
  timeout?: number;
  tone?: 'default' | 'error' | 'success';
};

export type Toast = ToastOptions & {
  id: number;
  message: string;
};

type PasswordState = {
  id: number;
  fileName: string;
  isRetry: boolean;
};

type ConfirmState = {
  id: number;
  title: string;
  message: string;
  okLabel: string;
  cancelLabel: string;
  danger: boolean;
};

type UiState = {
  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;
  toggleTheme: () => void;
  toasts: Toast[];
  showToast: (message: string, options?: ToastOptions) => number;
  dismissToast: (id: number) => void;
  password: PasswordState | null;
  confirm: ConfirmState | null;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
};

const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
const passwordResolvers = new Map<number, (value: string | null) => void>();
const confirmResolvers = new Map<number, (value: boolean) => void>();
let sequence = 1;

function initialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem('bindery.theme');
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.dataset.theme = saved;
      return saved;
    }
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const theme = prefersDark ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    return theme;
  } catch {
    document.documentElement.dataset.theme = 'light';
    return 'light';
  }
}

export const useUiStore = create<UiState>((set, get) => ({
  theme: initialTheme(),
  setTheme: (theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('bindery.theme', theme);
    } catch {
      /* private mode */
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#131318' : '#4c46b8');
    set({ theme });
  },
  toggleTheme: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
  toasts: [],
  showToast: (message, options = {}) => {
    const id = sequence++;
    const toast: Toast = { id, message, ...options };
    set((state) => ({ toasts: [...state.toasts.filter((item) => item.id !== id), toast] }));
    const timer = setTimeout(() => {
      get().dismissToast(id);
    }, options.timeout ?? 4200);
    toastTimers.set(id, timer);
    return id;
  },
  dismissToast: (id) => {
    const timer = toastTimers.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.delete(id);
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },
  password: null,
  confirm: null,
  helpOpen: false,
  setHelpOpen: (open) => set({ helpOpen: open })
}));

export function askPassword(fileName: string, isRetry = false): Promise<string | null> {
  const id = sequence++;
  return new Promise((resolve) => {
    passwordResolvers.set(id, resolve);
    useUiStore.setState({ password: { id, fileName, isRetry } });
  });
}

export function settlePassword(id: number, value: string | null) {
  const resolver = passwordResolvers.get(id);
  passwordResolvers.delete(id);
  useUiStore.setState({ password: null });
  resolver?.(value);
}

export function askConfirm(options: {
  title: string;
  message: string;
  okLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  const id = sequence++;
  return new Promise((resolve) => {
    confirmResolvers.set(id, resolve);
    useUiStore.setState({
      confirm: {
        id,
        title: options.title,
        message: options.message,
        okLabel: options.okLabel ?? 'Continue',
        cancelLabel: options.cancelLabel ?? 'Cancel',
        danger: !!options.danger
      }
    });
  });
}

export function settleConfirm(id: number, value: boolean) {
  const resolver = confirmResolvers.get(id);
  confirmResolvers.delete(id);
  useUiStore.setState({ confirm: null });
  resolver?.(value);
}
