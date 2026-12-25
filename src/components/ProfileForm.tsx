"use client";
import { useState, type FormEvent } from "react";
import { CITIES } from "@/lib/geo";
import { ALLERGENS } from "@/lib/rules";
import { api, type Profile } from "./api";

const DIET_LABELS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };

/** Used for both sign-up (no profile yet) and editing. */
export function ProfileForm({ profile, onSaved }: { profile?: Profile; onSaved: (p: Profile) => void }) {
  const [city, setCity] = useState(profile?.city ?? "Bengaluru");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The saved address is "street, area, city".
  const parts = profile?.address_line.split(", ") ?? [];
  const area = parts.at(-2);
  const street = parts.slice(0, -2).join(", ");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    setBusy(true);
    setError("");
    try {
      const body = {
        name: text("name"), diet: text("diet"), allergens: form.getAll("allergens"), city, area: text("area"), address: text("address"),
        budget: text("budget") ? Number(text("budget")) : null,
        ...(!profile && { email: text("email"), password: text("password") }),
      };
      const { user } = await api<{ user: Profile }>(profile ? "/api/profile" : "/api/auth/signup", profile ? "PUT" : "POST", body);
      onSaved(user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form">
      <label>Name<input name="name" required maxLength={60} defaultValue={profile?.name} autoComplete="name" /></label>
      {!profile && (
        <div className="pair">
          <label>Email<input name="email" type="email" required autoComplete="email" /></label>
          <label>Password<input name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        </div>
      )}
      <div className="pair">
        <label>City
          <select value={city} onChange={(e) => setCity(e.target.value)}>{Object.keys(CITIES).map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label>Area
          <select name="area" key={city} defaultValue={area}>{CITIES[city].map((a) => <option key={a.name}>{a.name}</option>)}</select>
        </label>
      </div>
      <label>Flat and street<input name="address" maxLength={120} defaultValue={street} placeholder="12, 5th Cross" /></label>
      <div className="pair">
        <label>Diet
          <select name="diet" defaultValue={profile?.diet ?? "veg"}>{Object.entries(DIET_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <label>Budget per order (₹)<input name="budget" type="number" min={1} max={100000} defaultValue={profile?.budget ?? 500} /></label>
      </div>
      <fieldset>
        <legend>Allergies</legend>
        {ALLERGENS.map((a) => (
          <label key={a} className="check">
            <input type="checkbox" name="allergens" value={a} defaultChecked={profile?.allergens.includes(a)} />{a.replace("_", " ")}
          </label>
        ))}
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{profile ? "Save profile" : "Create account"}</button>
    </form>
  );
}
