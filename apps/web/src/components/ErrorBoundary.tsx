import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** Shown above the error, e.g. "This chat couldn't be shown". */
  title?: string;
  /** Changing this clears the error, e.g. when the user opens another chat. */
  resetKey?: unknown;
}

interface State {
  error: Error | null;
}

/**
 * Catches a crash while rendering, so the user sees what went wrong
 * (and can copy it into a bug report) instead of a blank page.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Postbox crashed:", error, info.componentStack);
  }

  override componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <strong>{this.props.title ?? "Something went wrong"}</strong>
        <p className="muted small">Please copy the text below into a bug report.</p>
        <pre>
          {`${error.name}: ${error.message}\nbuild ${__APP_BUILD__}\n${navigator.userAgent}\n\n${error.stack ?? ""}`}
        </pre>
        <button onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}
