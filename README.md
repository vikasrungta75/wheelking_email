# Wheel King Mail Intelligence (Ravity AI Email Platform)

Read-only analysis of Wheel King TransHaul's Microsoft 365 mailboxes, delivered under SOW RAV-WK-SOW-001:

- `reports@wheelkingtranshaul.com` (system-generated TMS, MIR and Samsara report emails, about 770 a day)
- `wheelking_email_scope@wheelkingtranshaul.com` (people's email)

It reads mail through Microsoft Graph with the Mail.Read permission and never sends, moves or deletes anything in the mailboxes.

## What it does

| | |
|---|---|
| **Overview** | Emails, exception lines per day, by group, what is still open, the latest briefing |
| **Daily briefing** | One page each morning: what got worse or better compared with the previous 14 days, items still open, customers at risk, suggested actions. Figures are computed; the AI writes them up |
| **Persistent issues** | The same order, probill, truck, trailer, contract or T-Check reported day after day, counted once, with first and last day, days reported, team or person, and its timeline across every report |
| **Reports** | Each kind of system report (141 found in the sample), recognised from its subject: emails and lines per day, by team and person, items, recipients, timing; CSV download |
| **Conversations** | People's email grouped into threads: AI summary, sentiment, customer state, red/amber/green with the reason, topic, action items and the numbers mentioned. Corrections are kept (accuracy targets in SOW section 3) |
| **Alerts** | In the app only: an item stuck in a report for N days, unusual increases, a daily report that stopped, report robot errors, red conversations, watch-words. Each is marked useful or not needed (SOW target: under 1 in 10 not needed) |
| **Knowledge & Skills** | Editable, versioned documents the AI follows (skills: how to analyse a conversation, write the briefing, name a new report; knowledge: company, glossary, topics, report groups, recipients, customers) and the report catalogue (name, group, kind, identifying column, alert on/off) |
| **Settings** | AI: Claude or Gemini (or rules only), the model (presets or loaded live from the provider), daily call limit, usage. Mailboxes: Microsoft 365 connection, test, **days of email to analyse**, interval, folders. Alerts and briefing. Data: load exported CSV/ZIP, **delete emails** (from this app only), retention, re-analyse. Users, audit log, general |

### How it is built to keep the AI cost low

System report emails are analysed by **rules**: the subject gives the report kind, team, division, person and count; the table in the email gives one line per order, truck or T-Check. No AI cost, no volume limit. The AI is used for people's conversations (once per conversation, again when a new message arrives), to name a new kind of report once, and for one briefing a day. Card, bank, ID and password details are removed before any text goes to the AI (SOW Schedule 3).

## Install (Wheel King's Windows server)

Node.js 22 LTS and PostgreSQL 15+, then in PowerShell as administrator:

```powershell
git clone https://github.com/vikasrungta75/wheelking_email C:\Ravity\wheelking_email
cd C:\Ravity\wheelking_email
powershell -ExecutionPolicy Bypass -File deploy\windows\install.ps1
```

Then open http://localhost:8888, sign in, and in **Settings**: enter the Microsoft 365 connection ([docs/MICROSOFT_365_SETUP.md](docs/MICROSOFT_365_SETUP.md)) and the AI key and model.

To load history before Microsoft 365 is connected: **Settings → Data → Load emails from exported files** (CSV or ZIP), or `npm run import-csv -- path\emails_part01.csv …`.

## Develop

```bash
npm install
cp .env.example .env      # DATABASE_URL, JWT_SECRET and ENCRYPTION_KEY (npm run keys), ADMIN_EMAIL, ADMIN_PASSWORD
npm run migrate
npm run import-csv -- emails_part01.csv   # optional sample data
npm run dev:api           # API and worker on :8888
npm run dev               # web app on :5173
TEST_DATABASE_URL=postgres://…/wkmail_test npm test
npm run typecheck
npm run catalogue -- emails_part*.csv     # rebuild server/seed/report-families.json from exports
```

Stack: Node.js 22 + TypeScript (tsx), PostgreSQL, React 18 + Vite + TanStack Query. One process serves the web app and API and runs the background worker.

| Folder | |
|---|---|
| `server/mail` | Microsoft Graph reader (read-only, delta), CSV import, ingest, text and table parsing, redaction |
| `server/analysis` | Report subjects and families, groups, persistent issues, conversation analysis, alerts, daily briefing |
| `server/ai/llm.ts` | Claude and Gemini behind one interface; usage log, daily cap, pause on quota or key errors |
| `server/kb` | Knowledge & Skills |
| `server/seed` | Report catalogue and the Knowledge & Skills documents prepared from the sample emails |
| `src` | Web app |
| `docs` | Microsoft 365 setup, sample findings, open questions |
