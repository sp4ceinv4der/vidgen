import { useState } from "react";

/** Runs a change, keeps the buttons off meanwhile, reports a refusal and reloads. */
export function useAction(reload: () => unknown) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  async function run(change: () => Promise<unknown>) {
    setBusy(true);
    setFailure(undefined);
    try {
      await change();
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    await reload();
    setBusy(false);
  }
  return { busy, failure, run };
}
