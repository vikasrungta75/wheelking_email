/**
 * Recognises the system-generated report emails from their subject.
 *
 * The TMS sends the same kinds of report many times a day with different counts, teams, people, dates and
 * trucks in the subject ("(M & M) - TEAM7 Waiting Time Alert. Count: 2 - RESPONSE REQUIRED"). We pull those
 * variable parts out as fields and what is left is the report family key ("Waiting Time Alert").
 */
export interface SubjectFields {
	key: string;
	count: number | null;
	team: string | null;
	division: string | null;
	person: string | null;
	branch: string | null;
	responseRequired: boolean;
}

/** Reports addressed to one person: [pattern, the person's group, the subject with the person taken out] */
const PERSON_PATTERNS: [RegExp, number, (m: RegExpMatchArray) => string][] = [
	[/^(Pre\/post trip inspection not completed|Trip Pay Miles Comparison|Weekly Miles Report|Trip without Probill Assigned) of (.+?)(?=\s*-\s*\d|\s*-\s*Count|\.\s*Trip Completed|\s*-\s*RESPONSE|$)/i, 2, (m) => `${m[1]} of <person>`],
	[/^POD not Uploaded Report - (?!Consolidated)(.+?)(?=\s*-\s*RESPONSE|$)/i, 1, () => 'POD not Uploaded Report - <person>'],
	[/^Zone Mismatching Orders Entered By (.+?)(?=\.|\s+-|$)/i, 1, () => 'Zone Mismatching Orders Entered By <person>'],
	[/^Weekly Sales Report - (.+?)(?=\.\s|\s+-|$)/i, 1, () => 'Weekly Sales Report - <person>'],
	[/^(?!TEAM)(.+?)\.?\s+Contract Not Closed/i, 1, () => '<person> Contract Not Closed'],
	[/^(?!TEAM|\(|M&M|WK )([A-Z][A-Z .']+?)\s+(Late Loads for (?:Delivery|Pickup))/, 1, (m) => m[2]],
];

export function parseSubject(subjectIn: string): SubjectFields {
	let s = (subjectIn || '').replace(/^((re|fw|fwd)\s*:\s*)+/i, '').trim();
	const responseRequired = /response\s*requir/i.test(s);
	let count: number | null = null;
	const cm = s.match(/(?:\bcount|total count|pending count)\s*[:=-]?\s*(\d+)/i);
	if (cm) count = Number(cm[1]);

	let division: string | null = null;
	if (/\(\s*M\s*&\s*M\s*\)|\bM\s*&\s*M\b/i.test(s)) division = 'M&M';
	else if (/WK Division/i.test(s)) division = 'WK';
	const dm = s.match(/\((Mexico|USA|Canada) Division\)/i) || s.match(/ - (Canada|USA|Mexico)\s*\./i);
	if (dm) division = dm[1];

	let team: string | null = null;
	const tm = s.match(/\bteam\s*#?\s*(\d+|M\s*&\s*M)\s*(\(([AB])\))?/i);
	if (tm) team = `TEAM ${tm[1].replace(/\s/g, '').toUpperCase()}${tm[3] ? ` (${tm[3].toUpperCase()})` : ''}`;

	let person: string | null = null;
	const dispatcher = s.match(/Dispatcher\s*:\s*(.+?)(?=\s*-\s*RESPONSE|\.\s|\.?$)/i);
	if (dispatcher) person = dispatcher[1].trim();
	const arranged = s.match(/(?:Arranged By\s*:?|Planner\s*:)\s*(.+?)(?=\s*-\s*RESPONSE|\.\s|\.?$)/i);
	if (arranged) person = arranged[1].trim();
	for (const [re, group, rest] of PERSON_PATTERNS) {
		const m = s.match(re);
		if (m) {
			person = m[group].trim();
			s = s.replace(re, rest(m));
			break;
		}
	}
	let branch: string | null = null;
	const bm = s.match(/Summary - ([A-Z][A-Z ]+?) from/);
	if (bm) { branch = bm[1].trim(); s = s.replace(bm[1], '<branch>'); }
	const catm = s.match(/Category:\s*##\s*(.+?)\s*##/i);
	if (catm) branch = catm[1].trim();

	let k = s
		.replace(/\s*-?\s*response\s*requir.*$/i, '')
		.replace(/\(\s*M\s*&\s*M\s*\)\s*-?\s*/i, '')
		.replace(/\(\s*WK Division\s*\)\s*-?\s*/i, '')
		.replace(/\b(count|total count|pending count|order value|invoice value|total amount|total)\s*[:=-]?\s*[\d.,]+/gi, '')
		.replace(/^Alert\s*\d+\s*-\s*/i, '')
		.replace(/\b(truck|dispatcher|category|arranged by|planner|date|threshold|sch)\s*:.*$/i, '')
		.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}/g, '<month>')
		.replace(/\bteam\s*#?\s*(\d+|M\s*&\s*M)\s*(\([AB]\))?/gi, '')
		.replace(/\d{4}-\d\d-\d\d|\d\d-\d\d-\d{4}|\b[A-Z][a-z]{2} \d{1,2},? \d{4}/g, '<d>')
		.replace(/\d+(\.\d+)?/g, '#')
		.replace(/(\b[A-Z][A-Za-z]*\s){0,3}[A-Za-z]+\s*:\s*#/g, '')
		.replace(/\s+/g, ' ')
		.replace(/\(\s*\)/g, '')
		.trim()
		.replace(/^[\s.\-:(),]+|[\s.\-:(),#]+$/g, '')
		.replace(/\s+([.,])/g, '$1');
	if (dm) k = k.replace(/\((Mexico|USA|Canada) Division\)/i, '(<division>)').replace(/ - (Canada|USA|Mexico)\s*\.?$/i, '');
	k = k.replace(/\s*-\s*$/, '').replace(/\s{2,}/g, ' ').trim();
	return { key: k, count, team, division, person, branch, responseRequired };
}
