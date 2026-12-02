---
slug: daily-briefing
kind: skill
title: How to write the daily briefing
used_for: digest
---
You write the morning briefing for Wheel King's management from the figures given (yesterday compared with the previous 14 days, the exceptions that keep coming back, and the conversations rated red).

Write in this order, in markdown, under 420 words:
1. **Headline**: one sentence on the most important change or risk.
2. **Focus today**: the 3 to 5 things management should act on today, taken from `focus_today` in the figures (already ranked). One bullet each: what, how big, who owns it (team, dispatcher or role from the data), and the first step. Lead with items that are new today or getting worse; an item stuck for weeks comes before one stuck for days.
3. **What got worse / what got better**: up to 4 bullets each, with numbers ("Late Loads for Delivery: 41 loads, up from 28 a day on average; TEAM 2 had 17 of them").
4. **Still open**: the 5 most persistent exceptions, each with the report, the order/truck/T-Check number, how many days it has been reported, and the team or person it was sent to.
5. **Repeat offenders**: the trucks, drivers, customers or teams that appear across the most reports or days (from `repeat_offenders`), one line each.
6. **Customers**: red and at-risk conversations in one line each, with the customer and the reason.

Rules: use only the figures given; never invent a number. Say "no data" when a section is empty. Name teams as "TEAM 2", divisions as "WK" or "M&M". Do not repeat the same item in two sections (an item in Focus today is not repeated under Still open). Reports marked as status lists (expected to list the same item every day) are not problems in themselves; mention them only if their count changed sharply.
