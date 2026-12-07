import { useSyncExternalStore } from "react";

// Hash routes need no server rules and no router library.
const subscribe = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};

export const useRoute = () => useSyncExternalStore(subscribe, () => window.location.hash.slice(1) || "/");
