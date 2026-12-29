import { useState } from "react";

import { usePinSession } from "../store/pin";
import type { NoteId } from "../types";

interface PinGateProps {
  noteId: NoteId;
  locked: boolean;
  children: React.ReactNode;
}

/**
 * Hides `children` behind a PIN prompt while `locked` is true and the PIN
 * has not been entered on this note since it opened. Wraps only a note's body/checklist —
 * title, tags, colour and the lock toggle itself stay visible, the same way
 * a real locked sticky note still shows on the pad.
 */
export default function PinGate({ noteId, locked, children }: PinGateProps) {
  const unlocked = usePinSession((state) => state.unlockedNote === noteId);
  const unlock = usePinSession((state) => state.unlock);

  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!locked || unlocked) return <>{children}</>;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const ok = await unlock(pin, noteId);
    setPin("");
    setError(ok ? null : "Wrong PIN.");
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-black/5 p-4 text-sm"
    >
      <p className="text-[var(--color-ink-muted)]">🔒 This note is locked.</p>
      <div className="flex gap-2">
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          aria-label="Enter PIN to unlock"
          placeholder="PIN"
          className="min-w-0 flex-1 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-2 py-1 outline-none focus:border-[var(--color-accent)]"
        />
        <button
          type="submit"
          className="shrink-0 rounded-md bg-[var(--color-accent)] px-3 py-1 text-[var(--color-accent-ink)]"
        >
          Unlock
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </form>
  );
}
