# Skills map

The 21 analysis skills from the "Wheel King Email Analysis Skills" document (Dec 2026, based on 134,312 report emails from 2 Jun to 1 Dec 2026), where each lives in the code, and what Wheel King still has to answer. Each skill is also a document in Knowledge & Skills (`server/seed/kb`), editable in the app.

| Skill | Knowledge & Skills | Code | Where in the app | Needs from Wheel King |
|---|---|---|---|---|
| S01 Report parsing | 20-skill-report-parsing | `mail/ingest.ts`, `analysis/extract.ts` (alert level, threshold, value, error type, bounces, replies, recipients) | Reports | Column lists, full bodies and attachments |
| S02 Report heartbeat | 21-skill-report-heartbeat | `analysis/health.ts` `learnSchedules`, `heartbeat`; alerts `missing_run`, `batch_failure` | System health → Report heartbeat (owner, schedule, "sent when nothing to report", SLA editable) | Schedule, owner, zero-count behaviour per report |
| S03 Robots and errors | 22-skill-system-health | `health.ts` `robots`; alerts `robot_down`, `error_repeat`, `system` (one per report per day) | System health → Robots and errors | What the robot does, restart, code owner |
| S04 Distribution lists | 23-skill-recipient-hygiene | `health.ts` `mailHealth`; table `recipient_daily`, `mail_events`; alert `bounce` | System health → Mail delivery; People | Staff list, leavers, deputies |
| S05 Data quality | 24-skill-data-quality | `health.ts` `dataQuality`; alert `data_quality` | System health → Data quality | Data owners, value ranges |
| S06 Persistent issues | 25-skill-persistent-issues | `analysis/issues.ts` (existing) | Repeat issues | Escalation age per report |
| S07 Person scorecard | 26-skill-person-scorecard | `analysis/accountability.ts` `scorecard`; alert `person_top3` | Accountability | Teams, targets, workload, shared logins |
| S08 Deviation and drift | 27-skill-deviation | `alerts.ts` spikes (existing), `business.ts` `drift`; alert `drift` | Business health → Trends | Measures that matter, change to report |
| S09 Thresholds | 28-skill-thresholds, 17-knowledge-limits | threshold colour stored at ingest; `sla_hours` per report | System health → Report heartbeat; Rules | Meaning of red/yellow/green; SLAs |
| S10 Customer service | 29-skill-customer-service | `business.ts` `customers`, `onTime` | Business health → Customers and on-time | Customer tiers, drop-trailer list, OTP target |
| S11 Detention recovery | 30-skill-detention-recovery | `business.ts` `detention` (+ CSV) | Business health → Detention | Free time and rates, billing of detention |
| S12 Yard security | 31-skill-yard-security, 19-knowledge-yard-and-customers | `business.ts` `yard`; alert `yard_rare` | Business health → Yard security | Alert levels, categories allowed out |
| S13 Dispatch readiness | 32-skill-dispatch | department view (`groupHealth`), scorecard | Business health → Departments → Operations | Team mapping, spare trucks |
| S14 Billing pipeline | 33-skill-billing | `business.ts` `pipeline`; alert `pipeline_rising` | Business health → Billing pipeline | Stage owners, target days, currency |
| S15 Maintenance | 34-skill-maintenance | department view | Business health → Departments → Safety and service | Unsafe task list, inspection rules |
| S16 Border | 35-skill-border | department view, scorecard | Departments → Operations | PAPS/PARS deadline |
| S17 Reconciliation | 36-skill-reconciliation | department view, drift | Departments → Safety and service | Master system per field |
| S18 Responses | 37-skill-response-tracking | `accountability.ts` `responses`; `mail_events` replies | Accountability → Responses to alerts | Where people respond; team mailboxes |
| S19 Alert routing | 38-skill-alert-routing | `health.ts` `mailHealth` (load, noisiest reports) | System health → Mail delivery | Digest vs real-time, channels |
| S20 Briefing | 02-skill-daily-briefing (green/red layout) | `digest.ts` (now with system health, heartbeat, pipeline, scorecard, customers, mail) | Daily briefing | Recipients and time |
| S21 Catalogue upkeep | 03-skill-report-naming | catalogue fields `owner`, `escalate_to`, `schedule_override`, `zero_silent`, `sla_hours`, `in_use` | Rules; System health → Report heartbeat | Owner and purpose per report |
| Department health reports | 39-skill-department-health | `business.ts` `departmentReport`; table `health_reports`; worker every Monday | Business health → Departments | Which departments first |

Limits for all of these are in Settings → Daily briefing → Health and accountability limits.

Existing installs: new skill documents are added on the next start; the updated briefing (02) and naming (03) skills replace the old ones only after Knowledge & Skills → Reset (or edit them in the app).
