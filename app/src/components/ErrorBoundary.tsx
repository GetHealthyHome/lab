import { Component, type ReactNode } from "react";
import SetupProblem from "./SetupProblem";

/** Catches a crash anywhere in the app and shows a message instead of a blank page. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    return this.state.error ? <SetupProblem error={this.state.error.message} /> : this.props.children;
  }
}
