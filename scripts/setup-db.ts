/** Creates the tables, loads the dataset and adds the demo logins from the README. Safe to run again. */
import { createUser } from "../src/lib/auth";
import { getDb, setup } from "../src/lib/db";
import { AppError } from "../src/lib/errors";

const DEMO_PASSWORD = "twiggy-demo-1"; // public on purpose, see README
const DEMO_USERS = [
  { email: "asha@twiggy.test", name: "Asha", diet: "veg", allergens: ["peanut"], budget: 500, city: "Bengaluru", area: "Koramangala" },
  { email: "rahul@twiggy.test", name: "Rahul", diet: "nonveg", allergens: ["shellfish"], budget: 800, city: "Chennai", area: "T Nagar" },
  { email: "jinal@twiggy.test", name: "Jinal", diet: "jain", allergens: [], budget: 400, city: "Mumbai", area: "Andheri East" },
];

const db = await getDb();
await setup(db);
for (const { email, ...profile } of DEMO_USERS) {
  await createUser(profile, { email, password: DEMO_PASSWORD }).catch((error) => {
    if (!(error instanceof AppError && error.code === "EMAIL_TAKEN")) throw error;
  });
}
const [counts] = await db.query("SELECT (SELECT count(*)::int FROM restaurants) AS restaurants, (SELECT count(*)::int FROM dishes) AS dishes");
console.log("Database ready:", counts);
await db.close();
