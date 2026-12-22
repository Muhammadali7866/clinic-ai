import "dotenv/config";
import pg from "pg";
import type { PoolClient } from "pg";
import { z } from "zod";

const { DATABASE_URL } = z.object({ DATABASE_URL: z.string().url() }).parse(process.env);
export const pool = new pg.Pool({ connectionString: DATABASE_URL });

export async function query<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool.query(text, params);
  return res.rows as T[];
}

export async function transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
