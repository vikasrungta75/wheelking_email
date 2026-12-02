# Running it on your own computer

For testing before the Wheel King server is ready. Works on Windows, Mac and Linux. Everything runs on your machine; the Microsoft 365 mailboxes are only read.

## 1. Install once

- **Node.js 22 LTS**: https://nodejs.org
- **PostgreSQL**, either:
  - **Docker Desktop** (simplest): then in the app folder run `docker compose up -d`. This starts PostgreSQL with user `wkmail`, password `wkmail`, database `wkmail`, which is the default `npm run setup-local` offers; or
  - **PostgreSQL 15+** installed normally (no Docker needed). Then create the user and database once (in `psql` as the `postgres` user):
    ```sql
    create user wkmail with password 'wkmail';
    create database wkmail owner wkmail;
    ```

### Windows without Docker

1. Download the PostgreSQL installer from https://www.postgresql.org/download/windows/ (EDB, version 17) and run it. Keep port **5432**, choose a password for the `postgres` user and remember it. Stack Builder at the end is not needed.
2. In PowerShell (change `17` if you installed another version):
   ```powershell
   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -c "create user wkmail with password 'wkmail';"
   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -c "create database wkmail owner wkmail;"
   ```
   Each asks for the `postgres` password from step 1.
3. Carry on with `npm run setup-local` below, skipping `docker compose up -d`, and accept the default connection.

## 2. Get the code and set it up

```bash
git clone https://github.com/vikasrungta75/wheelking_email
cd wheelking_email
npm install
docker compose up -d          # skip if PostgreSQL is installed normally
npm run setup-local           # writes .env (asks for your sign-in email and password), creates the tables, builds the web app
npm run load-samples          # optional: the five sample exports in samples/ (about a minute and a half)
npm start                     # then open http://localhost:8888 and sign in
```

The sample load gives you 50,633 report emails (2 June – 6 August 2026), so every page has data before Microsoft 365 is connected.

## 3. The .env file

`npm run setup-local` writes `.env` from `.env.example`. Open it in a text editor to add the Microsoft 365 and AI details. Everything in the Microsoft 365 and AI sections can instead be entered in the app (Settings), which then takes priority.

```ini
# Required (setup-local fills these in)
DATABASE_URL=postgres://wkmail:wkmail@localhost:5432/wkmail?sslmode=disable
JWT_SECRET=<64 random hex characters>        # npm run keys prints new ones
ENCRYPTION_KEY=<64 random hex characters>    # never change it once keys are saved in the app
APP_URL=http://localhost:8888
PORT=8888
HOST=127.0.0.1
WORKER=true                                  # reads mail, AI reading, alerts and briefing every 5 minutes
ADMIN_EMAIL=you@ravity.com                   # your sign-in (created on first start)
ADMIN_PASSWORD=<10+ characters>

# Microsoft 365, read-only (from Wheel King's app registration: docs/MICROSOFT_365_SETUP.md)
MS_TENANT_ID=<Directory (tenant) ID>
MS_CLIENT_ID=<Application (client) ID>
MS_CLIENT_SECRET=<client secret value>
MAILBOXES=wheelking_email_scope@wheelkingtranshaul.com,reports@wheelkingtranshaul.com

# AI: Claude first, Gemini as the backup
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-haiku-5-5
GEMINI_API_KEY=AIza...
GEMINI_MODEL=gemini-3.8-flash
AI_READ_REPORTS=true                         # the AI reads every report email as well as the rules
AI_READ_BACK_DAYS=2                          # on a history load, only the last 2 days are read by the AI
AI_DAILY_CALL_CAP=5000                       # cost guard

# Exported CSV files
IMPORT_TIMEZONE=UTC                          # the sample exports are in UTC
```

Restart (`Ctrl+C`, then `npm start`) after changing `.env`.

## 4. Getting the real emails

1. Wheel King's Microsoft 365 administrator does the one-off setup in [MICROSOFT_365_SETUP.md](MICROSOFT_365_SETUP.md): app registration, **Mail.Read** application permission with admin consent, a client secret, and the access policy that limits the app to the two mailboxes.
2. Put the three values in `.env` (`MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`).
3. Check from the command line:
   ```bash
   npm run check-m365            # signs in and shows what each mailbox holds
   npm run check-m365 -- --sync  # also reads the mail into the database once
   ```
   "Access denied" means the mailbox is not in the access policy, or admin consent is missing.
4. `npm start`. With `WORKER=true` the app reads new mail every 5 minutes (Settings → Mailboxes → Read and analyse now to do it at once). The first read covers the last 90 days (Settings → Mailboxes); report emails from the last 2 days are also read by the AI, older ones by the rules only. To have the AI read more history: Settings → AI → Read older emails too.

Your computer's network must allow HTTPS to `login.microsoftonline.com`, `graph.microsoft.com`, `api.anthropic.com` and `generativelanguage.googleapis.com`.

## 5. What to try

| | |
|---|---|
| **Settings → AI** | Enter the Claude and Gemini keys, **Test main AI** and **Test backup AI**. Within 5 minutes the AI starts reading the latest report emails; the panel on the right counts them |
| **Daily briefing** | Write a briefing for 5 August: opens with **Focus today** |
| **Repeat issues** | Persistent issues, **Repeat offenders** (trucks, drivers, customers, teams, dispatchers), **By report** |
| **Rules** | Report rules (status lists, stuck days per report), the recognition rules, the columns for repeat offenders, alert rules, and **AI checks** once the AI has read some emails |
| **Reports → any report → an email** | The AI's reading of that email, next to the table the rules read |

## Useful commands

```bash
npm run dev:api & npm run dev        # development: API on :8888, web app with live reload on :5173
TEST_DATABASE_URL=postgres://wkmail:wkmail@localhost:5432/wkmail_test npm test   # needs an empty wkmail_test database
npm run typecheck
npm run private-knowledge            # rebuild server/seed/kb-private from the emails in the database
```

To start again from nothing: `docker compose down -v` (removes the local database), then `docker compose up -d` and `npm run setup-local`.
