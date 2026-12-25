"use client";
import { useEffect, useRef, useState } from "react";

/** Speech in and out with the browser's own Web Speech API, so audio never reaches our server. */
export function useVoice(onHeard: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const recognition = useRef<any>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;

  useEffect(() => {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) return;
    const r = new Recognition();
    r.lang = "en-IN"; // also catches everyday Hinglish
    r.onresult = (e: any) => heard.current(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    recognition.current = r;
    setSupported(true);
    return () => r.abort();
  }, []);

  return {
    supported, listening, speaking,
    toggleListening() {
      if (listening) return recognition.current.stop();
      speechSynthesis.cancel();
      recognition.current.start();
      setListening(true);
    },
    toggleSpeaking() {
      if (speaking) speechSynthesis.cancel();
      setSpeaking(!speaking);
    },
    speak(text: string) {
      if (!speaking || !text) return;
      const utterance = new SpeechSynthesisUtterance(text.replace(/[*_#]/g, "").replace(/₹\s?/g, "rupees "));
      utterance.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
      speechSynthesis.speak(utterance);
    },
  };
}
