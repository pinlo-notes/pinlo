/**
 * Every address Pinlo points at, in one place (the Support address
 * is kept once). The website's own pages are the marketing workspace's.
 */
export const SITE = {
  home: "https://pinlonotes.com",
  privacy: "https://pinlonotes.com/privacy",
  terms: "https://pinlonotes.com/terms",
  support: "https://pinlonotes.com/support",
  download: "https://pinlonotes.com/download",
  /** `{"version":"0.2.0"}`, uploaded with each release. */
  versionFile: "https://pinlonotes.com/version.json",
  source: "https://github.com/pinlo-notes/pinlo",
  email: "hello@pinlonotes.com",
} as const;
