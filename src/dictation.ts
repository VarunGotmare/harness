// Dictation for the composer. Uses the web speech engine when the webview has
// one (live words as you speak); otherwise starts macOS's own on-device
// dictation into the focused box (needs Dictation on in System Settings → Keyboard).
import { useEffect, useRef, useState } from "react";
import { api } from "./api";

type Rec = {
  start: () => void;
  stop: () => void;
  abort: () => void;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
};

const Ctor: (new () => Rec) | undefined = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
const isMac = /Mac/i.test(navigator.userAgent);
let webBroken = false;

export function useDictation(target: React.RefObject<HTMLTextAreaElement | null>, value: string, setValue: (v: string) => void) {
  const [state, setState] = useState<"idle" | "listening" | "native">("idle");
  const [error, setError] = useState("");
  const rec = useRef<Rec | null>(null);
  const base = useRef("");
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => () => rec.current?.abort(), []);

  const native = async () => {
    target.current?.focus();
    try {
      await api.startDictation();
      setState("native");
      setTimeout(() => setState((s) => (s === "native" ? "idle" : s)), 2500);
    } catch (e) {
      setError(String(e));
    }
  };

  const start = () => {
    setError("");
    if (!Ctor || webBroken) return native();
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || "en-US";
    base.current = valueRef.current ? valueRef.current.replace(/\s*$/, " ") : "";
    r.onresult = (e: any) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      setValue(base.current + text.trimStart());
    };
    r.onerror = (e: any) => {
      rec.current = null;
      setState("idle");
      if (e?.error === "no-speech" || e?.error === "aborted") return;
      // The webview has no speech service: use the OS dictation from now on.
      webBroken = true;
      if (isMac) native();
      else setError("Dictation isn't available here. On Windows press Win+H.");
    };
    r.onend = () => {
      rec.current = null;
      setState((s) => (s === "listening" ? "idle" : s));
    };
    try {
      r.start();
      rec.current = r;
      setState("listening");
    } catch {
      webBroken = true;
      native();
    }
  };

  const stop = () => {
    rec.current?.stop();
    setState("idle");
  };

  return { state, error, toggle: () => (state === "listening" ? stop() : start()), listening: state !== "idle" };
}
