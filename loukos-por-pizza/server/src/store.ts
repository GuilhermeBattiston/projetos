import { DatabaseSync } from "node:sqlite";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  createHash,
} from "node:crypto";
import { readFileSync, mkdirSync, chmodSync } from "node:fs";
import path from "node:path";
import type { Config } from "./config.ts";
import type { FrozenOrder } from "./validation.ts";
export interface OrderRow {
  id: string;
  session_id: string;
  request_id: string;
  digest: string;
  payload: string;
  products_cents: number;
  delivery_cents: number;
  total_cents: number;
  currency: "BRL";
  created_at: number;
  payment_status: string;
  order_status: string;
  review_required: number;
}
export interface AttemptRow {
  order_id: string;
  idempotency_key: string;
  method: "pix" | "card";
  payment_id: string | null;
  status: string;
  status_detail: string | null;
  updated_at: number;
  pix: string | null;
  three_ds: string | null;
  created_at: number;
  last_checked: number;
}
export interface JobRow {
  id: string;
  payment_id: string;
  created_at: number;
  attempts: number;
  run_after: number;
  lease_until: number;
  state: string;
}
export class Store {
  db: DatabaseSync;
  key: Buffer;
  constructor(config: Pick<Config, "databasePath" | "encryptionKey">) {
    if (config.databasePath !== ":memory:")
      mkdirSync(path.dirname(config.databasePath), {
        recursive: true,
        mode: 0o700,
      });
    this.key = config.encryptionKey;
    this.db = new DatabaseSync(config.databasePath);
    this.db.exec(
      "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;",
    );
    const version = this.db.prepare("PRAGMA user_version").get()?.user_version;
    if (typeof version === "number" && version > 1)
      throw new Error("Migração de banco desconhecida.");
    const app = this.db.prepare("PRAGMA application_id").get()?.application_id;
    const tables = this.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
      )
      .all();
    if (
      (version === 1 && app !== 1280334170) ||
      (version === 0 && tables.length > 0)
    )
      throw new Error("Banco de outra aplicação ou migração não reconhecida.");
    this.db.exec(
      readFileSync(
        new URL("../migrations/001_initial.sql", import.meta.url),
        "utf8",
      ),
    );
    if (config.databasePath !== ":memory:")
      chmodSync(config.databasePath, 0o600);
  }
  seal(value: unknown): string {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
      "base64",
    );
  }
  open<T>(value: string): T {
    const b = Buffer.from(value, "base64"),
      d = createDecipheriv("aes-256-gcm", this.key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"),
    ) as T;
  }
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  audit(event: string, correlation: string) {
    this.db
      .prepare("INSERT INTO audit(event,correlation,at) VALUES(?,?,?)")
      .run(event, correlation, Date.now());
  }
  order(id: string): OrderRow | undefined {
    return this.db
      .prepare("SELECT * FROM orders WHERE id=?")
      .get(id) as unknown as OrderRow | undefined;
  }
  attempt(id: string): AttemptRow | undefined {
    return this.db
      .prepare("SELECT * FROM attempts WHERE order_id=?")
      .get(id) as unknown as AttemptRow | undefined;
  }
  payment(id: string): AttemptRow | undefined {
    return this.db
      .prepare("SELECT * FROM attempts WHERE payment_id=?")
      .get(id) as unknown as AttemptRow | undefined;
  }
  createOrder(
    session: string,
    request: string,
    payload: FrozenOrder,
    products: number,
    delivery: number,
  ): OrderRow {
    const digest = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");
    return this.tx(() => {
      const old = this.db
        .prepare("SELECT * FROM orders WHERE session_id=? AND request_id=?")
        .get(session, request) as unknown as OrderRow | undefined;
      if (old) {
        if (old.digest !== digest) throw new Error("REQUEST_CONFLICT");
        return old;
      }
      const duplicate = this.db
        .prepare(
          "SELECT * FROM orders WHERE session_id=? AND digest=? AND created_at>? AND order_status='awaiting_payment' ORDER BY created_at DESC LIMIT 1",
        )
        .get(session, digest, Date.now() - 30 * 60_000) as unknown as
        OrderRow | undefined;
      if (duplicate) return duplicate;
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO orders(id,session_id,request_id,digest,payload,products_cents,delivery_cents,total_cents,currency,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          session,
          request,
          digest,
          this.seal(payload),
          products,
          delivery,
          products + delivery,
          "BRL",
          Date.now(),
        );
      this.audit("order_created", id);
      return this.order(id)!;
    });
  }
  reserveAttempt(
    order: string,
    method: "pix" | "card",
  ): { attempt: AttemptRow; fresh: boolean } {
    return this.tx(() => {
      const old = this.attempt(order);
      if (old) return { attempt: old, fresh: false };
      this.db
        .prepare(
          "INSERT INTO attempts(order_id,idempotency_key,method,status,created_at) VALUES(?,?,?,?,?)",
        )
        .run(order, randomUUID(), method, "creating", Date.now());
      this.audit("payment_reserved", order);
      return { attempt: this.attempt(order)!, fresh: true };
    });
  }
  rate(key: string, limit: number, window: number): boolean {
    return this.tx(() => {
      const now = Date.now();
      this.db
        .prepare("DELETE FROM rate_limits WHERE reset_at<?")
        .run(now - 60_000);
      const row = this.db
        .prepare("SELECT count,reset_at FROM rate_limits WHERE key=?")
        .get(key) as { count: number; reset_at: number } | undefined;
      if (!row || row.reset_at <= now) {
        this.db
          .prepare(
            "INSERT INTO rate_limits(key,count,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=1,reset_at=excluded.reset_at",
          )
          .run(key, now + window);
        return true;
      }
      if (row.count >= limit) return false;
      this.db
        .prepare("UPDATE rate_limits SET count=count+1 WHERE key=?")
        .run(key);
      return true;
    });
  }
  enqueue(id: string, payment: string) {
    this.tx(() => {
      this.db
        .prepare(
          "INSERT OR IGNORE INTO webhook_jobs(id,payment_id,created_at) VALUES(?,?,?)",
        )
        .run(id, payment, Date.now());
      this.audit("webhook_received", id.slice(0, 36));
    });
  }
  claim(): JobRow | undefined {
    return this.tx(() => {
      const now = Date.now();
      const job = this.db
        .prepare(
          "SELECT * FROM webhook_jobs WHERE state!='done' AND state!='dead' AND run_after<=? AND lease_until<? ORDER BY created_at LIMIT 1",
        )
        .get(now, now) as unknown as JobRow | undefined;
      if (job)
        this.db
          .prepare(
            "UPDATE webhook_jobs SET state='running',lease_until=?,attempts=attempts+1 WHERE id=?",
          )
          .run(now + 60_000, job.id);
      return job ? { ...job, attempts: job.attempts + 1 } : undefined;
    });
  }
  finish(job: JobRow, ok: boolean) {
    if (ok)
      this.db
        .prepare(
          "UPDATE webhook_jobs SET state='done',lease_until=0 WHERE id=?",
        )
        .run(job.id);
    else {
      this.db
        .prepare(
          "UPDATE webhook_jobs SET state=?,lease_until=0,run_after=? WHERE id=?",
        )
        .run(
          job.attempts >= 10 ? "dead" : "queued",
          Date.now() + Math.min(3600_000, 1000 * 2 ** job.attempts),
          job.id,
        );
      this.audit(
        job.attempts >= 10 ? "webhook_dead_letter" : "webhook_retry",
        job.id.slice(0, 36),
      );
    }
  }
  close() {
    if (this.db.isOpen) this.db.close();
  }
}
