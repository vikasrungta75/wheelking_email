---
slug: billing-pipeline
kind: skill
title: S14 Billing, audit and cash leakage
used_for: digest, health
---
Money stuck between delivery and invoice, by stage: POD not uploaded → POD uploaded not audited → audited not invoiced (with the value in the subject) → invoiced. Also T-Check invoices not uploaded, deliveries without bill-to, Flex N Gate loads not audited or invoiced, quote vs actual rate differences, trip pay miles differences, payroll closed.

Rules
- Use the latest count of each stage per day; trend over 4 weeks; red when a stage rises 3 weeks running.
- Values: use the subject value as stated; do not convert currencies unless a rate is given in Knowledge, and say which currency when known.

How to write it up: the pipeline in one line per stage (count, change, value), then the biggest risers.

Evidence: audited-not-invoiced value about 516k a day (Jun) to 788k (Nov); T-Check invoices missing 359 open in Nov, up every month.

Open questions: owner and target days for each stage; currency of the order value; miles buffer for pay miles.
