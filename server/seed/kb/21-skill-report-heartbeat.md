---
slug: report-heartbeat
kind: skill
title: S02 Report heartbeat: missed and late report runs
used_for: digest, health
---
"No email" must never be read as "no problem". The platform learns each report's normal pattern from history (hourly, daily at a time, weekdays only, weekly on a day, monthly on a date) and checks every day whether it arrived.

Statuses
- **on time**: arrived within the tolerance of its usual time.
- **late**: arrived, but more than the tolerance (default 90 minutes) after its usual time.
- **missing**: an expected day passed with no email. If the catalogue marks the report "not sent when nothing to report", a missing day is shown as **quiet**, not as a failure.
- **batch failure**: three or more daily reports missing on the same day. Report this once, as a system problem, not report by report.

How to write it up: lead with batch failures, then missing reports that someone acts on (exception reports), then late ones. Name the report, the usual time and the last time it arrived. Suggest IT (report engine) as the owner unless the catalogue names one.

Evidence from Jun–Dec 2026: on 15 Oct three daily reports failed together; Payroll closed was absent on 82 weekdays; waiting-time alerts went silent for up to 40 hours.

Open questions for Wheel King: intended schedule and time zone of each report; which reports stay silent on a zero count; who is told when a report does not run.
