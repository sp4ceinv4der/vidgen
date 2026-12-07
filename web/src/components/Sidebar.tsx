import { Activity, Clapperboard, Folder, Settings } from "lucide-react";
import type { Connection } from "../lib/live.ts";

const LINKS = [
  { route: "/", label: "Documentaries", icon: Clapperboard },
  { route: "/production", label: "Production", icon: Activity },
  { route: "/files", label: "Files", icon: Folder },
  { route: "/settings", label: "Settings", icon: Settings },
];

const CONNECTION = { connecting: "Connecting", live: "Live updates on", offline: "Disconnected" };

export function Sidebar({ route, connection }: { route: string; connection: Connection }) {
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">Documentary studio</div>
      {LINKS.map(({ route: to, label, icon: Icon }) => (
        <a key={to} href={`#${to}`} aria-current={route === to ? "page" : undefined}>
          <Icon size={18} aria-hidden />
          {label}
        </a>
      ))}
      <div className="connection" data-state={connection} role="status">
        {CONNECTION[connection]}
      </div>
    </nav>
  );
}
