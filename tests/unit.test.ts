import './_env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentWindow, dayIn, startOfDay, addDays, inWindow } from '../server/time';
import { normaliseVehicle, isRegistration, findVehicles } from '../server/vehicles';
import { evidenceMatch, deadlineVisible } from '../server/pipeline/verify';
import { raise, higher, applyEscalation } from '../server/pipeline/rules';
import { monthRange, direction } from '../server/matrix';
import { validateExtraction } from '../server/pipeline/schema';
import { csv } from '../server/api/router';
import { redact, newPartOfReply } from '../server/mail/text';
import { defaults } from '../server/settings';

const IST = 'Asia/Kolkata';
const PATTERNS = defaults().vehicles.patterns;

test('IST window: D and D-1 flip at IST midnight, not UTC midnight', () => {
	// 18:29 UTC on 7 Dec is 23:59 IST on 7 Dec
	const before = currentWindow(IST, 2, new Date('2026-12-07T18:29:00Z'));
	assert.deepEqual(before.days, ['2026-12-06', '2026-12-07']);
	// 18:31 UTC is 00:01 IST on 8 Dec
	const after = currentWindow(IST, 2, new Date('2026-12-07T18:31:00Z'));
	assert.deepEqual(after.days, ['2026-12-07', '2026-12-08']);
	assert.equal(after.startUtc.toISOString(), '2026-12-06T18:30:00.000Z');
	assert.equal(dayIn(new Date('2026-12-07T18:45:00Z'), IST), '2026-12-08');
	assert.ok(inWindow('2026-12-07', after) && !inWindow('2026-12-06', after));
	assert.equal(currentWindow(IST, 1, new Date('2026-12-07T18:31:00Z')).days.length, 1);
});

test('day boundaries are DST-safe for zones that have DST', () => {
	assert.equal(startOfDay('2026-03-29', 'Europe/London').toISOString(), '2026-03-29T00:00:00.000Z');
	assert.equal(startOfDay('2026-03-30', 'Europe/London').toISOString(), '2026-03-29T23:00:00.000Z');
	assert.equal(startOfDay('2026-11-01', 'America/New_York').toISOString(), '2026-11-01T04:00:00.000Z');
	assert.equal(startOfDay('2026-11-02', 'America/New_York').toISOString(), '2026-11-02T05:00:00.000Z');
	assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('vehicle numbers normalise, including BH series', () => {
	assert.equal(normaliseVehicle('mh-12 ab 1234'), 'MH12AB1234');
	assert.ok(isRegistration('MH12AB1234', PATTERNS));
	assert.ok(isRegistration('22BH1234AA', PATTERNS));
	assert.ok(!isRegistration('INV20261234', PATTERNS));
	assert.deepEqual(findVehicles('Truck MH 12 AB 1234 and 22 BH 1234 AA were late; invoice INV-2026-1234.', PATTERNS).sort(), ['22BH1234AA', 'MH12AB1234']);
});

test('evidence must appear in the email', () => {
	const src = 'Dear team,\nThe consignment for lane Pune - Chennai has not reached the warehouse even after 2 days.\nRegards';
	assert.ok(evidenceMatch('has not reached the warehouse even after 2 days', src).match);
	assert.ok(evidenceMatch('consignment for lane Pune - Chennai ... even after 2 days', src).match);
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
	const r = redact('Card 4111 1111 1111 1111, PAN ABCDE1234F, password: hunter2');
	assert.ok(!r.includes('4111 1111') && !r.includes('ABCDE1234F') && !r.includes('hunter2'));
	assert.equal(newPartOfReply('Still waiting.\n\nOn Mon, someone wrote:\n> old text').trim(), 'Still waiting.');
});
