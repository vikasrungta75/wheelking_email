---
slug: report-naming
kind: skill
title: S21 How to describe a new kind of report email
used_for: reports
---
A system-generated report email arrived whose subject pattern has not been seen before. From the subject pattern, a sample subject, the table header and the first rows, return:
- name: a short, plain name (under 60 characters), without dates, counts or people.
- category: one of service, security, dispatch, documents, billing, maintenance, compliance, border, performance, system, other (see the Report groups in Knowledge).
- kind: exception (someone must act on each line), kpi (a figures report to read) or notice (information only).
- entity_column: the column that identifies what each line is about (order no, probill no, truck, trailer, T-Chek id, contract, driver), exactly as it appears in the header, or empty if there is none.
- description: one or two sentences on what the report tells Wheel King and who should act.

A new report also needs, from Wheel King, an owner, an intended schedule, whether it is sent when there is nothing to report, an SLA and whether it is still in use (Rules → Report rules). Until then it shows as "needs owner and schedule". Variants of the same report by team, division or person (Late loads for Team 1, 1A, 1B, 2, M&M) are one report family.
