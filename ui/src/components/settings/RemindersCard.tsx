import { useEffect, useMemo, useState } from "react";

import { now } from "../../lib/time";
import { useHome } from "../../store/home";
import { useNotes } from "../../store/notes";
import { useReminders } from "../../store/reminders";
import { useSettingsSave } from "../../store/settingsSave";
import type { AlertSettings } from "../../types";
import { loadAlertDefaults, NEW_REMINDER_ALERT, previewErrorText, saveAlertDefaults, useAlertChoices } from "../home/AlertFields";
import { Card, Glyph, GLYPHS, Label, radioArrows, Row, Section, Select, SmallCaps } from "./parts";
import { reminderCountLine } from "./reminderCount";

/**
 * Reminders: how a new reminder alerts — the same three settings as
 * a card's Alert popover (`useAlertChoices`), saved as they change
 * (`reminders.*`, read by the core when it makes a reminder) — and a count
 * of the reminders set, with a link to them on Home. The list of upcoming
 * reminders that used to live here is Home's (and Your Notes' Reminders
 * filter's) now.
 */
export default function RemindersCard({ id, narrow }: { id: string; narrow: boolean }) {
  const [value, setValue] = useState<AlertSettings>(NEW_REMINDER_ALERT);
  const track = useSettingsSave((state) => state.track);
  const reminders = useReminders((state) => state.upcoming);
  const loadReminders = useReminders((state) => state.load);
  const notes = useNotes((state) => state.notes);
  const setView = useNotes((state) => state.setView);

  useEffect(() => {
    let cancelled = false;
    void loadAlertDefaults()
      .then((loaded) => {
        if (!cancelled) setValue(loaded);
      })
      .catch(() => {});
    void loadReminders();
    return () => {
      cancelled = true;
    };
  }, [loadReminders]);

  const change = (next: AlertSettings) => {
    setValue(next);
    void track(() => saveAlertDefaults(next));
  };
  const { previewError, rows, preview, chooseFile, removeSound, trimmer, snoozeChoices } = useAlertChoices(value, change);

  const count = useMemo(
    () => reminderCountLine(reminders, new Map(notes.map((note) => [note.id, note])), now()),
    [reminders, notes],
  );
  const alarm = value.alert === "alarm";
  const hasFiles = rows.some((row) => row.kind === "file");

  return (
    <Section id={id} title="Reminders">
      <Card>
        <Row padding="18px 20px">
          <Label basis={240} title="Default alert" hint="Used for new reminders. You can still change it on each one." />
          <div
            role="radiogroup"
            aria-label="Default alert"
            onKeyDown={radioArrows}
            data-settings-segmented
            className="flex border border-[var(--color-settings-control-line)] bg-[var(--color-surface-raised)]"
            style={{ gap: 2, padding: 3, borderRadius: 10 }}
          >
            {(
              [
                ["alarm", "Alarm with sound"],
                ["notification", "Notification only"],
              ] as const
            ).map(([alert, label]) => {
              const on = value.alert === alert;
              return (
                <button
                  key={alert}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => change({ ...value, alert })}
                  className={
                    on
                      ? "bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)]"
                      : "text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-overlay)]"
                  }
                  style={{ height: 34, padding: "0 14px", borderRadius: 7, fontSize: 13.5, fontWeight: 600 }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </Row>

        {/* An alarm rings and
            shows the notification too; a notification makes no sound, so the
            sounds are offered with Alarm only. The line says which happens. */}
        <div data-rule className="flex flex-col" style={{ padding: "14px 20px 16px", gap: 8 }}>
            <p
              data-settings-alert-line
              className="text-[var(--color-ink-muted)]"
              style={{ margin: alarm ? "0 0 6px" : 0, fontSize: 13.5, lineHeight: 1.5 }}
            >
              {alarm
                ? "At the reminder time the sound rings and a notification appears. Both stay until you snooze or dismiss."
                : "At the reminder time a notification appears, with no sound. It stays until you answer it."}
            </p>
            {alarm && (
            <>
            <SmallCaps id={`${id}-sound`}>Sound</SmallCaps>
            <div
              role="radiogroup"
              aria-labelledby={`${id}-sound`}
              onKeyDown={radioArrows}
              className={`grid ${narrow ? "grid-cols-1" : "grid-cols-2"}`}
              style={{ gap: 6 }}
            >
              {rows.map((row) => {
                const { label } = row;
                const on = row.selected;
                const choose = row.kind === "choose";
                return (
                  <div
                    key={row.kind + row.sound}
                    data-settings-sound={row.kind}
                    className={`flex items-center border ${
                      on ? "border-[var(--color-settings-pick-line)] bg-[var(--color-settings-pick)]" : "border-transparent"
                    }`}
                    style={{ height: 44, padding: "0 4px 0 12px", gap: 10, borderRadius: 9 }}
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => (choose ? void chooseFile() : change({ ...value, sound: row.sound }))}
                      className="flex min-w-0 flex-grow items-center text-left text-[var(--color-settings-label)]"
                      style={{ height: 42, gap: 10, fontSize: 14 }}
                    >
                      <span
                        aria-hidden="true"
                        className="shrink-0 rounded-full"
                        style={{
                          width: 16,
                          height: 16,
                          border: on ? "5px solid var(--color-settings-radio-on)" : "1.5px solid var(--color-clay-600)",
                        }}
                      />
                      <span className="truncate">{label}</span>
                    </button>
                    {!choose && (
                      <button
                        type="button"
                        aria-label={`Preview ${label}`}
                        onClick={() => void preview(row.sound)}
                        className="flex shrink-0 items-center justify-center text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-overlay)]"
                        style={{ width: 34, height: 34, borderRadius: 7 }}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M7 4.5v15l12-7.5z" />
                        </svg>
                      </button>
                    )}
                    {row.kind === "file" && (
                      <button
                        type="button"
                        aria-label={`Remove ${label} from the list`}
                        title="Remove from the list"
                        onClick={() => void removeSound(row.sound)}
                        className="flex shrink-0 items-center justify-center text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-overlay)] hover:text-[var(--color-settings-label)]"
                        style={{ width: 34, height: 34, borderRadius: 7 }}
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
                        </svg>
                      </button>
                    )}
                    {/* Keeps the voices' ▶ in line with the files' when files have a × after it. */}
                    {row.kind === "voice" && hasFiles && <span aria-hidden="true" className="shrink-0" style={{ width: 34 }} />}
                    {choose && (
                      <span className="shrink-0 text-[var(--color-ink-muted)]" style={{ fontSize: 12.5, paddingRight: 10 }}>
                        MP3, WAV
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {trimmer}
            {previewError && (
              <p role="status" className="text-[var(--color-ink-muted)]" style={{ margin: 0, fontSize: 13 }}>
                {previewErrorText(previewError)}
              </p>
            )}
            </>
            )}
        </div>

        <Row padding="14px 20px">
          <Label basis={240} htmlFor={`${id}-snooze`} title="Snooze length" hint="How long Snooze waits before ringing again." />
          <Select
            id={`${id}-snooze`}
            value={value.snooze_minutes}
            onChange={(event) => change({ ...value, snooze_minutes: Number(event.target.value) })}
            style={{ width: 180 }}
          >
            {snoozeChoices.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} minutes
              </option>
            ))}
          </Select>
        </Row>

        <Row padding="14px 20px" gap={12} wrap={false} data-settings-count>
          <span className="text-[var(--color-ink-muted)]">
            <Glyph d={GLYPHS.reminders} />
          </span>
          <span className="flex-grow text-[var(--color-ink-muted)]" style={{ fontSize: 13.5 }}>
            {count.text}
          </span>
          {count.any && (
            <a
              href="#home"
              onClick={(event) => {
                event.preventDefault();
                void setView("home").then(() => useHome.getState().expand());
              }}
              className="text-[var(--color-settings-link)] underline underline-offset-[3px] hover:text-[var(--color-settings-link-hover)]"
              style={{ fontSize: 13.5, fontWeight: 600 }}
            >
              See them on Home
            </a>
          )}
        </Row>
      </Card>
    </Section>
  );
}
