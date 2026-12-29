import { useEffect, useState } from "react";

import { DESTINATIONS, OTHER_FORMATS, saveName } from "../../lib/exportDestinations";
import { now } from "../../lib/time";
import { reminderTime } from "../../lib/when";
import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay, type NoteFields } from "../../store/overlay";
import { usePinSession } from "../../store/pin";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import type { ExportFormat, Note, ReminderDraft } from "../../types";
import { DateTimeField } from "../DateTimePicker";
import NoteTagPicker from "../NoteTagPicker";
import { PaperSwatches, px } from "./formParts";
import { BellIcon, CloseIcon } from "./icons";

const REPEATS: { value: string; label: string; rrule: string | null }[] = [
  { value: "none", label: "Does not repeat", rrule: null },
  { value: "daily", label: "Every day", rrule: "FREQ=DAILY" },
  { value: "weekly", label: "Every week", rrule: "FREQ=WEEKLY" },
  { value: "monthly", label: "Every month", rrule: "FREQ=MONTHLY" },
  { value: "yearly", label: "Every year", rrule: "FREQ=YEARLY" },
];


/**
 * The Complex form's right-hand column: PAPER (swatches, opacity),
 * REMINDER, ON THE DESKTOP (Show on desktop, lock with PIN; "Keep on desktop" until 2026-10-08), OPEN & EXPORT,
 * and — not in the mockups, kept so the Complex form loses nothing the old
 * editor had — TAGS, when any exist.
 *
 * Measured off the Complex references (display px × 0.8): a 352px column,
 * section labels 11.2px caps, 46px controls, hairlines between sections.
 *
 * In the Add form nothing exists to open or export yet, so those two save
 * the note first and then act on it.
 */
export default function SidePanel({
  note,
  fields,
  set,
  saveFirst,
}: {
  note: Note | null;
  fields: NoteFields;
  set: (changes: Partial<NoteFields>) => void;
  /** Add only: creates the note from the draft and closes the form. */
  saveFirst: () => Promise<Note | null>;
}) {
  const hasPin = usePinSession((state) => state.hasPin);
  const setView = useNotes((state) => state.setView);
  const [desktop, setDesktop] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("obsidian");

  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => !cancelled && setDesktop(host.hasDesktopSurfaces))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const fill = ((Math.round(fields.opacity * 100) - 30) / 70) * 100;

  async function target(): Promise<Note | null> {
    return note ?? (await saveFirst());
  }

  async function runExport() {
    const saved = await target();
    if (!saved) return;
    const host = await platform();
    const path = await host.pickSaveFile(saveName(saved.title, format));
    if (path) await host.exportNote(saved.id, format, path);
  }

  function goToSettings() {
    useOverlay.getState().close();
    void setView("settings");
  }

  return (
    <aside
      aria-label="Note settings"
      className="flex shrink-0 flex-col overflow-y-auto"
      style={{
        width: px(352),
        paddingRight: px(8),
        fontFamily: "var(--font-body)",
      }}
    >
      <SideLabel first>Paper</SideLabel>
      <PaperSwatches color={fields.color} onChange={(color) => set({ color })} size={30.4} pitch={38.8} fit />
      <label className="flex items-center" style={{ marginTop: px(18), gap: px(16) }}>
        <span className="text-[var(--color-ink-muted)]" style={{ width: px(72), fontSize: `max(13px, ${px(14.4)})` }}>
          Opacity
        </span>
        <input
          type="range"
          min={30}
          max={100}
          value={Math.round(fields.opacity * 100)}
          onChange={(event) => set({ opacity: Number(event.target.value) / 100 })}
          aria-label="Opacity"
          className="pinlo-range min-w-0 flex-1"
          style={{
            background: `linear-gradient(to right, var(--color-overlay-primary) ${fill}%, var(--color-overlay-button) ${fill}%)`,
          }}
        />
        <span
          className="text-right text-[var(--color-home-greeting)] tabular-nums"
          style={{ width: px(46), fontSize: `max(13px, ${px(14.4)})` }}
        >
          {Math.round(fields.opacity * 100)}%
        </span>
      </label>

      <Divider />
      <SideLabel>Reminder</SideLabel>
      <ReminderSlot note={note} fields={fields} set={set} />

      <Divider />
      <SideLabel>On the desktop</SideLabel>
      <SwitchRow label="Show on desktop" checked={fields.on_desktop} onChange={(on_desktop) => set({ on_desktop })} />
      <SwitchRow
        label="Lock with PIN"
        checked={fields.locked}
        disabled={!hasPin}
        onChange={(locked) => set({ locked })}
      />
      {!hasPin && (
        <p className="text-[var(--color-ink-muted)]" style={{ marginTop: px(4), fontSize: `max(12px, ${px(12.8)})` }}>
          Set a PIN in{" "}
          <button
            type="button"
            onClick={goToSettings}
            className="text-[var(--color-home-greeting)] underline underline-offset-2"
          >
            Settings
          </button>{" "}
          first
        </p>
      )}

      {desktop && (
        <>
          <Divider />
          <SideLabel>Export</SideLabel>
          <div className="flex" style={{ gap: px(11) }}>
            <select
              value={format}
              onChange={(event) => setFormat(event.target.value as ExportFormat)}
              aria-label="Export format"
              className="min-w-0 flex-1 border border-[var(--color-overlay-line)] bg-[var(--color-tab-track-top)] text-[var(--color-home-greeting)]"
              style={{
                height: px(46),
                padding: `0 ${px(14)}`,
                borderRadius: px(8),
                fontSize: `max(14px, ${px(16)})`,
              }}
            >
              <optgroup label="Export to">
                {DESTINATIONS.map((destination) => (
                  <option key={destination.format} value={destination.format}>
                    {destination.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Other formats">
                {OTHER_FORMATS.map((entry) => (
                  <option key={entry.format} value={entry.format}>
                    {entry.label}
                  </option>
                ))}
              </optgroup>
            </select>
            <button
              type="button"
              onClick={() => void runExport()}
              className="border border-[var(--color-overlay-line)] text-[var(--color-home-greeting)] transition hover:bg-[var(--color-overlay-button)]"
              style={{
                height: px(46),
                padding: `0 ${px(18)}`,
                borderRadius: px(8),
                fontSize: `max(14px, ${px(16)})`,
              }}
            >
              Export…
            </button>
          </div>
        </>
      )}

      {/* Drawn with no tags yet too: its New tag… makes the first.
          In New note the picked tags wait in the draft until Save. */}
      <Divider />
      <div className="pinlo-side-tags" style={{ fontSize: `max(12px, ${px(13)})` }}>
        {note ? (
          <NoteTagPicker noteId={note.id} />
        ) : (
          <NoteTagPicker value={fields.tag_ids} onChange={(tag_ids) => set({ tag_ids })} />
        )}
      </div>
    </aside>
  );
}

function SideLabel({ first, children }: { first?: boolean; children: React.ReactNode }) {
  return (
    <h3
      className="text-[var(--color-ink-muted)] uppercase"
      style={{
        marginTop: first ? px(4) : 0,
        marginBottom: px(16),
        fontSize: `max(11px, ${px(11.8)})`,
        fontWeight: 600,
        letterSpacing: "0.14em",
      }}
    >
      {children}
    </h3>
  );
}

function Divider() {
  return (
    <div
      aria-hidden="true"
      className="shrink-0 bg-[var(--color-overlay-line)]"
      style={{ height: 1, margin: `${px(22)} 0 ${px(26)}` }}
    />
  );
}

export function SwitchRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className={`flex items-center justify-between ${disabled ? "opacity-60" : ""}`} style={{ minHeight: px(42) }}>
      <span
        className="text-[var(--color-home-greeting)]"
        style={{ fontSize: `max(14px, ${px(16)})` }}
        data-contrast-accepted={disabled ? "inactive control, dimmed as the reference draws it (WCAG 1.4.3 exempts it)" : undefined}
      >
        {label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 rounded-full transition-colors ${
          checked ? "bg-[var(--color-overlay-primary)]" : "bg-[var(--color-overlay-button)]"
        }`}
        style={{ width: px(46), height: px(26) }}
      >
        <span
          aria-hidden="true"
          className={`absolute top-1/2 rounded-full shadow transition-[left] ${
            checked ? "bg-[var(--color-clay-50)]" : "bg-[var(--color-switch-knob-off)]"
          }`}
          style={{
            width: px(21),
            height: px(21),
            left: checked ? `calc(100% - ${px(23.5)})` : px(2.5),
            transform: "translateY(-50%)",
            opacity: disabled ? 0.35 : 1,
          }}
        />
      </button>
    </div>
  );
}

/**
 * One reminder slot: a dashed "Add reminder" when there is none, the time
 * with a ✕ when there is. Edit writes the reminder store straight away; Add
 * keeps it on the draft until Save (useNoteForm).
 */
function ReminderSlot({
  note,
  fields,
  set,
}: {
  note: Note | null;
  fields: NoteFields;
  set: (changes: Partial<NoteFields>) => void;
}) {
  const upcoming = useReminders((state) => state.upcoming);
  const load = useReminders((state) => state.load);
  const createReminder = useReminders((state) => state.createReminder);
  const updateReminder = useReminders((state) => state.updateReminder);
  const deleteReminder = useReminders((state) => state.deleteReminder);
  const [editing, setEditing] = useState(false);
  const [when, setWhen] = useState(0);
  const [repeat, setRepeat] = useState("none");

  useEffect(() => {
    if (note) void load();
    // Once per note: the form is mounted with key={note.id}.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.id]);

  const existing = note ? (remindersForNote(upcoming, note.id)[0] ?? null) : null;
  const due = note ? (existing ? effectiveDueAt(existing) : null) : fields.reminder_at;
  const rrule = note ? (existing?.rrule ?? null) : fields.reminder_rrule;

  function open() {
    setWhen(due ?? now() + 60 * 60 * 1000);
    setRepeat(REPEATS.find((option) => option.rrule === rrule)?.value ?? "none");
    setEditing(true);
  }

  async function commit() {
    const fireAt = when;
    const chosen = REPEATS.find((option) => option.value === repeat)?.rrule ?? null;
    if (!note) set({ reminder_at: fireAt, reminder_rrule: chosen });
    else {
      const draft: ReminderDraft = chosen
        ? { kind: "calendar", fire_at: fireAt, rrule: chosen }
        : { kind: "clock", fire_at: fireAt };
      if (existing) await updateReminder(existing.id, draft);
      else await createReminder(note.id, draft);
    }
    setEditing(false);
  }

  async function remove() {
    if (!note) set({ reminder_at: null, reminder_rrule: null });
    else if (existing) await deleteReminder(existing.id);
  }

  const box = {
    height: px(46),
    gap: px(12),
    padding: `0 ${px(16)} 0 ${px(18)}`,
    borderRadius: px(8),
    fontSize: `max(14px, ${px(16)})`,
  };

  if (editing) {
    const field =
      "border border-[var(--color-overlay-line)] bg-[var(--color-tab-track-top)] text-[var(--color-home-greeting)]";
    const fieldStyle = {
      height: px(40),
      padding: `0 ${px(10)}`,
      borderRadius: px(8),
      fontSize: `max(13px, ${px(14.4)})`,
    };
    return (
      <div className="flex flex-col" style={{ gap: px(8) }}>
        {/* The app's own picker, opening in place. */}
        <DateTimeField label="Reminder time" value={when} now={now()} onChange={setWhen} />
        <div className="flex" style={{ gap: px(8) }}>
          <select
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
            aria-label="Repeat"
            className={`min-w-0 flex-1 ${field}`}
            style={fieldStyle}
          >
            {REPEATS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="border border-[var(--color-overlay-line)] text-[var(--color-home-greeting)] hover:bg-[var(--color-overlay-button)]"
            style={{ ...fieldStyle, padding: `0 ${px(12)}` }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void commit()}
            className="bg-[var(--color-overlay-primary)] font-semibold text-[var(--color-overlay-primary-ink)]"
            style={{ ...fieldStyle, padding: `0 ${px(14)}` }}
          >
            Set
          </button>
        </div>
      </div>
    );
  }

  if (due === null) {
    return (
      <button
        type="button"
        onClick={open}
        className="flex items-center border border-dashed border-[var(--color-line-strong)] text-[var(--color-home-greeting)] transition hover:bg-[var(--color-overlay-button)]"
        style={box}
      >
        <BellIcon size={px(19)} className="text-[var(--color-overlay-icon)]" />
        Add reminder
      </button>
    );
  }

  return (
    <div className="flex items-center bg-[var(--color-overlay-button)] text-[var(--color-home-greeting)]" style={box}>
      <button
        type="button"
        onClick={open}
        className="flex min-w-0 flex-1 items-center text-left"
        style={{ gap: px(12) }}
      >
        <BellIcon size={px(19)} className="shrink-0 text-[var(--color-overlay-icon)]" />
        <span className="truncate">
          {reminderTime(due, now())}
          {rrule && <span className="text-[var(--color-ink-muted)]"> · repeats</span>}
        </span>
      </button>
      <button
        type="button"
        onClick={() => void remove()}
        aria-label="Remove reminder"
        className="flex items-center justify-center rounded-md text-[var(--color-overlay-icon)] hover:bg-black/10"
        style={{ width: px(28), height: px(28) }}
      >
        <CloseIcon size={px(16)} />
      </button>
    </div>
  );
}
