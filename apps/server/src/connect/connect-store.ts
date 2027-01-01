import type { Db } from "../database/postgres.js";
import { storable } from "../database/storable.js";
import { serialised } from "../database/transaction.js";
import { settingsSchema, type Settings } from "./settings.js";

export interface Connection {
  passwordHash: string | null;
  geminiKey: string | null;
  settings: Settings;
}

export interface Upload {
  name: string;
  size: number;
}

export const MAX_UPLOADS = 10;

export class ConnectStore {
  constructor(private readonly db: Db) {}

  async read(): Promise<Connection> {
    const { rows } = await this.db.query<Connection>(
      `SELECT password_hash AS "passwordHash", gemini_key AS "geminiKey", settings
       FROM connection WHERE id = 1`,
    );
    const row = rows[0]!;
    return { ...row, settings: settingsSchema.parse(row.settings) };
  }

  /** Only the first one counts, however many arrive at once. */
  async setPassword(hash: string): Promise<boolean> {
    const { rows } = await this.db.query(
      "UPDATE connection SET password_hash = $1 WHERE id = 1 AND password_hash IS NULL RETURNING id",
      [hash],
    );
    return rows.length > 0;
  }

  /** Without a key, the one already stored stays. */
  async save(settings: Settings, geminiKey?: string): Promise<void> {
    await this.db.query(
      `UPDATE connection SET settings = $1::jsonb, gemini_key = coalesce($2, gemini_key)
       WHERE id = 1`,
      [JSON.stringify(storable(settings)), geminiKey ?? null],
    );
  }

  async uploads(): Promise<Upload[]> {
    const { rows } = await this.db.query<Upload>(
      "SELECT name, length(content) AS size FROM log_upload ORDER BY created_at, name",
    );
    return rows;
  }

  async files(): Promise<{ name: string; content: string }[]> {
    const { rows } = await this.db.query<{ name: string; content: string }>(
      "SELECT name, content FROM log_upload ORDER BY created_at, name",
    );
    return rows;
  }

  /** A file of the same name is replaced. Returns false when there is no room for another. */
  addUpload(name: string, content: string): Promise<boolean> {
    return serialised(this.db, async (tx) => {
      const { rows } = await tx.query<{ others: number }>(
        "SELECT count(*)::integer AS others FROM log_upload WHERE name <> $1",
        [name],
      );
      if (rows[0]!.others >= MAX_UPLOADS) return false;
      await tx.query(
        `INSERT INTO log_upload (name, content) VALUES ($1, $2)
         ON CONFLICT (name) DO UPDATE SET content = EXCLUDED.content, created_at = now()`,
        [name, storable(content)],
      );
      return true;
    });
  }

  async removeUpload(name: string): Promise<void> {
    await this.db.query("DELETE FROM log_upload WHERE name = $1", [name]);
  }
}
