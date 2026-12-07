import { Sidebar } from "./components/Sidebar.tsx";
import { useConnection } from "./lib/live.ts";
import { useRoute } from "./lib/route.ts";
import { Documentaries } from "./pages/Documentaries.tsx";
import { NotBuilt, NotFound } from "./pages/NotBuilt.tsx";
import { Script } from "./pages/Script.tsx";
import { Settings } from "./pages/Settings.tsx";

export function App() {
  const route = useRoute();
  const connection = useConnection();
  return (
    <div className="shell">
      <Sidebar route={route} connection={connection} />
      <main>
        {connection === "offline" && (
          <p className="banner" role="alert">
            Lost contact with the studio server. Reconnecting. If it stopped, run <code>npm run ui</code> again.
          </p>
        )}
        {page(route)}
      </main>
    </div>
  );
}

function page(route: string) {
  const project = /^\/project\/([\w-]+)$/.exec(route)?.[1];
  if (project) return <Script key={project} id={project} />;
  switch (route) {
    case "/":
      return <Documentaries />;
    case "/production":
      return (
        <NotBuilt title="Production" planned="Live progress, failures, cancel and resume." command="npm run cli -- jobs list" />
      );
    case "/files":
      return <NotBuilt title="Files" planned="Videos, scene clips, narration and reports, with previews." />;
    case "/settings":
      return <Settings />;
    default:
      return <NotFound />;
  }
}
