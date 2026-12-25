import { createUser, type ProfileInput } from "../src/lib/auth";
import { connectEmbedded, setDb, setup, type Db } from "../src/lib/db";

/** A fresh in-memory Postgres with the real dataset. */
export async function freshDb(): Promise<Db> {
  const db = await connectEmbedded();
  await setup(db);
  setDb(db);
  return db;
}

export const makeUser = (profile: Partial<ProfileInput> = {}) =>
  createUser({ diet: "nonveg", allergens: [], city: "Bengaluru", ...profile });
