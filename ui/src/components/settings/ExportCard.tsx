import { useState } from "react";

import { destinationOf, formatName, GROUPINGS, takesGrouping } from "../../lib/exportDestinations";
import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import { usePinSession } from "../../store/pin";
import type { ExportFormat, ExportGrouping } from "../../types";
import ExportList from "../ExportList";
import { Button, Card, Glyph, GLYPHS, Label, PrimaryButton, radioArrows, Row, Section, SmallCaps, TextInput, Unavailable } from "./parts";
import { describe, useHasDesktopSurfaces } from "./useHost";

/** Said while an export runs: one PDF per note takes minutes at a thousand notes. */
const EXPORTING = "Exporting… this can take a few minutes.";

/**
 * Export & import (the maintainer's layout A): Export
 * everything to a destination from the list (Obsidian, Notion, Word, Google
 * Docs) or one of Pinlo's own formats, a file in, and where a single note's
 * export lives. With locked notes, the PIN is asked first: with it they go
 * in, without it they are left out and counted. After an export, the next
 * step for that app, and Show the file. Desktop only.
 */
export default function ExportCard({ id }: { id: string }) {
  const desktop = useHasDesktopSurfaces();
  const notes = useNotes((state) => state.notes);
  const hasPin = usePinSession((state) => state.hasPin);
  const [format, setFormat] = useState<ExportFormat>("obsidian");
  // The GROUPABLE formats can go a file per note, per tag, or all in one.
  const [grouping, setGrouping] = useState<ExportGrouping>("per_note");
  const grouped = takesGrouping(format);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [lastPath, setLastPath] = useState<string | null>(null);
  // The locked notes' question, open between Export and the folder picker.
  const [asking, setAsking] = useState(false);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const count = notes.filter((note) => note.trashed_at === null).length;
  const locked = notes.filter((note) => note.locked && note.trashed_at === null).length;

  function start() {
    setExportMessage(null);
    setLastPath(null);
    if (locked > 0 && hasPin) {
      setAsking(true);
      return;
    }
    void exportAll();
  }

  async function includeLocked(event: React.FormEvent) {
    event.preventDefault();
    if (pin === "") {
      setPinError("Enter your PIN.");
      return;
    }
    const right = await (await platform()).checkPin(pin).catch(() => false);
    if (!right) {
      setPinError("Wrong PIN.");
      return;
    }
    const entered = pin;
    closeQuestion();
    await exportAll(entered);
  }

  function closeQuestion() {
    setAsking(false);
    setPin("");
    setPinError(null);
  }

  async function exportAll(withPin?: string) {
    const host = await platform();
    let folder: string | null;
    try {
      folder = await host.pickFolder();
    } catch (error) {
      // A picker that cannot open says so, rather than nothing.
      setExportMessage(describe(error));
      return;
    }
    if (!folder) return;
    setBusy(true);
    setExporting(true);
    setExportMessage(null);
    try {
      const report = grouped ? await host.exportAll(format, folder, withPin, grouping) : await host.exportAll(format, folder, withPin);
      const { written, locked_left_out: left } = report;
      const leftOut = left === 0 ? "" : ` ${left} locked note${left === 1 ? " was" : "s were"} left out.`;
      const destination = destinationOf(format);
      const notes = `${written} note${written === 1 ? "" : "s"}`;
      const next = grouped && grouping === "one_file" ? destination?.nextOne : destination?.next;
      setExportMessage(
        destination
          ? `Exported ${notes} to ${destination.name}. ${next ?? destination.next}${leftOut}`
          : `Exported ${notes} as ${formatName(format)} to ${folder}.${leftOut}`,
      );
      setLastPath(report.path);
    } catch (error) {
      setExportMessage(describe(error));
    } finally {
      setBusy(false);
      setExporting(false);
    }
  }

  async function importFile() {
    const host = await platform();
    let path: string | null;
    try {
      path = await host.pickOpenFile(["md", "json"]);
    } catch (error) {
      setImportMessage(describe(error));
      return;
    }
    if (!path) return;
    setBusy(true);
    setImportMessage(null);
    try {
      const note = await host.importFile(path);
      setImportMessage(`Imported "${note.title || "Untitled"}".`);
      // The count above and Your Notes read the store: refresh it.
      void useNotes.getState().load();
    } catch (error) {
      setImportMessage(describe(error));
    } finally {
      setBusy(false);
    }
  }

  const result = (text: string | null) =>
    text && (
      <span role="status" className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
        {text}
      </span>
    );

  return (
    <Section id={id} title="Export & import">
      {desktop === false ? (
        <Unavailable />
      ) : (
        <Card>
          <Row padding="16px 20px 6px" rule={false}>
            <Label
              title="Export everything"
              hint={
                count === 1
                  ? "Your one note, with its pictures."
                  : `All ${count} notes, archived ones too, with their pictures. Trash isn't included.`
              }
              extra={result(exporting ? EXPORTING : exportMessage)}
            />
          </Row>
          <div style={{ padding: "0 10px" }}>
            <ExportList mode="choose" value={format} many onPick={setFormat} />
          </div>
          {grouped && (
            <div data-export-grouping className="flex flex-col" style={{ margin: "10px 20px 0", gap: 8 }}>
              <SmallCaps id={`${id}-files`}>Files</SmallCaps>
              <div
                role="radiogroup"
                aria-labelledby={`${id}-files`}
                onKeyDown={radioArrows}
                data-settings-segmented
                className="flex flex-wrap self-start border border-[var(--color-settings-control-line)] bg-[var(--color-surface-raised)]"
                style={{ gap: 2, padding: 3, borderRadius: 10, maxWidth: "100%" }}
              >
                {GROUPINGS.map((choice) => {
                  const on = grouping === choice.grouping;
                  return (
                    <button
                      key={choice.grouping}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      data-export-grouping-choice={choice.grouping}
                      onClick={() => setGrouping(choice.grouping)}
                      className={
                        on
                          ? "bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)]"
                          : "text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-overlay)]"
                      }
                      style={{ height: 34, padding: "0 12px", borderRadius: 7, fontSize: 13.5, fontWeight: 600 }}
                    >
                      {choice.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {asking && (
            <form
              data-export-locked
              aria-label="Locked notes"
              onSubmit={(event) => void includeLocked(event)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closeQuestion();
                }
              }}
              className="flex flex-col"
              style={{ margin: "10px 20px 0", padding: "14px 16px", gap: 10, borderRadius: 10 }}
            >
              <Label
                title={`${locked} of your notes ${locked === 1 ? "is" : "are"} locked`}
                hint="Enter your PIN to include them, or leave them out. Their text goes in plain files if they're included."
              />
              <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
                <TextInput
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus
                  placeholder="PIN"
                  aria-label="PIN"
                  value={pin}
                  onChange={(event) => setPin(event.target.value)}
                />
                <PrimaryButton type="submit">Include them</PrimaryButton>
                <Button
                  onClick={() => {
                    closeQuestion();
                    void exportAll();
                  }}
                >
                  Leave them out
                </Button>
              </div>
              {pinError && (
                <p role="alert" className="text-[var(--color-danger)]" style={{ margin: 0, fontSize: 13 }}>
                  {pinError}
                </p>
              )}
            </form>
          )}
          <Row padding="12px 20px 16px" gap={8} className="justify-end">
            {lastPath && (
              <Button onClick={() => void platform().then((host) => host.showInFolder(lastPath)).catch(() => {})}>Show the file</Button>
            )}
            <Button icon={<Glyph d={GLYPHS.export} size={15} strokeWidth={2} />} onClick={start} disabled={busy || asking}>
              {destinationOf(format) ? `Export to ${formatName(format)}…` : `Export as ${formatName(format)}…`}
            </Button>
          </Row>
          <Row padding="16px 20px" gap={12}>
            <Label
              basis={220}
              title="Import a file"
              hint="Bring in notes from Pinlo, or Markdown files from any app."
              extra={result(importMessage)}
            />
            <Button icon={<Glyph d={GLYPHS.import} size={15} strokeWidth={2} />} onClick={() => void importFile()} disabled={busy}>
              Import…
            </Button>
          </Row>
          <Row padding="12px 20px" gap={10} wrap={false} className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
            <Glyph d={GLYPHS.info} size={15} />
            To export a single note, open it and use Export at the bottom of the editor.
          </Row>
        </Card>
      )}
    </Section>
  );
}
