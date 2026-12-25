/**
 * The food safety rules. This file is the only place that decides whether a user may eat a dish.
 * Search, cart, preview and order placement all call blockReasons(), so no prompt can skip it.
 */
import { AppError } from "./errors";

/** From least to most strict. */
export const DIETS = ["nonveg", "eggetarian", "veg", "jain"] as const;
export type Diet = (typeof DIETS)[number];

/** Every allergen in the dataset. */
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

const ALLERGEN_WORDS: Record<string, Allergen[]> = {
  milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"],
  wheat: ["gluten"], maida: ["gluten"],
  soya: ["soy"],
  groundnut: ["peanut"], moongfali: ["peanut"],
  nut: ["peanut", "tree_nut"], "tree nut": ["tree_nut"], treenut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"],
  prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"],
};

/**
 * Maps free text to known allergens. An allergen that no dish is labelled with is rejected:
 * accepting it would tell the user they are protected when they are not.
 */
export function parseAllergens(input: string[]): Allergen[] {
  const found = new Set<Allergen>();
  for (const raw of input) {
    const word = raw.trim().toLowerCase().replace(/[_-]/g, " ");
    if (!word || word === "none") continue;
    const candidates = [word, word.replace(/s$/, "")];
    const known = candidates.flatMap((c) => {
      const direct = ALLERGENS.find((a) => a === c.replace(/ /g, "_"));
      return direct ? [direct] : (ALLERGEN_WORDS[c] ?? []);
    });
    if (!known.length) {
      throw new AppError("UNKNOWN_ALLERGEN", `Menus are not labelled for "${raw}". Known allergens: ${ALLERGENS.join(", ")}.`);
    }
    known.forEach((a) => found.add(a));
  }
  return [...found];
}

export function parseDiet(input: string): Diet {
  const word = input.trim().toLowerCase().replace(/[\s_-]/g, "");
  const aliases: Record<string, Diet> = { vegetarian: "veg", nonvegetarian: "nonveg", egg: "eggetarian" };
  const diet = DIETS.find((d) => d === word) ?? aliases[word];
  if (!diet) throw new AppError("UNKNOWN_DIET", `Diet must be one of: ${DIETS.join(", ")}.`);
  return diet;
}

export function stricterDiet(a: Diet, b: Diet): Diet {
  return DIETS.indexOf(a) >= DIETS.indexOf(b) ? a : b;
}

export interface FoodProfile {
  diet: Diet;
  allergens: string[];
}
export interface FoodFacts {
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

/** Why this user must not eat this dish. An empty list means it is allowed. */
export function blockReasons(profile: FoodProfile, dish: FoodFacts): string[] {
  const reasons = dish.allergens.filter((a) => profile.allergens.includes(a)).map((a) => `contains ${a}`);
  const dietOk = {
    nonveg: true,
    eggetarian: dish.veg_type !== "nonveg",
    veg: dish.veg_type === "veg",
    jain: dish.veg_type === "veg" && dish.jain_friendly,
  }[profile.diet];
  if (!dietOk) reasons.push(`not ${profile.diet}`);
  return reasons;
}

/** Orders above this need a second yes, whatever the user's budget is. */
export const HIGH_VALUE_LIMIT = 2000;

/** Why this total needs a second yes. An empty list means one is enough. */
export function extraConfirmationReasons(total: number, budget: number | null): string[] {
  const reasons: string[] = [];
  if (total > HIGH_VALUE_LIMIT) reasons.push(`the total ₹${total} is above ₹${HIGH_VALUE_LIMIT}`);
  if (budget && total > budget) reasons.push(`the total ₹${total} is above your budget of ₹${budget}`);
  return reasons;
}
