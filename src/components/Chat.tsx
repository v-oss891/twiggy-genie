"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { streamChat, type OrderData } from "./api";
import { PreviewCard, STATUS_LABELS, ToolCard, TrackCard, type ToolStep } from "./ToolCard";
import { useVoice } from "./useVoice";

type Item =
  | { kind: "user" | "genie" | "error"; text: string }
  | { kind: "tool"; step: ToolStep }
  | { kind: "preview"; preview: any }
  | { kind: "track"; orderId: string; status: string };

const CART_TOOLS = ["add_to_cart", "update_cart_item", "place_order"];

/** Ideas that fit the hour in India. */
function suggestions(): string[] {
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }));
  const timely = hour < 11 ? "Idli sambar for breakfast" : hour < 16 ? "A light lunch under ₹300" : hour < 19 ? "Evening chaat under ₹200" : "A filling dinner under ₹400";
  return [timely, "Something spicy under ₹300 in 30 minutes", "Kuch meetha chahiye, 150 ke andar", "My usual"];
}

export function Chat({ name, request, onCartChange, onProfileChange, onBusy }: {
  name: string; request: { text: string } | null; onCartChange: () => void; onProfileChange: () => void; onBusy: (busy: boolean) => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [ideas, setIdeas] = useState<string[]>([]);
  const conversation = useRef<string | undefined>(undefined);
  const bottom = useRef<HTMLDivElement>(null);
  const streams = useRef(new Map<string, EventSource>());
  const voice = useVoice((text) => send(text));

  useEffect(() => setIdeas(suggestions()), []); // after mount, so server and browser clocks cannot disagree
  // Braces matter: newer browsers return a promise here, and React would treat it as a cleanup function.
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [items]);
  useEffect(() => { if (request) send(request.text); }, [request]);
  useEffect(() => () => streams.current.forEach((s) => s.close()), []);

  const push = (item: Item) => setItems((all) => [...all, item]);

  /** Follows an order over server-sent events and posts each new status into the chat. */
  function follow(order: OrderData) {
    if (streams.current.has(order.order_id)) return;
    let last = "";
    const source = new EventSource(`/api/orders/${order.order_id}/events`);
    streams.current.set(order.order_id, source);
    source.onmessage = (event) => {
      const { id, status } = JSON.parse(event.data);
      if (status !== last) {
        // Move the one tracking card to the bottom of the chat instead of adding a new one each time.
        setItems((all) => [...all.filter((i) => !(i.kind === "track" && i.orderId === id)), { kind: "track", orderId: id, status }]);
        if (last) voice.speak(STATUS_LABELS[status]);
      }
      last = status;
      if (status === "DELIVERED" || status === "CANCELLED") source.close();
    };
  }

  async function send(text: string) {
    if (busy || !text.trim()) return;
    setBusy(true);
    onBusy(true);
    setDraft("");
    push({ kind: "user", text });
    let spoken = "";
    try {
      await streamChat(text, conversation.current, (e) => {
        if (e.type === "conversation") conversation.current = e.id;
        if (e.type === "error") push({ kind: "error", text: e.message });
        if (e.type === "text") {
          spoken += e.text;
          setItems((all) => {
            const last = all.at(-1);
            return last?.kind === "genie" ? [...all.slice(0, -1), { ...last, text: last.text + e.text }] : [...all, { kind: "genie", text: e.text }];
          });
        }
        if (e.type === "tool_start") push({ kind: "tool", step: e });
        if (e.type === "tool_end") {
          setItems((all) => all.map((i) => (i.kind === "tool" && i.step.id === e.id ? { kind: "tool", step: { ...i.step, ...e } } : i)));
          if (CART_TOOLS.includes(e.name)) onCartChange();
          if (e.ok && e.name === "add_food_restriction") onProfileChange();
          if (e.ok && e.name === "preview_order") push({ kind: "preview", preview: e.result });
          if (e.ok && e.name === "place_order") follow(e.result);
        }
      });
      voice.speak(spoken);
    } catch (e) {
      push({ kind: "error", text: (e as Error).message });
    }
    setBusy(false);
    onBusy(false);
  }

  const submit = (event: FormEvent) => { event.preventDefault(); send(draft); };
  const last = items.at(-1);
  const awaitingYes = !busy && items.findLastIndex((i) => i.kind === "preview") > items.findLastIndex((i) => i.kind === "user");

  return (
    <section className="chat" aria-label="Chat with Genie">
      <div className="log">
        {!items.length && (
          <div className="opening">
            <h1>Hi {name}, what are you hungry for?</h1>
            <div className="ideas">{ideas.map((i) => <button key={i} onClick={() => send(i)}>{i}</button>)}</div>
          </div>
        )}
        {items.map((item, index) => {
          if (item.kind === "tool") return <ToolCard key={index} step={item.step} />;
          if (item.kind === "preview") return <PreviewCard key={index} preview={item.preview} />;
          if (item.kind === "track") return <TrackCard key={index} orderId={item.orderId} status={item.status} />;
          return item.text.trim() ? <p key={index} className={`bubble ${item.kind}`}><Text text={item.text.trim()} /></p> : null;
        })}
        {busy && last?.kind !== "genie" && <p className="muted" role="status">Genie is working on it…</p>}
        {awaitingYes && <div className="ideas"><button className="yes" onClick={() => send("Yes, place the order")}>Yes, place the order</button><button onClick={() => send("No, don't order yet")}>Not yet</button></div>}
        <div ref={bottom} />
      </div>
      <form onSubmit={submit} className="composer">
        {voice.supported && <button type="button" className={voice.listening ? "mic on" : "mic"} onClick={voice.toggleListening}>{voice.listening ? "Stop" : "Speak"}</button>}
        <input id="message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} aria-label="Message to Genie"
          placeholder={voice.listening ? "Listening…" : "Type in English or Hinglish"} autoComplete="off" />
        <button className="primary" disabled={busy || !draft.trim()}>Send</button>
      </form>
      <label className="check readout"><input type="checkbox" checked={voice.speaking} onChange={voice.toggleSpeaking} />Read replies aloud</label>
    </section>
  );
}

/** Shows **bold** from the model. Everything stays text, so nothing it writes can become markup. */
function Text({ text }: { text: string }) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));
}
