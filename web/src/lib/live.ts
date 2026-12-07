import { useEffect, useRef, useState } from "react";
import { API, type JobUpdate } from "../../../src/server/contract.ts";

export type Connection = "connecting" | "live" | "offline";
type Listener = (update?: JobUpdate) => void;

const listeners = new Set<Listener>();

/** Opens the one live stream of the application and reports its state. */
export function useConnection(): Connection {
  const [connection, setConnection] = useState<Connection>("connecting");
  useEffect(() => {
    const source = new EventSource(`${API}/events`);
    source.onopen = () => {
      setConnection("live");
      // Anything may have changed while disconnected.
      for (const listener of listeners) listener();
    };
    source.onerror = () => setConnection("offline");
    source.onmessage = (message) => {
      const update = JSON.parse(message.data) as JobUpdate;
      for (const listener of listeners) listener(update);
    };
    return () => source.close();
  }, []);
  return connection;
}

export function useJobUpdates(onUpdate: Listener): void {
  const latest = useRef(onUpdate);
  latest.current = onUpdate;
  useEffect(() => {
    const listener: Listener = (update) => latest.current(update);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
}
