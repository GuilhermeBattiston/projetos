import { MercadoPagoConfig, Payment, PaymentMethod, User } from "mercadopago";
import { z } from "zod";
import type { Config } from "./config.ts";
import type { PaymentInput } from "./validation.ts";
const identifier = z
  .union([
    z.string().regex(/^\d{1,30}$/),
    z.number().int().nonnegative().safe(),
  ])
  .transform(String);
const date = z
  .string()
  .min(10)
  .max(50)
  .refine((v) => Number.isFinite(Date.parse(v)));
export const providerSchema = z.object({
  id: identifier,
  live_mode: z.literal(false),
  collector_id: identifier,
  currency_id: z.literal("BRL"),
  transaction_amount: z.number().positive().max(6000),
  external_reference: z.uuid(),
  status: z.string().max(50),
  status_detail: z.string().max(100).nullish(),
  payment_method_id: z.string().max(40),
  payment_type_id: z.string().max(40),
  date_last_updated: date,
  date_of_expiration: date.nullish(),
  transaction_amount_refunded: z.number().nonnegative().max(6000).nullish(),
  point_of_interaction: z
    .object({
      transaction_data: z
        .object({
          qr_code: z.string().max(6000).nullish(),
          qr_code_base64: z
            .string()
            .max(150000)
            .regex(/^[A-Za-z0-9+/=]*$/)
            .nullish(),
        })
        .nullish(),
    })
    .nullish(),
  three_ds_info: z
    .object({
      external_resource_url: z
        .url()
        .max(2000)
        .refine((v) => {
          const u = new URL(v);
          return u.protocol === "https:" && !u.username && !u.password;
        })
        .nullish(),
      creq: z
        .string()
        .max(64000)
        .regex(/^[a-zA-Z0-9_+/=-]+$/)
        .nullish(),
    })
    .nullish(),
});
export type ProviderPayment = z.infer<typeof providerSchema>;
export type Gateway = {
  create: (
    order: { id: string; totalCents: number },
    input: PaymentInput,
    key: string,
  ) => Promise<unknown>;
  get: (id: string) => Promise<unknown>;
  search: (reference: string) => Promise<string[]>;
  ready?: () => Promise<void>;
};
export function makeGateway(config: Config): Gateway {
  const sdk = new MercadoPagoConfig({
    accessToken: config.accessToken,
    options: { timeout: 10_000, maxRetries: 0, testToken: true },
  });
  const payments = new Payment(sdk),
    methods = new PaymentMethod(sdk),
    users = new User(sdk);
  let allowed = new Map<string, string>();
  let checked = 0;
  async function ready() {
    if (Date.now() - checked < 300_000) return;
    const user = await users.get();
    if (String(user.id) !== config.collectorId || user.site_id !== "MLB")
      throw new Error("RECEIVER_MISMATCH");
    const list = await methods.get();
    allowed = new Map(
      list
        .filter((m) => m.status === "active" && m.id && m.payment_type_id)
        .map((m) => [m.id!, m.payment_type_id!]),
    );
    checked = Date.now();
  }
  return {
    ready,
    async create(order, input, key) {
      await ready();
      const type = allowed.get(input.formData.payment_method_id);
      if (
        input.method === "pix"
          ? input.formData.payment_method_id !== "pix" ||
            type !== "bank_transfer"
          : type !== "credit_card"
      )
        throw new Error("METHOD_NOT_ALLOWED");
      if (input.method === "card" && !input.deviceId)
        throw new Error("DEVICE_ID_REQUIRED");
      const f = input.formData;
      return payments.create({
        body: {
          transaction_amount: order.totalCents / 100,
          description: "Loukos por Pizza — HOMOLOGAÇÃO",
          external_reference: order.id,
          notification_url: config.notificationUrl,
          payment_method_id: f.payment_method_id,
          payer: {
            email: f.payer.email,
            ...(f.payer.identification
              ? { identification: f.payer.identification }
              : {}),
          },
          ...(input.method === "card"
            ? {
                token: f.token,
                installments: 1,
                three_d_secure_mode: "optional",
                ...(f.issuer_id !== undefined
                  ? { issuer_id: Number(f.issuer_id) }
                  : {}),
              }
            : {}),
        },
        requestOptions: {
          idempotencyKey: key,
          testToken: true,
          maxRetries: 0,
          ...(input.deviceId ? { meliSessionId: input.deviceId } : {}),
        },
      });
    },
    async get(id) {
      return payments.get({
        id,
        requestOptions: { testToken: true, maxRetries: 1 },
      });
    },
    async search(reference) {
      const result = await payments.search({
        options: {
          external_reference: reference,
          sort: "date_created",
          criteria: "desc",
          limit: 10,
        },
      });
      return (result.results ?? []).flatMap((p) =>
        p.id ? [String(p.id)] : [],
      );
    },
  };
}
export function amountCents(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new Error("INVALID_AMOUNT");
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(value * 100 - cents) > 0.000001)
    throw new Error("INVALID_AMOUNT");
  return cents;
}
export function financialStatus(payment: ProviderPayment): string {
  if (
    payment.status === "pending" &&
    payment.status_detail === "pending_challenge"
  )
    return "processing";
  if (
    payment.status === "approved" &&
    amountCents(payment.transaction_amount_refunded ?? 0) > 0
  )
    return "partially_refunded";
  const states: Record<string, string> = {
    pending: "pending",
    in_process: "processing",
    in_mediation: "processing",
    authorized: "processing",
    approved: "approved",
    rejected: "rejected",
    cancelled: payment.status_detail?.includes("expired")
      ? "expired"
      : "cancelled",
    refunded: "refunded",
    charged_back: "charged_back",
  };
  return states[payment.status] ?? "unknown";
}
