import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../paths.ts";

export const services = ["studio", "agents", "mcp", "tunnel"] as const;
export type Service = typeof services[number];
export const runtime = path.join(ROOT_DIR, "tmp", "studio");
export const host = "127.0.0.1";

export function controlPort(service?: Service) {
  const key = process.platform === "win32" ? runtime.toLowerCase() : runtime;
  const slot = createHash("sha256").update(key).digest().readUInt16BE() % 5000;
  return 20000 + 5 * slot + (service ? services.indexOf(service) + 1 : 0);
}

export function openControl(port: number, status?: () => object): Promise<Server> {
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/status" || !status) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(status()));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}

export function occupied(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, host);
    const finish = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1000, () => finish(true));
    socket.once("connect", () => finish(true));
    socket.once("error", (error: NodeJS.ErrnoException) => finish(error.code !== "ECONNREFUSED"));
  });
}

export function jsonRecord<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
