"use client";
import { api, type CartData } from "./api";

export function CartPanel({ cart, busy, onChange, onError, onCheckout }: {
  cart: CartData | null; busy: boolean; onChange: (c: CartData) => void; onError: (message: string) => void; onCheckout: () => void;
}) {
  const set = (dish_id: string, quantity: number) =>
    api<CartData>("/api/cart", "PATCH", { dish_id, quantity }).then(onChange, (e) => onError(e.message));

  if (!cart?.items.length) {
    return <aside className="cart" aria-label="Cart"><h2>Your cart</h2><p className="muted">Nothing here yet. Ask Genie for something to eat.</p></aside>;
  }
  return (
    <aside className="cart" aria-label="Cart">
      <h2>Your cart</h2>
      <p className="muted">{cart.restaurant_name}, about {cart.eta_minutes} min</p>
      <ul>
        {cart.items.map((i) => (
          <li key={i.dish_id}>
            <span>{i.name}</span>
            <span className="price">₹{i.line_total}</span>
            <span className="stepper">
              <button disabled={busy} aria-label={`One less ${i.name}`} onClick={() => set(i.dish_id, i.quantity - 1)}>−</button>
              <b>{i.quantity}</b>
              <button disabled={busy || i.quantity >= 20} aria-label={`One more ${i.name}`} onClick={() => set(i.dish_id, i.quantity + 1)}>+</button>
            </span>
          </li>
        ))}
      </ul>
      <p className="total"><span>Total</span><b>₹{cart.total}</b></p>
      {cart.warnings.map((w) => <p key={w} className="notice">Heads up: {w}. Genie will ask you twice.</p>)}
      <button className="primary" disabled={busy} onClick={onCheckout}>Review order</button>
    </aside>
  );
}
