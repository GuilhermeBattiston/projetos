import {
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { pricing, money } from "../../src/domain.ts";
import type { Config } from "./config.ts";
import { Store, type OrderRow, type AttemptRow } from "./store.ts";
import {
  validateOrder,
  validatePayment,
  ApiError,
  type FrozenOrder,
} from "./validation.ts";
import {
  amountCents,
  providerSchema,
  financialStatus,
  type Gateway,
} from "./gateway.ts";
export class PaymentService {
  config: Config;
  store: Store;
  gateway: Gateway;
  busy = false;
  constructor(config: Config, store: Store, gateway: Gateway) {
    this.config = config;
    this.store = store;
    this.gateway = gateway;
  }
  hash(value: string) {
    return createHmac("sha256", this.config.sessionSecret)
      .update(value)
      .digest("hex");
  }
  session(raw: string | undefined) {
    const id = raw && /^[a-f0-9]{64}$/.test(raw) ? this.hash(raw) : "";
    const session = id
      ? (this.store.db
          .prepare(
            "SELECT id,csrf,expires FROM sessions WHERE id=? AND expires>?",
          )
          .get(id, Date.now()) as
          { id: string; csrf: string; expires: number } | undefined)
      : undefined;
    return session;
  }
  newSession() {
    const token = randomBytes(32).toString("hex"),
      id = this.hash(token),
      csrf = randomBytes(32).toString("hex");
    this.store.db
      .prepare("INSERT INTO sessions(id,csrf,expires) VALUES(?,?,?)")
      .run(id, csrf, Date.now() + 8 * 3600_000);
    return { token, id, csrf };
  }
  requireEnabled() {
    if (!this.config.enabled)
      throw new ApiError(
        503,
        "payments_disabled",
        "Pagamentos integrados estão desativados. Use o WhatsApp.",
      );
  }
  owned(id: string, session: string) {
    const order = this.store.order(id);
    if (!order || order.session_id !== session)
      throw new ApiError(404, "not_found", "Pedido não encontrado.");
    return order;
  }
  create(session: string, value: unknown) {
    this.requireEnabled();
    const input = validateOrder(value);
    try {
      return this.view(
        this.store.createOrder(
          session,
          input.requestId,
          {
            items: input.items,
            details: input.details,
            pricingPolicy: pricing.halfAndHalf,
          },
          input.productsCents,
          this.config.deliveryCents,
        ),
      );
    } catch (e) {
      if (e instanceof Error && e.message === "REQUEST_CONFLICT")
        throw new ApiError(
          409,
          "request_conflict",
          "A identificação da tentativa já está vinculada a outro pedido.",
        );
      throw e;
    }
  }
  view(order: OrderRow) {
    const attempt = this.store.attempt(order.id);
    const result: {
      id: string;
      totalCents: number;
      productsCents: number;
      deliveryCents: number;
      currency: "BRL";
      paymentStatus: string;
      orderStatus: string;
      createdAt: string;
      reviewRequired: boolean;
      paymentMethod?: "pix" | "card";
      gatewayPaymentId?: string;
      threeDS?: { externalResourceURL: string; creq: string };
      pix?: { qrCode: string; qrCodeBase64: string; expiresAt: string };
      whatsappMessage?: string;
    } = {
      id: order.id,
      totalCents: order.total_cents,
      productsCents: order.products_cents,
      deliveryCents: order.delivery_cents,
      currency: "BRL",
      paymentStatus: order.payment_status,
      orderStatus: order.order_status,
      createdAt: new Date(order.created_at).toISOString(),
      reviewRequired: !!order.review_required,
    };
    if (attempt) result.paymentMethod = attempt.method;
    if (attempt?.payment_id && attempt.updated_at > 0 && !order.review_required)
      result.gatewayPaymentId = attempt.payment_id;
    if (
      attempt?.three_ds &&
      order.payment_status === "processing" &&
      !order.review_required
    )
      result.threeDS = this.store.open(attempt.three_ds);
    if (
      !order.review_required &&
      attempt?.pix &&
      ["pending", "processing"].includes(order.payment_status)
    ) {
      const pix = this.store.open<{
        qrCode: string;
        qrCodeBase64: string;
        expiresAt: string;
      }>(attempt.pix);
      if (Date.parse(pix.expiresAt) > Date.now()) result.pix = pix;
    }
    if (
      order.payment_status === "approved" &&
      order.order_status === "payment_confirmed" &&
      !order.review_required
    ) {
      const snap = this.store.open<FrozenOrder>(order.payload);
      result.whatsappMessage = [
        "*HOMOLOGAÇÃO — não preparar pedido real*",
        `Loukos por Pizza — pedido ${order.id}`,
        `Cliente: ${snap.details.name}`,
        ...snap.items.map(
          (i) =>
            `${i.quantity}x ${i.name} — ${money(i.subtotalCents)}\n${i.description}`,
        ),
        `Endereço: ${snap.details.street}, ${snap.details.number}, ${snap.details.neighborhood}`,
        ...[
          snap.details.complement,
          snap.details.reference,
          snap.details.notes,
        ].filter(Boolean),
        `Produtos: ${money(order.products_cents)}`,
        `Entrega de homologação: ${money(order.delivery_cents)}`,
        `Total: ${money(order.total_cents)}`,
        `Método: ${attempt?.method === "pix" ? "Pix" : "Cartão de crédito"}`,
        "Estado verificado no servidor: aprovado em ambiente de testes.",
        "O texto não constitui comprovante. Consulte o painel oficial do gateway.",
      ].join("\n");
    }
    return result;
  }
  quarantine(id: string, reason: string) {
    this.store.tx(() => {
      this.store.db
        .prepare(
          "UPDATE orders SET review_required=1,order_status=CASE WHEN order_status='cancelled' THEN order_status ELSE 'awaiting_payment' END WHERE id=?",
        )
        .run(id);
      this.store.audit(reason, id);
    });
  }
  async pay(id: string, session: string, value: unknown) {
    this.requireEnabled();
    const input = validatePayment(value),
      order = this.owned(id, session);
    if (order.review_required)
      throw new ApiError(
        409,
        "review_required",
        "Este pedido precisa de revisão do atendimento.",
      );
    const { attempt, fresh } = this.store.reserveAttempt(id, input.method);
    if (!fresh) {
      await this.reconcile(order, attempt);
      return this.view(this.store.order(id)!);
    }
    try {
      const created = await this.gateway.create(
        { id, totalCents: order.total_cents },
        input,
        attempt.idempotency_key,
      );
      const parsed = providerSchema.safeParse(created);
      if (!parsed.success) {
        this.quarantine(id, "provider_creation_invalid");
        throw new Error("PROVIDER_INVALID");
      }
      try {
        this.validateEvidence(parsed.data, order, attempt);
      } catch {
        this.quarantine(id, "financial_mismatch");
        throw new Error("FINANCIAL_MISMATCH");
      }
      this.store.db
        .prepare(
          "UPDATE attempts SET payment_id=?,status='processing' WHERE order_id=? AND payment_id IS NULL",
        )
        .run(parsed.data.id, id);
      // A response from create is never enough: fetch the resource independently.
      await this.apply(
        await this.gateway.get(parsed.data.id),
        order,
        this.store.attempt(id)!,
      );
    } catch {
      this.store.tx(() => {
        this.store.db
          .prepare(
            "UPDATE attempts SET status='unknown' WHERE order_id=? AND status='creating'",
          )
          .run(id);
        this.store.db
          .prepare(
            "UPDATE orders SET payment_status='unknown' WHERE id=? AND payment_status='pending'",
          )
          .run(id);
        this.store.audit("payment_ambiguous", id);
      });
    }
    return this.view(this.store.order(id)!);
  }
  validateEvidence(
    payment: ReturnType<typeof providerSchema.parse>,
    order: OrderRow,
    attempt: AttemptRow,
  ) {
    if (
      payment.collector_id !== this.config.collectorId ||
      payment.external_reference !== order.id ||
      amountCents(payment.transaction_amount) !== order.total_cents ||
      (attempt.payment_id !== null && attempt.payment_id !== payment.id) ||
      (attempt.method === "pix"
        ? payment.payment_method_id !== "pix" ||
          payment.payment_type_id !== "bank_transfer"
        : payment.payment_type_id !== "credit_card") ||
      amountCents(payment.transaction_amount_refunded ?? 0) > order.total_cents
    )
      throw new Error("FINANCIAL_MISMATCH");
  }
  async apply(value: unknown, order: OrderRow, attempt: AttemptRow) {
    const checked = providerSchema.safeParse(value);
    if (!checked.success) {
      this.quarantine(order.id, "provider_evidence_invalid");
      throw new Error("PROVIDER_INVALID");
    }
    const payment = checked.data;
    try {
      this.validateEvidence(payment, order, attempt);
    } catch {
      this.quarantine(order.id, "financial_mismatch");
      throw new Error("FINANCIAL_MISMATCH");
    }
    let status = financialStatus(payment);
    const updated = Date.parse(payment.date_last_updated);
    const pixData = payment.point_of_interaction?.transaction_data;
    const expiresAt = payment.date_of_expiration;
    if (
      attempt.method === "pix" &&
      ["pending", "processing"].includes(status) &&
      expiresAt &&
      Date.parse(expiresAt) <= Date.now()
    )
      status = "expired";
    this.store.tx(() => {
      const current = this.store.attempt(order.id)!,
        fresh = this.store.order(order.id)!;
      if (current.payment_id && current.payment_id !== payment.id)
        throw new Error("PAYMENT_CONFLICT");
      if (updated < current.updated_at) {
        this.store.audit("stale_gateway_result", order.id);
        return;
      }
      if (
        updated === current.updated_at &&
        status === fresh.payment_status &&
        current.payment_id === payment.id &&
        current.status_detail === (payment.status_detail ?? null)
      )
        return;
      const final = ["refunded", "charged_back"];
      if (
        final.includes(fresh.payment_status) &&
        status !== fresh.payment_status
      ) {
        this.store.db
          .prepare("UPDATE orders SET review_required=1 WHERE id=?")
          .run(order.id);
        this.store.audit("provider_terminal_status_changed_review", order.id);
        return;
      }
      if (
        fresh.payment_status === "partially_refunded" &&
        !["partially_refunded", ...final].includes(status)
      ) {
        this.store.audit("refund_regression_ignored", order.id);
        return;
      }
      if (
        fresh.payment_status === "approved" &&
        [
          "pending",
          "processing",
          "rejected",
          "cancelled",
          "expired",
          "unknown",
        ].includes(status)
      ) {
        this.store.audit("approval_regression_ignored", order.id);
        return;
      }
      let review = fresh.review_required;
      if (
        status === "approved" &&
        fresh.payment_status !== "approved" &&
        (["expired", "cancelled", "rejected"].includes(fresh.payment_status) ||
          (expiresAt && Date.parse(expiresAt) < Date.now()))
      )
        review = 1;
      if (status === "unknown") review = 1;
      let pix: string | null = null;
      if (
        attempt.method === "pix" &&
        ["pending", "processing"].includes(status)
      ) {
        if (
          pixData?.qr_code &&
          pixData.qr_code_base64 &&
          expiresAt &&
          Date.parse(expiresAt) > Date.now()
        )
          pix = this.store.seal({
            qrCode: pixData.qr_code,
            qrCodeBase64: pixData.qr_code_base64,
            expiresAt,
          });
        else review = 1;
      }
      const orderStatus =
        status === "approved" && !review
          ? "payment_confirmed"
          : [
                "refunded",
                "charged_back",
                "cancelled",
                "rejected",
                "expired",
                "partially_refunded",
              ].includes(status)
            ? "cancelled"
            : "awaiting_payment";
      const threeDS =
        payment.three_ds_info?.external_resource_url &&
        payment.three_ds_info.creq &&
        status === "processing"
          ? this.store.seal({
              externalResourceURL: payment.three_ds_info.external_resource_url,
              creq: payment.three_ds_info.creq,
            })
          : null;
      const statusDetail =
        payment.status_detail && /^[a-z_]{1,100}$/.test(payment.status_detail)
          ? payment.status_detail
          : null;
      this.store.db
        .prepare(
          "UPDATE attempts SET payment_id=?,status=?,status_detail=?,updated_at=?,pix=?,three_ds=?,last_checked=? WHERE order_id=?",
        )
        .run(
          payment.id,
          status,
          statusDetail,
          updated,
          pix,
          threeDS,
          Date.now(),
          order.id,
        );
      this.store.db
        .prepare(
          "UPDATE orders SET payment_status=?,order_status=?,review_required=? WHERE id=?",
        )
        .run(status, orderStatus, review, order.id);
      this.store.audit(
        review ? "payment_review_required" : `payment_${status}`,
        order.id,
      );
    });
  }
  async reconcile(order: OrderRow, attempt: AttemptRow) {
    if (!this.config.enabled || Date.now() - attempt.last_checked < 5000)
      return;
    this.store.db
      .prepare("UPDATE attempts SET last_checked=? WHERE order_id=?")
      .run(Date.now(), order.id);
    try {
      if (attempt.payment_id) {
        await this.apply(
          await this.gateway.get(attempt.payment_id),
          order,
          attempt,
        );
        return;
      }
      const ids = await this.gateway.search(order.id);
      if (ids.length > 1) {
        this.quarantine(order.id, "multiple_gateway_payments");
        return;
      }
      if (ids.length === 1)
        await this.apply(await this.gateway.get(ids[0]), order, attempt);
      // Zero results are ambiguous: never generate a fresh key or new charge.
    } catch {
      this.store.audit("reconciliation_failed", order.id);
    }
  }
  async status(id: string, session: string) {
    const order = this.owned(id, session),
      attempt = this.store.attempt(id);
    if (attempt) await this.reconcile(order, attempt);
    return this.view(this.store.order(id)!);
  }
  webhook(
    query: URLSearchParams,
    signature: string,
    requestId: string,
    body: unknown,
  ) {
    if (!this.config.enabled)
      throw new ApiError(503, "payments_disabled", "Notificações desativadas.");
    const paymentId = query.get("data.id") ?? "";
    const rejectSignature = (reason: string): never => {
      this.store.audit(reason, "webhook");
      throw new ApiError(401, "invalid_signature", "Notificação inválida.");
    };
    if (!/^\d{1,30}$/.test(paymentId))
      rejectSignature("webhook_invalid_query_id");
    if (
      !requestId ||
      requestId.length > 200 ||
      !/^[-a-zA-Z0-9]+$/.test(requestId)
    )
      rejectSignature("webhook_invalid_request_id");
    const parts = signature.split(",").map((part) => part.trim());
    if (parts.length !== 2)
      rejectSignature("webhook_invalid_signature_format");
    const ts = parts.find((p) => p.startsWith("ts="))?.slice(3) ?? "",
      v1 = parts.find((p) => p.startsWith("v1="))?.slice(3) ?? "";
    if (!/^\d{10,13}$/.test(ts) || !/^[a-f0-9]{64}$/.test(v1))
      rejectSignature("webhook_invalid_signature_format");
    const timestamp = Number(ts) * (ts.length === 10 ? 1000 : 1);
    if (Math.abs(Date.now() - timestamp) > 300_000)
      throw new ApiError(401, "stale_signature", "Notificação expirada.");
    const expected = createHmac("sha256", this.config.webhookSecret)
      .update(`id:${paymentId};request-id:${requestId};ts:${ts};`)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(v1, "hex")))
      rejectSignature("webhook_signature_mismatch");
    if (
      !body ||
      typeof body !== "object" ||
      !("type" in body) ||
      body.type !== "payment" ||
      !("data" in body) ||
      !body.data ||
      typeof body.data !== "object" ||
      !("id" in body.data) ||
      String(body.data.id) !== paymentId
    )
      throw new ApiError(400, "invalid_event", "Evento de pagamento inválido.");
    const id = createHash("sha256")
      .update(`${requestId}:${ts}:${v1}`)
      .digest("hex");
    this.store.enqueue(id, paymentId);
  }
  async work() {
    if (this.busy || !this.config.enabled) return;
    this.busy = true;
    try {
      for (let n = 0; n < 20; n++) {
        const job = this.store.claim();
        if (!job) break;
        try {
          const payment = providerSchema.parse(
            await this.gateway.get(job.payment_id),
          );
          const order = this.store.order(payment.external_reference);
          if (order) {
            const attempt = this.store.attempt(order.id);
            if (attempt) await this.apply(payment, order, attempt);
          }
          this.store.finish(job, true);
        } catch {
          this.store.finish(job, false);
        }
      }
    } finally {
      this.busy = false;
    }
  }
  async reconcileDue() {
    if (!this.config.enabled) return;
    const attempts = this.store.db
      .prepare(
        "SELECT a.* FROM attempts a JOIN orders o ON o.id=a.order_id WHERE a.last_checked<? AND o.review_required=0 AND o.created_at>? ORDER BY a.last_checked LIMIT 20",
      )
      .all(
        Date.now() - 60_000,
        Date.now() - 90 * 24 * 3600_000,
      ) as unknown as AttemptRow[];
    for (const attempt of attempts) {
      const order = this.store.order(attempt.order_id);
      if (order) await this.reconcile(order, attempt);
    }
  }
}
