import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { Config } from "./config.ts";
import { PaymentService } from "./service.ts";
import { ApiError } from "./validation.ts";
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const header = (req: IncomingMessage, name: string) =>
  typeof req.headers[name] === "string" ? (req.headers[name] as string) : "";
function cookie(req: IncomingMessage, name: string) {
  const list = header(req, "cookie")
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c.startsWith(name + "="));
  return list.length === 1 ? list[0].slice(name.length + 1) : undefined;
}
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}
function body(req: IncomingMessage, limit = 32768): Promise<unknown> {
  if (!header(req, "content-type").toLowerCase().startsWith("application/json"))
    throw new ApiError(415, "json_required", "Use JSON.");
  if (Number(header(req, "content-length")) > limit)
    throw new ApiError(413, "payload_too_large", "Requisição muito grande.");
  return new Promise((resolve, reject) => {
    let size = 0,
      failed = false;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        if (!failed) {
          failed = true;
          reject(
            new ApiError(413, "payload_too_large", "Requisição muito grande."),
          );
        }
        return;
      }
      if (!failed) chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new ApiError(400, "invalid_json", "JSON inválido."));
      }
    });
    req.on("aborted", () =>
      reject(new ApiError(400, "aborted", "Requisição interrompida.")),
    );
    req.on("error", () =>
      reject(new ApiError(400, "invalid_body", "Requisição inválida.")),
    );
  });
}
function security(res: ServerResponse, config: Config) {
  const sdk = config.enabled
    ? " https://sdk.mercadopago.com https://http2.mlstatic.com https://www.mercadopago.com/v2/security.js"
    : "";
  const connect = config.enabled
    ? " https://api.mercadopago.com https://api.mercadolibre.com https://events.mercadopago.com https://www.mercadopago.com https://www.mercadopago.com.br https://http2.mlstatic.com https://secure-fields.mercadopago.com https://api-static.mercadopago.com"
    : "";
  const frame = config.enabled
    ? "https://www.mercadopago.com https://www.mercadopago.com.br https://secure-fields.mercadopago.com https://api-static.mercadopago.com"
    : "'none'";
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self'${sdk}; style-src 'self'${config.enabled ? " 'unsafe-inline'" : ""}; img-src 'self' data: https://http2.mlstatic.com; font-src 'self'; connect-src 'self'${connect}; frame-src ${frame}; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self';`,
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=()",
  );
  if (config.secureCookie)
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
}
export function makeHttp(service: PaymentService) {
  const config = service.config,
    store = service.store,
    cookieName = config.secureCookie
      ? "__Host-loukos-session"
      : "loukos-session";
  const server = createServer(async (req, res) => {
    security(res, config);
    try {
      const host = header(req, "host");
      if (host !== new URL(config.origin).host)
        throw new ApiError(400, "invalid_host", "Host inválido.");
      const url = new URL(req.url ?? "/", config.origin),
        ip = req.socket.remoteAddress ?? "unknown";
      if (req.method === "GET" && url.pathname === "/health") {
        try {
          store.db.prepare("SELECT 1").get();
          json(res, 200, { status: "ok", payments: config.mode });
        } catch {
          json(res, 503, { status: "degraded" });
        }
        return;
      }
      if (
        req.method !== "GET" &&
        req.method !== "POST" &&
        req.method !== "HEAD"
      )
        throw new ApiError(405, "method_not_allowed", "Método indisponível.");
      if (url.pathname.startsWith("/api/")) {
        res.setHeader("Cache-Control", "no-store");
        if (!store.rate(`ip:${service.hash(ip)}`, 180, 60_000))
          throw new ApiError(
            429,
            "rate_limited",
            "Aguarde antes de tentar novamente.",
          );
        if (
          req.method === "POST" &&
          url.pathname === "/api/webhooks/mercadopago"
        ) {
          const input = await body(req, 8192);
          service.webhook(
            url.searchParams,
            header(req, "x-signature"),
            header(req, "x-request-id"),
            input,
          );
          json(res, 202, { accepted: true });
          return;
        }
        if (req.method === "GET" && url.pathname === "/api/payments/config") {
          json(
            res,
            200,
            config.enabled
              ? { enabled: true, mode: "sandbox", publicKey: config.publicKey }
              : {
                  enabled: false,
                  mode: "off",
                  reason:
                    "Pagamentos integrados indisponíveis neste ambiente. Pedidos pelo WhatsApp continuam disponíveis.",
                },
          );
          return;
        }
        const session = service.session(cookie(req, cookieName));
        if (req.method === "GET" && url.pathname === "/api/session") {
          if (session) {
            json(res, 200, { csrfToken: session.csrf });
            return;
          }
          if (
            !store.rate(`newsession:${service.hash(ip)}`, 20, 3600_000) ||
            !store.rate("newsession:global", 300, 60_000)
          )
            throw new ApiError(
              429,
              "rate_limited",
              "Aguarde antes de tentar novamente.",
            );
          const created = service.newSession();
          res.setHeader(
            "Set-Cookie",
            `${cookieName}=${created.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${config.secureCookie ? "; Secure" : ""}`,
          );
          json(res, 200, { csrfToken: created.csrf });
          return;
        }
        if (!session)
          throw new ApiError(
            401,
            "session_required",
            "Inicie uma sessão para consultar seu pedido.",
          );
        if (req.method === "POST") {
          const csrf = header(req, "x-csrf-token");
          if (
            header(req, "origin") !== config.origin ||
            header(req, "sec-fetch-site") === "cross-site" ||
            !/^[a-f0-9]{64}$/.test(csrf) ||
            !timingSafeEqual(Buffer.from(csrf), Buffer.from(session.csrf))
          )
            throw new ApiError(
              403,
              "csrf_failed",
              "Requisição não autorizada.",
            );
          if (!store.rate(`write:${session.id}`, 15, 60_000))
            throw new ApiError(
              429,
              "rate_limited",
              "Aguarde antes de tentar novamente.",
            );
        }
        if (req.method === "POST" && url.pathname === "/api/orders") {
          json(res, 201, service.create(session.id, await body(req)));
          return;
        }
        const match = url.pathname.match(
          /^\/api\/orders\/([^/]+)(\/payments)?$/,
        );
        if (match && uuid.test(match[1])) {
          if (req.method === "GET" && !match[2]) {
            json(res, 200, await service.status(match[1], session.id));
            return;
          }
          if (req.method === "POST" && match[2]) {
            json(
              res,
              200,
              await service.pay(match[1], session.id, await body(req)),
            );
            return;
          }
        }
        throw new ApiError(404, "not_found", "Recurso não encontrado.");
      }
      if (req.method !== "GET" && req.method !== "HEAD")
        throw new ApiError(405, "method_not_allowed", "Método indisponível.");
      let decoded: string;
      try {
        decoded = decodeURIComponent(url.pathname);
      } catch {
        throw new ApiError(400, "invalid_path", "Caminho inválido.");
      }
      if (
        decoded.includes("\0") ||
        decoded.includes("\\") ||
        decoded.split("/").some((p) => p.startsWith("."))
      )
        throw new ApiError(404, "not_found", "Recurso não encontrado.");
      const target = path.resolve(
          config.staticRoot,
          decoded === "/" ? "index.html" : "." + decoded,
        ),
        root = await realpath(config.staticRoot).catch(() => config.staticRoot);
      const actual = await realpath(target).catch(() => null);
      if (!actual || !actual.startsWith(root + path.sep)) {
        if (header(req, "accept").includes("text/html")) {
          const fallback = await realpath(path.join(root, "404.html")).catch(() => null);
          if (fallback?.startsWith(root + path.sep)) {
            const page = await readFile(fallback).catch(() => null);
            if (page) {
              res.writeHead(404, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
              });
              res.end(req.method === "HEAD" ? undefined : page);
              return;
            }
          }
        }
        throw new ApiError(404, "not_found", "Recurso não encontrado.");
      }
      const types: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".webp": "image/webp",
        ".jpg": "image/jpeg",
        ".png": "image/png",
        ".woff2": "font/woff2",
        ".svg": "image/svg+xml",
        ".ico": "image/x-icon",
        ".txt": "text/plain; charset=utf-8",
      };
      const type = types[path.extname(actual)];
      if (!type)
        throw new ApiError(404, "not_found", "Recurso não encontrado.");
      const content = await readFile(actual);
      res.writeHead(200, {
        "Content-Type": type,
        "Cache-Control": actual.endsWith(".html")
          ? "no-store"
          : "public,max-age=3600",
      });
      res.end(req.method === "HEAD" ? undefined : content);
    } catch (error) {
      const known = error instanceof ApiError;
      const status = known
        ? error.status
        : req.url?.startsWith("/api/webhooks/mercadopago")
          ? 503
          : 500;
      if (!known) {
        try {
          store.audit("internal_error", "http");
        } catch {
          console.error(
            JSON.stringify({ event: "audit_unavailable", correlation: "http" }),
          );
        }
      }
      if (!res.headersSent)
        json(res, status, {
          error: known
            ? error.message
            : "Não foi possível concluir agora. Consulte o atendimento.",
          code: known ? error.code : "internal_error",
        });
      else res.end();
      req.resume();
    }
  });
  server.requestTimeout = 20_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5000;
  server.maxRequestsPerSocket = 100;
  server.maxConnections = 100;
  return server;
}
