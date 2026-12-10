import { z } from "zod";
import {
  quoteItem,
  sizes,
  borders,
  flavors,
  products,
  type CartItem,
  type CheckoutDetails,
} from "../../src/domain.ts";
export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const hasControl = (s: string, allowNewlines = false) =>
  Array.from(s).some((c) => {
    const code = c.charCodeAt(0);
    return code < 32 && !(allowNewlines && [9, 10, 13].includes(code));
  });
const note = z
  .string()
  .max(200)
  .refine((s) => !hasControl(s, true));
const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\w-]+$/);
const quantity = z.number().int().min(1).max(20);
const itemSchema = z.discriminatedUnion("kind", [
  z
    .object({
      id,
      kind: z.literal("pizza"),
      selection: z
        .object({
          sizeId: id,
          flavorIds: z.array(id).min(1).max(2),
          borderId: id,
          note,
          quantity,
          extraIds: z.array(z.never()).optional(),
          removals: z.array(z.never()).optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({ id, kind: z.literal("product"), productId: id, note, quantity })
    .strict(),
]);
const line = (max: number, required = false) =>
  z
    .string()
    .max(max)
    .refine((s) => !required || s.trim().length > 0)
    .refine((s) => !hasControl(s));
export const orderSchema = z
  .object({
    requestId: z.uuid(),
    items: z.array(itemSchema).min(1).max(30),
    details: z
      .object({
        name: line(100, true),
        street: line(150, true),
        number: line(20, true),
        neighborhood: line(100, true),
        complement: line(100),
        reference: line(150),
        notes: line(300),
      })
      .strict(),
  })
  .strict();
const payer = z
  .object({
    email: z.email().max(254),
    identification: z
      .object({
        type: z.enum(["CPF", "CNPJ"]),
        number: z.string().regex(/^\d{11}(?:\d{3})?$/),
      })
      .strict()
      .optional(),
  })
  .strict();
export const paymentSchema = z
  .object({
    method: z.enum(["pix", "card"]),
    deviceId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{8,200}$/)
      .optional(),
    formData: z
      .object({
        token: z
          .string()
          .regex(/^[a-f0-9]{32}$/)
          .optional(),
        payment_method_id: z.string().regex(/^[a-z0-9_]{2,40}$/),
        payer,
        issuer_id: z
          .union([
            z.string().regex(/^\d{1,20}$/),
            z.number().int().nonnegative(),
          ])
          .optional(),
        installments: z.literal(1).optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (
      p.method === "pix" &&
      (p.formData.payment_method_id !== "pix" || p.formData.token)
    )
      ctx.addIssue({ code: "custom", message: "Pix inválido" });
    if (
      p.method === "card" &&
      (!p.formData.token || p.formData.payment_method_id === "pix")
    )
      ctx.addIssue({ code: "custom", message: "Cartão inválido" });
  });
export type PaymentInput = z.infer<typeof paymentSchema>;
export type FrozenItem = {
  item: CartItem;
  name: string;
  unitCents: number;
  subtotalCents: number;
  quantity: number;
  description: string;
};
export type FrozenOrder = {
  items: FrozenItem[];
  details: CheckoutDetails;
  pricingPolicy: "maior" | "media";
};
export function validateOrder(value: unknown) {
  const parsed = orderSchema.safeParse(value);
  if (!parsed.success)
    throw new ApiError(
      400,
      "invalid_order",
      "Confira os itens e os dados de entrega.",
    );
  const data = parsed.data;
  if (new Set(data.items.map((i) => i.id)).size !== data.items.length)
    throw new ApiError(
      400,
      "duplicate_item",
      "Identificadores de itens repetidos.",
    );
  const items: FrozenItem[] = data.items.map((item) => {
    const q = quoteItem(item);
    if (!q.valid)
      throw new ApiError(
        400,
        "invalid_item",
        "Produto ou personalização indisponível.",
      );
    const quantity =
      item.kind === "pizza" ? item.selection.quantity : item.quantity;
    const name =
      item.kind === "pizza"
        ? `Pizza ${sizes.find((s) => s.id === item.selection.sizeId)!.name}`
        : products.find((p) => p.id === item.productId)!.name;
    const description =
      item.kind === "pizza"
        ? `${item.selection.flavorIds.map((id) => flavors.find((f) => f.id === id)!.name).join(" / ")}; ${borders.find((b) => b.id === item.selection.borderId)!.name}; ${item.selection.note}`
        : item.note;
    return {
      item,
      name,
      description,
      quantity,
      unitCents: q.unit,
      subtotalCents: q.subtotal,
    };
  });
  const productsCents = items.reduce((sum, i) => sum + i.subtotalCents, 0);
  if (
    !Number.isSafeInteger(productsCents) ||
    productsCents <= 0 ||
    productsCents > 500_000
  )
    throw new ApiError(
      400,
      "invalid_total",
      "Valor fora dos limites de homologação.",
    );
  return { ...data, items, productsCents };
}
export function validatePayment(value: unknown): PaymentInput {
  const parsed = paymentSchema.safeParse(value);
  if (!parsed.success)
    throw new ApiError(
      400,
      "invalid_payment",
      "Use apenas o formulário oficial de pagamento.",
    );
  return parsed.data;
}
