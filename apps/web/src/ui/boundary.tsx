import { Component, type ReactNode } from "react";
import { Button } from "./button.tsx";
import { EmptyState } from "./empty-state.tsx";

/** Browsers remember that a file did not load, so only a new page can ask for it again. */
export const isLoadError = (error: Error) =>
  /dynamically imported module|importing a module script|preload css/i.test(error.message);

/** Keeps a fault in one panel from taking the others down with it. */
export class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });

  override render() {
    if (!this.state.error) return this.props.children;
    if (isLoadError(this.state.error)) {
      return (
        <EmptyState
          className="h-full"
          title="This part did not load"
          hint="Check your connection, then try again."
          action={<Button onClick={() => location.reload()}>Try again</Button>}
        />
      );
    }
    return (
      <EmptyState
        className="h-full"
        title="This part stopped working"
        hint="Your project is safe."
        action={<Button onClick={() => this.setState({ error: null })}>Try again</Button>}
      />
    );
  }
}
