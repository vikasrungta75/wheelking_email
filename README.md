# Wheel King Email Issue Intelligence

A Ravity module for Wheel King TransHaul, a carrier running across Canada, the US and Mexico. It reads the reports
mailbox in Microsoft 365 (read-only), finds the operational issues in each email and system-generated report (late
deliveries, breakdowns, damage and reefer excursions, border holds, billing disputes, missing PODs, HOS violations,
driver and partner-carrier problems), and puts each one in front of the department that has to act, with the evidence quoted from the
email. It also records what is working well.

## Screens

| | |
|---|---|
| **Current issues** | Issues from emails received yesterday and today (Ontario time), Critical first then oldest. Tiles, a per-department strip, filters, an issue drawer with the evidence, the emails, related issues and the timeline. Actions: acknowledge, assign, change criticality / department / category (with a reason), resolve, dismiss as a false positive, merge, notes. Tabs for *By department*, *Working well* and *Needs review*. Refreshes every minute |
| **Historical issues** | Everything older, with the same filters and the drawer. CSV export (opens in Excel). No charts |
| **Performance matrix** | Repeat offenders, customers, vehicles and categories over at most 12 months: repeat problems, what is working, and gaps. Monthly sparklines and an Improving / Stable / Worsening chip |
| **Admin** | Operations (runs, Run now, backfill, mailbox health, AI status), quality and corrections, knowledge base (customers, vehicles, people and vendors, glossary, SOPs, few-shot examples), prompts with versioning and golden-set evaluation, settings, users and departments, logs |

## How an email is processed

1. Every 15 minutes (or Run now) the app lists emails received in D and D-1 in each mailbox. Emails already in the
   ledger are skipped, so the same email in three mailboxes is analysed once. Emails older than D-1 are logged and not analysed.
2. The model receives the new part of the email, the earlier thread, the open issues and the matching customers,
   vehicles and people, and returns strict JSON (validated; retried once; otherwise logged as `analysis_failed`).
3. Each candidate is checked: the evidence quote must be in the email, entities must be named in it and are resolved
   against the approved masters, and a second model reviews it. Rejected candidates are logged, doubtful ones go to
   *Needs review*.
4. Rules route the department and apply escalations (key account, repeat open issues, 3rd+ follow-up). A reply updates
   the existing issue. Critical issues are highlighted at the top (email / Teams alerts exist but are off until configured).
5. At midnight Ontario time, issues from the day before yesterday move to Historical, keeping their status, owner and notes.

## Running it

- Local: [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md) (`npm run setup-local`, `npm run seed-demo`, `npm start`)
- Microsoft 365: [docs/m365-setup.md](docs/m365-setup.md) (Mail.Read + ApplicationAccessPolicy, optional SSO)
- Windows server: `deploy\windows\install.ps1`, then `update.ps1` for upgrades and `backup.ps1` nightly
- Settings and defaults: [docs/DECISIONS.md](docs/DECISIONS.md)
- API: `GET /api/openapi.json` (OpenAPI 3) for every endpoint, with the role each needs

## Quality

- `npm test`: unit and end-to-end tests on a throw-away database (Ontario day window across daylight saving, truck /
  trailer / VIN numbers, dedupe across mailboxes, idempotent re-runs, follow-ups, out-of-window skipping, the midnight move, sort order
  and department totals, department-level access including export, one Critical alert, hallucinated evidence rejected,
  unknown customers unverified, Working well vs polite complaints, escalation, corrections, the 12-month cap)
- `npm run eval`: the golden set (72 synthetic cases, including system-generated reports) with precision, recall, criticality accuracy, working-well
  precision/recall and evidence rate. CI runs it with the offline engine on every push, and with Claude when the
  `ANTHROPIC_API_KEY` secret is set
- Admin → Quality: every user correction is queued for triage into an alias, a glossary term, a few-shot example or a
  golden case; hallucination metrics for 7 and 30 days with thresholds and alerts

## Data and security

Read-only Graph access to the configured mailboxes only. Stored: message IDs, metadata and the short evidence quote.
The text sent to the model is cached for at most 48 hours (configurable) and then purged. Secrets live in `.env` or
encrypted in the database (AES-256-GCM), never in the repo. The audit log and issue timelines are append-only.
This repository contains synthetic data only.
