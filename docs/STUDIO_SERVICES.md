# Background studio services

Run these commands from the same checkout on macOS or Windows with Node 24+ and
the project's npm dependencies installed.

```sh
npm run studio:start
npm run studio:status
npm run studio:restart -- mcp
npm run studio:stop
```

All four commands accept an optional service name (`studio`, `agents`, `mcp`, or
`tunnel`). A targeted start or restart starts any missing prerequisites. A
targeted stop stops only the chosen service. A full stop proceeds in reverse
startup order.

The studio builds and serves the web UI and runs the production worker in the
same process on `DOCUMENTARY_PORT` (default 4310). Agents start next and have
no public service port. MCP starts on `MCP_PORT` (default 8787). Readiness checks
the studio HTTP page, the agent initialization handshake and MCP `/healthz`.
An enabled tunnel starts last and must serve `/readyz` on
`TUNNEL_HEALTH_PORT` (default 8788).

Status reports the PID, uptime in seconds, service port, health and per-service
log path. Logs and run records live under the gitignored `tmp/studio/` directory.
The manager uses checkout-specific loopback control ports and a new run ID for
each instance. An occupied or unidentified control port blocks startup.
Stopping requests a cooperative drain. The job workers finish their current
handlers, release their subprocesses through the normal code paths and stop
claiming new jobs. If the command times out after 30 seconds, the process
continues draining. Check status before retrying. A timed-out restart requires
another restart after the drain finishes.

## Transition from manual commands

1. Wait for active renders and agent tasks to finish. Stop the manual tunnel,
   `npm run mcp`, `npm run agents`, `npm run ui:dev` if running, and
   `npm run ui` from their original terminals using Ctrl+C. Stop any standalone
   production worker as well. A manual agent heartbeat can take up to 15
   seconds to expire.
2. Use the same environment settings and data directory when running
   `npm run studio:start`. Check `npm run studio:status` for readiness.
3. Use the lifecycle commands from this checkout for subsequent changes.

There is no database schema migration. Manual processes are outside the
manager's lifecycle. Coordinate any other checkout that shares this data
directory before starting services.

## Optional managed tunnel

Set `STUDIO_TUNNEL_ENTRY` to an explicitly configured Node module. The module
must export an async `start({ signal, port, mcpPort })` function returning an
async shutdown callback. Bind the configured readiness port on loopback,
honor the abort signal during startup, and have the callback stop and await
the tunnel process tree. Keep configuration and credentials outside version
control and out of logs. Supply the same tunnel configuration when restarting
to include it in the new run.

The native `tunnel-client` setup in [MCP.md](MCP.md) can still be run manually.
It requires a cooperative adapter implementing the contract above to join the
managed lifecycle.
