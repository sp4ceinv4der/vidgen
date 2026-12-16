import { studioLifecycle } from "./lifecycle.ts";
import { runManaged, runTunnel, servicePort } from "./service.ts";
import type { Service } from "./control.ts";

const service = process.argv[2] as Service;
const id = process.argv[3]!;
const port = servicePort(service);

try {
  await runManaged(service, id, port, async () => {
    switch (service) {
      case "studio": {
        const { build } = await import("vite");
        await build({ root: "web", envDir: false });
        if (!studioLifecycle()!.stop.signal.aborted) {
          await import("../server/main.ts");
        }
        break;
      }
      case "agents": await import("../agents/main.ts"); break;
      case "mcp": await import("../mcp/main.ts"); break;
      case "tunnel": await runTunnel(process.env.STUDIO_TUNNEL_ENTRY!); break;
    }
  });
} catch {
  console.error(`Managed ${service} failed during startup or operation.`);
  process.exitCode = 1;
}
