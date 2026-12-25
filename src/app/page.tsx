"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CartData, type Profile } from "@/components/api";
import { CartPanel } from "@/components/CartPanel";
import { Chat } from "@/components/Chat";
import { ConnectDialog } from "@/components/ConnectDialog";
import { ProfileForm } from "@/components/ProfileForm";
import { Welcome } from "@/components/Welcome";

export default function Home() {
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined); // undefined while loading
  const [cart, setCart] = useState<CartData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [request, setRequest] = useState<{ text: string } | null>(null);
  const [panel, setPanel] = useState<"profile" | "connect" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const loadProfile = useCallback(() => api<{ user: Profile }>("/api/profile").then((r) => setProfile(r.user), () => setProfile(null)), []);
  const loadCart = useCallback(() => api<CartData>("/api/cart").then(setCart, (e) => setError(e.message)), []);

  useEffect(() => void loadProfile(), [loadProfile]);
  const loggedIn = Boolean(profile);
  useEffect(() => { if (loggedIn) loadCart(); }, [loggedIn, loadCart]);
  useEffect(() => { if (panel) dialog.current?.showModal(); else dialog.current?.close(); }, [panel]);

  if (profile === undefined) return <main className="loading">Loading Twiggy…</main>;
  if (!profile) return <Welcome onLogin={setProfile} />;

  async function logout() {
    await api("/api/auth/logout", "POST").catch(() => undefined);
    location.reload();
  }

  return (
    <div className="app">
      <header>
        <strong>Twiggy Genie</strong>
        <span className="who">{profile.diet}{profile.allergens.length > 0 && `, no ${profile.allergens.join(", ").replace("_", " ")}`}, {profile.address_line}</span>
        <nav>
          <button onClick={() => setPanel("profile")}>Profile</button>
          <button onClick={() => setPanel("connect")}>Connect an assistant</button>
          <button onClick={logout}>Log out</button>
        </nav>
      </header>
      <main>
        <Chat name={profile.name} request={request} onCartChange={loadCart} onProfileChange={loadProfile} onBusy={setBusy} />
        <CartPanel cart={cart} busy={busy} onChange={(c) => { setCart(c); setError(""); }} onError={setError}
          onCheckout={() => setRequest({ text: "Show me the order preview for my cart" })} />
      </main>
      {error && <p className="toast" role="alert">{error} <button className="link" onClick={() => setError("")}>Dismiss</button></p>}
      <dialog ref={dialog} onClose={() => setPanel(null)}>
        <div className="dialog-head">
          <h2>{panel === "connect" ? "Connect an assistant" : "Your profile"}</h2>
          <button onClick={() => setPanel(null)}>Close</button>
        </div>
        {panel === "profile" && <ProfileForm profile={profile} onSaved={(p) => { setProfile(p); setPanel(null); loadCart(); }} />}
        {panel === "connect" && <ConnectDialog />}
      </dialog>
    </div>
  );
}
