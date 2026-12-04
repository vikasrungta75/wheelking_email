---
slug: report-parsing
kind: skill
title: S01 How report emails are turned into data
used_for: reading, reports
---
Every email from reports@ is read by the rules first, at no AI cost:
- The subject gives the report kind (family), team, division, person, count, alert level (Alert 1/2/3), threshold colour (red/yellow/green) and any money value ("Order Value: …").
- The table gives one line per order, probill, truck, trailer, contract or T-Check. Lines start with a tab; cells are tab-separated. The header has no separators, so column names come from the report catalogue, not from the email.
- The count in the subject is the true total. When fewer lines are listed than the count says, the email was cut (exports cut bodies at 8,000 characters). Trust the count, and say "list cut" rather than reporting the shorter list as the total.
- Replies, forwards, out-of-office messages and bounces are not reports even though they quote report text; they are recorded as mail events (S04, S18).

When you read a report email: copy keys exactly, never invent lines, and state "count X, Y lines listed" when they differ.

Open questions for Wheel King: column list (or SQL view) behind each report; whether the live mailbox gives full bodies and attachments; whether some reports also go out as attachments.
