import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  money,
  whatsappUrl,
  type CartItem,
  type CheckoutDetails,
} from "./domain";
import type { GatewaySubmission } from "./GatewayBrick";

const GatewayBrick = lazy(() => import("./GatewayBrick"));
const storedOrderKey = "webforge.loukos.payment-order.v1";
const recoveryWindowMs = 8 * 60 * 60 * 1000;
const isolated = import.meta.env.VITE_PAYMENTS_SERVICE === "isolated";
const idPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Configuration = {
  enabled: boolean;
  mode: "off" | "sandbox";
  publicKey?: string;
};
type Order = {
  id: string;
  totalCents: number;
  productsCents: number;
  deliveryCents: number;
  currency: "BRL";
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
  paymentMethod?: string;
  reviewRequired: boolean;
  whatsappMessage?: string;
  gatewayPaymentId?: string;
  threeDS?: { externalResourceURL: string; creq: string };
  pix?: { qrCode: string; qrCodeBase64: string; expiresAt: string };
};
type Props = {
  items: CartItem[];
  details: CheckoutDetails;
  checkForm: () => boolean;
  onLock: (locked: boolean) => void;
};
const pendingStatuses = new Set(["pending", "processing", "unknown"]);
const statusLabels: Record<string, string> = {
  pending: "Aguardando pagamento",
  processing: "Pagamento em análise",
  approved: "Pagamento de teste confirmado",
  rejected: "Pagamento recusado",
  cancelled: "Pagamento cancelado",
  expired: "Prazo de pagamento encerrado",
  refunded: "Pagamento estornado",
  partially_refunded: "Pagamento parcialmente estornado",
  charged_back: "Pagamento contestado",
  unknown: "Confirmação pendente de conciliação",
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function integer(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) &&
    Number(value) >= 0 &&
    Number(value) <= 100_000_000
  );
}
function parseOrder(value: unknown): Order {
  if (
    !record(value) ||
    typeof value.id !== "string" ||
    !idPattern.test(value.id) ||
    value.currency !== "BRL" ||
    !integer(value.totalCents) ||
    !integer(value.productsCents) ||
    !integer(value.deliveryCents) ||
    value.totalCents !== value.productsCents + value.deliveryCents ||
    typeof value.paymentStatus !== "string" ||
    typeof value.orderStatus !== "string" ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt))
  ) {
    throw new Error("Não foi possível validar o resumo do pedido.");
  }
  let pix: Order["pix"];
  let threeDS: Order["threeDS"];
  if (
    record(value.threeDS) &&
    typeof value.threeDS.externalResourceURL === "string" &&
    /^https:\/\/[^/@\s]+\//.test(value.threeDS.externalResourceURL) &&
    value.threeDS.externalResourceURL.length <= 2000 &&
    typeof value.threeDS.creq === "string" &&
    /^[A-Za-z0-9_+/=-]{1,20000}$/.test(value.threeDS.creq)
  ) {
    threeDS = {
      externalResourceURL: value.threeDS.externalResourceURL,
      creq: value.threeDS.creq,
    };
  }
  if (
    record(value.pix) &&
    typeof value.pix.qrCode === "string" &&
    value.pix.qrCode.length <= 5000 &&
    typeof value.pix.qrCodeBase64 === "string" &&
    value.pix.qrCodeBase64.length <= 200_000 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(value.pix.qrCodeBase64) &&
    typeof value.pix.expiresAt === "string" &&
    Number.isFinite(Date.parse(value.pix.expiresAt))
  ) {
    pix = {
      qrCode: value.pix.qrCode,
      qrCodeBase64: value.pix.qrCodeBase64,
      expiresAt: value.pix.expiresAt,
    };
  }
  return {
    id: value.id,
    currency: "BRL",
    totalCents: value.totalCents,
    productsCents: value.productsCents,
    deliveryCents: value.deliveryCents,
    paymentStatus: value.paymentStatus,
    orderStatus: value.orderStatus,
    createdAt: value.createdAt,
    paymentMethod:
      typeof value.paymentMethod === "string" ? value.paymentMethod : undefined,
    reviewRequired: value.reviewRequired !== false,
    gatewayPaymentId:
      typeof value.gatewayPaymentId === "string" &&
      /^\d{1,25}$/.test(value.gatewayPaymentId)
        ? value.gatewayPaymentId
        : undefined,
    threeDS,
    whatsappMessage:
      typeof value.whatsappMessage === "string" &&
      value.whatsappMessage.length <= 20_000
        ? value.whatsappMessage
        : undefined,
    pix,
  };
}

class ApiError extends Error {
  constructor(readonly status: number) {
    super("Não foi possível concluir a solicitação.");
  }
}
async function api(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    signal: init.signal ?? AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json();
}

export default function OnlinePayment({
  items,
  details,
  checkForm,
  onLock,
}: Props) {
  const [configuration, setConfiguration] = useState<Configuration>({
    enabled: false,
    mode: "off",
  });
  const [loading, setLoading] = useState(isolated);
  const [order, setOrder] = useState<Order>();
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [submissionAttempted, setSubmissionAttempted] = useState(false);
  const [recoveryBlocked, setRecoveryBlocked] = useState(false);
  const [recoveryReference, setRecoveryReference] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const orderId = order?.id;
  const paymentStatus = order?.paymentStatus;
  const paymentMethod = order?.paymentMethod;
  const csrf = useRef("");
  const submitting = useRef(false);
  const creating = useRef(false);
  const mounted = useRef(true);

  const receiveOrder = useCallback(
    (value: unknown) => {
      const snapshot = parseOrder(value);
      setOrder(snapshot);
      if (snapshot.paymentMethod) setSubmissionAttempted(true);
      onLock(true);
      setRecoveryReference(snapshot.id);
      try {
        // This is a non-secret reference, not an authorization/payment token or a
        // financial source of truth. The HttpOnly session still authorizes reads.
        // Polls cannot extend recovery beyond eight hours from order creation.
        localStorage.setItem(
          storedOrderKey,
          JSON.stringify({
            version: 1,
            id: snapshot.id,
            expiresAt: Math.min(
              Date.now() + recoveryWindowMs,
              Date.parse(snapshot.createdAt) + recoveryWindowMs,
            ),
          }),
        );
        sessionStorage.removeItem(storedOrderKey);
      } catch {
        /* ID remains visible; no credentials or personal data fallback. */
      }
      return snapshot;
    },
    [onLock],
  );

  useEffect(() => {
    mounted.current = true;
    if (!isolated)
      return () => {
        mounted.current = false;
      };
    const controller = new AbortController();
    (async () => {
      try {
        const config = await api("/api/payments/config", {
          signal: controller.signal,
        });
        if (!mounted.current || !record(config)) return;
        const enabled =
          config.enabled === true &&
          config.mode === "sandbox" &&
          typeof config.publicKey === "string" &&
          config.publicKey.length >= 8 &&
          config.publicKey.length <= 200;
        setConfiguration(
          enabled
            ? {
                enabled: true,
                mode: "sandbox",
                publicKey: String(config.publicKey),
              }
            : { enabled: false, mode: "off" },
        );
        const session = await api("/api/session", {
          signal: controller.signal,
        });
        if (
          !record(session) ||
          typeof session.csrfToken !== "string" ||
          session.csrfToken.length < 16 ||
          session.csrfToken.length > 256
        )
          throw new Error("Sessão indisponível.");
        csrf.current = session.csrfToken;
        let saved: unknown = null;
        try {
          const raw = localStorage.getItem(storedOrderKey);
          saved = raw ? JSON.parse(raw) : null;
          // Migrate the earlier in-tab reference, without trusting its status.
          if (!saved) {
            const legacy = sessionStorage.getItem(storedOrderKey);
            if (legacy && idPattern.test(legacy))
              saved = {
                version: 1,
                id: legacy,
                expiresAt: Date.now() + recoveryWindowMs,
              };
          }
        } catch {
          setRecoveryBlocked(true);
          setFeedback(
            "Não foi possível recuperar a referência do pedido. Consulte o atendimento antes de iniciar outro pagamento.",
          );
        }
        if (saved) {
          if (
            !record(saved) ||
            saved.version !== 1 ||
            typeof saved.id !== "string" ||
            !idPattern.test(saved.id) ||
            typeof saved.expiresAt !== "number" ||
            !Number.isSafeInteger(saved.expiresAt)
          ) {
            setRecoveryBlocked(true);
            setFeedback(
              "A referência do pedido não pôde ser validada. Consulte o atendimento antes de iniciar outro pagamento.",
            );
            return;
          }
          setRecoveryReference(saved.id);
          if (
            saved.expiresAt <= Date.now() ||
            saved.expiresAt > Date.now() + recoveryWindowMs + 5000
          ) {
            // Preserve the reference for support; expiry must not silently
            // unlock another charge whose previous outcome is still unknown.
            setRecoveryBlocked(true);
            setFeedback(
              "O prazo de retomada automática deste pedido terminou. Informe a referência ao atendimento antes de tentar outro pagamento.",
            );
            return;
          }
          try {
            const restored = await api("/api/orders/" + saved.id, {
              signal: controller.signal,
            });
            if (mounted.current) receiveOrder(restored);
          } catch (error) {
            if (
              error instanceof ApiError &&
              [401, 404].includes(error.status)
            ) {
              setRecoveryBlocked(true);
              setFeedback(
                "Há um pedido anterior que não pôde ser recuperado nesta sessão. Consulte o atendimento antes de tentar outro pagamento.",
              );
            } else throw error;
          }
        }
      } catch {
        if (mounted.current && !controller.signal.aborted) {
          setConfiguration({ enabled: false, mode: "off" });
          setFeedback(
            "Pagamento online indisponível. Continue pelo WhatsApp ou tente consultar novamente mais tarde.",
          );
        }
      } finally {
        if (mounted.current && !controller.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      mounted.current = false;
      controller.abort();
    };
  }, [receiveOrder]);

  const refresh = useCallback(async () => {
    if (!order) return;
    setBusy(true);
    try {
      receiveOrder(await api("/api/orders/" + order.id));
      setFeedback("Situação consultada no servidor.");
    } catch {
      setFeedback(
        "Não foi possível consultar agora. Não refaça o pagamento; aguarde a conciliação.",
      );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [order, receiveOrder]);

  useEffect(() => {
    if (
      !orderId ||
      !paymentStatus ||
      !pendingStatuses.has(paymentStatus) ||
      !paymentMethod
    )
      return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let interval = 5000;
    async function poll() {
      if (!active) return;
      if (!document.hidden) {
        try {
          const value = await api("/api/orders/" + orderId);
          if (active) receiveOrder(value);
        } catch {
          if (active)
            setFeedback(
              "A confirmação está demorando. Consulte novamente; não refaça o pagamento.",
            );
        }
      }
      interval = Math.min(interval * 2, 30_000);
      if (active) timer = setTimeout(poll, interval);
    }
    timer = setTimeout(poll, interval);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [orderId, paymentStatus, paymentMethod, receiveOrder]);

  async function begin() {
    if (
      !configuration.enabled ||
      creating.current ||
      order ||
      recoveryBlocked ||
      !checkForm()
    )
      return;
    creating.current = true;
    onLock(true);
    setBusy(true);
    setFeedback("Registrando o pedido de teste…");
    try {
      receiveOrder(
        await api("/api/orders", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": csrf.current,
          },
          body: JSON.stringify({ items, details, requestId }),
        }),
      );
      setFeedback(
        "Confira o total calculado pelo servidor. Use somente dados de teste.",
      );
    } catch {
      setFeedback(
        "Não foi possível confirmar o registro. Use “Preparar pagamento de teste” para consultar a mesma solicitação, sem criar outra.",
      );
    } finally {
      creating.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const submit = useCallback(
    async (data: GatewaySubmission) => {
      if (
        !order ||
        !configuration.enabled ||
        submitting.current ||
        submissionAttempted ||
        order.paymentMethod
      )
        throw new Error("Consulte o pedido antes de qualquer nova tentativa.");
      submitting.current = true;
      setBusy(true);
      // Lock before the request, including timeouts: never leave a card form that
      // could create another charge when the outcome of this attempt is unknown.
      setSubmissionAttempted(true);
      try {
        const value = await api("/api/orders/" + order.id + "/payments", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": csrf.current,
          },
          body: JSON.stringify(data),
        });
        if (mounted.current) {
          receiveOrder(value);
          setFeedback(
            "Solicitação enviada. A confirmação depende da consulta do servidor ao gateway.",
          );
        }
      } catch {
        if (mounted.current) {
          setFeedback(
            "Resultado ainda não confirmado. Não refaça o pagamento; consulte o pedido.",
          );
          try {
            receiveOrder(await api("/api/orders/" + order.id));
          } catch {
            /* Preserve uncertain state and do not repeat POST. */
          }
        }
      } finally {
        submitting.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [order, configuration.enabled, submissionAttempted, receiveOrder],
  );
  const gatewayFailure = useCallback((message?: string) => {
    setFeedback(
      message ??
        "O formulário do Mercado Pago encontrou um erro. Confira os campos e consulte a situação do pedido antes de tentar novamente.",
    );
  }, []);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback("Conteúdo copiado.");
    } catch {
      setFeedback(
        "Cópia indisponível. Selecione o texto exibido e copie manualmente.",
      );
    }
  }
  const confirmed =
    order?.paymentStatus === "approved" &&
    order.orderStatus === "payment_confirmed" &&
    !order.reviewRequired;
  const showBrick =
    configuration.enabled &&
    !!configuration.publicKey &&
    order &&
    order.paymentStatus === "pending" &&
    !submissionAttempted &&
    !order.paymentMethod;
  const showGatewayStatus =
    configuration.enabled &&
    configuration.publicKey &&
    order?.gatewayPaymentId &&
    order.paymentMethod === "card" &&
    pendingStatuses.has(order.paymentStatus);
  const pixAvailable =
    order?.pix &&
    pendingStatuses.has(order.paymentStatus) &&
    Date.parse(order.pix.expiresAt) > Date.now();
  const statusLabel =
    order?.reviewRequired || (order?.paymentStatus === "approved" && !confirmed)
      ? "Pagamento em revisão pelo atendimento"
      : (statusLabels[order?.paymentStatus ?? ""] ?? "Situação não confirmada");

  return (
    <section
      className="online-payment"
      aria-labelledby="online-payment-heading"
    >
      <h3 id="online-payment-heading">Pix e cartão de crédito</h3>
      {loading ? (
        <p role="status">Conferindo a disponibilidade do pagamento online…</p>
      ) : configuration.enabled ? (
        <>
          <p className="payment-notice">
            <strong>Ambiente de homologação.</strong> Use somente dados e
            cartões de teste. Nenhuma compra real está habilitada.
          </p>
          {!order && (
            <button
              className="btn secondary"
              type="button"
              onClick={begin}
              disabled={busy || !items.length || recoveryBlocked}
            >
              Preparar pagamento de teste
            </button>
          )}
        </>
      ) : (
        <p>
          Pagamentos online desativados nesta apresentação. O pedido pelo
          WhatsApp continua disponível.
        </p>
      )}
      {order && (
        <div className="payment-order" data-testid="payment-order">
          <p className="payment-id">
            Pedido de teste <strong>{order.id}</strong>
          </p>
          <dl className="payment-totals">
            <div>
              <dt>Produtos</dt>
              <dd>{money(order.productsCents)}</dd>
            </div>
            <div>
              <dt>Entrega</dt>
              <dd>{money(order.deliveryCents)}</dd>
            </div>
            <div>
              <dt>Total calculado pelo servidor</dt>
              <dd data-testid="payment-server-total">
                {money(order.totalCents)}
              </dd>
            </div>
          </dl>
          <p
            className="payment-state"
            role="status"
            data-testid="payment-status"
          >
            {statusLabel}
          </p>
          <p className="quiet">
            Os valores e a situação deste pedido são consultados no servidor.
            Alterar o carrinho não altera uma cobrança já registrada.
          </p>
          <button
            className="btn secondary"
            type="button"
            onClick={refresh}
            disabled={busy}
          >
            Consultar situação do pedido
          </button>
          {pixAvailable && order.pix && (
            <div className="pix-panel">
              <h4>Pix de teste</h4>
              <img
                src={"data:image/png;base64," + order.pix.qrCodeBase64}
                alt="QR Code Pix de teste deste pedido"
                width="240"
                height="240"
              />
              <p>
                Válido até{" "}
                {new Date(order.pix.expiresAt).toLocaleString("pt-BR")}.
              </p>
              <label className="field">
                <span>Pix copia e cola</span>
                <textarea readOnly value={order.pix.qrCode} rows={3} />
              </label>
              <button
                className="btn secondary"
                type="button"
                onClick={() => copy(order.pix!.qrCode)}
              >
                Copiar código Pix de teste
              </button>
              <p className="quiet">
                A imagem e o código não comprovam pagamento. Aguarde a
                confirmação do servidor.
              </p>
            </div>
          )}
          {order.pix &&
            !pixAvailable &&
            pendingStatuses.has(order.paymentStatus) && (
              <p>
                O prazo do código Pix terminou. Se você pagou, consulte a
                situação e aguarde a conciliação; não gere outra cobrança.
              </p>
            )}
          {confirmed && order.whatsappMessage && (
            <div className="payment-receipt">
              <h4>Confirmação de homologação</h4>
              <pre tabIndex={0}>{order.whatsappMessage}</pre>
              <button
                className="btn secondary"
                type="button"
                onClick={() => copy(order.whatsappMessage!)}
              >
                Copiar resumo confirmado
              </button>
              <a
                className="btn secondary"
                href={whatsappUrl(order.whatsappMessage)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Compartilhar resumo de teste no WhatsApp
              </a>
              <p className="quiet">
                Este resumo não substitui a conferência do pagamento no gateway.
              </p>
            </div>
          )}
        </div>
      )}
      {(showBrick || showGatewayStatus) && order && (
        <Suspense
          fallback={<p role="status">Carregando formulário oficial…</p>}
        >
          <GatewayBrick
            publicKey={configuration.publicKey!}
            totalCents={order.totalCents}
            gatewayPaymentId={
              showGatewayStatus ? order.gatewayPaymentId : undefined
            }
            threeDS={order.threeDS}
            onSubmit={submit}
            onFailure={gatewayFailure}
          />
        </Suspense>
      )}
      <p className="quiet" role="status">
        {feedback}
      </p>
      {recoveryBlocked && recoveryReference && (
        <p className="payment-id">
          Referência salva neste navegador: <strong>{recoveryReference}</strong>
          . A referência sozinha não autoriza acesso ao pedido nem comprova
          pagamento.
        </p>
      )}
      <a
        href={whatsappUrl(
          "Olá! Gostaria de atendimento da Loukos por Pizza. Não estou enviando uma confirmação de pagamento.",
        )}
        target="_blank"
        rel="noopener noreferrer"
      >
        Atendimento pelo WhatsApp
      </a>
    </section>
  );
}
