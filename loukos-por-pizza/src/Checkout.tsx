import { useRef, useState, type FormEvent } from "react";
import OnlinePayment from "./OnlinePayment";
import {
  buildWhatsAppMessage,
  checkoutErrors,
  whatsappUrl,
  type CartItem,
} from "./domain";

interface CheckoutProps {
  items: CartItem[];
  onBack: () => void;
}

const fields = [
  {
    key: "name",
    label: "Nome",
    autocomplete: "name",
    limit: 100,
    required: true,
  },
  {
    key: "street",
    label: "Rua ou avenida",
    autocomplete: "address-line1",
    limit: 150,
    required: true,
  },
  {
    key: "number",
    label: "Número",
    autocomplete: "off",
    limit: 20,
    required: true,
  },
  {
    key: "neighborhood",
    label: "Bairro",
    autocomplete: "address-level3",
    limit: 100,
    required: true,
  },
  {
    key: "complement",
    label: "Complemento (opcional)",
    autocomplete: "address-line2",
    limit: 100,
    required: false,
  },
  {
    key: "reference",
    label: "Ponto de referência (opcional)",
    autocomplete: "off",
    limit: 150,
    required: false,
  },
] as const;

const emptyForm = {
  name: "",
  street: "",
  number: "",
  neighborhood: "",
  complement: "",
  reference: "",
  notes: "",
};

export default function Checkout({ items, onBack }: CheckoutProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const previewRef = useRef<HTMLPreElement>(null);
  const [form, setForm] = useState(emptyForm);
  const [feedback, setFeedback] = useState("");
  const [paymentLocked, setPaymentLocked] = useState(false);
  const message = buildWhatsAppMessage(items, form);

  function checkForm() {
    const element = formRef.current;
    if (!element || items.length === 0) return false;
    const inputs = fields
      .filter(({ required }) => required)
      .map(({ key, label }) => ({
        input: element.elements.namedItem(key) as HTMLInputElement,
        label,
      }));
    for (const { input, label } of inputs) {
      input.setCustomValidity(
        input.value.trim() ? "" : `Preencha o campo ${label.toLowerCase()}.`,
      );
    }
    if (!element.reportValidity()) return false;
    const [error] = checkoutErrors(form);
    if (error) setFeedback(error);
    return !error;
  }

  async function copyMessage() {
    if (!checkForm()) return;
    try {
      await navigator.clipboard.writeText(message);
      setFeedback("Mensagem copiada.");
    } catch {
      const preview = previewRef.current;
      const selection = window.getSelection();
      if (preview && selection) {
        preview.focus();
        const range = document.createRange();
        range.selectNodeContents(preview);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setFeedback(
        "A cópia automática está indisponível. Selecione e copie o texto da prévia.",
      );
    }
  }

  function openWhatsApp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checkForm()) return;
    window.open(whatsappUrl(message), "_blank", "noopener,noreferrer");
    setFeedback(
      "A mensagem está pronta para compartilhar. O pedido de demonstração não foi enviado à pizzaria.",
    );
  }

  return (
    <div className="checkout-content">
      <form
        id="loukos-checkout-details"
        ref={formRef}
        onSubmit={openWhatsApp}
        aria-label="Dados e revisão do pedido"
      >
        <fieldset className="checkout-customer-fields" disabled={paymentLocked}>
          <legend className="sr-only">Dados para entrega</legend>
          <div className="checkout-grid">
            {fields.map(({ key, label, autocomplete, limit, required }) => (
              <label className="field" key={key}>
                <span>{label}</span>
                <input
                  name={key}
                  value={form[key]}
                  autoComplete={autocomplete}
                  required={required}
                  maxLength={limit}
                  onChange={(event) => {
                    event.currentTarget.setCustomValidity("");
                    setForm({ ...form, [key]: event.currentTarget.value });
                    setFeedback("");
                  }}
                />
              </label>
            ))}
            <label className="field">
              <span>Observações gerais (opcional)</span>
              <textarea
                name="notes"
                maxLength={300}
                rows={3}
                value={form.notes}
                onChange={(event) => {
                  setForm({ ...form, notes: event.currentTarget.value });
                  setFeedback("");
                }}
              />
            </label>
          </div>
        </fieldset>
      </form>
      {paymentLocked && (
        <p className="quiet">
          Dados vinculados ao pedido de teste em acompanhamento. Consulte sua
          situação antes de iniciar outro pagamento.
        </p>
      )}
      <OnlinePayment
        items={items}
        details={form}
        checkForm={checkForm}
        onLock={setPaymentLocked}
      />

      <p className="quiet">
        Condições de entrega a confirmar pelo atendimento. Pagamento a combinar
        pelo WhatsApp.
      </p>
      <p className="quiet">
        Use dados fictícios. Ao preparar um pagamento de teste, os dados de
        entrega são enviados ao servidor isolado da homologação.
      </p>

      <section aria-label="Revisão da mensagem">
        <h3>Revise a mensagem</h3>
        <pre
          className="checkout-preview"
          data-testid="checkout-preview"
          ref={previewRef}
          tabIndex={0}
        >
          {message}
        </pre>
        <p className="quiet">
          O WhatsApp abrirá sem destinatário. Nenhum pedido é enviado à Loukos
          por Pizza neste protótipo.
        </p>
      </section>

      <div className="checkout-actions">
        <button className="btn secondary" type="button" onClick={onBack}>
          Voltar ao carrinho
        </button>
        <button
          className="btn secondary"
          type="button"
          onClick={copyMessage}
          disabled={!items.length}
        >
          Copiar mensagem
        </button>
        <button
          className="btn primary"
          type="submit"
          form="loukos-checkout-details"
          data-testid="checkout-submit"
          disabled={!items.length}
        >
          Abrir WhatsApp
        </button>
      </div>
      <p role="status" className="quiet">
        {feedback}
      </p>
    </div>
  );
}
