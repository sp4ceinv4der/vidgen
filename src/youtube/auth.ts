import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";

const scopes = ["youtube.readonly", "yt-analytics.readonly"].map((name) => "https://www.googleapis.com/auth/" + name);
const client = z.object({ client_id: z.string().min(1), client_secret: z.string().min(1) });
const grant = client.extend({ refresh_token: z.string().min(1) });
type Grant = z.infer<typeof grant>;
const endpoint = "https://oauth2.googleapis.com/token";

function key(password: string, salt: Buffer) {
  if (password.length < 12) throw new Error("Use at least 12 characters for the local vault.");
  return scryptSync(password, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 });
}

// A fresh salt and nonce per save. Access tokens only live in memory.
export function saveGrant(file: string, password: string, value: Grant) {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(password, salt), nonce);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(grant.parse(value))), cipher.final()]);
  const part = file + ".part-" + randomBytes(8).toString("hex");
  writeFileSync(part, Buffer.concat([salt, nonce, cipher.getAuthTag(), encrypted]), { flag: "wx", mode: 0o600 });
  renameSync(part, file);
}

export function loadGrant(file: string, password: string): Grant {
  try {
    const buf = readFileSync(file);
    const decipher = createDecipheriv("aes-256-gcm", key(password, buf.subarray(0, 16)), buf.subarray(16, 28));
    decipher.setAuthTag(buf.subarray(28, 44));
    return grant.parse(JSON.parse(Buffer.concat([decipher.update(buf.subarray(44)), decipher.final()]).toString()));
  } catch {
    throw new Error("Cannot unlock YouTube credentials. Check your passphrase or run youtube auth.");
  }
}

async function exchange(fields: Record<string, string>, send = fetch) {
  const response = await send(endpoint, {
    method: "POST", body: new URLSearchParams(fields), redirect: "error", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error("Google token exchange failed (" + response.status + "). Check the client or run youtube auth again.");
  const token = z.object({
    access_token: z.string().min(1), refresh_token: z.string().min(1).optional(),
    expires_in: z.number().positive(), scope: z.string().optional(),
  }).safeParse(await response.json());
  if (!token.success) throw new Error("Invalid Google token response.");
  const allowed = token.data.scope?.split(" ");
  if ((!allowed && fields.grant_type === "authorization_code") ||
      (allowed && (scopes.some((s) => !allowed.includes(s)) || allowed.some((s) => !scopes.includes(s))))) {
    throw new Error("Grant exactly the two requested read-only YouTube scopes.");
  }
  return token.data;
}

export function accessToken(credentials: Grant, save: (updated: Grant) => void, send = fetch) {
  let expires = 0;
  let access = "";
  return async (force = false) => {
    if (force || Date.now() >= expires) {
      const token = await exchange({ ...credentials, grant_type: "refresh_token" }, send);
      if (token.refresh_token && token.refresh_token !== credentials.refresh_token) {
        credentials = { ...credentials, refresh_token: token.refresh_token };
        save(credentials);
      }
      access = token.access_token;
      expires = Date.now() + (token.expires_in - 60) * 1000;
    }
    return access;
  };
}

export async function authorize(file: string, show: (url: string) => void, send = fetch): Promise<Grant> {
  let installed;
  try {
    installed = client.parse(JSON.parse(readFileSync(file, "utf8")).installed);
  } catch {
    throw new Error("Expected a Google Desktop app client JSON file.");
  }
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const { code, redirect } = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
    let redirect = "";
    const server = createServer((req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (!URL.canParse(req.url ?? "/", redirect)) {
        res.writeHead(400).end("Invalid request");
        return;
      }
      const url = new URL(req.url ?? "/", redirect);
      if (req.method !== "GET" || req.headers.host !== new URL(redirect).host || url.pathname !== "/" ||
          url.searchParams.get("state") !== state) {
        res.writeHead(400).end("Invalid callback");
        return;
      }
      const code = url.searchParams.get("code");
      res.end("Return to your Flibustier terminal. You can close this tab.");
      server.close();
      if (code) resolve({ code, redirect });
      else reject(new Error("Google authorization cancelled or denied."));
    });
    const timer = setTimeout(() => {
      server.close();
      server.closeAllConnections();
      reject(new Error("Authorization timed out."));
    }, 300_000);
    server.on("close", () => clearTimeout(timer));
    server.on("error", (error) => { clearTimeout(timer); reject(error); });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return;
      redirect = "http://127.0.0.1:" + address.port + "/";
      show("https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
        client_id: installed.client_id, redirect_uri: redirect, response_type: "code",
        access_type: "offline", prompt: "consent", scope: scopes.join(" "), state,
        code_challenge: challenge, code_challenge_method: "S256",
      }));
    });
  });
  const token = await exchange({ ...installed, code, redirect_uri: redirect, code_verifier: verifier, grant_type: "authorization_code" }, send);
  if (!token.refresh_token) throw new Error("Google did not grant offline access. Authorize again.");
  return { ...installed, refresh_token: token.refresh_token };
}
