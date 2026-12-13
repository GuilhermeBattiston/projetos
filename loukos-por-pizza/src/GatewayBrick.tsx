import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type FormEvent,
  useState,
  type ComponentProps,
} from "react";
import { CardNumber, createCardToken, ExpirationDate, getPaymentMethods, initMercadoPago, Payment, SecurityCode, StatusScreen } from "@mercadopago/sdk-react";

export type GatewaySubmission = {
  method: "pix" | "card";
  deviceId?: string;
  formData: {
    payment_method_id: string;
    token?: string;
    issuer_id?: string;
    installments?: number;
    payer: { email: string; identification?: { type: string; number: string } };
  };
};

type Props = {
  publicKey: string;
  totalCents: number;
  gatewayPaymentId?: string;
  threeDS?: { externalResourceURL: string; creq: string };
  onSubmit: (data: GatewaySubmission) => Promise<void>;
  onFailure: (message?: string) => void;
};
const customization: NonNullable<
  ComponentProps<typeof Payment>["customization"]
> = {
  paymentMethods: {
    creditCard: "all",
    bankTransfer: "all",
    maxInstallments: 1,
  },
};
type CardFormData = {
  payment_method_id: string;
  token?: string;
  issuer_id?: string | number;
  payer: {
    email?: string;
    identification?: { type: string; number: string };
  };
};

function prepareDeviceIdentification() {
  if (
    window.MP_DEVICE_SESSION_ID ||
    document.getElementById("loukos-mp-device-identification")
  ) return;

  const script = document.createElement("script");
  script.id = "loukos-mp-device-identification";
  script.src = "https://www.mercadopago.com/v2/security.js";
  script.setAttribute("view", "checkout");
  document.head.append(script);
}

// The official SDK owns the card fields and tokenization. Never forward its
// complete formData/additionalData object to our API, state, storage or logs.
export default function GatewayBrick({
  publicKey,
  totalCents,
  gatewayPaymentId,
  threeDS,
  onSubmit,
  onFailure,
}: Props) {
  const [ready, setReady] = useState(false);
  const [cardOnly, setCardOnly] = useState(false);
  const [cardBin, setCardBin] = useState("");
  const [cardProgress, setCardProgress] = useState("");
  const tokenizing = useRef(false);
  const captureBin = useCallback(({ bin }: { bin?: string | null }) => {
    setCardBin(bin ?? "");
    if (bin) prepareDeviceIdentification();
  }, []);
  const pendingBrick = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelBrickTimer = useCallback(() => {
    if (pendingBrick.current !== null) clearTimeout(pendingBrick.current);
    pendingBrick.current = null;
  }, []);
  useEffect(() => cancelBrickTimer, [cancelBrickTimer]);
  useEffect(() => {
    function policyViolation(event: SecurityPolicyViolationEvent) {
      let resource = event.blockedURI;
      try {
        resource = new URL(resource).origin;
      } catch {
        resource = "(inline ou inválido)";
      }
      console.warn("Mercado Pago CSP:", event.effectiveDirective, resource);
      if (
        /^https:\/\/[a-z0-9.-]+\.(mercadopago\.com(\.br)?|mlstatic\.com)$/.test(resource) &&
        ["connect-src", "frame-src", "script-src-elem"].includes(event.effectiveDirective)
      ) {
        onFailure(`O navegador bloqueou um recurso do Mercado Pago (${resource}, ${event.effectiveDirective}).`);
      }
    }
    document.addEventListener("securitypolicyviolation", policyViolation);
    initMercadoPago(publicKey, { locale: "pt-BR" });
    setReady(true);
    return () => document.removeEventListener("securitypolicyviolation", policyViolation);
  }, [publicKey, onFailure]);
  const initialization = useMemo(
    () => ({ amount: totalCents / 100 }),
    [totalCents],
  );
  const challengeURL = threeDS?.externalResourceURL;
  const challengeRequest = threeDS?.creq;
  const statusInitialization = useMemo(
    () => ({
      paymentId: gatewayPaymentId ?? "",
      ...(challengeURL && challengeRequest
        ? {
            additionalInfo: {
              externalResourceURL: challengeURL,
              creq: challengeRequest,
            },
          }
        : {}),
    }),
    [gatewayPaymentId, challengeURL, challengeRequest],
  );
  const submit = useCallback(
    async ({ formData }: {
      formData: CardFormData;
    }) => {
      cancelBrickTimer();
      const pix = formData.payment_method_id === "pix";
      if (!pix && !formData.token) {
        const message = "O Mercado Pago não devolveu o token do cartão.";
        onFailure(message);
        throw new Error(message);
      }
      // Use the provider's identifier. Never invent one to bypass validation.
      const deviceId = window.MP_DEVICE_SESSION_ID;
      const validDeviceId =
        typeof deviceId === "string" && /^[A-Za-z0-9_-]{8,200}$/.test(deviceId);
      const identification = formData.payer.identification;
      const email = formData.payer.email;
      if (!email) {
        const message = "Informe o e-mail fictício do pedido de teste.";
        onFailure(message);
        throw new Error(message);
      }
      const safe: GatewaySubmission = {
        method: pix ? "pix" : "card",
        ...(!pix && validDeviceId ? { deviceId } : {}),
        formData: {
          payment_method_id: pix ? "pix" : formData.payment_method_id,
          payer: {
            email,
            ...(identification
              ? {
                  identification: {
                    type: identification.type,
                    number: identification.number,
                  },
                }
              : {}),
          },
          ...(!pix
            ? {
                token: formData.token,
                ...(formData.issuer_id == null
                  ? {}
                  : { issuer_id: String(formData.issuer_id) }),
                installments: 1,
              }
            : {}),
        },
      };
      await onSubmit(safe);
    },
    [onSubmit, onFailure, cancelBrickTimer],
  );
  async function submitCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (tokenizing.current) return;
    if (!cardBin) {
      onFailure("Preencha um número de cartão de teste válido.");
      return;
    }
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email")).trim();
    const cardholderName = String(data.get("holder")).trim();
    const identificationNumber = String(data.get("cpf")).replace(/\D/g, "");
    tokenizing.current = true;
    let stage = "identificar a bandeira do cartão";
    try {
      setCardProgress("Validando a bandeira do cartão…");
      const methods = await getPaymentMethods({ bin: cardBin });
      const method = methods?.results.find((item) => item.payment_type_id === "credit_card");
      if (!method) throw new Error("CARD_METHOD");
      stage = "gerar o token do cartão";
      setCardProgress("Gerando token nos campos seguros…");
      const token = await createCardToken({
        cardholderName,
        identificationType: "CPF",
        identificationNumber,
      });
      if (!token?.id) throw new Error("CARD_TOKEN");
      stage = "enviar o cartão ao servidor";
      setCardProgress("Enviando token ao servidor de teste…");
      await submit({
        formData: {
          payment_method_id: method.id,
          token: token.id,
          payer: { email, identification: { type: "CPF", number: identificationNumber } },
        },
      });
    } catch {
      if (stage !== "enviar o cartão ao servidor")
        onFailure(`O Mercado Pago não conseguiu ${stage}. Confira os campos seguros.`);
    } finally {
      tokenizing.current = false;
      setCardProgress("");
    }
  }
  const onReady = useCallback(() => undefined, []);
  const onError: NonNullable<ComponentProps<typeof Payment>["onError"]> =
    useCallback((error) => {
      cancelBrickTimer();
      if (/^[a-z][a-z0-9_]{2,79}$/.test(error.cause)) {
        console.warn("Mercado Pago Brick:", error.cause);
      }
      onFailure();
    }, [onFailure, cancelBrickTimer]);
  if (!ready)
    return <p role="status">Carregando o formulário do Mercado Pago…</p>;
  return gatewayPaymentId ? (
    <StatusScreen
      initialization={statusInitialization}
      onReady={onReady}
      onError={onError}
      locale="pt-BR"
    />
  ) : (
    <div onClickCapture={(event) => {
      const button = (event.target as Element).closest("button");
      if (!button || !/^pagar\b/i.test(button.textContent?.trim() ?? "")) return;
      cancelBrickTimer();
      pendingBrick.current = setTimeout(() => {
        onFailure("O formulário não devolveu o resultado da validação. Consulte o pedido antes de clicar em Pagar novamente.");
      }, 8000);
    }}>
      <button className="btn secondary" type="button" onClick={() => setCardOnly(!cardOnly)}>
        {cardOnly ? "Voltar aos meios de pagamento" : "Abrir formulário exclusivo de cartão"}
      </button>
      {cardOnly ? (
        <form onSubmit={submitCard}>
          <fieldset disabled={!!cardProgress}>
            <legend>Cartão de teste em 1 parcela</legend>
            <label>Número do cartão</label>
            <CardNumber placeholder="Número do cartão de teste" onBinChange={captureBin} />
            <label>Validade</label>
            <ExpirationDate placeholder="MM/AA" />
            <label>Código de segurança</label>
            <SecurityCode placeholder="Código de segurança" />
            <label>Titular <input name="holder" required /></label>
            <label>CPF <input name="cpf" inputMode="numeric" required /></label>
            <label>E-mail do pedido de teste <input name="email" type="email" required /></label>
            <button className="btn primary" type="submit">Enviar cartão de teste</button>
          </fieldset>
          <p role="status">{cardProgress}</p>
        </form>
      ) : (
        <Payment
          initialization={initialization}
          customization={customization}
          onSubmit={submit}
          onReady={onReady}
          onError={onError}
          onBinChange={prepareDeviceIdentification}
          locale="pt-BR"
        />
      )}
    </div>
  );
}
