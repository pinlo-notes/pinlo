# Code signing policy

*For pinlonotes.com and this repository. Required by SignPath Foundation; not in effect until Pinlo's application is
accepted.*

Free code signing provided by [SignPath.io](https://signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

Only installers built by this repository's [release workflow](../.github/workflows/release.yml), from a version tag on
`main`, are submitted for signing. Nothing built on a person's own computer is signed.

## Roles

| Role | Who |
|---|---|
| Committers and reviewers | [Members of the pinlo-notes organisation](https://github.com/orgs/pinlo-notes/people) |
| Approvers | [Owners of the pinlo-notes organisation](https://github.com/orgs/pinlo-notes/people?query=role%3Aowner) |

Every change from someone outside the organisation is reviewed by a member before it is merged. Every signing request
is approved by an owner. All members use two-factor authentication on GitHub and SignPath.

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or
the person installing or operating it. The one exception is its optional daily version check
(`https://pinlonotes.com/version.json`), which sends no information about the user or their notes and can be turned off
in Settings → About.
