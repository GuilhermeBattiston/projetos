// Local whole-flow test: real React build + real HTTP/API + real SQLite + HMAC
// inbox/worker. ONLY the gateway/browser SDK is substituted. No Mercado Pago
// request or real payment is made. Never imported by the application/runtime.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import { chromium } from "playwright-core";
import { loadConfig } from "../server/src/config.ts";
import { Store } from "../server/src/store.ts";
import { PaymentService } from "../server/src/service.ts";
import { makeHttp } from "../server/src/http.ts";

const dir = mkdtempSync(path.join(tmpdir(), "loukos-local-e2e-"));
const origin = "http://127.0.0.1:5185";
const config = {
  ...loadConfig({ APP_ORIGIN: origin, PORT: "5185" }),
  mode: "sandbox",
  enabled: true,
  databasePath: path.join(dir, "test.sqlite"),
  encryptionKey: Buffer.alloc(32, 3),
  sessionSecret: "local-e2e-session-fixture-not-a-credential".repeat(2),
  webhookSecret: "local-e2e-webhook-fixture-not-a-credential".repeat(2),
  collectorId: "42",
  publicKey: "LOCAL_TEST_PUBLIC_KEY",
  deliveryCents: 100,
};
let calls = 0,
  payment;
const gateway = {
  async create(order, input) {
    calls++;
    payment = {
      id: "77777",
      live_mode: false,
      collector_id: "42",
      currency_id: "BRL",
      external_reference: order.id,
      transaction_amount: order.totalCents / 100,
      status: "pending",
      payment_method_id: input.formData.payment_method_id,
      payment_type_id: "bank_transfer",
      date_last_updated: new Date().toISOString(),
      date_of_expiration: new Date(Date.now() + 600000).toISOString(),
      point_of_interaction: {
        transaction_data: {
          qr_code: "LOCAL_E2E_PIX_NOT_PAYABLE",
          qr_code_base64:
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZngAAAAASUVORK5CYII=",
        },
      },
    };
    return structuredClone(payment);
  },
  async get() {
    return structuredClone(payment);
  },
  async search() {
    return payment ? [payment.id] : [];
  },
};
const store = new Store(config),
  service = new PaymentService(config, store, gateway),
  server = makeHttp(service);
let browser;
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(5185, "127.0.0.1", resolve);
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const external = [];
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin)
      return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await context.addInitScript(() => {
    localStorage.setItem(
      "webforge.loukos.cart.v1",
      JSON.stringify({
        version: 1,
        items: [
          {
            id: "e2e-cola",
            kind: "product",
            productId: "cola",
            note: "",
            quantity: 1,
          },
        ],
      }),
    );
    window.MercadoPago = class {
      bricks() {
        return {
          create: async (name, targetId, settings) => {
            const target = document.getElementById(targetId);
            if (name === "payment") {
              const button = document.createElement("button");
              button.type = "button";
              button.textContent = "Simular Pix local E2E";
              button.onclick = () => {
                const data = {
                  selectedPaymentMethod: "bank_transfer",
                  formData: {
                    payment_method_id: "pix",
                    payer: { email: "fixture@example.invalid" },
                  },
                };
                settings.callbacks.onSubmit(data).catch(() => {});
                settings.callbacks.onSubmit(data).catch(() => {});
              };
              target.append(button);
            }
            settings.callbacks.onReady?.();
            return { unmount: () => target.replaceChildren() };
          },
        };
      }
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.getByTestId("cart-open").click();
  await page.getByTestId("checkout-open").click();
  for (const [field, value] of [
    ["name", "Cliente E2E fictício"],
    ["street", "Rua de Teste"],
    ["number", "10"],
    ["neighborhood", "Centro"],
  ])
    await page
      .locator(`#loukos-checkout-details [name="${field}"]`)
      .fill(value);
  await page
    .getByRole("button", { name: "Preparar pagamento de teste" })
    .click();
  await page
    .getByTestId("payment-server-total")
    .filter({ hasText: "R$ 13,00" })
    .waitFor();
  await page.getByRole("button", { name: "Simular Pix local E2E" }).click();
  await page.getByRole("textbox", { name: "Pix copia e cola" }).waitFor();
  assert.equal(calls, 1);
  const { id } = store.db.prepare("SELECT id FROM orders").get();
  assert.equal(store.order(id).order_status, "awaiting_payment");
  assert.equal(
    await page
      .getByRole("button", { name: "Copiar resumo confirmado" })
      .count(),
    0,
  );
  const other = await browser.newContext();
  const sessionResponse = await other.request.get(origin + "/api/session");
  assert.equal(sessionResponse.status(), 200);
  assert.equal(
    (await other.request.get(origin + "/api/orders/" + id)).status(),
    404,
  );
  await other.close();
  const { token } = service.newSession();
  const denied = await fetch(origin + "/api/orders/" + id + "/payments", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      cookie: "loukos-session=" + token,
      origin,
    },
    body: "{}",
  });
  assert.equal(denied.status, 403);
  payment = {
    ...payment,
    status: "approved",
    date_last_updated: new Date(Date.now() + 1000).toISOString(),
  };
  const ts = String(Date.now()),
    requestId = "local-e2e-event";
  const signature = createHmac("sha256", config.webhookSecret)
    .update(`id:${payment.id};request-id:${requestId};ts:${ts};`)
    .digest("hex");
  const event = () =>
    fetch(origin + "/api/webhooks/mercadopago?data.id=" + payment.id, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-signature": `ts=${ts},v1=${signature}`,
        "x-request-id": requestId,
      },
      body: JSON.stringify({ type: "payment", data: { id: payment.id } }),
    });
  assert.equal((await event()).status, 202);
  assert.equal((await event()).status, 202);
  assert.equal(
    store.db.prepare("SELECT count(*) n FROM webhook_jobs").get().n,
    1,
  );
  await service.work();
  assert.equal(store.order(id).order_status, "payment_confirmed");
  await page
    .getByRole("button", { name: "Consultar situação do pedido" })
    .click();
  await page
    .getByRole("button", { name: "Copiar resumo confirmado" })
    .waitFor();
  assert.equal(
    await page.getByTestId("payment-status").innerText(),
    "Pagamento de teste confirmado",
  );
  assert.equal(store.order(id).total_cents, 1300);
  assert.equal(calls, 1);
  assert.deepEqual(external, []);
  console.log(
    JSON.stringify(
      {
        result: "PASS",
        scope: "local-browser-http-sqlite-webhook-worker",
        productsCents: 1200,
        deliveryCents: 100,
        totalCents: 1300,
        createCalls: calls,
        duplicateEventRows: 1,
        crossSessionDenied: true,
        actualGatewayTested: false,
        realCharges: false,
      },
      null,
      2,
    ),
  );
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
  store.close();
  // Only the exact private temporary directory created by this test is removed.
  const resolved = path.resolve(dir);
  if (
    path.dirname(resolved) === path.resolve(tmpdir()) &&
    path.basename(resolved).startsWith("loukos-local-e2e-")
  )
    rmSync(resolved, { recursive: true, force: true });
  else {
    console.error("Unsafe test cleanup path skipped.");
    process.exitCode = 1;
  }
}
