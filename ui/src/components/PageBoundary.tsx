import { Component, type ErrorInfo, type ReactNode } from "react";

interface PageBoundaryProps {
  children: ReactNode;
  /** Which page this is, for the console line ("Your Notes failed"). */
  what: string;
  /** Go to Home. Absent where there is no Home (the focus, paper and New note windows). */
  onHome?: () => void;
}

interface PageBoundaryState {
  message: string | null;
}

/**
 * A page that fails to draw shows this in its place, and the rest of the
 * window keeps working (before, only the Complex editor had a
 * boundary, and a render error anywhere else blanked the whole window).
 * The words are the maintainer's choice.
 */
export default class PageBoundary extends Component<PageBoundaryProps, PageBoundaryState> {
  state: PageBoundaryState = { message: null };

  static getDerivedStateFromError(error: unknown): PageBoundaryState {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // No crash reporter yet; the console is what the debug port reads.
    console.error(`pinlo: ${this.props.what} failed`, error, info.componentStack);
  }

  private retry = () => this.setState({ message: null });

  private home = () => {
    this.props.onHome?.();
    this.setState({ message: null });
  };

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    const button =
      "rounded-lg border border-[var(--color-home-panel-line)] bg-[var(--color-surface)] px-3.5 py-1.5 text-sm text-[var(--color-ink)] hover:bg-[var(--color-surface-overlay)]";
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div
          role="alert"
          className="flex max-w-md flex-col gap-2 rounded-xl border border-[var(--color-home-panel-line)] bg-[var(--color-surface-raised)] px-5 py-4 text-[var(--color-ink)]"
        >
          <p className="font-medium">This page hit a problem.</p>
          <p className="text-sm text-[var(--color-ink-muted)]">Your notes are safe. Pinlo saves them as you write.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={button} onClick={this.retry}>
              Try again
            </button>
            {this.props.onHome && (
              <button type="button" className={button} onClick={this.home}>
                Go to Home
              </button>
            )}
          </div>
          <p className="mt-1 break-words font-mono text-xs text-[var(--color-ink-muted)]">{this.state.message}</p>
        </div>
      </div>
    );
  }
}
