import { SCHEMA } from "./schema";

type Row = Record<string, any>;

export interface Queryable {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  /** Runs fn in one transaction. Throwing inside fn rolls everything back. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Real Postgres, used in production. */
async function connectPg(url: string): Promise<Db> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({ query: async (sql, params) => (await client.query(sql, params)).rows });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** Postgres compiled to wasm, for tests (no dir, in memory) and local development. */
export async function connectEmbedded(dir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = await PGlite.create(dir);
  return {
    query: async (sql, params) => (await lite.query<any>(sql, params)).rows,
    tx: (fn) =>
      lite.transaction((t) => fn({ query: async (sql, params) => (await t.query<any>(sql, params)).rows })) as Promise<any>,
    close: () => lite.close(),
  };
}

// Kept on globalThis because Next.js can load this module more than once.
const holder = globalThis as unknown as { __twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  return (holder.__twiggyDb ??= open());
}

/** Lets tests swap in their own database. */
export function setDb(db: Db) {
  holder.__twiggyDb = Promise.resolve(db);
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) return connectPg(url);
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(".data", { recursive: true });
  return connectEmbedded(".data/pg");
}

/** Creates the tables and loads the dataset. Safe to run again at any time. */
export async function setup(db: Db) {
  for (const statement of SCHEMA.split(/;\s*\n/)) if (statement.trim()) await db.query(statement);
  const restaurants = (await import("../../data/restaurants.json")).default;
  const dishes = (await import("../../data/dishes.json")).default;
  await db.query(
    `INSERT INTO restaurants
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(id text, name text, city text, cuisine text, description text,
       lat float8, lng float8, rating real, open_hours text, is_open boolean, price_band int)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, rating = excluded.rating, is_open = excluded.is_open`,
    [JSON.stringify(restaurants)],
  );
  await db.query(
    `INSERT INTO dishes
     SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
            ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
     FROM jsonb_to_recordset($1::jsonb) AS d(id text, restaurant_id text, name text, veg_type text, jain_friendly boolean,
       spice_level int, allergens jsonb, price int, prep_minutes int, rating real)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, price = excluded.price, allergens = excluded.allergens,
       veg_type = excluded.veg_type, jain_friendly = excluded.jain_friendly`,
    [JSON.stringify(dishes)],
  );
}
