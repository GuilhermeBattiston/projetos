import { loadConfig } from "./config.ts";
import { Store } from "./store.ts";
import { makeGateway } from "./gateway.ts";
import { PaymentService } from "./service.ts";
import { makeHttp } from "./http.ts";
const config = loadConfig();
const store = new Store(config),
  service = new PaymentService(config, store, makeGateway(config));
// This CLI only supports off/sandbox. No production activation code exists.
if (config.enabled) {
  try {
    await service.gateway.ready?.();
  } catch {
    console.error(
      JSON.stringify({
        event: "startup_failed",
        code: "gateway_configuration_unavailable",
      }),
    );
    store.close();
    process.exit(1);
  }
}
const server = makeHttp(service);
server.listen(config.port, "127.0.0.1", () =>
  console.info(
    JSON.stringify({
      event: "server_started",
      mode: config.mode,
      origin: config.origin,
    }),
  ),
);
function safeAudit(event: string) {
  try {
    store.audit(event, "worker");
  } catch {
    console.error(
      JSON.stringify({ event: "audit_unavailable", correlation: "worker" }),
    );
  }
}
const worker = setInterval(
  () => void service.work().catch(() => safeAudit("worker_failed")),
  2000,
);
const reconciliation = setInterval(
  () =>
    void service.reconcileDue().catch(() => safeAudit("reconciliation_failed")),
  60_000,
);
worker.unref();
reconciliation.unref();
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    clearInterval(worker);
    clearInterval(reconciliation);
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
