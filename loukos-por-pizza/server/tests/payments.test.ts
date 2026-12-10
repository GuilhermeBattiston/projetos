import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, symlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID, createHmac } from "node:crypto";
import { request } from "node:http";
import { loadConfig, type Config } from "../src/config.ts";
import { Store } from "../src/store.ts";
import { PaymentService } from "../src/service.ts";
import { makeHttp } from "../src/http.ts";
import type { Gateway } from "../src/gateway.ts";
import type { PaymentInput } from "../src/validation.ts";
import { makeBackup, restoreToNewFile, verifyBackup } from "../src/backup.ts";

function removeTestDirectory(dir: string) {
  const resolved = path.resolve(dir);
  assert.equal(path.dirname(resolved), path.resolve(tmpdir()));
  assert.match(
    path.basename(resolved),
    /^loukos-(?:payment-test|path-test|foreign-backup)-/,
  );
  rmSync(resolved, { recursive: true, force: true });
}

const details = {
  name: "Cliente fictício",
  street: "Rua de Teste",
  number: "10",
  neighborhood: "Bairro de Teste",
  complement: "",
  reference: "",
  notes: "",
};
const input = () => ({
  requestId: randomUUID(),
  items: [
    {
      id: "pizza-1",
      kind: "pizza",
      selection: {
        sizeId: "grande",
        flavorIds: ["calabresa", "frango-requeijao"],
        borderId: "sem-borda",
        quantity: 1,
        note: "",
      },
    },
    {
      id: "bebida-1",
      kind: "product",
      productId: "cola",
      quantity: 1,
      note: "",
    },
  ],
  details,
});
const pix = {
  method: "pix",
  formData: {
    payment_method_id: "pix",
    payer: {
      email: "fixture@example.invalid",
      identification: { type: "CPF", number: "12345678909" },
    },
  },
};
const card = {
  method: "card",
  deviceId: "test_device_1234567890",
  formData: {
    token: "abcdef0123456789abcdef0123456789",
    payment_method_id: "visa",
    installments: 1,
    payer: { email: "fixture@example.invalid" },
  },
};
class FakeGateway implements Gateway {
  calls = 0;
  values = new Map<string, Record<string, unknown>>();
  failCreate = false;
  failGet = false;
  async create(
    order: { id: string; totalCents: number },
    payment: PaymentInput,
    key: string,
  ) {
    this.calls++;
    const id = String(100000 + this.calls);
    const value = {
      id,
      collector_id: 42,
      currency_id: "BRL",
      transaction_amount: order.totalCents / 100,
      external_reference: order.id,
      live_mode: false,
      status: "pending",
      payment_method_id: payment.method === "pix" ? "pix" : "visa",
      payment_type_id:
        payment.method === "pix" ? "bank_transfer" : "credit_card",
      date_last_updated: new Date().toISOString(),
      date_of_expiration: new Date(Date.now() + 1800_000).toISOString(),
      point_of_interaction: {
        transaction_data: {
          qr_code: "TEST_ONLY_NOT_A_REAL_PIX",
          qr_code_base64: "aGVsbG8=",
        },
      },
      fixtureKey: key,
    };
    this.values.set(id, value);
    if (this.failCreate) throw new Error("AMBIGUOUS_NETWORK");
    return structuredClone(value);
  }
  async get(id: string) {
    if (this.failGet) throw new Error("TEMPORARY_NETWORK");
    const value = this.values.get(id);
    if (!value) throw new Error("NOT_FOUND");
    return structuredClone(value);
  }
  async search(reference: string) {
    return [...this.values.entries()]
      .filter(([, p]) => p.external_reference === reference)
      .map(([id]) => id);
  }
  change(id: string, changes: Record<string, unknown>) {
    Object.assign(this.values.get(id)!, changes, {
      date_last_updated: new Date(Date.now() + 1000).toISOString(),
    });
  }
}
function fixture(enabled = true) {
  const dir = mkdtempSync(path.join(tmpdir(), "loukos-payment-test-"));
  const config: Config = {
    ...loadConfig({}),
    enabled,
    mode: enabled ? "sandbox" : "off",
    databasePath: path.join(dir, "test.sqlite"),
    encryptionKey: Buffer.alloc(32, 7),
    sessionSecret: "test-session-secret-".repeat(4),
    collectorId: "42",
    webhookSecret: "test-webhook-secret-".repeat(4),
    deliveryCents: 300,
    publicKey: "fixture-public-key",
  };
  const store = new Store(config),
    gateway = new FakeGateway(),
    service = new PaymentService(config, store, gateway);
  const session = service.newSession();
  return {
    dir,
    config,
    store,
    gateway,
    service,
    session,
    close() {
      store.close();
      removeTestDirectory(dir);
    },
  };
}

test("configuração desativada por padrão; produção, credenciais incompletas e origens inseguras falham", () => {
  assert.equal(loadConfig({}).enabled, false);
  assert.equal(
    loadConfig({
      MERCADO_PAGO_NOTIFICATION_URL: "",
      SESSION_SECRET: "",
      DATA_ENCRYPTION_KEY: "",
    }).enabled,
    false,
  );
  for (const env of [
    { PAYMENT_MODE: "production" },
    { PAYMENT_MODE: "sandbox", NODE_ENV: "production" },
    { PAYMENT_MODE: "sandbox" },
    { APP_ORIGIN: "http://example.org" },
    { APP_ORIGIN: "https://u:p@example.org" },
    { DATA_ENCRYPTION_KEY: "invalid" },
  ])
    assert.throws(() => loadConfig(env));
});
test("servidor recalcula meio a meio/borda/quantidade e rejeita preços, descontos e campos inesperados", () => {
  const f = fixture();
  try {
    const value = input(),
      order = f.service.create(f.session.id, value);
    assert.equal(order.productsCents, 5800);
    assert.equal(order.totalCents, 6100);
    for (const malicious of [
      { ...value, totalCents: 1 },
      { ...value, discount: 100 },
      { ...value, items: [{ ...value.items[0], price: 1 }] },
      { ...value, items: [{ ...value.items[1], quantity: -1 }] },
      { ...value, items: [{ ...value.items[1], productId: "unknown" }] },
    ])
      assert.throws(() => f.service.create(f.session.id, malicious));
    const pizza = input();
    pizza.items.splice(1);
    const p = pizza.items[0].selection!;
    p.quantity = 2;
    p.borderId = "cheddar";
    assert.equal(f.service.create(f.session.id, pizza).totalCents, 11300);
  } finally {
    f.close();
  }
});
test("snapshot imutável, requestId vinculado e nova chave para mesmo pedido ativo reaproveita pedido", () => {
  const f = fixture();
  try {
    const value = input(),
      a = f.service.create(f.session.id, value),
      b = f.service.create(f.session.id, value);
    assert.equal(a.id, b.id);
    assert.equal(
      f.service.create(f.session.id, { ...value, requestId: randomUUID() }).id,
      a.id,
    );
    assert.throws(() =>
      f.service.create(f.session.id, {
        ...value,
        details: { ...details, name: "Outro" },
      }),
    );
    const saved = f.store.order(a.id)!;
    assert.ok(!saved.payload.includes(details.street));
    assert.equal(saved.total_cents, 6100);
  } finally {
    f.close();
  }
});
test("concorrência e reenvio geram uma tentativa e uma cobrança com chave persistida; token não é gravado", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        f.service.pay(order.id, f.session.id, card),
      ),
    );
    assert.equal(f.gateway.calls, 1);
    assert.ok(responses.every((r) => r.paymentMethod === "card"));
    assert.ok(f.store.attempt(order.id)?.idempotency_key);
    f.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    assert.ok(
      !readFileSync(f.config.databasePath).includes(
        Buffer.from(card.formData.token),
      ),
    );
    assert.ok(
      !readFileSync(f.config.databasePath).includes(
        Buffer.from(details.street),
      ),
    );
  } finally {
    f.close();
  }
});
test("PAN/CVV/campos mass assignment, parcelamento e token Pix são rejeitados antes do gateway", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    for (const value of [
      { ...card, cvv: "123" },
      {
        ...card,
        formData: { ...card.formData, card_number: "4111111111111111" },
      },
      { ...card, formData: { ...card.formData, transaction_amount: 1 } },
      { ...card, formData: { ...card.formData, installments: 2 } },
      { ...pix, formData: { ...pix.formData, token: "some-token-string" } },
    ])
      await assert.rejects(() => f.service.pay(order.id, f.session.id, value));
    assert.equal(f.gateway.calls, 0);
  } finally {
    f.close();
  }
});
test("timeout ambíguo é reconciliado pelo external_reference sem criar nova cobrança; erro de GET também recupera", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    f.gateway.failCreate = true;
    const result = await f.service.pay(order.id, f.session.id, pix);
    assert.equal(result.paymentStatus, "unknown");
    assert.equal(result.paymentMethod, "pix");
    assert.ok(!result.pix);
    f.store.db
      .prepare("UPDATE attempts SET last_checked=0 WHERE order_id=?")
      .run(order.id);
    const resolved = await f.service.status(order.id, f.session.id);
    assert.equal(resolved.paymentStatus, "pending");
    assert.ok(resolved.pix);
    await f.service.pay(order.id, f.session.id, pix);
    assert.equal(f.gateway.calls, 1);
  } finally {
    f.close();
  }
});
test("evidência financeira inválida: valor, BRL, recebedor, referência, ID, método ou live_mode nunca liberam pedido", async () => {
  for (const change of [
    { transaction_amount: 1 },
    { currency_id: "USD" },
    { collector_id: 999 },
    { external_reference: randomUUID() },
    { id: "999999" },
    { payment_type_id: "debit_card" },
    { live_mode: true },
  ]) {
    const f = fixture();
    try {
      const order = f.service.create(f.session.id, input());
      await f.service.pay(order.id, f.session.id, card);
      const attempt = f.store.attempt(order.id)!;
      f.gateway.change(attempt.payment_id!, { status: "approved", ...change });
      f.store.db
        .prepare("UPDATE attempts SET last_checked=0 WHERE order_id=?")
        .run(order.id);
      const view = await f.service.status(order.id, f.session.id);
      assert.equal(view.orderStatus, "awaiting_payment");
      assert.equal(view.reviewRequired, true);
      assert.ok(!view.whatsappMessage);
    } finally {
      f.close();
    }
  }
});
test("aprovação verificada, duplicatas, regressão, reembolso parcial/total e chargeback possuem estados distintos", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    await f.service.pay(order.id, f.session.id, card);
    const attempt = f.store.attempt(order.id)!;
    f.gateway.change(attempt.payment_id!, { status: "approved" });
    await f.service.apply(
      await f.gateway.get(attempt.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    let result = f.service.view(f.store.order(order.id)!);
    assert.equal(result.orderStatus, "payment_confirmed");
    assert.ok(result.whatsappMessage?.includes(order.id));
    assert.ok(!result.whatsappMessage?.includes(card.formData.token));
    const before = f.store.db.prepare("SELECT count(*) n FROM audit").get()!.n;
    await f.service.apply(
      await f.gateway.get(attempt.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(
      f.store.db.prepare("SELECT count(*) n FROM audit").get()!.n,
      before,
    );
    f.gateway.change(attempt.payment_id!, { status: "pending" });
    await f.service.apply(
      await f.gateway.get(attempt.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(f.store.order(order.id)!.payment_status, "approved");
    f.gateway.change(attempt.payment_id!, {
      status: "approved",
      transaction_amount_refunded: 10,
    });
    await f.service.apply(
      await f.gateway.get(attempt.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(f.store.order(order.id)!.payment_status, "partially_refunded");
    assert.equal(f.store.order(order.id)!.order_status, "cancelled");
    f.gateway.change(attempt.payment_id!, {
      status: "refunded",
      transaction_amount_refunded: 61,
    });
    await f.service.apply(
      await f.gateway.get(attempt.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(f.store.order(order.id)!.payment_status, "refunded");
    assert.ok(!f.service.view(f.store.order(order.id)!).whatsappMessage);
  } finally {
    f.close();
  }
  const f2 = fixture();
  try {
    const order = f2.service.create(f2.session.id, input());
    await f2.service.pay(order.id, f2.session.id, card);
    const a = f2.store.attempt(order.id)!;
    f2.gateway.change(a.payment_id!, { status: "charged_back" });
    await f2.service.apply(
      await f2.gateway.get(a.payment_id!),
      f2.store.order(order.id)!,
      a,
    );
    assert.equal(f2.store.order(order.id)!.payment_status, "charged_back");
  } finally {
    f2.close();
  }
});
test("Pix expirado não exibe QR; aprovação tardia exige revisão, mas aprovação aceita não é revertida pelo relógio", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    await f.service.pay(order.id, f.session.id, pix);
    const a = f.store.attempt(order.id)!;
    f.gateway.change(a.payment_id!, {
      date_of_expiration: new Date(Date.now() - 10000).toISOString(),
    });
    await f.service.apply(
      await f.gateway.get(a.payment_id!),
      f.store.order(order.id)!,
      a,
    );
    assert.equal(f.store.order(order.id)!.payment_status, "expired");
    assert.ok(!f.service.view(f.store.order(order.id)!).pix);
    f.gateway.change(a.payment_id!, { status: "approved" });
    await f.service.apply(
      await f.gateway.get(a.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(f.store.order(order.id)!.review_required, 1);
    assert.equal(f.store.order(order.id)!.order_status, "awaiting_payment");
  } finally {
    f.close();
  }
  const f2 = fixture();
  try {
    const order = f2.service.create(f2.session.id, input());
    await f2.service.pay(order.id, f2.session.id, pix);
    const a = f2.store.attempt(order.id)!;
    f2.gateway.change(a.payment_id!, { status: "approved" });
    await f2.service.apply(
      await f2.gateway.get(a.payment_id!),
      f2.store.order(order.id)!,
      a,
    );
    f2.gateway.change(a.payment_id!, {
      date_of_expiration: new Date(Date.now() - 10000).toISOString(),
    });
    await f2.service.apply(
      await f2.gateway.get(a.payment_id!),
      f2.store.order(order.id)!,
      f2.store.attempt(order.id)!,
    );
    assert.equal(f2.store.order(order.id)!.order_status, "payment_confirmed");
    assert.equal(f2.store.order(order.id)!.review_required, 0);
  } finally {
    f2.close();
  }
});
function notification(
  f: ReturnType<typeof fixture>,
  id: string,
  ts = String(Date.now()),
  requestId = randomUUID(),
) {
  const signature = createHmac("sha256", f.config.webhookSecret)
    .update(`id:${id};request-id:${requestId};ts:${ts};`)
    .digest("hex");
  return {
    query: new URLSearchParams({ "data.id": id }),
    signature: `ts=${ts},v1=${signature}`,
    requestId,
    body: { type: "payment", data: { id } },
  };
}
test("webhook HMAC/timestamp/body binding/replay e fila durável; aprovação não vem do corpo do webhook", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    await f.service.pay(order.id, f.session.id, pix);
    const id = f.store.attempt(order.id)!.payment_id!;
    const n = notification(f, id);
    f.service.webhook(n.query, n.signature, n.requestId, n.body);
    f.service.webhook(n.query, n.signature, n.requestId, n.body);
    assert.equal(
      f.store.db.prepare("SELECT count(*) n FROM webhook_jobs").get()!.n,
      1,
    );
    assert.equal(f.store.order(order.id)!.payment_status, "pending");
    assert.throws(() =>
      f.service.webhook(
        n.query,
        n.signature.replace(
          /v1=([a-f0-9])/,
          (_match, first) => "v1=" + (first === "f" ? "e" : "f"),
        ),
        n.requestId,
        n.body,
      ),
    );
    const expired = notification(f, id, String(Date.now() - 600000));
    assert.throws(() =>
      f.service.webhook(
        expired.query,
        expired.signature,
        expired.requestId,
        expired.body,
      ),
    );
    assert.throws(() =>
      f.service.webhook(n.query, n.signature, n.requestId, {
        type: "payment",
        data: { id: "999" },
      }),
    );
    f.gateway.change(id, { status: "approved" });
    await f.service.work();
    assert.equal(f.store.order(order.id)!.order_status, "payment_confirmed");
    assert.equal(
      f.store.db.prepare("SELECT state FROM webhook_jobs").get()!.state,
      "done",
    );
  } finally {
    f.close();
  }
});
test("fila recupera evento após reinício e retenta falha temporária sem perder evento", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    await f.service.pay(order.id, f.session.id, pix);
    const id = f.store.attempt(order.id)!.payment_id!,
      n = notification(f, id);
    f.service.webhook(n.query, n.signature, n.requestId, n.body);
    f.gateway.failGet = true;
    await f.service.work();
    assert.equal(
      f.store.db.prepare("SELECT state FROM webhook_jobs").get()!.state,
      "queued",
    );
    f.gateway.failGet = false;
    f.gateway.change(id, { status: "approved" });
    f.store.close();
    const reopened = new Store(f.config);
    const restarted = new PaymentService(f.config, reopened, f.gateway);
    reopened.db.prepare("UPDATE webhook_jobs SET run_after=0").run();
    await restarted.work();
    assert.equal(reopened.order(order.id)!.order_status, "payment_confirmed");
    assert.ok(restarted.session(f.session.token));
    reopened.close();
  } finally {
    removeTestDirectory(f.dir);
  }
});
test("status fora de ordem não regride aprovação", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    await f.service.pay(order.id, f.session.id, card);
    const a = f.store.attempt(order.id)!;
    const old = await f.gateway.get(a.payment_id!);
    f.gateway.change(a.payment_id!, { status: "approved" });
    await f.service.apply(
      await f.gateway.get(a.payment_id!),
      f.store.order(order.id)!,
      a,
    );
    await f.service.apply(
      old,
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(f.store.order(order.id)!.order_status, "payment_confirmed");
  } finally {
    f.close();
  }
});
test("HTTP: cookie dono+CSRF/origin, BOLA, campos brutos, payload cap, headers e ausência de endpoints administrativos", async () => {
  const f = fixture(),
    server = makeHttp(f.service);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  f.config.origin = `http://127.0.0.1:${address.port}`;
  const base = f.config.origin;
  try {
    const sessionResponse = await fetch(base + "/api/session");
    const csrf = (await sessionResponse.json()).csrfToken;
    const cookie = sessionResponse.headers.get("set-cookie")!.split(";")[0];
    assert.ok(sessionResponse.headers.get("set-cookie")!.includes("HttpOnly"));
    assert.ok(
      sessionResponse.headers.get("set-cookie")!.includes("SameSite=Strict"),
    );
    const headers = {
      "Content-Type": "application/json",
      Cookie: cookie,
      Origin: base,
      "x-csrf-token": csrf,
    };
    const send = (
      url: string,
      value: unknown,
      replace: Record<string, string> = {},
    ) =>
      fetch(base + url, {
        method: "POST",
        headers: { ...headers, ...replace },
        body: JSON.stringify(value),
      });
    assert.equal(
      (await send("/api/orders", input(), { "x-csrf-token": "0".repeat(64) }))
        .status,
      403,
    );
    assert.equal(
      (
        await send("/api/orders", input(), {
          Origin: "https://attacker.invalid",
        })
      ).status,
      403,
    );
    const response = await send("/api/orders", input());
    assert.equal(response.status, 201);
    const order = await response.json();
    assert.equal(order.totalCents, 6100);
    assert.ok(
      response.headers
        .get("content-security-policy")!
        .includes("frame-ancestors 'none'"),
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.ok(!JSON.stringify(order).includes("session_id"));
    const other = await fetch(base + "/api/session");
    const otherCookie = other.headers.get("set-cookie")!.split(";")[0];
    assert.equal(
      (
        await fetch(base + `/api/orders/${order.id}`, {
          headers: { Cookie: otherCookie },
        })
      ).status,
      404,
    );
    assert.equal((await fetch(base + `/api/orders/${order.id}`)).status, 401);
    assert.equal(
      (
        await send(`/api/orders/${order.id}/payments`, {
          ...card,
          formData: { ...card.formData, cvv: "123" },
        })
      ).status,
      400,
    );
    assert.equal(
      (await send("/api/orders", { padding: "x".repeat(40000) })).status,
      413,
    );
    assert.equal((await send("/api/admin/refunds", {})).status, 404);
    assert.equal(
      (await fetch(base + "/../webforge/pages/access.json")).status,
      404,
    );
    const hostStatus = await new Promise<number>((resolve) => {
      const req = request(
        base + "/api/payments/config",
        { headers: { Host: "attacker.invalid" } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      );
      req.end();
    });
    assert.equal(hostStatus, 400);
    const payment = await send(`/api/orders/${order.id}/payments`, pix);
    assert.equal(payment.status, 200);
    assert.equal((await payment.json()).paymentMethod, "pix");
    for (let i = 0; i < 16; i++) await send("/api/orders", { invalid: true });
    assert.equal((await send("/api/orders", input())).status, 429);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    f.close();
  }
});
test("kill switch desativa novas ordens/cobranças e mantém configuração pública sem chave", async () => {
  const f = fixture(false),
    server = makeHttp(f.service);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  f.config.origin = `http://127.0.0.1:${address.port}`;
  try {
    const result = await fetch(f.config.origin + "/api/payments/config");
    const body = await result.json();
    assert.equal(body.enabled, false);
    assert.ok(!("publicKey" in body));
    assert.throws(() => f.service.create(f.session.id, input()));
    assert.equal(f.gateway.calls, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    f.close();
  }
});

test("pending_challenge oficial preserva 3DS; nulos opcionais são aceitos sem aprovar", async () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    await f.service.pay(order.id, f.session.id, card);
    const a = f.store.attempt(order.id)!;
    f.gateway.change(a.payment_id!, {
      status: "pending",
      status_detail: "pending_challenge",
      point_of_interaction: null,
      transaction_amount_refunded: null,
      three_ds_info: {
        external_resource_url: "https://acs-public.tp.mastercard.com/challenge",
        creq: "dGVzdA==",
      },
    });
    await f.service.apply(
      await f.gateway.get(a.payment_id!),
      f.store.order(order.id)!,
      a,
    );
    const result = f.service.view(f.store.order(order.id)!);
    assert.equal(result.paymentStatus, "processing");
    assert.equal(result.gatewayPaymentId, a.payment_id);
    assert.equal(result.threeDS?.creq, "dGVzdA==");
    assert.equal(result.orderStatus, "awaiting_payment");
    assert.ok(!result.whatsappMessage);
    f.gateway.change(a.payment_id!, {
      status: "pending",
      status_detail: null,
      three_ds_info: null,
    });
    await f.service.apply(
      await f.gateway.get(a.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(f.store.order(order.id)!.payment_status, "pending");
  } finally {
    f.close();
  }
});
test("estados de cartão recusado, análise, cancelamento e desconhecido não confirmam pedido; terminal divergente exige revisão", async () => {
  for (const [provider, expected] of [
    ["rejected", "rejected"],
    ["in_process", "processing"],
    ["cancelled", "cancelled"],
    ["unknown-new-state", "unknown"],
  ]) {
    const f = fixture();
    try {
      const order = f.service.create(f.session.id, input());
      await f.service.pay(order.id, f.session.id, card);
      const a = f.store.attempt(order.id)!;
      f.gateway.change(a.payment_id!, {
        status: provider,
        point_of_interaction: null,
        three_ds_info: null,
      });
      await f.service.apply(
        await f.gateway.get(a.payment_id!),
        f.store.order(order.id)!,
        a,
      );
      const result = f.service.view(f.store.order(order.id)!);
      assert.equal(result.paymentStatus, expected);
      assert.notEqual(result.orderStatus, "payment_confirmed");
      assert.ok(!result.whatsappMessage);
    } finally {
      f.close();
    }
  }
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    await f.service.pay(order.id, f.session.id, card);
    const a = f.store.attempt(order.id)!;
    f.gateway.change(a.payment_id!, { status: "charged_back" });
    await f.service.apply(
      await f.gateway.get(a.payment_id!),
      f.store.order(order.id)!,
      a,
    );
    f.gateway.change(a.payment_id!, { status: "approved" });
    await f.service.apply(
      await f.gateway.get(a.payment_id!),
      f.store.order(order.id)!,
      f.store.attempt(order.id)!,
    );
    assert.equal(f.store.order(order.id)!.payment_status, "charged_back");
    assert.equal(f.store.order(order.id)!.review_required, 1);
    assert.equal(f.store.order(order.id)!.order_status, "cancelled");
  } finally {
    f.close();
  }
});
test("backup SQLite consistente é restaurado em arquivo novo com snapshot e fila; não sobrescreve banco", () => {
  const f = fixture();
  try {
    const order = f.service.create(f.session.id, input());
    f.store.enqueue("fixture-event", "100001");
    const backup = path.join(f.dir, "backup.sqlite"),
      restored = path.join(f.dir, "restored.sqlite");
    makeBackup(f.config.databasePath, backup);
    restoreToNewFile(backup, restored);
    const db = new Store({ ...f.config, databasePath: restored });
    try {
      assert.equal(db.order(order.id)!.total_cents, 6100);
      assert.equal(
        db.open<{ details: { name: string } }>(db.order(order.id)!.payload)
          .details.name,
        details.name,
      );
      assert.equal(
        db.db.prepare("SELECT count(*) n FROM webhook_jobs").get()!.n,
        1,
      );
    } finally {
      db.close();
    }
    assert.throws(() => restoreToNewFile(backup, restored));
  } finally {
    f.close();
  }
});
test("falha de banco e auditoria retorna erro genérico sem derrubar HTTP; webhook não recebe falso 202", async () => {
  const f = fixture(),
    server = makeHttp(f.service);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  f.config.origin = `http://127.0.0.1:${address.port}`;
  const original = console.error;
  const logged: string[] = [];
  console.error = (message: unknown) => {
    logged.push(String(message));
  };
  try {
    f.store.close();
    const result = await fetch(f.config.origin + "/api/payments/config");
    assert.equal(result.status, 500);
    const content = await result.text();
    assert.ok(!content.includes("sqlite"));
    assert.ok(!content.includes(f.config.databasePath));
    const webhook = await fetch(f.config.origin + "/api/webhooks/mercadopago", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(webhook.status, 503);
    assert.equal((await fetch(f.config.origin + "/health")).status, 503);
    assert.ok(
      logged.every(
        (line) =>
          line.includes("audit_unavailable") && !line.includes(details.street),
      ),
    );
  } finally {
    console.error = original;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    f.close();
  }
});

test("configuração rejeita banco em dist/public, inclusive diretório pai redirecionado por junction", () => {
  const config = loadConfig({});
  assert.throws(() =>
    loadConfig({ DATABASE_PATH: path.join(config.staticRoot, "leak.css") }),
  );
  assert.throws(() =>
    loadConfig({ DATABASE_PATH: path.resolve("../public/leak.css") }),
  );
  const dir = mkdtempSync(path.join(tmpdir(), "loukos-path-test-"));
  try {
    const link = path.join(dir, "public-alias");
    symlinkSync(
      config.staticRoot,
      link,
      process.platform === "win32" ? "junction" : "dir",
    );
    assert.throws(() =>
      loadConfig({ DATABASE_PATH: path.join(link, "leak.css") }),
    );
  } finally {
    removeTestDirectory(dir);
  }
});
test("restauração rejeita backup SQLite com chave estrangeira órfã antes de copiar arquivo", () => {
  const f = fixture();
  try {
    const backup = path.join(f.dir, "bad.sqlite");
    makeBackup(f.config.databasePath, backup);
    const db = new DatabaseSync(backup);
    db.exec("PRAGMA foreign_keys=OFF");
    db.prepare(
      "INSERT INTO attempts(order_id,idempotency_key,method,status,created_at) VALUES(?,?,?,?,?)",
    ).run("missing-order", randomUUID(), "pix", "pending", Date.now());
    db.close();
    assert.throws(() => verifyBackup(backup));
    assert.throws(() =>
      restoreToNewFile(backup, path.join(f.dir, "must-not-exist.sqlite")),
    );
  } finally {
    f.close();
  }
});
test("restauração rejeita SQLite de outra aplicação mesmo com user_version=1", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "loukos-foreign-backup-"));
  try {
    const source = path.join(dir, "foreign.sqlite"),
      db = new DatabaseSync(source);
    db.exec(
      "PRAGMA user_version=1; CREATE TABLE another_app(id INTEGER PRIMARY KEY)",
    );
    db.close();
    assert.throws(() => verifyBackup(source));
    assert.throws(() =>
      restoreToNewFile(source, path.join(dir, "rejected.sqlite")),
    );
    const fake = new DatabaseSync(source);
    fake.exec("PRAGMA application_id=1280334170");
    fake.close();
    assert.throws(() => verifyBackup(source));
  } finally {
    removeTestDirectory(dir);
  }
});
