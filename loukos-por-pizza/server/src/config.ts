import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, realpathSync } from "node:fs";
export function canonicalPath(value: string): string {
  const absolute = path.resolve(value);
  if (existsSync(absolute)) return realpathSync(absolute);
  const parent = path.dirname(absolute);
  return parent === absolute
    ? absolute
    : path.join(canonicalPath(parent), path.basename(absolute));
}
export function assertPrivatePath(value: string, staticRoot: string) {
  const target = canonicalPath(value);
  const roots = [
    staticRoot,
    fileURLToPath(new URL("../../public", import.meta.url)),
  ].map(canonicalPath);
  const normalize = (s: string) =>
    process.platform === "win32" ? s.toLowerCase() : s;
  for (const root of roots)
    if (
      normalize(target) === normalize(root) ||
      normalize(target).startsWith(normalize(root) + path.sep)
    )
      throw new Error(
        "Dados financeiros e backups não podem ficar em diretórios públicos.",
      );
}
export type Config = {
  mode: "off" | "sandbox";
  origin: string;
  secureCookie: boolean;
  port: number;
  databasePath: string;
  sessionSecret: string;
  encryptionKey: Buffer;
  publicKey: string;
  accessToken: string;
  webhookSecret: string;
  collectorId: string;
  deliveryCents: number;
  notificationUrl: string;
  staticRoot: string;
  enabled: boolean;
};
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mode = env.PAYMENT_MODE ?? "off";
  if (mode !== "off" && mode !== "sandbox")
    throw new Error(
      "Somente off ou sandbox são suportados. Pagamentos reais não estão implementados.",
    );
  if (mode === "sandbox" && env.NODE_ENV === "production")
    throw new Error("A homologação não pode ser ativada como produção.");
  const url = new URL(env.APP_ORIGIN ?? "http://127.0.0.1:5180");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && local))
  )
    throw new Error("APP_ORIGIN inválida: use HTTPS ou loopback local.");
  const secret = env.SESSION_SECRET?.trim() || randomBytes(32).toString("hex");
  const encodedKey = env.DATA_ENCRYPTION_KEY?.trim();
  const encryptionKey = encodedKey
    ? Buffer.from(encodedKey, "base64")
    : randomBytes(32);
  if (encodedKey && encryptionKey.toString("base64") !== encodedKey)
    throw new Error("DATA_ENCRYPTION_KEY deve usar base64 canônico.");
  const delivery = Number(env.SANDBOX_DELIVERY_CENTS ?? 0);
  if (!Number.isSafeInteger(delivery) || delivery < 0 || delivery > 100_000)
    throw new Error("Taxa de homologação inválida.");
  const port = Number(env.PORT ?? 5180);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("Porta inválida.");
  if (encryptionKey.length !== 32)
    throw new Error("DATA_ENCRYPTION_KEY precisa representar 32 bytes.");
  if (mode === "sandbox") {
    if (env.TEST_CREDENTIALS_ATTESTATION !== "I_SELECTED_TEST_IN_MERCADO_PAGO")
      throw new Error(
        "É necessário selecionar e atestar credenciais do ambiente Teste. Prefixo de chave não é prova de sandbox.",
      );
    for (const name of [
      "MERCADO_PAGO_ACCESS_TOKEN",
      "MERCADO_PAGO_PUBLIC_KEY",
      "MERCADO_PAGO_WEBHOOK_SECRET",
      "MERCADO_PAGO_COLLECTOR_ID",
      "DATA_ENCRYPTION_KEY",
      "SESSION_SECRET",
      "SANDBOX_DELIVERY_CENTS",
    ]) {
      if (!env[name]?.trim())
        throw new Error(`Configuração obrigatória ausente: ${name}`);
    }
    if (
      secret.length < 32 ||
      (env.MERCADO_PAGO_WEBHOOK_SECRET?.length ?? 0) < 32 ||
      !/^\d+$/.test(env.MERCADO_PAGO_COLLECTOR_ID ?? "")
    )
      throw new Error("Configuração de segurança inválida.");
  }
  const webhook =
    env.MERCADO_PAGO_NOTIFICATION_URL?.trim() ||
    `${url.origin}/api/webhooks/mercadopago`;
  const webhookUrl = new URL(webhook);
  if (
    webhookUrl.origin !== url.origin ||
    webhookUrl.pathname !== "/api/webhooks/mercadopago" ||
    webhookUrl.search ||
    webhookUrl.hash
  )
    throw new Error("Webhook deve pertencer ao mesmo serviço isolado.");
  const staticRoot = fileURLToPath(new URL("../../dist", import.meta.url));
  const databasePath = path.resolve(env.DATABASE_PATH ?? "data/loukos.sqlite");
  assertPrivatePath(databasePath, staticRoot);
  return {
    mode,
    origin: url.origin,
    secureCookie: url.protocol === "https:",
    port,
    sessionSecret: secret,
    encryptionKey,
    databasePath,
    publicKey: env.MERCADO_PAGO_PUBLIC_KEY ?? "",
    accessToken: env.MERCADO_PAGO_ACCESS_TOKEN ?? "",
    webhookSecret: env.MERCADO_PAGO_WEBHOOK_SECRET ?? "",
    collectorId: env.MERCADO_PAGO_COLLECTOR_ID ?? "",
    deliveryCents: delivery,
    notificationUrl: webhook,
    staticRoot,
    enabled: mode === "sandbox",
  };
}
