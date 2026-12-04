# Questions for Wheel King

Open points that change how the platform reads, counts and reports. Answers are entered in the app (Rules, Knowledge & Skills, Settings) or in the SOW inputs.

## A. Which reports matter most, and when an item is "stuck"

For now every exception report counts equally and an item is stuck after 7 days on any report (Rules → Alert rules; each report can have its own number under Rules → Report rules).

1. Which 5 to 10 reports would management look at first if they could only look at a few? Which could they do without?
2. For each of those, after how long is an item a real problem: hours (late loads, waiting time), a day (POD not uploaded, trip not started), a week (T-Check invoice, contract not closed), longer?
3. Are there reports where a single occurrence is already serious and should alert at once, without waiting for days (Truck Out of Yard without Trip, OOS unit moving, Trip Event Update BOT stopped)?
4. Who acts on each report: the team in the subject, the dispatcher named, or someone else? Who should an alert about a stuck item go to?
5. Does a stuck item matter more for some customers (key accounts) or divisions (WK vs M&M)? Should the threshold differ by customer tier?
6. Is money the right way to rank billing reports (Orders Audited but not Invoiced by value pending), and from what amount is it urgent?
7. How many alerts a day is the right number for management? (The sample gives about 25 a day with one alert per report per day.)
8. Should weekends and holidays count as days when counting how long an item has been stuck?

## B. Reports that list the same item every day (status lists)

A report like "Trailers Idle Since Past N Days" lists the same trailer every day until it moves. That is a state, not a new problem each day. Marking a report as a **status list** (Rules → Report rules) leaves it out of persistent issues, repeat offenders and stuck-item alerts. None is marked yet. Candidates from the sample, with the share of their items that were listed on more than one day:

| Report | Repeat share |
|---|---|
| Trailers Idle Since Past N Days in Canada / USA / Mexico | 79–92% |
| Samsara Idle Truck Since Last N Days | 88% |
| Loaded Trailer Idle in Yards | 67% |
| Truck without Driver Category-wise | 93% |
| Drivers Available, Trucks Available, Trailer Pool at Customer Locations | (figures and notices) |
| T-Check Invoice Not Uploaded / MIR Work Order No Pending | 98–100% |

1. Which of these are meant to be read as a daily status (what is idle or available today), and which as a to-do list that should get shorter?
2. For idle trailers and trucks: after how many idle days does it become a problem someone must act on? Is the "N days" in the subject already that threshold?
3. T-Check invoices and MIR work orders stay on the list for the whole 66 days of the sample. Is anyone expected to clear them, or are they known and accepted?
4. Out-of-service units "showing/running out of yard": a status (the unit is OOS) or a problem each time (an OOS unit is moving)?
5. Should a status list still raise an alert when its count jumps (for example idle trailers doubling in a week)?
6. Are there other reports people have stopped reading because they always show the same thing?

## C. Emailing the daily briefing

The briefing is shown in the app. Emailing it each morning needs one extra Microsoft 365 permission: **Mail.Send**, limited by an access policy to one sender mailbox (for example `briefing@wheelkingtranshaul.com`). Reading stays read-only.

1. Do you want the briefing emailed? To whom, and at what time (Toronto)?
2. Can Gurudit add Mail.Send for one sender mailbox only, and which mailbox should it be?
3. Full briefing in the email, or a short summary with a link to the app (which needs the app reachable from where people read email)?
4. Should stuck-item alerts also be emailed, or stay in the app?

## D. Still open from before

1. **wheelking_email_scope@**: the five ZIP exports in the project are the same 50,633 emails as before, all from reports@ (Sent Items); none is from wheelking_email_scope@. Please export a sample of that mailbox (Inbox and Sent Items) the same way: the conversation features depend on it.
2. **SOW 2.2 inputs**: customer list with tiers, watch-words, alert rules, report recipients, and the names and roles behind the main addresses (g.brar@, msarna@, cbrennan@, ssankar@, jas@, hsingh@, vchristy@ …). The app has a first version of each, built from the sample, in Knowledge & Skills (marked "to confirm").
3. **M&M Carriers**: its relationship to Wheel King, and whether to report it separately (the reports already carry WK or M&M in many subjects).
4. **Hosting**: when the Windows server with PostgreSQL is ready, and its DNS name (for HTTPS).
5. **Volume vs SOW**: reports@ sends about 770 emails a day, above the SOW's 500 a day. With the AI now reading every report email (about 620 AI reads a day once identical emails are reused), please confirm in writing how the 500-a-day figure applies.
6. **Glossary**: what "WKTV" (in customer names such as RYDER INTEGRATED LOGISTICS (WKTV)) and "Open board" mean.
7. **Test data**: the TMS has placeholder records (DUMMY TRUCK, FAKE FAKE driver) that appear in reports. They are left out of repeat offenders (Rules → Columns for repeat offenders). Are there others?
8. **Time zone of exports**: the dates in the exports are in UTC (the email times are 4 hours ahead of the TMS times inside the emails in summer). If future exports come from a different tool, tell us its time zone.

## E. Health and accountability (December 2026)

Full list with evidence in "Wheel King Email Analysis Skills" (section 6). The app works without these answers, using the defaults in Settings → Health and accountability limits, but each answer makes an alert more precise.

1. **People**: staff list with role, team, division, manager, email, deputy and leave dates (People → Paste a staff list). Who is behind shared names (M&Mregular, WKregularshift, Team2, Afterhours)? Is the scorecard for coaching or for performance review?
2. **Report catalogue**: for each report, the owner, intended schedule and time zone, and whether it is sent when there is nothing to report (System health → Report heartbeat → Edit).
3. **Robots**: what the Trip Event Update robot does, how it is restarted, who owns the report engine code, maintenance windows.
4. **Limits**: meaning of red/yellow/green per report; escalation age per report; POD, inspection, on-time and delivery-to-invoice targets.
5. **Customers**: tiers, drop-trailer customers, free waiting time and detention rates.
6. **Yard**: what Alert 1, 2 and 3 ask for and who acts; truck categories allowed out without a trip; who reads theftalert@.
7. **Billing**: currency of "Order Value"; owner of each stage; miles buffer for pay miles.
8. **Responses**: where people respond to alerts; can team1@, team2@, planners@, pod@ be read?
9. **Mailing lists**: who maintains them; remove gkullar, jsingh, cpuri, mmukhija (bounced since 20 Nov).
