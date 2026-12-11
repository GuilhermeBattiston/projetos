import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
} from "react";
import { initMercadoPago, Payment, StatusScreen } from "@mercadopago/sdk-react";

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
  onFailure: () => void;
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
  useEffect(() => {
    initMercadoPago(publicKey, { locale: "pt-BR" });
    setReady(true);
  }, [publicKey]);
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
  const submit: ComponentProps<typeof Payment>["onSubmit"] = useCallback(
    async ({ formData, selectedPaymentMethod }) => {
      const pix = formData.payment_method_id === "pix";
      if (!pix && selectedPaymentMethod !== "creditCard")
        throw new Error("Escolha Pix ou cartão de crédito.");
      // The official JS SDK collects the fingerprint by default. No duplicate
      // tracking script is added to the catalog or to the disabled presentation.
      const deviceId = window.MP_DEVICE_SESSION_ID;
      if (
        !pix &&
        (typeof deviceId !== "string" ||
          !/^[A-Za-z0-9_-]{8,200}$/.test(deviceId))
      ) {
        onFailure();
        throw new Error("Não foi possível iniciar o pagamento por cartão.");
      }
      const identification = formData.payer.identification;
      const safe: GatewaySubmission = {
        method: pix ? "pix" : "card",
        ...(!pix ? { deviceId } : {}),
        formData: {
          payment_method_id: pix ? "pix" : formData.payment_method_id,
          payer: {
            email: formData.payer.email,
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
                issuer_id: String(formData.issuer_id),
                installments: 1,
              }
            : {}),
        },
      };
      await onSubmit(safe);
    },
    [onSubmit, onFailure],
  );
  const onReady = useCallback(() => undefined, []);
  const onError = useCallback(() => {
    onFailure();
  }, [onFailure]);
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
    <Payment
      initialization={initialization}
      customization={customization}
      onSubmit={submit}
      onReady={onReady}
      onError={onError}
      locale="pt-BR"
    />
  );
}
