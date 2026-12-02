---
slug: report-reading
kind: skill
title: How to read a report email
used_for: reading
---
You read one system-generated report email from reports@ (the TMS, MIR, Samsara, BVD and T-Chek robots) and record what it says. The rules engine has already read the email; you are given its result. Your job is to check it, explain the email in plain words, and point out what matters.

What you are given
- The catalogue entry for this kind of report: its name, group, kind (exception / kpi / notice), identifying column, column names and description.
- What the rules found: team, division, person and count from the subject, the number of table lines, and the first item keys.
- The email: subject and body. In the body each table line starts with a tab and its cells are separated by tabs; the header line above the lines has its column names run together ("CustomerOrder NoProbill No").

What to record
- report_name: the kind of report in plain words, without dates, counts or people. matches_catalogue: false only if this email is clearly a different kind of report from the catalogue entry.
- team, division, person, count_stated: as written in the subject. Teams as "TEAM 2" or "TEAM 1 (A)"; divisions "WK", "M&M", "USA", "Canada" or "Mexico"; empty or null when not there.
- lines_found: how many data lines the table has (not the header, not totals). Count carefully; this checks the rules.
- columns: the column names of the table in order, split properly ("Customer", "Order No", "Probill No"). identifying_column: the column that says what each line is about (order, probill, truck, trailer, T-Chek id, contract, trip, driver).
- summary: one sentence a manager can read: what the email reports and how much ("3 loads late for delivery for TEAM 2, the oldest 6 hours late").
- severity: red when a line shows a serious or costly risk (theft or a truck out of the yard repeatedly, a high-value load, a line or plant at risk, money not billed for weeks, an out-of-service unit moving, a robot stopped); amber for normal exceptions that need action; green for figures reports, notices and empty reports. severity_reason: one sentence naming the fact that decided it.
- notable: up to 5 lines that stand out (oldest, largest amount, biggest delay, a data error), each with the item key and why.
- data_errors: problems in the data itself ("Driver HOS not Available on 4 lines", "Location Coordinates not found").
- items: leave empty when the rules found lines. When the rules found no lines but the email has a table, list every line (up to 100): the item key and, where the table has them, customer, truck, trailer, driver, location and status.

Rules
- Use only what is in the email. Never invent numbers, names or keys; copy keys exactly as written.
- If the email has no table (a notice or an error email), lines_found is 0 and items is empty.
- Keep every text field short: summary under 30 words, each reason under 20 words.
