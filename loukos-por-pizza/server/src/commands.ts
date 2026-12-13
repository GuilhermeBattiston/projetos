import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { money } from "../../src/domain.ts";
import { assertPrivatePath, loadConfig } from "./config.ts";
import { Store, type OrderRow } from "./store.ts";
import type { FrozenOrder } from "./validation.ts";

const config = loadConfig();
const port = Number(process.env.COMMANDS_PORT ?? 5181);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("Porta do painel inválida.");
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const orders = new Store(config);
const statusPath = path.join(path.dirname(config.databasePath), "comandas.sqlite");
assertPrivatePath(statusPath, config.staticRoot);
const statuses = new DatabaseSync(statusPath);
statuses.exec(`
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS command_status (
    order_id TEXT PRIMARY KEY,
    step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 4)
  ) STRICT;
`);
const labels = ["Novo", "Em preparo", "Pronto", "Saiu para entrega", "Concluído"];
const icons = [192, 512].map((size) => ({
  src: `/icon-${size}.png`,
  sizes: `${size}x${size}`,
  type: "image/png",
}));
const appAssets = new Map<string, { type: string; data: string | Buffer }>([
  ["/manifest.webmanifest", {
    type: "application/manifest+json",
    data: JSON.stringify({
      id: "/", name: "Comandas · Loukos por Pizza", short_name: "Comandas",
      lang: "pt-BR", start_url: "/", scope: "/", display: "standalone",
      background_color: "#f7f2e9", theme_color: "#8c251c", icons,
    }),
  }],
  ...icons.map(({ src, type }) => [src, {
    type, data: readFileSync(new URL(`../comandas-assets${src}`, import.meta.url)),
  }] as const),
]);
const active = (order: OrderRow) =>
  order.order_status === "payment_confirmed" &&
  order.payment_status === "approved" &&
  !order.review_required;

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function renderOrder(order: OrderRow, step: number) {
  const { items, details } = orders.open<FrozenOrder>(order.payload);
  const address = [
    `${details.street}, ${details.number}`, details.neighborhood,
    details.complement, details.reference,
  ].filter(Boolean).join(" · ");
  return `<article>
    <header><strong>#${escapeHtml(order.id.slice(0, 8))}</strong><span>${labels[step]}</span></header>
    <ul>${items.map((item) => `<li><b>${item.quantity}× ${escapeHtml(item.name)}</b><br>${escapeHtml(item.description)}</li>`).join("")}</ul>
    <p><strong>${escapeHtml(details.name)}</strong><br>${escapeHtml(address)}</p>
    ${details.notes ? `<p>Observação: ${escapeHtml(details.notes)}</p>` : ""}
    <footer><strong>${money(order.total_cents)}</strong>
    <form method="post" action="/status/${escapeHtml(order.id)}/${step + 1}">
      <button>${step === 3 ? "Concluir comanda" : `Marcar: ${labels[step + 1]}`}</button>
    </form></footer>
  </article>`;
}

const server = createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; manifest-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.headers.host !== host) {
    res.writeHead(400).end();
    return;
  }
  try {
    const asset = (req.method === "GET" || req.method === "HEAD")
      ? appAssets.get(req.url ?? "")
      : undefined;
    if (asset) {
      res.writeHead(200, { "Content-Type": asset.type })
        .end(req.method === "HEAD" ? undefined : asset.data);
      return;
    }
    if (req.method === "POST") {
      if (req.headers.origin !== origin) {
        res.writeHead(403).end();
        return;
      }
      const match = /^\/status\/([0-9a-f-]{36})\/([1-4])$/.exec(req.url ?? "");
      const order = match && orders.order(match[1]);
      if (!match || !order || !active(order)) {
        res.writeHead(404).end();
        return;
      }
      const step = Number(match[2]);
      if (step === 1) {
        statuses.prepare("INSERT OR IGNORE INTO command_status VALUES (?, 1)").run(order.id);
      } else {
        statuses.prepare("UPDATE command_status SET step=? WHERE order_id=? AND step=?")
          .run(step, order.id, step - 1);
      }
      res.writeHead(303, { Location: "/" }).end();
      return;
    }
    if (req.method !== "GET" || req.url !== "/") {
      res.writeHead(404).end();
      return;
    }
    const rows = orders.db.prepare(
      "SELECT * FROM orders WHERE order_status='payment_confirmed' AND payment_status='approved' AND review_required=0 ORDER BY created_at ASC",
    ).all() as unknown as OrderRow[];
    const lookup = statuses.prepare("SELECT step FROM command_status WHERE order_id=?");
    const cards = rows.flatMap((order) => {
      const step = Number(lookup.get(order.id)?.step ?? 0);
      return step < 4 ? [renderOrder(order, step)] : [];
    });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#8c251c"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png">
<meta http-equiv="refresh" content="20"><title>Comandas · Loukos por Pizza</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f2e9;color:#242019;font:16px system-ui,sans-serif}
main{max-width:1100px;margin:auto;padding:24px}h1{margin:0}p{line-height:1.45}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:16px}
article{background:white;border:1px solid #ded2c0;border-radius:12px;padding:16px;overflow-wrap:anywhere}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
header span{background:#ffe0b7;padding:5px 10px;border-radius:8px;font-weight:bold}
ul{padding-left:20px}li{margin:8px 0}button{cursor:pointer;background:#8c251c;color:white;border:0;border-radius:8px;padding:12px;font:inherit;font-weight:bold}
</style>
<main><h1>Comandas</h1><p>Loukos por Pizza · Homologação · ${cards.length} em aberto</p>
<section aria-label="Comandas ativas">${cards.join("") || "<p>Nenhuma comanda em aberto.</p>"}</section></main></html>`);
  } catch {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" })
      .end("Não foi possível carregar as comandas.");
  }
});
server.listen(port, "127.0.0.1", () => console.info(`Comandas: ${origin}`));
