import { useCallback, useEffect, useRef, useState } from "react";
import { API } from "../../../src/server/contract.ts";
import { useJobUpdates } from "./live.ts";

export interface Resource<T> {
  data?: T;
  error?: string;
  reload: () => void;
}

/** Loads an API resource and reloads it when jobs change. */
export function useResource<T>(path: string): Resource<T> {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const pending = useRef<number | undefined>(undefined);

  const reload = useCallback(async () => {
    try {
      const response = await fetch(`${API}${path}`);
      if (!response.ok) throw new Error(`The server answered ${response.status}.`);
      setState({ data: (await response.json()) as T });
    } catch (error) {
      // Keep showing what was already loaded.
      setState((previous) => ({ ...previous, error: error instanceof Error ? error.message : String(error) }));
    }
  }, [path]);

  useEffect(() => void reload(), [reload]);
  useEffect(() => () => window.clearTimeout(pending.current), []);

  // A production emits events in bursts; one reload covers a burst.
  useJobUpdates(() => {
    if (pending.current !== undefined) return;
    pending.current = window.setTimeout(() => {
      pending.current = undefined;
      void reload();
    }, 300);
  });

  return { ...state, reload };
}
