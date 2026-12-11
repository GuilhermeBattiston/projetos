import { DatabaseSync } from "node:sqlite";
import {
  mkdirSync,
  existsSync,
  chmodSync,
  copyFileSync,
  constants,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, assertPrivatePath } from "./config.ts";
export function verifyBackup(source: string) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    const row = db.prepare("PRAGMA integrity_check").get();
    if (
      row?.integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").all().length
    )
      throw new Error("Backup não passou na verificação de integridade.");
    if (
      db.prepare("PRAGMA user_version").get()?.user_version !== 1 ||
      db.prepare("PRAGMA application_id").get()?.application_id !== 1280334170
    )
      throw new Error("Aplicação ou versão de backup desconhecida.");
    const required: Record<string, string[]> = {
      orders: [
        "id",
        "session_id",
        "payload",
        "total_cents",
        "payment_status",
        "order_status",
      ],
      attempts: ["order_id", "idempotency_key", "payment_id", "status"],
      sessions: ["id", "csrf", "expires"],
      webhook_jobs: ["id", "payment_id", "state", "lease_until"],
      audit: ["id", "event", "correlation", "at"],
      rate_limits: ["key", "count", "reset_at"],
    };
    for (const [name, columns] of Object.entries(required)) {
      if (
        !db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
          .get(name)
      )
        throw new Error("Tabela esperada ausente no backup.");
      const present = db
        .prepare(`PRAGMA table_info(${name})`)
        .all()
        .map((column) => column.name);
      if (!columns.every((c) => present.includes(c)))
        throw new Error("Estrutura de backup incompatível.");
    }
  } finally {
    db.close();
  }
}
export function makeBackup(source: string, destination: string) {
  if (!existsSync(source) || existsSync(destination))
    throw new Error("Origem inexistente ou destino já existe.");
  mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(source);
  try {
    db.prepare("VACUUM INTO ?").run(destination);
  } finally {
    db.close();
  }
  chmodSync(destination, 0o600);
  verifyBackup(destination);
}
export function restoreToNewFile(source: string, destination: string) {
  if (existsSync(destination))
    throw new Error("Restauração nunca sobrescreve um banco existente.");
  verifyBackup(source);
  mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  copyFileSync(source, destination, constants.COPYFILE_EXCL);
  chmodSync(destination, 0o600);
  verifyBackup(destination);
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const config = loadConfig();
  const command = process.argv[2] ?? "create";
  const destination = path.resolve(
    process.argv[3] ?? `backups/loukos-${Date.now()}.sqlite`,
  );
  assertPrivatePath(destination, config.staticRoot);
  if (command === "create") makeBackup(config.databasePath, destination);
  else if (command === "verify") verifyBackup(destination);
  else if (command === "restore") {
    if (!process.argv[4])
      throw new Error("Informe um novo arquivo de destino.");
    const target = path.resolve(process.argv[4]);
    assertPrivatePath(target, config.staticRoot);
    restoreToNewFile(destination, target);
  } else throw new Error("Use create, verify ou restore.");
  console.info(
    JSON.stringify({ event: "backup_operation_completed", command }),
  );
}
