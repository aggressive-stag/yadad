import { AdapterError } from "@yadad/core";
import type { Registry } from "@yadad/core";
import type { ReactNode } from "react";
import { loadFailure } from "./load-state.js";

/** What a failed read leaves behind: the message, and whether no answer came at all. */
export interface Failure {
  readonly message: string;
  readonly network: boolean;
}

export const failureOf = (error: unknown): Failure => ({
  message: error instanceof Error ? error.message : String(error),
  network: error instanceof AdapterError && error.code === "network",
});

/**
 * A read that failed. When the server could not be reached (RFC 0013 item 13) it offers to read again:
 * the connection comes back without anything else changing, and reloading the page would lose typed text.
 */
export function LoadFailure({ registry, failure, onRetry, always }: { readonly registry: Registry<ReactNode>; readonly failure: Failure; readonly onRetry: () => void; readonly always?: boolean }): ReactNode {
  const { ErrorSummary, Button } = registry.layout;
  if (!failure.network && always !== true) return <ErrorSummary errors={[loadFailure(failure.message)]} />;
  return (
    <>
      <ErrorSummary errors={[failure.network ? { ...loadFailure(failure.message, "Retry when you are back online."), code: "network" } : loadFailure(failure.message)]} />
      <Button label="Retry" type="button" variant="secondary" disabled={false} onPress={onRetry} />
    </>
  );
}
