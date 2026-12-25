"use client";
import { useState } from "react";

export interface ToolStep {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok?: boolean;
  result?: any;
  ms?: number;
}

/** One line a person can read for each tool call. The raw data is one tap away. */
function describe({ name, args, ok, result }: ToolStep): string {
  if (ok === false) return result?.error?.message ?? "This step failed";
  const count = result?.total_matching_dishes;
  switch (name) {
    case "search_restaurants": {
      const what = [args.query, args.cuisine, args.max_price && `under ₹${args.max_price}`, args.max_eta_minutes && `within ${args.max_eta_minutes} min`,
        args.min_spice && "spicy"].filter(Boolean).join(", ");
      return `Searched ${what || "nearby restaurants"}${result ? `: ${count} safe ${count === 1 ? "dish" : "dishes"}` : ""}`;
    }
    case "get_menu": return result ? `Read the menu of ${result.name}` : "Reading a menu";
    case "add_to_cart": {
      const item = result?.items.find((i: any) => i.dish_id === args.dish_id);
      return item ? `Added ${item.name}, now ${item.quantity} in the cart` : "Adding to the cart";
    }
    case "update_cart_item": return args.quantity === 0 ? "Removed a dish" : `Set the quantity to ${args.quantity}`;
    case "view_cart": return "Checked the cart";
    case "preview_order": return "Prepared the order for your approval";
    case "place_order": return result ? `Placed order ${result.order_id}` : "Placing the order";
    case "track_order": return result ? `Order ${result.order_id}: ${STATUS_LABELS[result.status]}` : "Checking the order";
    case "cancel_order": return "Cancelled the order";
    case "get_usuals": return "Looked up your past orders";
    case "add_food_restriction": return "Saved your food restriction";
    default: return name;
  }
}

export const STATUS_LABELS: Record<string, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Accepted by the restaurant",
  PREPARING: "Being prepared",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function ToolCard({ step }: { step: ToolStep }) {
  const [open, setOpen] = useState(false);
  const state = step.ok === undefined ? "running" : step.ok ? "ok" : "failed";
  return (
    <div className={`tool ${state}`}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}>
        <i aria-hidden="true" /><span>{describe(step)}</span>{step.ms !== undefined && <small>{step.ms} ms</small>}
      </button>
      {open && <pre>{`${step.name}(${JSON.stringify(step.args, null, 2)})\n\n${JSON.stringify(step.result, null, 2) ?? "running"}`}</pre>}
    </div>
  );
}

export function PreviewCard({ preview }: { preview: any }) {
  return (
    <div className="receipt">
      <h3>{preview.cart.restaurant_name}</h3>
      <ul>{preview.cart.items.map((i: any) => <li key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></li>)}</ul>
      <p className="total"><span>Total</span><b>₹{preview.cart.total}</b></p>
      <p>To {preview.delivery_address}, about {preview.cart.eta_minutes} min</p>
      {preview.cart.warnings.map((w: string) => <p key={w} className="notice">Note: {w}.</p>)}
    </div>
  );
}

const TRACK = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export function TrackCard({ orderId, status }: { orderId: string; status: string }) {
  const at = TRACK.indexOf(status);
  return (
    <div className="track" role="status">
      <p><b>{STATUS_LABELS[status]}</b><span className="muted">{orderId}</span></p>
      {at >= 0 && <div className="steps" aria-hidden="true">{TRACK.map((s, i) => <i key={s} className={i <= at ? "on" : ""} />)}</div>}
    </div>
  );
}
