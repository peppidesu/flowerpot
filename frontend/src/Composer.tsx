import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { Kind } from "./protocol";
import { MAX_TEXT } from "./protocol";
import { KIND_INFO } from "./util";

const KINDS: Kind[] = ["flower", "weed", "seed"];
const HINTS: Record<Kind, string> = {
  flower: "something good",
  weed: "something bad",
  seed: "a great idea",
};

interface ComposerProps {
  onSubmit: (kind: Kind, text: string) => void;
  setTyping: (kind: Kind | null) => void;
  offline: boolean;
  /** the owner locked the board: no new notes */
  locked: boolean;
}

export function Composer({ onSubmit, setTyping, offline, locked }: ComposerProps) {
  const [kind, setKind] = useState<Kind>("flower");
  const [text, setText] = useState("");
  const idle = useRef(0);

  useEffect(() => () => window.clearTimeout(idle.current), []);

  const trimmed = text.trim();
  const canSubmit = trimmed.length > 0 && trimmed.length <= MAX_TEXT && !offline && !locked;

  const signalTyping = (k: Kind, value: string) => {
    window.clearTimeout(idle.current);
    if (value.trim()) {
      setTyping(k);
      idle.current = window.setTimeout(() => setTyping(null), 4000);
    } else {
      setTyping(null);
    }
  };

  const choose = (k: Kind) => {
    setKind(k);
    signalTyping(k, text);
  };

  // WAI-ARIA radio group: one tab stop, arrows / Home / End move (and select) within the group.
  const onKindsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = KINDS.indexOf(kind);
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % KINDS.length
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i + KINDS.length - 1) % KINDS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? KINDS.length - 1
      : -1;
    if (next < 0) return;
    e.preventDefault();
    choose(KINDS[next]);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };

  const submit = () => {
    if (!canSubmit) return;
    window.clearTimeout(idle.current);
    onSubmit(kind, trimmed);
    setText("");
  };

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="kinds" role="radiogroup" aria-label="What are you planting?" onKeyDown={onKindsKey}>
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            tabIndex={kind === k ? 0 : -1}
            className={`btn kindBtn ${k} ${kind === k ? "on" : ""}`}
            onClick={() => choose(k)}
          >
            <span className="kEmoji" aria-hidden="true">{KIND_INFO[k].emoji}</span>
            <span className="kLabel">{KIND_INFO[k].label}</span>
            <span className="kHint">{HINTS[k]}</span>
          </button>
        ))}
      </div>
      <div className="noteBox">
        <textarea
          value={text}
          maxLength={MAX_TEXT}
          rows={3}
          placeholder={locked ? "The board is locked: no new notes. Time to water!" : KIND_INFO[kind].placeholder}
          disabled={locked}
          aria-label={`Your ${kind} note`}
          onChange={(e) => {
            setText(e.target.value);
            signalTyping(kind, e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <span className={`counter ${text.length > MAX_TEXT - 30 ? "warn" : ""}`}>
          {text.length}/{MAX_TEXT}
        </span>
      </div>
      <button type="submit" className={`btn plantBtnBig ${kind}`} disabled={!canSubmit}>
        <span>Plant it!</span>
        <small>Ctrl/Cmd+Enter</small>
      </button>
    </form>
  );
}
