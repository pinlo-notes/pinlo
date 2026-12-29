import { useEffect, useState } from "react";

import { now } from "../../lib/time";
import { platform } from "../../platform";
import { useSettingsSave } from "../../store/settingsSave";
import type { SyncStatus } from "../../types";
import { backupWhen } from "./BackupCard";
import { Badge, Button, Card, Glyph, GLYPHS, IconTile, Label, Row, Section, Unavailable } from "./parts";
import { describe, useHasDesktopSurfaces } from "./useHost";

/**
 * Folder sync: not syncing — the explanation and Choose folder… — or
 * syncing into a folder, with Change folder…, Sync now and Turn off in the
 * same row. Desktop only.
 */
export default function FolderSyncCard({ id }: { id: string }) {
  const desktop = useHasDesktopSurfaces();
  const track = useSettingsSave((state) => state.track);
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void platform()
      .then((host) => host.getSyncFolder())
      .then((path) => {
        if (!cancelled) setFolder(path);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  // The last pass's result, background or Sync now.
  useEffect(() => {
    if (!desktop || !folder) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    const read = () =>
      void platform()
        .then((host) => host.syncStatus())
        .then((next) => {
          if (!cancelled) setStatus(next);
        })
        .catch(() => {});
    read();
    void platform()
      .then((host) => host.onSyncStatus(read))
      .then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [desktop, folder]);

  async function chooseFolder() {
    const host = await platform();
    let picked: string | null;
    try {
      picked = await host.pickFolder();
    } catch (error) {
      // A picker that cannot open says so, rather than nothing.
      setMessage(describe(error));
      return;
    }
    if (!picked) return;
    const ok = await track(() => host.setSyncFolder(picked));
    if (ok === null) return;
    setFolder(picked);
    setMessage(null);
  }

  async function turnOff() {
    const host = await platform();
    const ok = await track(() => host.setSyncFolder(null));
    if (ok === null) return;
    setFolder(null);
    setMessage(null);
  }

  /** Explorer on the sync folder with that copy selected. */
  async function showCopy(file: string) {
    try {
      await (await platform()).showConflictCopy(file);
    } catch (error) {
      setMessage(describe(error));
    }
  }

  async function syncNow() {
    setBusy(true);
    setMessage(null);
    try {
      const report = await (await platform()).syncNow();
      const parts: string[] = [];
      if (report.written > 0) parts.push(`${report.written} written`);
      if (report.imported_new > 0) parts.push(`${report.imported_new} imported`);
      if (report.updated_local > 0) parts.push(`${report.updated_local} updated`);
      if (report.conflicts.length > 0) parts.push(`${report.conflicts.length} conflict(s)`);
      const skipped = report.skipped ?? [];
      if (skipped.length > 0) {
        parts.push(`${skipped.length} ${skipped.length === 1 ? "file" : "files"} skipped (couldn't read ${someNames(skipped)})`);
      }
      setMessage(parts.length > 0 ? parts.join(", ") : "Already up to date.");
    } catch (error) {
      setMessage(describe(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id={id} title="Folder sync">
      {desktop === false ? (
        <Unavailable />
      ) : (
        <Card>
          <Row padding="18px 20px" rule={false}>
            <IconTile>
              <Glyph d={GLYPHS.sync} size={19} />
            </IconTile>
            {folder ? (
              <Label
                basis={280}
                title="Syncing"
                badge={<Badge>On</Badge>}
                hint={
                  <>
                    Into{" "}
                    <code className="break-all text-[var(--color-settings-control-ink)]" style={{ fontSize: 12.5 }}>
                      {folder}
                    </code>
                    , in the same format as an export.
                  </>
                }
                extra={
                  <>
                    {status && <StatusLines status={status} onShow={showCopy} />}
                    {message && (
                      <span role="status" className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
                        {message}
                      </span>
                    )}
                  </>
                }
              />
            ) : (
              <Label
                basis={280}
                title="Not syncing"
                badge={<Badge>Off</Badge>}
                hint="Point Pinlo at a folder inside Dropbox, Google Drive, OneDrive or Syncthing. Notes are saved in the same format as an export, so nothing is ever locked in."
                extra={
                  message && (
                    <span role="status" className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
                      {message}
                    </span>
                  )
                }
              />
            )}
            {folder ? (
              <div className="flex flex-wrap" style={{ gap: 8 }}>
                <Button onClick={() => void chooseFolder()}>Change folder…</Button>
                <Button onClick={() => void syncNow()} disabled={busy}>
                  {busy ? "Syncing…" : "Sync now"}
                </Button>
                <Button onClick={() => void turnOff()}>Turn off</Button>
              </div>
            ) : (
              <Button onClick={() => void chooseFolder()}>Choose folder…</Button>
            )}
          </Row>
        </Card>
      )}
    </Section>
  );
}

/** "a.md, b.md, c.md and 4 more": a list the card can show whole. */
function someNames(names: readonly string[]): string {
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
}

/** What the last pass did, what is wrong, and what waits in the folder. */
function StatusLines({ status, onShow }: { status: SyncStatus; onShow: (file: string) => Promise<void> }) {
  const conflicts = status.conflict_copies;
  const skipped = status.skipped;
  return (
    <span data-settings-sync-status className="flex flex-col" style={{ gap: 2, fontSize: 13 }}>
      {status.last_error ? (
        <span role="alert" className="text-[var(--color-settings-caution)]">
          {status.last_error}
        </span>
      ) : (
        status.last_ok_at !== null && (
          <span className="text-[var(--color-ink-muted)]">Last synced {backupWhen(status.last_ok_at, now())}.</span>
        )
      )}
      {conflicts.length > 0 && (
        <span data-settings-sync-conflicts className="flex flex-col" style={{ gap: 2 }}>
          <span className="text-[var(--color-settings-caution)]">
            {conflicts.length === 1 ? "1 conflict copy" : `${conflicts.length} conflict copies`} to look at in the folder:
          </span>
          {/* The note, not the file name; three at most. */}
          {conflicts.slice(0, 3).map((copy) => (
            <span key={copy.file} className="text-[var(--color-ink-muted)]">
              <span>
                “{copy.title}”{copy.made_at !== null && `, made ${backupWhen(copy.made_at, now())}`}
              </span>{" "}
              ·{" "}
              <button
                type="button"
                aria-label={`Show in folder: ${copy.title}`}
                onClick={() => void onShow(copy.file)}
                className="text-[var(--color-settings-link)] underline underline-offset-[3px] hover:text-[var(--color-settings-link-hover)]"
                style={{ fontWeight: 600 }}
              >
                Show in folder
              </button>
            </span>
          ))}
          {conflicts.length > 3 && <span className="text-[var(--color-ink-muted)]">and {conflicts.length - 3} more.</span>}
        </span>
      )}
      {skipped.length > 0 && (
        <span className="text-[var(--color-ink-muted)]">
          {skipped.length === 1 ? "1 file" : `${skipped.length} files`} Pinlo couldn&apos;t read: {someNames(skipped)}.
        </span>
      )}
    </span>
  );
}
