import { AsyncLocalStorage } from 'node:async_hooks';

type TransactionRunner = {
  transaction: (
    callback: (context: { onCommit: (task: () => unknown) => void }) => unknown
  ) => Promise<unknown>;
};

type Detach = <R>(task: () => R) => R;

/**
 * Returns a function that runs a task once the current database transaction has committed
 * (at once when there is none). The Content Manager publishes inside its own transaction, so
 * work started from a document middleware must wait for it, as Strapi's own entry events do.
 *
 * The task runs in the async context captured here, outside every request and transaction,
 * so its queries never join the transaction that just ended. Create it at startup.
 * The task must handle its own errors: older Strapi versions do not wait for commit hooks.
 */
export const createAfterCommit = (db: TransactionRunner) => {
  const snapshot = (AsyncLocalStorage as unknown as { snapshot?: () => Detach }).snapshot;
  const detach: Detach = typeof snapshot === 'function' ? snapshot() : (task) => task();

  return async (task: () => Promise<void>): Promise<void> => {
    await db.transaction(({ onCommit }) => {
      onCommit(() => detach(task));
    });
  };
};
