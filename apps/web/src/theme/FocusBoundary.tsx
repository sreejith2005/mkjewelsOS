import { Component, type ReactNode } from "react";

type Props = Readonly<{ children: ReactNode; onFailure: () => void; fallback?: ReactNode }>;
type State = Readonly<{ failed: boolean }>;

/**
 * Wraps Focus-only views. If one cannot load or render, this device falls
 * back to Classic for the current revision (InterfaceProvider), so a phone
 * with a broken download never gets stuck and nobody else is affected. The
 * fallback shows for the moment before Classic replaces it.
 */
export class FocusBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onFailure();
  }

  override render(): ReactNode {
    if (this.state.failed) return this.props.fallback ?? null;
    return this.props.children;
  }
}
