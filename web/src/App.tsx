import { t } from "./lib/i18n.ts";
import { Sidebar } from "./components/Sidebar.tsx";
import { useConnection } from "./lib/live.ts";
import { useRoute } from "./lib/route.ts";
import { Documentaries } from "./pages/Documentaries.tsx";
import { Editor } from "./pages/Editor.tsx";
import { Files } from "./pages/Files.tsx";
import { NotFound } from "./pages/NotFound.tsx";
import { Packaging } from "./pages/Packaging.tsx";
import { Production } from "./pages/Production.tsx";
import { Scenes } from "./pages/Scenes.tsx";
import { Script } from "./pages/Script.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Channel } from "./pages/Channel.tsx";
import { AiWorkspace } from "./pages/AiWorkspace.tsx";

export function App() {
  const route = useRoute();
  const connection = useConnection();
  return (
    <div className="shell">
      <Sidebar route={route} connection={connection} />
      <main>
        {connection === "offline" && (
          <p className="banner" role="alert">
            {t("Lost contact with the studio server. Reconnecting. If it stopped, run")} <code>npm run ui</code>{" "}{t("again.")}
          </p>
        )}
        {page(route)}
      </main>
    </div>
  );
}

function page(route: string) {
  const [, project, tab] = /^\/project\/([\w-]+)(\/scenes|\/thumbnails|\/editor)?$/.exec(route) ?? [];
  if (project) {
    if (tab === "/thumbnails") return <Packaging key={project} id={project} />;
    if (tab === "/editor") return <Editor key={project} id={project} />;
    return tab ? <Scenes key={project} id={project} /> : <Script key={project} id={project} />;
  }
  switch (route) {
    case "/channel":
      return <Channel />;
    case "/":
      return <Documentaries />;
    case "/production":
      return <Production />;
    case "/ai":
      return <AiWorkspace />;
    case "/files":
      return <Files />;
    case "/settings":
      return <Settings />;
    default:
      return <NotFound />;
  }
}
