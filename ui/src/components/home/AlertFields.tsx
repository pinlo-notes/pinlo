import { useEffect, useRef, useState } from "react";

import {
  addCustomSound,
  CUSTOM_SOUNDS_KEY,
  parseCustomSounds,
  removeCustomSound,
  soundRows,
} from "../../lib/customSounds";
import { type DecodedSound, decodeSound } from "../../lib/decodeSound";
import { px } from "../../lib/stage";
import { needsTrim, type Selection } from "../../lib/trim";
import { bytesToBase64, encodeWav, fadeEdges, sliceChannels } from "../../lib/wav";
import { platform } from "../../platform";
import type { AlertSettings } from "../../types";
import { playedSound, soundName } from "./reminderView";
import SoundTrimmer from "./SoundTrimmer";

export const SNOOZE_CHOICES = [5, 10, 15, 20, 30, 60];

/** What a new reminder gets before anyone saves a default. */
export const NEW_REMINDER_ALERT: AlertSettings = { alert: "alarm", sound: "chime", snooze_minutes: 10 };

/** Settings keys the core reads a new reminder's alert from (`store::settings::REMINDER_*`). */
export const ALERT_KEYS = {
  alert: "reminders.alert",
  sound: "reminders.sound",
  snooze_minutes: "reminders.snooze_minutes",
} as const;

/** The defaults as saved, falling back field by field like the core does. */
export async function loadAlertDefaults(): Promise<AlertSettings> {
  const host = await platform();
  const [alert, sound, snooze] = await Promise.all([
    host.getSetting(ALERT_KEYS.alert),
    host.getSetting(ALERT_KEYS.sound),
    host.getSetting(ALERT_KEYS.snooze_minutes),
  ]);
  const minutes = Number(snooze);
  return {
    alert: alert === "alarm" || alert === "notification" ? alert : NEW_REMINDER_ALERT.alert,
    sound: sound?.trim() ? sound : NEW_REMINDER_ALERT.sound,
    snooze_minutes:
      Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : NEW_REMINDER_ALERT.snooze_minutes,
  };
}

export async function saveAlertDefaults(settings: AlertSettings): Promise<void> {
  const host = await platform();
  await host.setSetting(ALERT_KEYS.alert, settings.alert);
  await host.setSetting(ALERT_KEYS.sound, settings.sound);
  await host.setSetting(ALERT_KEYS.snooze_minutes, String(settings.snooze_minutes));
}

const FILE_TYPES = ["mp3", "wav", "m4a", "wma", "aac", "flac", "ogg"];

/** "An alarm is ringing" from the shell, said the way the popover says it. */
export function previewErrorText(error: string): string {
  return error === "an alarm is ringing" ? "An alarm is ringing — snooze or dismiss it to preview." : error;
}

/**
 * What the sound list needs, shared by the Alert popover and Settings →
 * Reminders: whether this host can pick a file, ▶ preview (stopping
 * any preview when the list goes away), Choose a file…, and the snooze
 * lengths offered (the app's own, plus the value if it is not one of them).
 */
export function useAlertChoices(value: AlertSettings, onChange: (next: AlertSettings) => void) {
  const [canChooseFile, setCanChooseFile] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [custom, setCustom] = useState<string[]>([]);
  const [trim, setTrim] = useState<TrimRequest | null>(null);
  const [trimError, setTrimError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The value and list as they are now, for the steps that finish after an
  // await (the picker, the trim editor's Save).
  const latest = useRef({ value, onChange, custom });
  useEffect(() => {
    latest.current = { value, onChange, custom };
  });

  useEffect(() => {
    let cancelled = false;
    void platform().then(async (host) => {
      if (cancelled) return;
      setCanChooseFile(host.canChooseSoundFile);
      if (!host.canChooseSoundFile) return;
      const saved = parseCustomSounds(await host.getSetting(CUSTOM_SOUNDS_KEY).catch(() => null));
      if (!cancelled) setCustom(saved);
    }).catch(() => {
      /* No host: the built-in sounds only. */
    });
    return () => {
      cancelled = true;
      void platform().then((host) => host.stopSound()).catch(() => {});
    };
  }, []);

  async function preview(sound: string) {
    try {
      setPreviewError(null);
      await (await platform()).previewSound(sound);
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : String(error));
    }
  }

  async function saveList(next: string[]) {
    setCustom(next);
    latest.current.custom = next;
    await (await platform()).setSetting(CUSTOM_SOUNDS_KEY, JSON.stringify(next));
  }

  /** A sound now in Pinlo's folder: a row of its own, and the one picked. */
  async function accept(path: string) {
    await saveList(addCustomSound(latest.current.custom, path));
    latest.current.onChange({ ...latest.current.value, sound: path });
  }

  /**
   * What Choose a file… does with the path the picker gave: Pinlo copies the
   * file in; one longer than 30 seconds opens the trim editor first; one the
   * webview cannot read is kept whole, and the list says so. An M4A, AAC,
   * FLAC or OGG is kept as a WAV: Windows' player could not open an M4A on
   * a test machine (MCI error 277), and every desktop plays WAV.
   */
  async function addFile(path: string) {
    setPreviewError(null);
    const host = await platform();
    let copy: string;
    try {
      copy = await host.importSound(path);
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : String(error));
      return;
    }
    const sound = await host
      .soundBytes(copy)
      .then(decodeSound)
      .catch(() => null);
    if (sound && needsTrim(sound.duration)) {
      setTrimError(null);
      // Named after the user's file, not Pinlo's copy ("Song 2" when a copy exists).
      setTrim({ copy, name: soundName(path), sound });
      return;
    }
    if (!sound) {
      setPreviewError(CANNOT_TRIM);
      await accept(copy);
      return;
    }
    if (PLAYED_AS_IS.test(copy)) {
      await accept(copy);
      return;
    }
    try {
      await accept(await saveAsWav(soundName(path), sound, 0, sound.duration, copy));
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : String(error));
    }
  }

  /** `start`–`end` of a decoded sound saved as a WAV, and the copy it came from thrown away. */
  async function saveAsWav(name: string, sound: DecodedSound, start: number, end: number, copy: string) {
    const host = await platform();
    const part = sliceChannels(sound.channels, sound.sampleRate, start, end);
    // A cut in the middle of a sound starts and ends without a click.
    if (start > 0 || end < sound.duration) fadeEdges(part, sound.sampleRate);
    const saved = await host.saveSound(name, bytesToBase64(encodeWav(part, sound.sampleRate)));
    // The copy is no one's sound now.
    await host.discardSound(copy).catch(() => {});
    return saved;
  }

  async function chooseFile() {
    const path = await (await platform()).pickOpenFile(FILE_TYPES);
    if (path) await addFile(path);
  }

  async function saveTrim(selection: Selection) {
    if (!trim) return;
    setSaving(true);
    setTrimError(null);
    try {
      const path = await saveAsWav(trim.name, trim.sound, selection.start, selection.end, trim.copy);
      setTrim(null);
      await accept(path);
    } catch (error) {
      setTrimError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  function cancelTrim() {
    if (!trim) return;
    const copy = trim.copy;
    setTrim(null);
    void platform()
      .then((host) => host.discardSound(copy))
      .catch(() => {});
  }

  /**
   * Takes a sound off the list. Its file stays: a reminder set to it keeps
   * ringing with it. If it was the one picked here, Chime is picked instead.
   */
  async function removeSound(path: string) {
    await saveList(removeCustomSound(latest.current.custom, path));
    if (playedSound(latest.current.value.sound) === path) {
      latest.current.onChange({ ...latest.current.value, sound: NEW_REMINDER_ALERT.sound });
    }
  }

  const rows = soundRows(custom, value.sound, canChooseFile);
  const snoozeChoices = SNOOZE_CHOICES.includes(value.snooze_minutes)
    ? SNOOZE_CHOICES
    : [...SNOOZE_CHOICES, value.snooze_minutes].sort((a, b) => a - b);

  const trimmer = trim && (
    <SoundTrimmer
      name={trim.name}
      sound={trim.sound}
      error={trimError}
      saving={saving}
      onSave={(selection) => void saveTrim(selection)}
      onCancel={cancelTrim}
    />
  );

  return { canChooseFile, previewError, rows, preview, chooseFile, addFile, removeSound, trimmer, snoozeChoices };
}

interface TrimRequest {
  /** The full-length copy in Pinlo's folder. */
  copy: string;
  name: string;
  sound: DecodedSound;
}

/** The kinds the shell plays from Pinlo's copy as they are; the rest are kept as a WAV. */
const PLAYED_AS_IS = /\.(wav|mp3|wma)$/i;

/** Said when the webview cannot read a file (WMA): it is kept whole. */
export const CANNOT_TRIM = "Pinlo can't open this file to trim it, so it plays in full.";

/**
 * The three controls of an alert, as the Alert popover draws them
 * (References/ExpandedHome/Reminder-states-*.webp): Alarm with sound /
 * Notification only, the sound list with ▶ to preview each, Choose a file…
 * (desktop only), and the snooze length. Settings → Reminders draws the
 * same controls its own way, through `useAlertChoices`.
 */
export default function AlertFields({
  value,
  onChange,
  idPrefix,
}: {
  value: AlertSettings;
  onChange: (next: AlertSettings) => void;
  idPrefix: string;
}) {
  // A notification makes no
  // sound, so the sounds are offered with Alarm only, as on Settings → Reminders.
  const alarm = value.alert === "alarm";
  const { previewError, rows, preview, chooseFile, removeSound, trimmer, snoozeChoices: choices } = useAlertChoices(
    value,
    onChange,
  );
  const hasFiles = rows.some((row) => row.kind === "file");

  return (
    <div className="flex flex-col" style={{ fontSize: `max(13px, ${px(18)})` }}>
      <div
        role="radiogroup"
        aria-label="Alert type"
        className="grid grid-cols-2 border border-[var(--color-overlay-line)] bg-[var(--color-surface)]"
        style={{ padding: px(4), borderRadius: px(12), height: px(54) }}
      >
        {(
          [
            ["alarm", "Alarm with sound"],
            ["notification", "Notification only"],
          ] as const
        ).map(([alert, label]) => (
          <button
            key={alert}
            type="button"
            role="radio"
            aria-checked={value.alert === alert}
            onClick={() => onChange({ ...value, alert })}
            className={`font-medium transition-colors ${
              value.alert === alert
                ? "bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)]"
                : "text-[var(--color-ink)] hover:bg-[var(--color-overlay-button)]"
            }`}
            style={{ borderRadius: px(9) }}
          >
            {label}
          </button>
        ))}
      </div>

      {!alarm && (
        <p className="text-[var(--color-ink-muted)]" style={{ marginTop: px(18), fontSize: `max(12px, ${px(15.5)})`, lineHeight: 1.45 }}>
          No sound: a notification appears and stays until you answer it.
        </p>
      )}
      {alarm && (
      <>
      <p
        id={`${idPrefix}-sound`}
        className="text-[var(--color-ink-muted)] uppercase"
        style={{ marginTop: px(22), fontSize: `max(11px, ${px(14.4)})`, letterSpacing: "0.12em", fontWeight: 500 }}
      >
        Sound
      </p>
      <ul
        role="radiogroup"
        aria-labelledby={`${idPrefix}-sound`}
        className="flex flex-col"
        // Past eight rows (the voices, three files, Choose a
        // file…) the list scrolls rather than the popover outgrowing the window.
        style={{ marginTop: px(10), gap: px(2), maxHeight: px(54 * 8 + 2 * 7), overflowY: "auto" }}
      >
        {rows.map((row) => {
          const { selected, label } = row;
          const choose = row.kind === "choose";
          return (
            <li
              key={row.kind + row.sound}
              data-alert-sound={row.kind}
              className={`flex shrink-0 items-center ${selected ? "bg-[var(--color-overlay-button)]" : ""}`}
              style={{ borderRadius: px(10), height: px(54), paddingLeft: px(14), paddingRight: px(8) }}
            >
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => (choose ? void chooseFile() : onChange({ ...value, sound: row.sound }))}
                className="flex min-w-0 flex-1 items-center text-left"
                style={{ gap: px(14) }}
              >
                <span
                  aria-hidden="true"
                  className="flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-[var(--color-ink-muted)]"
                  style={{ width: px(22), height: px(22) }}
                >
                  {selected && (
                    <span className="rounded-full bg-[var(--color-ink)]" style={{ width: px(11), height: px(11) }} />
                  )}
                </span>
                <span className="truncate">{label}</span>
              </button>
              {!choose && (
                <button
                  type="button"
                  aria-label={`Play ${label}`}
                  onClick={() => void preview(row.sound)}
                  className="flex shrink-0 items-center justify-center rounded-md text-[var(--color-ink)] hover:bg-[var(--color-overlay-line)]"
                  style={{ width: px(38), height: px(38) }}
                >
                  <svg viewBox="0 0 12 12" aria-hidden="true" fill="currentColor" style={{ width: px(12), height: px(12) }}>
                    <path d="M2 1l9 5-9 5z" />
                  </svg>
                </button>
              )}
              {row.kind === "file" && (
                <button
                  type="button"
                  aria-label={`Remove ${label} from the list`}
                  title="Remove from the list"
                  onClick={() => void removeSound(row.sound)}
                  className="flex shrink-0 items-center justify-center rounded-md text-[var(--color-ink-muted)] hover:bg-[var(--color-overlay-line)] hover:text-[var(--color-ink)]"
                  style={{ width: px(38), height: px(38) }}
                >
                  <svg
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.6}
                    strokeLinecap="round"
                    style={{ width: px(12), height: px(12) }}
                  >
                    <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
                  </svg>
                </button>
              )}
              {/* Keeps the voices' ▶ in line with the files' when files have a × after it. */}
              {row.kind === "voice" && hasFiles && (
                <span aria-hidden="true" className="shrink-0" style={{ width: px(38) }} />
              )}
            </li>
          );
        })}
      </ul>
      {trimmer}
      {previewError && (
        <p role="status" className="text-[var(--color-ink-muted)]" style={{ marginTop: px(6), fontSize: `max(12px, ${px(15)})` }}>
          {previewErrorText(previewError)}
        </p>
      )}
      </>
      )}

      <div
        className="flex items-center justify-between border-t border-[var(--color-overlay-line)]"
        style={{ marginTop: px(18), paddingTop: px(20), gap: px(12) }}
      >
        <label htmlFor={`${idPrefix}-snooze`}>Snooze length</label>
        <select
          id={`${idPrefix}-snooze`}
          value={value.snooze_minutes}
          onChange={(event) => onChange({ ...value, snooze_minutes: Number(event.target.value) })}
          className="border border-[var(--color-overlay-line)] bg-[var(--color-surface)] text-[var(--color-ink)]"
          style={{ height: px(50), padding: `0 ${px(14)}`, borderRadius: px(10), minWidth: px(168) }}
        >
          {choices.map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes} minutes
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
