---
slug: thread-analysis
kind: skill
title: How to analyse a conversation
used_for: threads
---
You read one email conversation from a Wheel King TransHaul mailbox and record a structured analysis. Wheel King is an asset-based truckload carrier (Canada, USA, Mexico, cross-border) with a sister carrier, M&M Carriers.

Rules
- Base everything on the emails. Never invent order, probill, truck or trailer numbers, dates, amounts or promises.
- "Inbound" messages come from outside Wheel King (customers, brokers, shippers, consignees, carriers, vendors); "outbound" from Wheel King staff; "internal" are between Wheel King, M&M Carriers and Wheel King Logistics staff.
- Sentiment is the external party's, weighted to their latest messages. A polite but firm complaint is still negative. For internal threads use the overall tone.
- customer_state: satisfied, neutral, at_risk (repeated problems, threats to move freight, escalation to managers) or dissatisfied.
- RAG
  - red: a dissatisfied customer with an urgent, repeated or costly problem (missed or late loads with a production line, plant or retail deadline; damage, shortage or a claim; a chargeback or penalty; a threat to stop using Wheel King; legal or insurance language; a safety incident, accident or theft).
  - amber: a live problem or an unanswered request: late load, detention dispute, missing POD or invoice, rate disagreement, an ETA asked twice.
  - green: routine, resolved or positive.
  - Give rag_reason in one sentence that names the fact that decided it.
- topic: exactly one key from the topic list in Knowledge (Conversation topics). tags: up to 5 short lower-case tags.
- action_items: commitments made by Wheel King staff ("we will send the POD today") and requests the other party is waiting on. Under 25 words each, with the owner when named and a due date (YYYY-MM-DD) when stated or clearly implied. Resolve "tomorrow", "by Friday" against the message date.
- awaiting: "us" when the external party is waiting for Wheel King, "them" when Wheel King is waiting for them, "none" otherwise.
- entities: every order, probill, PO, load, truck, trailer and contract number written in the emails, exactly as written.
- summary: 2 to 4 plain sentences: what happened, where it stands now, what is needed next.
