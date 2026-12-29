import { Component, type ErrorInfo, type ReactNode } from "react";

interface EditorBoundaryProps {
  children: ReactNode;
  /** Shown in the fallback so the user knows what failed, not just that something did. */
  what: string;
  /** Offered as the way out — "Markdown source" in the note editor's case. */
  fallbackHint?: string;
}

interface EditorBoundaryState {
  message: string | null;
}

/**
 * Stops one broken editor from taking the whole window with it.
 *
 * Found by F1.1's own walkthrough: Home's Enter creates a note and opens it,
 * and opening a *rich* note throws
 * `Cannot read properties of undefined (reading 'getMarkdown')` inside
 * `RichEditor` — `tiptap-markdown@0.9` is a Tiptap **2** extension and this
 * app runs `@tiptap/*@3.31`, so `editor.storage.markdown` is not there. React
 * unmounts the tree on an uncaught render error, which is why the symptom is
 * a blank app rather than a broken panel.
 *
 * F1.2 fixed the cause: the rich editor is now CodeMirror editing the
 * Markdown text directly (RichEditor.tsx), with no serialiser to mismatch.
 * The boundary stays for the blast radius: a failing editor is a panel that
 * says so, with the rest of the app still running and the note's text still
 * reachable through the Markdown view.
 */
export default class EditorBoundary extends Component<EditorBoundaryProps, EditorBoundaryState> {
  state: EditorBoundaryState = { message: null };

  static getDerivedStateFromError(error: unknown): EditorBoundaryState {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // The console is where this
    // lands — which is what the debug port reads during a walkthrough.
    console.error(`pinlo: ${this.props.what} failed`, error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div
        role="alert"
        className="flex flex-col gap-2 rounded-lg border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-4 py-3 text-sm"
      >
        <p className="font-medium">{this.props.what} could not be opened.</p>
        {this.props.fallbackHint && <p className="opacity-80">{this.props.fallbackHint}</p>}
        <p className="font-mono text-xs opacity-70">{this.state.message}</p>
      </div>
    );
  }
}
