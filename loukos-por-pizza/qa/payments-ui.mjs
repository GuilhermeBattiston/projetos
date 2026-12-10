// Local UI contract tests only. This file replaces HTTP responses and the
// gateway browser object in an isolated browser context. It does not validate
// Mercado Pago sandbox, contact the gateway, or create any financial operation.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
const baseURL = process.env.BASE_URL || "http://127.0.0.1:5182/";
const origin = new URL(baseURL).origin;
const buildMode = process.env.PAYMENTS_UI_MODE || "isolated";
const id = "c2000000-0000-4000-a000-000000000001";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZngAAAAASUVORK5CYII=";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
});
let count = 0;

async function scenario({
  enabled = true,
  status = "pending",
  reviewRequired = false,
  timeout = false,
  mode = "pix",
  restored = false,
  unauthorized = false,
  expired = false,
  challenge = false,
} = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const payments = [],
    creates = [],
    apiCalls = [],
    externalCalls = [],
    errors = [];
  const server = {
    id,
    totalCents: 1300,
    productsCents: 1200,
    deliveryCents: 100,
    currency: "BRL",
    paymentStatus: "pending",
    orderStatus: "awaiting_payment",
    createdAt: new Date().toISOString(),
    reviewRequired: false,
  };
  if (restored)
    Object.assign(server, {
      paymentMethod: mode,
      paymentStatus: status,
      reviewRequired,
    });
  await context.addInitScript(
    ({ restored, id, expired }) => {
      localStorage.setItem(
        "webforge.loukos.cart.v1",
        JSON.stringify({
          version: 1,
          items: [
            {
              id: "local-test-cola",
              kind: "product",
              productId: "cola",
              note: "",
              quantity: 1,
            },
          ],
        }),
      );
      if (restored)
        localStorage.setItem(
          "webforge.loukos.payment-order.v1",
          JSON.stringify({
            version: 1,
            id,
            expiresAt: Date.now() + (expired ? -1000 : 8 * 60 * 60 * 1000),
          }),
        );
      window.MP_DEVICE_SESSION_ID = "LOCAL_TEST_DEVICE_123";
      // A browser-only stub for the official wrapper's rendering contract. It is
      // intentionally never included in application source or a build.
      window.MercadoPago = class {
        bricks() {
          return {
            create: async (name, targetId, settings) => {
              const target = document.getElementById(targetId);
              if (name === "payment") {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = "Acionar gateway simulado local";
                button.onclick = () => {
                  const data = {
                    selectedPaymentMethod: "creditCard",
                    formData: {
                      payment_method_id: "visa",
                      token: "LOCAL_TOKEN_NOT_REAL",
                      issuer_id: "1",
                      installments: 1,
                      transaction_amount: 0.01,
                      card_number: "PAN_SENTINEL",
                      security_code: "CVV_SENTINEL",
                      payer: {
                        email: "teste@example.com",
                        identification: { type: "CPF", number: "12345678909" },
                      },
                    },
                  };
                  if (window.__testPix) {
                    data.selectedPaymentMethod = "bank_transfer";
                    data.formData.payment_method_id = "pix";
                  }
                  // Two simultaneous callbacks exercise duplicate-submit protection.
                  settings.callbacks.onSubmit(data).catch(() => {});
                  settings.callbacks.onSubmit(data).catch(() => {});
                };
                target.append(button);
              } else {
                target.textContent = "Status Screen simulado local";
                window.__statusInitialization = settings.initialization;
              }
              settings.callbacks.onReady?.();
              return {
                unmount: () => {
                  target.replaceChildren();
                },
                update: () => {},
              };
            },
          };
        }
      };
    },
    { restored, id, expired },
  );
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      externalCalls.push(url.href);
      return route.abort();
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    apiCalls.push(url.pathname);
    const json = (value) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(value),
      });
    if (url.pathname === "/api/payments/config")
      return json({
        enabled,
        mode: enabled ? "sandbox" : "off",
        ...(enabled ? { publicKey: "LOCAL_TEST_PUBLIC_KEY" } : {}),
      });
    if (url.pathname === "/api/session")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "set-cookie":
            "loukos_ui_session=LOCAL_UI_ONLY; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800",
        },
        body: JSON.stringify({ csrfToken: "LOCAL_TEST_CSRF_TOKEN" }),
      });
    if (url.pathname === "/api/orders" && route.request().method() === "POST") {
      creates.push(route.request().postDataJSON());
      assert.equal(
        route.request().headers()["x-csrf-token"],
        "LOCAL_TEST_CSRF_TOKEN",
      );
      return json(server);
    }
    if (url.pathname === `/api/orders/${id}/payments`) {
      const body = route.request().postDataJSON();
      payments.push(body);
      assert.equal(
        route.request().headers()["x-csrf-token"],
        "LOCAL_TEST_CSRF_TOKEN",
      );
      server.paymentMethod = body.method;
      server.paymentStatus = timeout ? "unknown" : status;
      server.reviewRequired = reviewRequired;
      if (challenge && body.method === "card") {
        server.gatewayPaymentId = "123456789";
        server.threeDS = {
          externalResourceURL: "https://acs.example.test/challenge",
          creq: "YWJj",
        };
      }
      if (status === "approved" && !reviewRequired) {
        server.orderStatus = "payment_confirmed";
        server.whatsappMessage =
          "HOMOLOGAÇÃO — pedido de teste confirmado pelo servidor: R$ 13,00";
      }
      if (body.method === "pix" && status === "pending" && !timeout)
        server.pix = {
          qrCode: "PIX_LOCAL_TEST_ONLY",
          qrCodeBase64: png,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        };
      if (timeout)
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Falha transitória",
            code: "GATEWAY_TIMEOUT",
          }),
        });
      return json(server);
    }
    if (url.pathname === `/api/orders/${id}`) {
      if (unauthorized)
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: "{}",
        });
      return json(server);
    }
    return route.fulfill({ status: 404, body: "{}" });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  async function checkout(target = page) {
    await target.getByTestId("cart-open").click();
    await target.getByTestId("checkout-open").click();
    await target
      .getByRole("heading", { name: "Pix e cartão de crédito", exact: true })
      .waitFor();
  }
  await page.goto(baseURL, { waitUntil: "networkidle" });
  await page.evaluate((pix) => {
    window.__testPix = pix;
  }, mode === "pix");
  await checkout();
  return {
    page,
    context,
    payments,
    creates,
    apiCalls,
    externalCalls,
    errors,
    server,
    checkout,
  };
}

async function fill(page) {
  for (const [name, value] of [
    ["name", "Cliente Teste"],
    ["street", "Rua de Teste"],
    ["number", "10"],
    ["neighborhood", "Centro"],
  ])
    await page.locator(`#loukos-checkout-details [name="${name}"]`).fill(value);
}
async function check(name, run) {
  await run();
  count++;
  console.log("PASS", name);
}
try {
  if (buildMode === "off") {
    await check(
      "Build de apresentação não chama APIs nem carrega gateway; WhatsApp preservado",
      async () => {
        const s = await scenario();
        try {
          await s.page
            .getByText("Pagamentos online desativados nesta apresentação.", {
              exact: false,
            })
            .waitFor();
          assert.equal(s.apiCalls.length, 0);
          assert.equal(s.payments.length, 0);
          assert.equal(
            await s.page.locator("#paymentBrick_container").count(),
            0,
          );
          await fill(s.page);
          assert.equal(
            await s.page.getByTestId("checkout-submit").isEnabled(),
            true,
          );
          assert.deepEqual(s.errors, []);
          assert.deepEqual(s.externalCalls, []);
        } finally {
          await s.context.close();
        }
      },
    );
  } else {
    await check(
      "Configuração servidor OFF não renderiza Brick e mantém WhatsApp",
      async () => {
        const s = await scenario({ enabled: false });
        try {
          await s.page
            .getByText("Pagamentos online desativados nesta apresentação.", {
              exact: false,
            })
            .waitFor();
          assert.equal(
            await s.page.locator("#paymentBrick_container").count(),
            0,
          );
          assert.equal(s.creates.length, 0);
          assert.deepEqual(s.externalCalls, []);
        } finally {
          await s.context.close();
        }
      },
    );
    for (const mode of ["pix", "card"]) {
      await check(
        `${mode}: total do servidor, allowlist, dupla submissão, aprovação verificada e restauração`,
        async () => {
          const s = await scenario({ mode });
          try {
            await s.page
              .getByRole("button", { name: "Preparar pagamento de teste" })
              .click();
            assert.equal(s.creates.length, 0);
            await fill(s.page);
            await s.page
              .getByRole("button", { name: "Preparar pagamento de teste" })
              .click();
            await s.page.getByTestId("payment-server-total").waitFor();
            assert.equal(
              await s.page.getByTestId("payment-server-total").innerText(),
              "R$ 13,00",
            );
            assert.equal(s.creates.length, 1);
            assert.equal(typeof s.creates[0].requestId, "string");
            assert.equal("totalCents" in s.creates[0], false);
            await s.page
              .getByRole("button", { name: "Acionar gateway simulado local" })
              .click();
            await s.page
              .getByTestId("payment-status")
              .filter({ hasText: "Aguardando" })
              .waitFor();
            assert.equal(s.payments.length, 1);
            const serialized = JSON.stringify(s.payments[0]);
            assert.ok(
              !/PAN_SENTINEL|CVV_SENTINEL|transaction_amount|card_number|security_code/.test(
                serialized,
              ),
            );
            if (mode === "card")
              assert.equal(s.payments[0].deviceId, "LOCAL_TEST_DEVICE_123");
            if (mode === "pix") {
              await s.page
                .getByRole("button", { name: "Copiar código Pix de teste" })
                .click();
              assert.equal(
                await s.page
                  .getByRole("textbox", { name: "Pix copia e cola" })
                  .inputValue(),
                "PIX_LOCAL_TEST_ONLY",
              );
              if (process.env.SCREENSHOT_DIR) {
                await mkdir(process.env.SCREENSHOT_DIR, { recursive: true });
                await s.page
                  .getByTestId("payment-order")
                  .scrollIntoViewIfNeeded();
                await s.page.screenshot({
                  path: join(
                    process.env.SCREENSHOT_DIR,
                    "loukos-payments-mobile.png",
                  ),
                });
              }
            }
            assert.equal(
              await s.page
                .getByRole("button", { name: "Copiar resumo confirmado" })
                .count(),
              0,
            );
            s.server.paymentStatus = "approved";
            s.server.orderStatus = "payment_confirmed";
            s.server.whatsappMessage =
              "HOMOLOGAÇÃO — confirmado no servidor de teste";
            await s.page
              .getByRole("button", { name: "Consultar situação do pedido" })
              .click();
            await s.page
              .getByRole("button", { name: "Copiar resumo confirmado" })
              .waitFor();
            await s.page.reload({ waitUntil: "networkidle" });
            await s.checkout();
            await s.page.getByTestId("payment-order").waitFor();
            assert.equal(s.creates.length, 1);
            assert.equal(s.payments.length, 1);
            const storage = await s.page.evaluate(() => ({
              local: JSON.stringify(localStorage),
              session: JSON.stringify(sessionStorage),
            }));
            assert.ok(
              !/LOCAL_TOKEN_NOT_REAL|LOCAL_TEST_CSRF_TOKEN|Cliente Teste|Rua de Teste/.test(
                storage.local + storage.session,
              ),
            );
            for (const width of [320, 390, 768, 1440]) {
              await s.page.setViewportSize({ width, height: 900 });
              assert.ok(
                await s.page.evaluate(
                  () => document.documentElement.scrollWidth <= innerWidth + 1,
                ),
              );
            }
            await s.page.close();
            const reopened = await s.context.newPage();
            await reopened.goto(baseURL, { waitUntil: "networkidle" });
            await s.checkout(reopened);
            await reopened.getByTestId("payment-order").waitFor();
            assert.equal(s.creates.length, 1);
            assert.equal(s.payments.length, 1);
            assert.ok(
              (await s.context.cookies()).some(
                (c) => c.name === "loukos_ui_session" && c.httpOnly,
              ),
            );
            const stored = await reopened.evaluate(() =>
              JSON.parse(
                localStorage.getItem("webforge.loukos.payment-order.v1"),
              ),
            );
            assert.equal(stored.id, id);
            assert.equal(stored.version, 1);
            assert.ok(stored.expiresAt <= Date.now() + 8 * 60 * 60 * 1000);
            assert.deepEqual(Object.keys(stored).sort(), [
              "expiresAt",
              "id",
              "version",
            ]);
            assert.deepEqual(s.errors, []);
            assert.deepEqual(s.externalCalls, []);
          } finally {
            await s.context.close();
          }
        },
      );
    }
    for (const state of [
      "rejected",
      "refunded",
      "partially_refunded",
      "charged_back",
    ]) {
      await check(`${state}: nenhuma mensagem de pedido pago`, async () => {
        const s = await scenario({ status: state, restored: true });
        try {
          await s.page.getByTestId("payment-order").waitFor();
          assert.equal(
            await s.page
              .getByRole("button", { name: "Copiar resumo confirmado" })
              .count(),
            0,
          );
          assert.equal(s.payments.length, 0);
          assert.equal(s.creates.length, 0);
        } finally {
          await s.context.close();
        }
      });
    }
    await check(
      "Challenge 3DS usa StatusScreen oficial sem aprovar pelo navegador",
      async () => {
        const s = await scenario({ mode: "card", challenge: true });
        try {
          await fill(s.page);
          await s.page
            .getByRole("button", { name: "Preparar pagamento de teste" })
            .click();
          await s.page
            .getByRole("button", { name: "Acionar gateway simulado local" })
            .click();
          await s.page
            .getByText("Status Screen simulado local", { exact: true })
            .waitFor();
          const initial = await s.page.evaluate(
            () => window.__statusInitialization,
          );
          assert.equal(initial.paymentId, "123456789");
          assert.deepEqual(initial.additionalInfo, {
            externalResourceURL: "https://acs.example.test/challenge",
            creq: "YWJj",
          });
          assert.equal(
            await s.page
              .getByRole("button", { name: "Copiar resumo confirmado" })
              .count(),
            0,
          );
          assert.equal(s.payments.length, 1);
        } finally {
          await s.context.close();
        }
      },
    );
    await check(
      "Aprovação com revisão pendente não libera resumo confirmado",
      async () => {
        const s = await scenario({
          status: "approved",
          reviewRequired: true,
          restored: true,
        });
        try {
          await s.page
            .getByTestId("payment-status")
            .filter({ hasText: "revisão" })
            .waitFor();
          assert.equal(
            await s.page
              .getByRole("button", { name: "Copiar resumo confirmado" })
              .count(),
            0,
          );
        } finally {
          await s.context.close();
        }
      },
    );
    await check(
      "Timeout mantém cobrança bloqueada e apenas consulta situação",
      async () => {
        const s = await scenario({ timeout: true });
        try {
          await fill(s.page);
          await s.page
            .getByRole("button", { name: "Preparar pagamento de teste" })
            .click();
          await s.page
            .getByRole("button", { name: "Acionar gateway simulado local" })
            .click();
          await s.page
            .getByTestId("payment-status")
            .filter({ hasText: "conciliação" })
            .waitFor();
          await s.page
            .getByRole("button", { name: "Consultar situação do pedido" })
            .click();
          assert.equal(s.payments.length, 1);
          assert.equal(
            await s.page
              .getByRole("button", { name: "Acionar gateway simulado local" })
              .count(),
            0,
          );
        } finally {
          await s.context.close();
        }
      },
    );
    await check(
      "Referência expirada bloqueia outra cobrança e preserva ID para revisão",
      async () => {
        const s = await scenario({ restored: true, expired: true });
        try {
          await s.page
            .getByText(
              "O prazo de retomada automática deste pedido terminou.",
              { exact: false },
            )
            .waitFor();
          assert.equal(
            await s.page
              .getByRole("button", { name: "Preparar pagamento de teste" })
              .isDisabled(),
            true,
          );
          assert.ok(
            (await s.page.locator(".online-payment").innerText()).includes(id),
          );
          assert.equal(s.creates.length, 0);
          assert.equal(s.payments.length, 0);
          assert.ok(
            await s.page.evaluate(() =>
              localStorage.getItem("webforge.loukos.payment-order.v1"),
            ),
          );
        } finally {
          await s.context.close();
        }
      },
    );
    await check(
      "Pedido anterior não autorizado não autoriza iniciar outra cobrança",
      async () => {
        const s = await scenario({ restored: true, unauthorized: true });
        try {
          await s.page
            .getByText(
              "Há um pedido anterior que não pôde ser recuperado nesta sessão.",
              { exact: false },
            )
            .waitFor();
          assert.equal(
            await s.page
              .getByRole("button", { name: "Preparar pagamento de teste" })
              .isDisabled(),
            true,
          );
          assert.equal(s.creates.length, 0);
        } finally {
          await s.context.close();
        }
      },
    );
  }
  console.log(
    JSON.stringify({
      uiContractTestsPassed: count,
      actualGatewayTested: false,
      realCharges: false,
    }),
  );
} finally {
  await browser.close();
}
