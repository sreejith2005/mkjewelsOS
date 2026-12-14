import { Component, type ReactNode } from "react";
import { Button, Notice } from "@/components/ui";
import { isStaleLazyPageChunk } from "@/lib/lazyPage";

type Props = Readonly<{ children: ReactNode; onNavigate: (path: string) => void; resetKey?: string }>;
type State = Readonly<{ failure: "load" | "render" | null }>;

export class LazyPageErrorBoundary extends Component<Props, State> {
  override state: State = { failure: null };

  static getDerivedStateFromError(error: unknown): State {
    return { failure: isStaleLazyPageChunk(error) ? "load" : "render" };
  }

  override componentDidUpdate(previousProps: Props): void {
    if (this.state.failure && previousProps.resetKey !== this.props.resetKey) this.setState({ failure: null });
  }

  retry = (): void => {
    // React.lazy remembers its rejection, so remounting cannot retry a failed import.
    if (this.state.failure === "load") window.location.reload();
    else this.setState({ failure: null });
  };

  override render(): ReactNode {
    if (!this.state.failure) return this.props.children;
    const loadFailed = this.state.failure === "load";
    const surface = loadFailed ? "border-task-border bg-task-bg" : "border-danger/40 bg-danger/10";
    return (
      <section className={`mx-auto max-w-xl rounded-2xl border p-6 text-center ${surface}`}>
        <h1 className="font-display text-2xl text-task-text">
          {loadFailed ? "This section could not finish loading" : "This page could not be displayed"}
        </h1>
        <div className="mt-3">
          <Notice tone={loadFailed ? "task" : "danger"}>
            {loadFailed
              ? "Your session is still active. Select Retry to reload this section."
              : "JewelOS could not safely render this page. Your session is still active."}
          </Notice>
        </div>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Button onClick={this.retry} variant="secondary">Retry</Button>
          <Button onClick={() => this.props.onNavigate("/dashboard")}>Go to dashboard</Button>
        </div>
      </section>
    );
  }
}
