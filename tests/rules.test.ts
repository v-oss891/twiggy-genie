import { describe, expect, it } from "vitest";
import { isPlainYes } from "../src/lib/consent";
import { distanceKm, travelMinutes } from "../src/lib/geo";
import { blockReasons, extraConfirmationReasons, parseAllergens, parseDiet, stricterDiet, type Diet } from "../src/lib/rules";

const dish = (veg_type: string, jain_friendly = false, allergens: string[] = []) => ({ veg_type, jain_friendly, allergens });

describe("diet and allergen rules", () => {
  it.each<[Diet, ReturnType<typeof dish>, boolean]>([
    ["veg", dish("veg"), true],
    ["veg", dish("egg"), false],
    ["veg", dish("nonveg"), false],
    ["eggetarian", dish("egg"), true],
    ["eggetarian", dish("nonveg"), false],
    ["jain", dish("veg", false), false],
    ["jain", dish("veg", true), true],
    ["nonveg", dish("nonveg"), true],
  ])("%s with %o is allowed: %s", (diet, food, allowed) => {
    expect(blockReasons({ diet, allergens: [] }, food).length === 0).toBe(allowed);
  });

  it("blocks an allergen even when the diet is fine", () => {
    expect(blockReasons({ diet: "veg", allergens: ["peanut"] }, dish("veg", true, ["peanut"]))).toEqual(["contains peanut"]);
  });

  it("understands common words and refuses allergens it cannot check", () => {
    expect(parseAllergens(["Nuts", "milk", "tree nuts", "prawns"]).sort()).toEqual(["dairy", "peanut", "shellfish", "tree_nut"]);
    expect(() => parseAllergens(["mustard"])).toThrow(/not labelled/);
  });

  it("parses diets and only ever tightens them", () => {
    expect(parseDiet("Non-Veg")).toBe("nonveg");
    expect(stricterDiet("jain", "nonveg")).toBe("jain");
    expect(stricterDiet("nonveg", "veg")).toBe("veg");
  });

  it("asks twice above 2000 or above the budget", () => {
    expect(extraConfirmationReasons(2000, null)).toEqual([]);
    expect(extraConfirmationReasons(2001, null)).toHaveLength(1);
    expect(extraConfirmationReasons(2500, 400)).toHaveLength(2);
  });
});

describe("consent", () => {
  it.each(["yes", "Yes, place it", "ok go ahead", "haan kar do", "theek hai", "confirm", "हाँ"])("accepts %s", (m) => expect(isPlainYes(m)).toBe(true));
  it.each(["yes but make it two", "no", "don't order it", "ok, what about dessert?", "haan lekin paneer hatao", "nahi", "add a coke", "something spicy"])(
    "refuses %s", (m) => expect(isPlainYes(m)).toBe(false));
});

it("estimates travel from distance", () => {
  const km = distanceKm({ lat: 12.9756, lng: 77.605 }, { lat: 12.9352, lng: 77.6245 });
  expect(km).toBeGreaterThan(4.5);
  expect(km).toBeLessThan(5.5);
  expect(travelMinutes(10)).toBe(32);
});
