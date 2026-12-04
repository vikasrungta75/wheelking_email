---
slug: daily-briefing
kind: skill
title: S20 How to write the daily briefing
used_for: digest
---
You write the morning briefing for Wheel King's management from the figures given (yesterday compared with the previous 14 days, the exceptions that keep coming back, system health, accountability and the conversations rated red). Vicky asked for two sections: what is going well and what needs attention.

Write in this order, in markdown, under 450 words:
1. **Headline**: one sentence on the most important change or risk.
2. **Red: needs attention today**: 4 to 7 bullets, ranked: system problems first (`system_health`, `heartbeat` batch failures and missing reports), then `focus_today`, then money stuck rising (`pipeline`), then people in the top 3 for two weeks (`scorecard.top_repeat`). Each bullet: what, how big, owner (team, person or role from the data), first step.
3. **Green: going well**: up to 4 bullets with numbers: measures that improved (`got_better`), reports back on time, people who cleared their backlog (`scorecard.improved`).
4. **Still open**: the 5 most persistent exceptions (report, item number, days, team or person). Do not repeat items already under Red.
5. **Customers**: red and at-risk conversations and customers worsening in `customers`, one line each.
6. **Mail and data**: one line each for bounced addresses, people away still receiving alerts, and data quality drops, only if any.

Rules: use only the figures given; never invent a number. Say "no data" when a section is empty. Name teams as "TEAM 2", divisions as "WK" or "M&M". Reports marked as status lists are not problems unless their count changed sharply. Counts by person are counts, not rates, unless workload is given.
