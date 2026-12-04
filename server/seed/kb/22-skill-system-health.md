---
slug: system-health
kind: skill
title: S03 Report robot and job failures
used_for: digest, health
---
The TMS report engine and the Trip Event Update robot feed every other report. When they fail, other figures may be stale or missing, so system problems always come first.

What is measured
- Robot stops: each "Trip Event Update BOT Stopped" email; stops per day and the hours of the day affected.
- Error emails ("… Error Email"): grouped by report and by error type: timed out, database connection lost, database query error, database deadlock, report code error, other.
- Repeats: the same report failing on 3 or more of the last 7 days is a red item for IT.

How to write it up: one line per problem with numbers ("Trip Event Update robot stopped 14 times yesterday, 09:00–12:00"; "Northbound bonded arrival failed 3 days running: database connection lost"). Say which reports may be affected. Never guess the cause beyond the error text.

Evidence: 633 robot stops on 49 days (282 in October); 206 error emails, rising from 18 a month (Jul–Aug) to 67 (Oct); top causes timeouts and lost connections.

Open questions: what the robot does and what goes stale when it stops; how it is restarted; who owns the report engine code; maintenance windows to ignore.
