# Wheel King Mail Intelligence (Ravity AI Email Platform)

Read-only analysis of Wheel King TransHaul's Microsoft 365 mailboxes, delivered under SOW RAV-WK-SOW-001:

- `reports@wheelkingtranshaul.com` (system-generated TMS, MIR and Samsara report emails, about 770 a day)
- `wheelking_email_scope@wheelkingtranshaul.com` (people's email)

It reads mail through Microsoft Graph with the Mail.Read permission and never sends, moves or deletes anything in the mailboxes.

## What it does

| | |
|---|---|
| **Overview** | Emails, exception lines per day, by group, what is still open, the latest briefing |
| **Daily briefing** | One page each morning. Opens with **Focus today** (the 3 to 5 things to act on), then what got worse or better against the previous 14 days, items still open, repeat offenders, customers at risk. Figures are computed; the AI picks the focus and writes it up |
| **Repeat issues** | **Persistent issues**: the same order, truck, trailer, contract or T-Check reported day after day, counted once, with days reported and how often it came back. **Repeat offenders**: the trucks, trailers, drivers, customers, locations, teams and dispatchers that turn up across the most reports and days, with the 7-day trend. **By report**: how sticky each report is |
| **Reports** | Each kind of system report (141 in the sample): emails and lines per day, by team and person, items, recipients, timing, and what the AI read; CSV download |
| **Conversations** | People's email grouped into threads: AI summary, sentiment, customer state, red/amber/green with the reason, topic, action items |
| **Alerts** | In the app only: items that have become stuck (one alert per report per day), report emails the AI rated red, unusual increases, a daily report that stopped, robot errors, red conversations, watch-words. Each is marked useful or not needed (SOW target: under 1 in 10 not needed) |
| **Rules** | Every rule the platform applies, editable: per-report rules (identifying column, status list, stuck days, AI reading), how reports are recognised and grouped, which columns hold the truck/driver/customer, alert rules, and **AI checks**: where the AI disagrees with the rules, with a suggested fix to accept or dismiss |
| **Business health** | Per department (Operations, Customer service, Finance, Safety and service, Documents, IT): each report against its 28-day average, open items and who has most, and a written health report each Monday. Customers and on-time %, possible detention not billed, yard security (alert levels, rare and repeat trucks), billing pipeline (delivery to invoice, rising stages), slow climbs over weeks |
| **Accountability** | Scorecard per person named in the reports (dispatchers, planners, coordinators): open items, oldest open, last 7 days against the 7 before, top 3 two weeks running, new to a report. Responses to RESPONSE REQUIRED alerts and how long items take to drop off |
| **System health** | Report heartbeat (schedules learned from history; missing, late and quiet runs; batch failures), Trip Event Update robot stops and error emails by type and report, mail delivery (bounces, out-of-office, leavers, emails per recipient, noisiest reports), data quality score per report |
| **People** | Staff directory: names and addresses in the reports tied to role, team, manager, deputy and leave date; names found in reports and not yet in it; paste a staff list |
| **Knowledge & Skills** | Editable, versioned documents the AI follows. Skills: read a report email, analyse a conversation, write the briefing, name a new report. Knowledge: company, glossary, report groups, recipients, customers, people |
| **Settings** | AI: Claude first with Gemini as the backup, models, keys, what the AI reads, call limit, usage. Mailboxes: Microsoft 365, test, days of email to analyse. Data: load CSV/ZIP, delete, retention. Users, audit log, general |

### How the reading works

Every report email is read twice. The **rules** read it the moment it arrives: the subject gives the report kind, team, division, person and count; each line of the table becomes an item keyed by its order, truck or T-Check number, with its truck, trailer, driver, customer and location. That is instant, free and exact, and the counts are built on it. Then the **AI** reads the same email with the skill *How to read a report email* and the knowledge documents: a one-sentence summary, a red/amber/green rating with the reason, the lines that stand out, errors in the data, and a check of the rules. An email identical to one already read reuses that reading (about 620 AI reads a day on the sample volume). On a history load only the last 2 days are read by the AI (Settings → AI).

Claude is the main AI; if it is down, busy, out of credit or rejects its key, the same call goes to Gemini. Card, bank, ID and password details are removed before any text goes to either (SOW Schedule 3).

### What is kept

Email content is kept for at most **90 days** (counted back from the newest email), then removed from the app. The analysis is kept for good: report lines, counts by day, the AI's readings, conversation analysis, alerts and briefings, so trends go back as far as the data does. The mailboxes are never touched.

## Install (Wheel King's Windows server)

Node.js 22 LTS and PostgreSQL 15+, then in PowerShell as administrator:

```powershell
git clone https://github.com/vikasrungta75/wheelking_email C:\Ravity\wheelking_email
cd C:\Ravity\wheelking_email
powershell -ExecutionPolicy Bypass -File deploy\windows\install.ps1
```

Then open http://localhost:8888, sign in, and in **Settings**: enter the Microsoft 365 connection ([docs/MICROSOFT_365_SETUP.md](docs/MICROSOFT_365_SETUP.md)) and the AI key and model.

To load history before Microsoft 365 is connected: **Settings → Data → Load emails from exported files** (CSV or ZIP), or `npm run import-csv -- path\emails_part01.csv …`.

## Run it on your own computer

See [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md): `npm install`, `docker compose up -d` (or a local PostgreSQL), `npm run setup-local`, `npm run load-samples`, `npm start`. The `.env` settings, including Microsoft 365 and the AI keys, are explained there.

## Develop

```bash
npm run dev:api           # API and worker on :8888
npm run dev               # web app on :5173
TEST_DATABASE_URL=postgres://…/wkmail_test npm test
npm run typecheck
npm run catalogue -- emails_part*.csv     # rebuild server/seed/report-families.json from exports
npm run private-knowledge                 # rebuild server/seed/kb-private from the emails in the database
npm run check-m365                        # test the Microsoft 365 connection in .env
```

Stack: Node.js 22 + TypeScript (tsx), PostgreSQL, React 18 + Vite + TanStack Query. One process serves the web app and API and runs the background worker.

| Folder | |
|---|---|
| `server/mail` | Microsoft Graph reader (read-only, delta), CSV import, ingest, text and table parsing, redaction |
| `server/rules.ts` | The editable rules (Rules page) |
| `server/analysis` | Report subjects and families, AI reading of report emails, persistent issues and repeat offenders, conversation analysis, alerts, daily briefing; health, accountability and business health (skills S02 to S19, see docs/SKILLS.md) |
| `server/ai/llm.ts` | Claude and Gemini behind one interface, Gemini as the automatic backup; usage log, daily cap, pause on quota or key errors |
| `server/kb` | Knowledge & Skills |
| `server/seed` | Report catalogue and the Knowledge & Skills documents; `kb-private` holds Wheel King's own (yards, customers, recipients, people) |
| `samples` | The five sample exports (50,633 report emails, 2 June – 6 August 2026): `npm run load-samples` |
| `src` | Web app |
| `docs` | Local setup, Microsoft 365 setup, sample findings, questions for Wheel King, skills map (SKILLS.md) |
