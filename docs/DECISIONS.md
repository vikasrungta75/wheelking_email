# Assumptions and decisions (v2, Email Issue Intelligence)

These are the defaults the build uses. Each can be changed in Admin → Settings unless marked *code*.

## Assumptions (§10 of the brief)

| # | Assumption | Default in the build | Where to change |
|---|---|---|---|
| 1 | Time zone for D / D-1 | America/Toronto (Ontario; follows daylight saving) | Settings → General, or `TIMEZONE` |
| 2 | Current window | 2 days (D and D-1); emails older than D-1 when first seen are logged as `skipped_out_of_window` and never analysed | Settings → Analysis (window days) |
| 3 | Run frequency | Every 15 minutes, plus Run now; one run per mailbox at a time | Settings → Analysis |
| 4 | Mailboxes | reports@wheelkingtranshaul.com only. System-generated reports are analysed: senders such as noreply@ are not excluded, and an exception report becomes one issue per exception (a clean report is no issue). More mailboxes can be added later | Settings → Mailboxes; `MAILBOXES` at first start |
| 5 | Departments | Operations, Customer Service, Finance & Billing, Fleet Maintenance, Safety & Compliance, Vendor Management; heads not set yet; anything not routed is **Unassigned** | Settings → Departments |
| 6 | Categories | The 10 in the brief, worded for North America (BOL, OS&D, reefer, HOS / ELD, DOT / MTO / SCT, customs and border). Two names changed: *Compliance / Legal / RTO* is now *Compliance / Legal / Regulatory*, *Vendor / Market Vehicle* is now *Vendor / Partner Carrier*. To be refined from real data | Settings → Categories |
| 7 | Criticality | Critical / High / Medium / Low with written definitions the model is given; escalation raises one level when the customer is a key account, the customer, unit or responsible party already has 2+ open issues (active in the last 30 days), or it is the 3rd+ email on the issue | Settings → Criticality |
| 8 | Alerts | No outside alerts for now: Critical issues are highlighted in the app. Email (SMTP relay) and Teams alerts are built but off. Forwarding an issue to a person is planned for a later phase | Settings → Alerts |
| 9 | Roles | Admin, Management (all departments), Department head and Viewer (their departments only); viewers cannot change issues; export for admin, management and department heads | Users; Settings → Permissions |
| 10 | Confidence | Issues below 0.6 final confidence go to Needs review, not to the list | Settings → Analysis |
| 11 | Retention | Email text sent to the model: cached 48 hours, then purged. Audit log 180 days; run, email, error and verification logs 30 days. Issues are kept | Settings → Retention |
| 12 | Model | Claude Haiku 5.5 for extraction and for the verification critic. Gemini 3.8 Flash is the automatic fallback: when Claude is down, overloaded, out of quota or rejects the key, Claude is paused and calls go to Gemini until the pause ends (shown under Admin → Operations) | Settings → AI; `AI_*`, `ANTHROPIC_*`, `GEMINI_*` |
| 13 | Knowledge base | Built from the email: customers, trucks, trailers and people named in an email are added automatically and shown as normal (no "unverified" flags). Names must still appear in the email, so invented ones are dropped. Admins can merge or reject entries; master lists can be imported later | Settings → Grounding; Knowledge |
| 14 | Equipment | Fleet numbers: "Truck / Unit #4512" → TRK-4512, "Trailer 53012" → TRL-53012, 17-character VINs. Plates can be added as patterns | Settings → Equipment numbers |

## Decisions

- **Stack.** The existing repo's stack is kept (Node 22 + TypeScript, PostgreSQL, React + Vite), as the brief allows.
  One process serves the API and the web app and runs the background jobs (`WORKER=true`).
- **Read-only.** Microsoft Graph application permission `Mail.Read`, limited by an ApplicationAccessPolicy
  ([m365-setup.md](m365-setup.md)). The code only issues GET requests to Graph. Alerts go through an SMTP relay and a
  Teams webhook, never through the mailboxes.
- **Idempotency.** Each email gets one row in `processed_emails`, keyed on `internetMessageId` (a hash of sender,
  subject, time and body when it is missing). The same email in several mailboxes is analysed once and linked to every
  mailbox. Re-runs make no model calls for emails already in the ledger.
- **Follow-ups.** Open issues from the window and issues on the same thread are given to the model; a reply that is
  about one of them updates it (follow-up count, timeline, possible escalation) instead of creating a new one. A new
  email about an issue that has already moved to Historical creates a new issue linked as *recurring*.
- **Hallucination control.** Every issue must carry a verbatim evidence quote found in the new part of the email, or it
  is rejected and logged. Customers, vehicles and people the email does not name are dropped; names not yet in the knowledge base are added
  to it automatically (or, with that setting off, kept as *unverified* and proposed for approval). A second model (the critic) checks each candidate.
  Final confidence = 0.5 × extractor + 0.2 × entity coverage + 0.3 × critic agreement.
- **Rules beat the model** for department routing (keyword, sender domain, mailbox and category rules by priority) and
  for escalation. Every escalation is recorded on the issue with the rule that caused it.
- **Midnight move.** Issues keep their status, owner and notes when they move to Historical; only the section changes.
  Backfill (admin only) writes straight to Historical and never raises alerts.
- **Performance Matrix** is the only place with trends: monthly, at most 12 months, the current part-month excluded from
  the Improving / Stable / Worsening chip.
- **Privacy.** The repo, tests, fixtures and demo use synthetic emails and fictional companies only (`.example`
  domains). Card, bank account, routing / transit, SWIFT, SSN, SIN and CURP numbers and passwords are masked before any text reaches the model.
  Anthropic's API does not train on API data; for Gemini use a paid Google Cloud / Vertex project (the free tier may
  use data for training). The provider base URL can be pointed at a regional endpoint (Settings → AI → region).
- **Offline provider.** `AI_PROVIDER=offline` is a keyword engine for demos, CI and tests. It is not meant for
  production.

## Not built (out of scope in the brief)

Trend reports, CX or sentiment scoring, digests and briefings, narrative insights, scheduled reports, and any trend
chart outside the Performance Matrix. The v1 features of that kind were removed.
