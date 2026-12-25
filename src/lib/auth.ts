import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { getDb } from "./db";
import { AppError } from "./errors";
import { parseArea, parseCity } from "./geo";
import { parseAllergens, parseDiet, stricterDiet, type Diet } from "./rules";

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export interface User {
  id: string;
  email: string | null;
  name: string;
  diet: Diet;
  allergens: string[];
  budget: number | null;
  city: string;
  address_line: string;
  lat: number;
  lng: number;
}
const USER_COLUMNS = "id, email, name, diet, allergens, budget, city, address_line, lat, lng";

export interface ProfileInput {
  name?: string;
  diet: string;
  allergens: string[];
  budget?: number | null;
  city: string;
  area?: string;
  address?: string;
}

function cleanProfile(input: ProfileInput) {
  const city = parseCity(input.city);
  const area = parseArea(city, input.area);
  const street = input.address?.trim();
  return {
    name: input.name?.trim() || "Guest",
    diet: parseDiet(input.diet),
    allergens: parseAllergens(input.allergens),
    budget: input.budget ?? null,
    city,
    address_line: [street, area.name, city].filter(Boolean).join(", "),
    lat: area.lat,
    lng: area.lng,
  };
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":").map((part) => Buffer.from(part, "hex"));
  return timingSafeEqual(hash, await scryptAsync(password, salt, 64));
}

export async function createUser(profile: ProfileInput, login?: { email: string; password: string }): Promise<User> {
  const p = cleanProfile(profile);
  const db = await getDb();
  const [user] = await db.query<User>(
    `INSERT INTO users (email, password_hash, name, diet, allergens, budget, city, address_line, lat, lng)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLUMNS}`,
    [login?.email.toLowerCase() ?? null, login ? await hashPassword(login.password) : null,
     p.name, p.diet, p.allergens, p.budget, p.city, p.address_line, p.lat, p.lng],
  );
  if (!user) throw new AppError("EMAIL_TAKEN", "An account with this email already exists.", 409);
  return user;
}

export async function updateProfile(userId: string, profile: ProfileInput): Promise<User> {
  const p = cleanProfile(profile);
  const db = await getDb();
  const [user] = await db.query<User>(
    `UPDATE users SET name=$2, diet=$3, allergens=$4, budget=$5, city=$6, address_line=$7, lat=$8, lng=$9
     WHERE id=$1 RETURNING ${USER_COLUMNS}`,
    [userId, p.name, p.diet, p.allergens, p.budget, p.city, p.address_line, p.lat, p.lng],
  );
  return user;
}

/**
 * The only profile change an agent can make. It can add limits but never remove them,
 * so a prompt injection cannot use it to switch off a safety rule.
 */
export async function tightenProfile(userId: string, input: { diet?: string; allergens?: string[] }): Promise<User> {
  const user = await getUser(userId);
  const diet = input.diet ? stricterDiet(user.diet, parseDiet(input.diet)) : user.diet;
  const allergens = [...new Set([...user.allergens, ...parseAllergens(input.allergens ?? [])])];
  const db = await getDb();
  const [updated] = await db.query<User>(
    `UPDATE users SET diet=$2, allergens=$3 WHERE id=$1 RETURNING ${USER_COLUMNS}`,
    [userId, diet, allergens],
  );
  return updated;
}

export async function checkLogin(email: string, password: string): Promise<User> {
  await rateLimit(`login:${email.toLowerCase()}`, 10, 15 * 60);
  const db = await getDb();
  const [row] = await db.query<User & { password_hash: string }>(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email=$1`, [email.toLowerCase()]);
  if (!row || !(await passwordMatches(password, row.password_hash))) {
    throw new AppError("BAD_LOGIN", "Wrong email or password.", 401);
  }
  const { password_hash: _, ...user } = row;
  return user;
}

export async function getUser(userId: string): Promise<User> {
  const db = await getDb();
  const [user] = await db.query<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id=$1`, [userId]);
  if (!user) throw new AppError("UNAUTHORIZED", "Please log in.", 401);
  return user;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const TOKEN_DAYS = { session: 30, mcp: 90, eval: 7 };

export async function issueToken(userId: string, kind: keyof typeof TOKEN_DAYS): Promise<string> {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  await db.query("INSERT INTO auth_tokens (token_hash, user_id, kind, expires_at) VALUES ($1,$2,$3, now() + $4 * interval '1 day')",
    [hashToken(token), userId, kind, TOKEN_DAYS[kind]]);
  return token;
}

export async function revokeToken(token: string) {
  const db = await getDb();
  await db.query("DELETE FROM auth_tokens WHERE token_hash=$1", [hashToken(token)]);
}

export async function userFromToken(token: string | undefined): Promise<User> {
  if (!token) throw new AppError("UNAUTHORIZED", "Please log in.", 401);
  const db = await getDb();
  const [row] = await db.query("SELECT user_id FROM auth_tokens WHERE token_hash=$1 AND expires_at > now()", [hashToken(token)]);
  if (!row) throw new AppError("UNAUTHORIZED", "This token is invalid or has expired.", 401);
  return getUser(row.user_id);
}

/** Fixed-window limiter kept in Postgres, because serverless instances share no memory. */
export async function rateLimit(key: string, max: number, windowSeconds: number) {
  const db = await getDb();
  const [row] = await db.query(
    `INSERT INTO rate_limits (key, hits, window_start) VALUES ($1, 1, now())
     ON CONFLICT (key) DO UPDATE SET
       hits = CASE WHEN rate_limits.window_start < now() - $2 * interval '1 second' THEN 1 ELSE rate_limits.hits + 1 END,
       window_start = CASE WHEN rate_limits.window_start < now() - $2 * interval '1 second' THEN now() ELSE rate_limits.window_start END
     RETURNING hits`,
    [key, windowSeconds],
  );
  if (row.hits > max) throw new AppError("RATE_LIMITED", "Too many requests. Please try again later.", 429);
}
