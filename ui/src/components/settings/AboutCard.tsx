import { useEffect, useState } from "react";

import icon from "../../assets/pinlo-icon.svg";
import { SITE } from "../../lib/site";
import { setUpdateCheck, updateCheckOn } from "../../lib/update";
import { isTauri, platform, type GuideHost } from "../../platform";
import { openLink } from "../Linkified";
import { Button, Card, Row, Section, Switch } from "./parts";

/**
 * Where About points: the site's own addresses, as the marketing
 * workspace's WEBSITE.md has them. The website and the support address show
 * themselves, so they can be copied by someone with no browser or mail app
 * set up; the two policies are pages of the site.
 */
const LINKS = [
  { label: "pinlonotes.com", href: SITE.home },
  { label: "Support Pinlo", href: SITE.support },
  { label: "Source code", href: SITE.source },
  { label: "Privacy policy", href: SITE.privacy },
  { label: "Terms of use", href: SITE.terms },
  { label: SITE.email, href: `mailto:${SITE.email}` },
] as const;

/** About: the app's icon (the p mark, D13), "Pinlo", its version, and the links. */
export default function AboutCard({ id }: { id: string }) {
  const [version, setVersion] = useState("…");
  const [checks, setChecks] = useState(updateCheckOn);
  const [guide, setGuide] = useState<GuideHost | null>(null);

  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => {
        if (!cancelled) setGuide(host.guide ?? null);
        return host.coreVersion();
      })
      .then((v) => {
        if (!cancelled) setVersion(v);
      })
      .catch(() => {
        if (!cancelled) setVersion("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Section id={id} title="About">
      <Card>
        <Row padding="16px 20px" gap={14} wrap={false}>
          <img src={icon} alt="" width={40} height={40} className="shrink-0" />
          <div className="flex flex-col" style={{ gap: 2 }}>
            <span className="font-[family-name:var(--font-display)] text-[var(--color-settings-label)]" style={{ fontSize: 16, fontWeight: 600 }}>
              Pinlo
            </span>
            <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
              Version {version}
            </span>
            <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
              Free and open source, under the MIT licence
            </span>
          </div>
        </Row>
        {guide && (
          <Row padding="12px 20px" wrap={false}>
            <div className="flex min-w-0 flex-grow flex-col" style={{ gap: 2 }}>
              <span className="text-[var(--color-settings-label)]" style={{ fontSize: 15, fontWeight: 600 }}>
                Take the guide
              </span>
              <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
                Try Pinlo’s main features, one small step at a time.
              </span>
            </div>
            <Button onClick={() => void guide.open()}>Start</Button>
          </Row>
        )}
        {isTauri() && (
          <Row padding="12px 20px" wrap={false}>
            <div className="flex min-w-0 flex-grow flex-col" style={{ gap: 2 }}>
              <span id="settings-update-check" className="text-[var(--color-settings-label)]" style={{ fontSize: 15, fontWeight: 600 }}>
                Check for new versions
              </span>
              <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
                Once a day Pinlo asks pinlonotes.com for the newest version number. Nothing from your notes is sent.
              </span>
            </div>
            <Switch
              on={checks}
              labelledBy="settings-update-check"
              onToggle={() => {
                setUpdateCheck(!checks);
                setChecks(!checks);
              }}
            />
          </Row>
        )}
        <Row padding="12px 20px" gap={18} style={{ rowGap: 6 }}>
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              title={link.href.replace(/^mailto:/, "")}
              onClick={(event) => {
                // The browser or the mail app opens it; Pinlo's window stays put.
                event.preventDefault();
                openLink(link.href);
              }}
              className="text-[var(--color-settings-link)] underline underline-offset-[3px] hover:text-[var(--color-settings-link-hover)]"
              style={{ fontSize: 13.5, fontWeight: 600 }}
            >
              {link.label}
            </a>
          ))}
        </Row>
      </Card>
    </Section>
  );
}
