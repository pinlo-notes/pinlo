import { useCallback, useEffect, useState } from "react";

import { now as clock } from "../../lib/time";
import { platform } from "../../platform";
import { useSettingsSave } from "../../store/settingsSave";
import type { BackupEntry, BackupStatus, Timestamp } from "../../types";
import ConfirmDialog, { type ConfirmRequest } from "../notes/ConfirmDialog";
import { Button, Card, Caution, Label, Row, Section, SmallCaps, Switch, Unavailable } from "./parts";
import { describe, useHasDesktopSurfaces } from "./useHost";

/** How many of the newest backups the card lists, each restorable in one click. */
const NEWEST = 3;
const DAY = 24 * 60 * 60 * 1000;

/** "today, 14:30", "yesterday, 09:12", "Tuesday, 18:40", "2 Nov, 14:30", in the system's own words. */
export function backupWhen(at: Timestamp, now: Timestamp): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  const days = Math.round((start.getTime() - day.getTime()) / DAY);
  if (days === 0) return `today, ${time}`;
  if (days === 1) return `yesterday, ${time}`;
  if (days > 1 && days < 7) return `${date.toLocaleDateString(undefined, { weekday: "long" })}, ${time}`;
  return `${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${time}`;
}

/** "168 MB", "4.2 MB", "320 KB". */
export function backupSize(bytes: number): string {
  if (bytes === 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const notes = (n: number) => (n === 1 ? "1 note" : `${n} notes`);

/**
 * Backup (the maintainer's layout B): Back up daily as a switch
 * with its folder; the last result with Back up now (or, failing, what is
 * wrong and Try again); the newest backups, each with Restore…; Restore from
 * a file… and Open folder; and the plain note that backups include locked
 * notes unencrypted. A restore asks first, saves the current notes, and
 * restarts Pinlo to swap the backup in. Desktop only.
 */
export default function BackupCard({ id }: { id: string }) {
  const desktop = useHasDesktopSurfaces();
  const track = useSettingsSave((state) => state.track);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  // "today, 14:30" is read against the moment the status arrived.
  const [now, setNow] = useState<Timestamp>(() => clock());

  const load = useCallback(async () => {
    try {
      const next = await (await platform()).backupStatus();
      setStatus(next);
      setNow(clock());
    } catch (error) {
      setMessage(describe(error));
    }
  }, []);

  useEffect(() => {
    if (!desktop) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void platform()
      .then((host) => {
        void host
          .backupStatus()
          .then((next) => {
            if (!cancelled) {
              setStatus(next);
              setNow(clock());
            }
          })
          .catch((error: unknown) => {
            if (!cancelled) setMessage(describe(error));
          });
        return host.onBackupChanged(() => void load());
      })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [desktop, load]);

  async function toggle() {
    if (!status) return;
    const next = await track(async () => (await platform()).setBackupEnabled(!status.enabled));
    if (next) setStatus(next);
  }

  async function changeFolder() {
    const host = await platform();
    let picked: string | null;
    try {
      picked = await host.pickFolder();
    } catch (error) {
      setMessage(describe(error));
      return;
    }
    if (!picked) return;
    const next = await track(() => host.setBackupFolder(picked));
    if (next) {
      setStatus(next);
      setMessage(null);
    }
  }

  async function backUpNow() {
    setBusy(true);
    setMessage(null);
    try {
      setStatus(await (await platform()).backupNow());
    } catch (error) {
      setMessage(describe(error));
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function askToRestore(path: string) {
    setMessage(null);
    const host = await platform();
    let inside;
    try {
      inside = await host.inspectBackup(path);
    } catch (error) {
      setMessage(describe(error));
      return;
    }
    const pin = inside.has_pin ? " Locked notes will need the PIN you had on that date." : "";
    setConfirm({
      title: "Restore this backup?",
      body:
        `Replace your ${notes(inside.current_notes)} with the ${notes(inside.notes)} from ` +
        `${backupWhen(inside.created_at, clock())}? Your current notes are saved first, ` +
        `and Pinlo restarts to finish.${pin}`,
      confirm: "Restore",
      onConfirm: () => void restore(path),
    });
  }

  async function restore(path: string) {
    setBusy(true);
    setMessage("Saving your current notes, then restarting Pinlo…");
    try {
      await (await platform()).restoreBackup(path);
    } catch (error) {
      setMessage(describe(error));
      setBusy(false);
    }
  }

  async function restoreFromFile() {
    let path: string | null;
    try {
      path = await (await platform()).pickOpenFile(["pinlobackup"]);
    } catch (error) {
      setMessage(describe(error));
      return;
    }
    if (path) await askToRestore(path);
  }

  async function openFolder() {
    try {
      await (await platform()).openBackupFolder();
    } catch (error) {
      setMessage(describe(error));
    }
  }

  const newest = (status?.backups ?? []).filter((entry) => entry.kind !== "before-restore").slice(0, NEWEST);
  const count = status?.backups.length ?? 0;
  const summary = status ? ` · ${count === 1 ? "1 backup" : `${count} backups`} · ${backupSize(status.total_bytes)}` : "";

  return (
    <Section id={id} title="Backup">
      {desktop === false ? (
        <Unavailable />
      ) : (
        <Card>
          {status?.restored && (
            <p
              role="status"
              data-rule
              className={status.restored.ok ? "text-[var(--color-settings-live)]" : "text-[var(--color-danger)]"}
              style={{ margin: 0, padding: "12px 20px", fontSize: 13.5, fontWeight: 600 }}
            >
              {status.restored.message}
            </p>
          )}
          <Row padding="18px 20px">
            <Label
              basis={280}
              id="settings-backup-daily"
              title="Back up daily"
              hint={
                <>
                  Into{" "}
                  <code className="break-all text-[var(--color-settings-control-ink)]" style={{ fontSize: 12.5 }}>
                    {status?.folder ?? "…"}
                  </code>{" "}
                  ·{" "}
                  <button
                    type="button"
                    onClick={() => void changeFolder()}
                    className="text-[var(--color-settings-link)] underline underline-offset-[3px] hover:text-[var(--color-settings-link-hover)]"
                    style={{ fontWeight: 600 }}
                  >
                    Change…
                  </button>
                </>
              }
            />
            <Switch on={status?.enabled ?? true} onToggle={() => void toggle()} disabled={!status} labelledBy="settings-backup-daily" />
          </Row>

          <Row padding="14px 20px" data-settings-backup-status>
            <Label
              title={status?.running || busy ? "Backing up…" : status?.last_error ? lastWhen(status, now) : statusTitle(status, now)}
              hint={
                status?.last_error ? (
                  <span className="text-[var(--color-settings-caution)]">{status.last_error}</span>
                ) : status && status.last_ok_at !== null && status.backups.length > 0 ? (
                  `${capital(status.enabled ? "Daily backups are on" : "Daily backups are off")}${summary}.`
                ) : status && !status.enabled ? (
                  "Daily backups are off."
                ) : undefined
              }
              extra={
                message && (
                  <span role="status" className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
                    {message}
                  </span>
                )
              }
            />
            <Button onClick={() => void backUpNow()} disabled={busy || !status || status.running}>
              {status?.last_error ? "Try again" : "Back up now"}
            </Button>
          </Row>

          {newest.length > 0 && (
            <div data-rule data-settings-backup-list className="flex flex-col" style={{ padding: "14px 20px 8px" }}>
              <SmallCaps style={{ paddingBottom: 4 }}>Newest backups</SmallCaps>
              {newest.map((entry, i) => (
                <BackupRow key={entry.path} entry={entry} now={now} last={i === newest.length - 1} disabled={busy} onRestore={() => void askToRestore(entry.path)} />
              ))}
            </div>
          )}

          <Row padding="12px 20px" gap={12} wrap={false}>
            <button
              type="button"
              onClick={() => void restoreFromFile()}
              disabled={busy}
              className="text-[var(--color-settings-link)] underline underline-offset-[3px] hover:text-[var(--color-settings-link-hover)]"
              style={{ fontSize: 13.5, fontWeight: 600 }}
            >
              Restore from a file…
            </button>
            <span className="flex-grow" />
            <button
              type="button"
              onClick={() => void openFolder()}
              className="text-[var(--color-settings-link)] underline underline-offset-[3px] hover:text-[var(--color-settings-link-hover)]"
              style={{ fontSize: 13.5, fontWeight: 600 }}
            >
              Open folder
            </button>
          </Row>

          <Caution>Backups include locked notes and aren’t encrypted. Keep them somewhere you trust.</Caution>
        </Card>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Section>
  );
}

/** "Last backup today, 14:30", "No backup yet". */
function statusTitle(status: BackupStatus | null, now: Timestamp): string {
  if (!status) return "…";
  // A folder with none of Pinlo's backups in it (just chosen, or emptied) has none to name.
  if (status.last_ok_at === null || status.backups.length === 0) return "No backup in this folder yet";
  return `Last backup ${backupWhen(status.last_ok_at, now)}`;
}

/** Failing: when the last good one was, or that there has been none. */
function lastWhen(status: BackupStatus, now: Timestamp): string {
  return status.last_ok_at === null ? "No backup has been made" : `Last backup ${backupWhen(status.last_ok_at, now)}`;
}

function BackupRow({
  entry,
  now,
  last,
  disabled,
  onRestore,
}: {
  entry: BackupEntry;
  now: Timestamp;
  last: boolean;
  disabled: boolean;
  onRestore: () => void;
}) {
  return (
    <div
      data-settings-backup
      className={`flex items-center ${last ? "" : "border-b border-[var(--color-settings-line)]"}`}
      style={{ minHeight: 48, gap: 12 }}
    >
      <span className="flex-grow text-[var(--color-settings-label)]" style={{ fontSize: 14 }}>
        {capital(backupWhen(entry.created_at, now))}
        {entry.kind === "manual" && <span className="text-[var(--color-ink-muted)]"> · made by you</span>}
      </span>
      <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
        {entry.notes === null ? "Can’t be read" : `${notes(entry.notes)} · ${backupSize(entry.bytes)}`}
      </span>
      <Button onClick={onRestore} disabled={disabled || entry.notes === null}>
        Restore…
      </Button>
    </div>
  );
}
