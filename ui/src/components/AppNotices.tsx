import { useEffect, useState } from "react";

import { SITE } from "../lib/site";
import { dismissUpdate, newerVersion } from "../lib/update";
import { isTauri, platform, type CrashReport } from "../platform";
import { openLink } from "./Linkified";

const HOUR = 60 * 60 * 1000;

const REPORT_MAIL = `mailto:${SITE.email}?subject=${encodeURIComponent("Pinlo crash report")}&body=${encodeURIComponent(
  "Paste the report here (Ctrl+V), and say what you were doing:\n\n",
)}`;

/**
 * The two quiet notices of the main window, bottom right, one at a time: a
 * report left by a crash, then a newer version. Neither
 * takes focus or blocks anything, and both stay until answered.
 */
export default function AppNotices() {
  const [crash, setCrash] = useState<CrashReport | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    void platform()
      .then((host) => host.crashReport())
      .then((report) => {
        if (live) setCrash(report);
      })
      .catch(() => {
        /* No host, no report. */
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    // A window left open for days still hears; the website is asked daily.
    const check = () =>
      void platform()
        .then((host) => host.coreVersion())
        .then((current) => newerVersion(current))
        .then((latest) => {
          if (live) setUpdate(latest);
        })
        .catch(() => {
          /* Unknown version: say nothing. */
        });
    check();
    const timer = window.setInterval(check, HOUR);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);

  if (crash) {
    const close = () => {
      setCrash(null);
      void platform()
        .then((host) => host.dismissCrashReport())
        .catch(() => undefined);
    };
    return (
      <Notice message={copied ? "Report copied. Paste it into the email." : "Pinlo closed unexpectedly last time."}>
        <Action
          onClick={() =>
            void platform()
              .then((host) => host.showInFolder(crash.path))
              .catch(() => undefined)
          }
        >
          Show the report
        </Action>
        <Action
          onClick={() =>
            void navigator.clipboard
              .writeText(crash.text)
              .then(() => setCopied(true))
              .catch(() => undefined)
              .then(() => openLink(REPORT_MAIL))
          }
        >
          Copy into an email
        </Action>
        <Action onClick={close}>Dismiss</Action>
      </Notice>
    );
  }

  if (update) {
    return (
      <Notice message={`Pinlo ${update} is out.`}>
        <Action onClick={() => openLink(SITE.download)}>Get it</Action>
        <Action
          onClick={() => {
            dismissUpdate(update);
            setUpdate(null);
          }}
        >
          Not now
        </Action>
      </Notice>
    );
  }

  return null;
}

/** The toast's own colours (UndoToast), so nothing new has to be measured. */
function Notice({ message, children }: { message: string; children: React.ReactNode }) {
  return (
    <div
      role="status"
      data-app-notice
      className="fixed z-[55] flex flex-col bg-[var(--color-toast)] text-[var(--color-toast-ink)] motion-safe:animate-[pinlo-rise-in_var(--duration-base)_var(--ease-out)]"
      style={{
        right: 20,
        bottom: 20,
        maxWidth: "calc(100% - 40px)",
        padding: "14px 18px",
        gap: 8,
        borderRadius: 16,
        boxShadow: "var(--shadow-raised)",
      }}
    >
      <span style={{ fontSize: 14, fontWeight: 600 }}>{message}</span>
      <div className="flex flex-wrap" style={{ gap: 16 }}>
        {children}
      </div>
    </div>
  );
}

function Action({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="underline underline-offset-[3px]" style={{ fontSize: 13.5, fontWeight: 600 }}>
      {children}
    </button>
  );
}
