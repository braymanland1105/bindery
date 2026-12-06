import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null };

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Bindery crashed', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page page--narrow" style={{ paddingTop: 80 }}>
        <div className="empty" style={{ padding: 44 }}>
          <span className="icon" style={{ fontSize: 52, color: 'var(--error)' }}>error</span>
          <h3>Something snagged.</h3>
          <p>
            Bindery hit an unexpected error while drawing this screen. Your files never left the browser. Reload
            the app and try again.
          </p>
          <button className="btn btn--filled" type="button" onClick={() => window.location.reload()}>
            <span className="icon">refresh</span>
            Reload Bindery
          </button>
        </div>
      </div>
    );
  }
}
