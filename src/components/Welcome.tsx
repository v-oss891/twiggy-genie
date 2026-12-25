"use client";
import { useState, type FormEvent } from "react";
import { api, type Profile } from "./api";
import { ProfileForm } from "./ProfileForm";

export function Welcome({ onLogin }: { onLogin: (p: Profile) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    try {
      onLogin((await api<{ user: Profile }>("/api/auth/login", "POST", Object.fromEntries(form))).user);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <main className="welcome">
      <section className="hero">
        <Thali />
        <h1>Say what you feel like eating</h1>
        <p>Genie finds it, keeps to your diet, allergies and budget, and orders only after you say yes.</p>
      </section>
      <section className="entry">
        <h2>{mode === "login" ? "Log in" : "Create your account"}</h2>
        {mode === "login" ? (
          <form onSubmit={login} className="form">
            <label>Email<input name="email" type="email" required autoComplete="email" /></label>
            <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary">Log in</button>
          </form>
        ) : (
          <ProfileForm onSaved={onLogin} />
        )}
        <button className="link" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
          {mode === "login" ? "New here? Create an account" : "Already have an account? Log in"}
        </button>
      </section>
    </main>
  );
}

/** A thali seen from above. */
function Thali() {
  const bowls = [["#c8102e", -90], ["#f39200", -18], ["#5b8c2a", 54], ["#fff3d6", 126], ["#8a4b1f", 198]] as const;
  return (
    <svg viewBox="-110 -110 220 220" className="thali" aria-hidden="true">
      <circle r="104" cy="5" fill="#d99a00" />
      <circle r="102" fill="#e9edf0" />
      <circle r="90" fill="#cfd6db" />
      {bowls.map(([color, angle]) => (
        <g key={color} transform={`rotate(${angle}) translate(60) rotate(${-angle})`}>
          <circle r="25" cy="2" fill="#a9b3ba" /><circle r="24" fill="#f7f9fa" /><circle r="19" fill={color} />
          <path d="M-12-8a15 15 0 0 1 14-6" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none" opacity=".5" />
        </g>
      ))}
      <circle r="30" fill="#eab765" /><circle r="27" fill="#f6d08d" />
      {[[-9, -8, 5], [8, -11, 3.5], [11, 6, 5], [-5, 10, 4], [0, 0, 3]].map(([x, y, r]) => <circle key={`${x}`} cx={x} cy={y} r={r} fill="#b5742a" opacity=".7" />)}
    </svg>
  );
}
