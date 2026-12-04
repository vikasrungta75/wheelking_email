---
slug: data-quality
kind: skill
title: S05 Data quality in the reports
used_for: digest, health, reading
---
Bad data makes ETAs, KPIs and alerts unreliable. Watch for:
- Placeholders: "undefined", "-", "N/A", empty cells in columns that should be filled (truck category, driver, location).
- ETA inputs missing: "Driver HOS not Available", "Location Coordinates not found" in late-load reports.
- Impossible values: hours since delivery above 2,000; idle days above 365; negative miles.
- List cut: subject count larger than the lines listed (S01).
- Clock changes: a report arriving one hour later from one day on (daylight saving); trend charts must use one time zone (Settings → General).

Each report gets a data quality score (share of lines without problems). Write up the worst reports and the field at fault, and who owns that data (TMS, Samsara, BVD, MIR) when known.

Evidence: 51% of truck-out-of-yard alerts have "Category: undefined"; 24% of late-delivery lines lack driver HOS; one POD line showed 466,781 hours since delivery.

Open questions: owners of truck category, driver HOS and GPS data; normal value ranges.
