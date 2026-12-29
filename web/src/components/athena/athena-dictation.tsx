"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";

type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

export interface AthenaDictationProvenance {
  source: "web_speech";
  locale: string;
  confidence?: number;
  isFinal: true;
  platform: "web";
}

export function AthenaDictation({ disabled, onTranscript, onListeningChange }: {
  disabled: boolean;
  onTranscript: (text: string, provenance: AthenaDictationProvenance) => void;
  onListeningChange: (listening: boolean) => void;
}) {
  const active = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => () => {
    const recognition = active.current;
    active.current = null;
    recognition?.abort();
  }, []);

  function toggle() {
    if (active.current) {
      active.current.stop();
      return;
    }
    const browser = window as Window & {
      SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition;
    };
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Speech) {
      // Honest fallback (iPhone Safari included, where Web Speech is
      // unproven): the keyboard microphone dictates into the composer;
      // we never claim in-browser dictation works on this device.
      setNotice("Dictation isn't available in this browser — tap the microphone on your keyboard to dictate, then review the text before sending.");
      return;
    }
    const recognition = new Speech();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      if (active.current !== recognition) return;
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript ?? "").join(" ").trim();
      if (transcript) {
        // Final transcript + provenance only; raw audio never leaves the
        // device (S048 minimization). Confidence rides only when the
        // recognizer reports a usable value.
        const confidences = Array.from(event.results)
          .map((result) => result[0]?.confidence)
          .filter((value): value is number => typeof value === "number" && value > 0 && value <= 1);
        onTranscript(transcript, {
          source: "web_speech",
          locale: recognition.lang,
          ...(confidences.length > 0
            ? { confidence: confidences.reduce((sum, value) => sum + value, 0) / confidences.length }
            : {}),
          isFinal: true,
          platform: "web",
        });
      }
    };
    recognition.onend = () => {
      if (active.current !== recognition) return;
      active.current = null;
      setListening(false);
      onListeningChange(false);
    };
    recognition.onerror = (event) => {
      if (active.current !== recognition) return;
      setNotice(event.error === "not-allowed" ? "Microphone access was denied. You can still type." : "Dictation stopped. Try again or type your message.");
    };
    try {
      active.current = recognition;
      recognition.start();
      setNotice("");
      setListening(true);
      onListeningChange(true);
    } catch {
      active.current = null;
      setNotice("Dictation could not start. You can still type.");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={toggle} aria-pressed={listening} title="Uses your browser’s speech service">
        {listening ? <Square size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
        {listening ? "Stop dictation" : "Dictate"}
      </Button>
      <span role="status" className="text-xs text-muted-foreground">{listening ? "Listening. Review the text before sending." : notice}</span>
    </div>
  );
}
