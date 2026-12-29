import { useEffect, useState } from "react";

import { useNotes } from "../../store/notes";
import { usePinSession } from "../../store/pin";
import { useSettingsSave } from "../../store/settingsSave";
import { Badge, Button, Card, Caution, Glyph, GLYPHS, IconTile, Label, PrimaryButton, Row, Section, TextInput } from "./parts";

type Step = "idle" | "setting" | "clearing";

/**
 * PIN lock: no PIN — Off and Set a PIN… (the page's one tan
 * action) — or a PIN set — On and Remove PIN. The set and remove forms open inside the card, above the
 * no-recovery caution box.
 */
export default function PinCard({ id }: { id: string }) {
  const hasPin = usePinSession((state) => state.hasPin);
  const refreshHasPin = usePinSession((state) => state.refreshHasPin);
  const setPin = usePinSession((state) => state.setPin);
  const clearPin = usePinSession((state) => state.clearPin);
  const track = useSettingsSave((state) => state.track);
  // Remove PIN unlocks these, so the form says how many.
  const lockedCount = useNotes((state) => state.notes.filter((note) => note.locked).length);

  const [step, setStep] = useState<Step>("idle");
  const [pin, setPinInput] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    void refreshHasPin();
  }, [refreshHasPin]);

  function reset() {
    setStep("idle");
    setPinInput("");
    setConfirm("");
    setError(null);
  }

  function open(next: Step) {
    setDone(null);
    setStep(next);
  }

  async function submitSet(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (pin.length < 4) {
      setError("PIN must be at least 4 characters.");
      return;
    }
    if (pin !== confirm) {
      setError("PINs do not match.");
      return;
    }
    const done = await track(() => setPin(pin));
    if (done === null) {
      setError("The PIN was not saved.");
      return;
    }
    reset();
  }

  async function submitClear(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (pin === "") {
      setError("Enter your PIN.");
      return;
    }
    const unlocking = lockedCount;
    const ok = await track(() => clearPin(pin));
    if (ok === null) {
      setError("The PIN was not removed.");
      return;
    }
    if (!ok) {
      setError("Wrong PIN.");
      return;
    }
    reset();
    // The notes' locked flags changed in the store: read them again.
    void useNotes.getState().load();
    setDone(unlocking === 0 ? "PIN removed." : `PIN removed. ${unlocking} note${unlocking === 1 ? "" : "s"} unlocked.`);
  }

  const field = (label: string, value: string, onChange: (v: string) => void, autoFocus = false) => (
    <TextInput
      type="password"
      inputMode="numeric"
      autoComplete="off"
      placeholder={label}
      aria-label={label}
      value={value}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
    />
  );

  return (
    <Section id={id} title="PIN lock">
      <Card>
        <Row padding="18px 20px" rule={false}>
          <IconTile>
            <Glyph d={GLYPHS.lock} size={18} />
          </IconTile>
          <Label
            basis={280}
            title={hasPin ? "PIN set" : "No PIN set"}
            badge={<Badge>{hasPin ? "On" : "Off"}</Badge>}
            hint={
              hasPin
                ? "A locked note opens with the PIN and locks again when you close it."
                : "One PIN protects every note you choose to lock, on this device only."
            }
            extra={
              done && (
                <span role="status" className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
                  {done}
                </span>
              )
            }
          />
          {step === "idle" &&
            (hasPin ? (
              <Button onClick={() => open("clearing")}>Remove PIN</Button>
            ) : (
              <PrimaryButton onClick={() => open("setting")}>Set a PIN…</PrimaryButton>
            ))}
        </Row>

        {step !== "idle" && (
          <form
            data-settings-pin-form
            aria-label={step === "setting" ? "Set a PIN" : "Remove the PIN"}
            onSubmit={(event) => void (step === "setting" ? submitSet(event) : submitClear(event))}
            onKeyDown={(event) => {
              // Esc cancels, as the page's other small forms do.
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                reset();
              }
            }}
            className="flex flex-col"
            style={{ padding: "0 20px 16px", gap: 8 }}
          >
            <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
              {step === "setting" ? (
                <>
                  {field("New PIN", pin, setPinInput, true)}
                  {field("Confirm PIN", confirm, setConfirm)}
                  <Button type="submit">Save PIN</Button>
                </>
              ) : (
                <>
                  {field("Current PIN", pin, setPinInput, true)}
                  <Button type="submit" tone="danger">
                    Remove PIN
                  </Button>
                </>
              )}
              <Button onClick={reset}>Cancel</Button>
            </div>
            {step === "clearing" && lockedCount > 0 && (
              <p className="text-[var(--color-ink-muted)]" style={{ margin: 0, fontSize: 13 }}>
                This unlocks your {lockedCount === 1 ? "locked note" : `${lockedCount} locked notes`}.
              </p>
            )}
            {error && (
              <p role="alert" className="text-[var(--color-danger)]" style={{ margin: 0, fontSize: 13 }}>
                {error}
              </p>
            )}
          </form>
        )}

        <Caution>There’s no way to recover a forgotten PIN. A locked note stays locked.</Caution>
      </Card>
    </Section>
  );
}
