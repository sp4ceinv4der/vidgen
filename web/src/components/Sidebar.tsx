import { lang, LANGUAGES, setLang, t } from "../lib/i18n.ts";
import { Activity, Bot, ChartLine, Clapperboard, Folder, Settings } from "lucide-react";
import type { Connection } from "../lib/live.ts";

const LINKS = [
  { route: "/", label: t("Documentaries"), icon: Clapperboard },
  { route: "/production", label: t("Production"), icon: Activity },
  { route: "/channel", label: t("Channel"), icon: ChartLine },
  { route: "/ai", label: t("AI Workspace"), icon: Bot },
  { route: "/files", label: t("Files"), icon: Folder },
  { route: "/settings", label: t("Settings"), icon: Settings },
];

const CONNECTION = { connecting: t("Connecting"), live: t("Live updates on"), offline: t("Disconnected") };

export function Sidebar({ route, connection }: { route: string; connection: Connection }) {
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">{t("Documentary studio")}</div>
      {LINKS.map(({ route: to, label, icon: Icon }) => (
        <a key={to} href={`#${to}`} aria-current={route === to ? "page" : undefined}>
          <Icon size={18} aria-hidden />
          {label}
        </a>
      ))}
      <div className="language" role="group" aria-label="Language / Мова">
        {LANGUAGES.map((l) => (
          <button key={l.id} lang={l.id} aria-pressed={lang === l.id} onClick={() => setLang(l.id)}>
            {l.name}
          </button>
        ))}
      </div>
      <div className="connection" data-state={connection} role="status">
        {CONNECTION[connection]}
      </div>
    </nav>
  );
}
