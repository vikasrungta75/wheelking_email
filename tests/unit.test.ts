import './_env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentWindow, dayIn, startOfDay, addDays, inWindow } from '../server/time';
import { normaliseVehicle, isRegistration, findVehicles, vehicleInText } from '../server/vehicles';
import { evidenceMatch, deadlineVisible } from '../server/pipeline/verify';
import { raise, higher, applyEscalation } from '../server/pipeline/rules';
import { monthRange, direction } from '../server/matrix';
import { validateExtraction } from '../server/pipeline/schema';
import { csv } from '../server/api/router';
import { redact, newPartOfReply } from '../server/mail/text';
import { defaults } from '../server/settings';

const ET = 'America/Toronto';
const PATTERNS = defaults().vehicles.patterns;

test('Ontario window: D and D-1 flip at Toronto midnight, not UTC midnight', () => {
	// 04:59 UTC on 8 Dec is 23:59 EST on 7 Dec
	const before = currentWindow(ET, 2, new Date('2026-12-08T04:59:00Z'));
	assert.deepEqual(before.days, ['2026-12-06', '2026-12-07']);
	// 05:01 UTC is 00:01 EST on 8 Dec
	const after = currentWindow(ET, 2, new Date('2026-12-08T05:01:00Z'));
	assert.deepEqual(after.days, ['2026-12-07', '2026-12-08']);
	assert.equal(after.startUtc.toISOString(), '2026-12-07T05:00:00.000Z');
	assert.equal(dayIn(new Date('2026-12-08T03:00:00Z'), ET), '2026-12-07');
	assert.ok(inWindow('2026-12-07', after) && !inWindow('2026-12-06', after));
	assert.equal(currentWindow(ET, 1, new Date('2026-12-08T05:01:00Z')).days.length, 1);
	// in summer Toronto is UTC-4
	assert.equal(currentWindow(ET, 2, new Date('2026-07-08T05:00:00Z')).startUtc.toISOString(), '2026-07-07T04:00:00.000Z');
});

test('day boundaries are DST-safe for zones that have DST', () => {
	// clocks go forward on 8 March 2026 and back on 1 November 2026 in Toronto
	assert.equal(startOfDay('2026-03-08', ET).toISOString(), '2026-03-08T05:00:00.000Z');
	assert.equal(startOfDay('2026-03-09', ET).toISOString(), '2026-03-09T04:00:00.000Z');
	assert.equal(startOfDay('2026-11-01', ET).toISOString(), '2026-11-01T04:00:00.000Z');
	assert.equal(startOfDay('2026-11-02', ET).toISOString(), '2026-11-02T05:00:00.000Z');
	assert.equal(startOfDay('2026-11-01', 'America/New_York').toISOString(), '2026-11-01T04:00:00.000Z');
	assert.equal(startOfDay('2026-11-02', 'America/New_York').toISOString(), '2026-11-02T05:00:00.000Z');
	assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('fleet numbers normalise: trucks, trailers and VINs', () => {
	assert.equal(normaliseVehicle('Unit #4512'), 'TRK-4512');
	assert.equal(normaliseVehicle('truck 4512'), 'TRK-4512');
	assert.equal(normaliseVehicle('TRL# 53012'), 'TRL-53012');
	assert.equal(normaliseVehicle('trk4512'), 'TRK-4512');
	assert.ok(isRegistration('TRK-4512', PATTERNS));
	assert.ok(isRegistration('1FUJGLDR5CLBP8834', PATTERNS));
	assert.ok(!isRegistration('INV20261234', PATTERNS));
	assert.deepEqual(findVehicles('Unit #4518 and trailer 53012 were late; the unit price on invoice INV-2026-1234 is wrong. VIN 1FUJGLDR5CLBP8834.', PATTERNS).sort(), ['1FUJGLDR5CLBP8834', 'TRK-4518', 'TRL-53012']);
	assert.ok(vehicleInText('TRK-4512', 'Load 88231 | Northwind | 4512 | 08:00'));
	assert.ok(!vehicleInText('TRK-4512', 'unit 4599 was late'));
});

test('evidence must appear in the email', () => {
	const src = 'Hi team,\nThe load for the Laredo - Dallas lane has not reached the warehouse even after 2 days.\nRegards';
	assert.ok(evidenceMatch('has not reached the warehouse even after 2 days', src).match);
	assert.ok(evidenceMatch('load for the Laredo - Dallas lane ... even after 2 days', src).match);
	assert.ok(!evidenceMatch('the driver was drunk and abusive', src).match);
	assert.ok(deadlineVisible('2026-12-09', 'please deliver by 9th Dec'));
	assert.ok(!deadlineVisible('2026-12-09', 'please deliver soon'));
});

test('escalation raises one level, never above Critical', () => {
	assert.equal(raise('Medium'), 'High');
	assert.equal(raise('Critical'), 'Critical');
	assert.equal(higher('Low', 'High'), 'High');
	assert.equal(applyEscalation('High', [{ rule: 'key_account', detail: '' }, { rule: 'followup', detail: '' }]), 'Critical');
	assert.equal(applyEscalation('Low', []), 'Low');
});

test('matrix range is capped at 12 months and the trend chip is computed', () => {
	assert.equal(monthRange('2020-01', '2026-12').length, 12);
	assert.equal(monthRange('2026-10', '2026-12').length, 3);
	assert.equal(direction([5, 5, 5, 1, 1, 1], 3, 0.8, 1.2).status, 'Improving');
	assert.equal(direction([1, 1, 1, 5, 5, 5], 3, 0.8, 1.2).status, 'Worsening');
	assert.equal(direction([2, 2, 2, 2, 2, 2], 3, 0.8, 1.2).status, 'Stable');
});

test('extraction validation rejects malformed output', () => {
	assert.deepEqual(validateExtraction({ has_issue: false, issues: [], working: [] }, ['Other'], ['Operations']), []);
	assert.ok(validateExtraction({ has_issue: 'yes', issues: {} }, ['Other'], ['Operations']).length >= 2);
	assert.ok(validateExtraction({ has_issue: true, issues: [{ title: 'x', category: 'Nope' }], working: [] }, ['Other'], ['Operations']).length > 0);
});

test('CSV export guards against formula injection', () => {
	const out = csv([{ a: '=HYPERLINK("x")', b: 'plain' }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]);
	assert.ok(out.includes(`"'=HYPERLINK(""x"")"`));
});

test('sensitive numbers are redacted before the model sees them; quoted history is dropped', () => {
	const r = redact('Card 4111 1111 1111 1111, SSN 123-45-6789, SIN: 046 454 286, routing number 021000021, password: hunter2. Transit time is 2 days.');
	assert.ok(!r.includes('4111 1111') && !r.includes('123-45-6789') && !r.includes('046 454 286') && !r.includes('021000021') && !r.includes('hunter2'));
	assert.ok(r.includes('Transit time is 2 days'), 'ordinary logistics words survive');
	assert.equal(newPartOfReply('Still waiting.\n\nOn Mon, someone wrote:\n> old text').trim(), 'Still waiting.');
});
