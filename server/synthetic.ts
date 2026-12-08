/**
 * Synthetic, fictional data for the golden evaluation set, the demo and the tests (spec §7: no real Wheel King
 * email content in code, tests, fixtures or screenshots). Companies use the reserved .example domain.
 */
export const CUSTOMERS = [
	{ name: 'Northwind Foods Inc', aliases: ['Northwind Foods', 'Northwind'], email_domains: ['northwind-foods.example'], key_account: true },
	{ name: 'Great Lakes Auto Parts', aliases: ['GL Auto Parts', 'GLAP'], email_domains: ['glautoparts.example'], key_account: true },
	{ name: 'Maple Ridge Paper Co', aliases: ['Maple Ridge Paper'], email_domains: ['mapleridgepaper.example'], key_account: false },
	{ name: 'Sonora Fresh Produce', aliases: ['Sonora Fresh'], email_domains: ['sonorafresh.example'], key_account: false },
	{ name: 'Prairie Steel Supply', aliases: ['Prairie Steel'], email_domains: ['prairiesteel.example'], key_account: true },
	{ name: 'Bluewater Beverages', aliases: ['Bluewater Bev'], email_domains: ['bluewaterbev.example'], key_account: false },
	{ name: 'Laurentian Packaging Ltd', aliases: ['Laurentian Packaging'], email_domains: ['laurentianpack.example'], key_account: false },
	{ name: 'Rio Bravo Plastics', aliases: ['Rio Bravo'], email_domains: ['riobravoplastics.example'], key_account: false },
	{ name: 'Cascade Home Goods', aliases: ['Cascade Home'], email_domains: ['cascadehome.example'], key_account: false },
	{ name: 'Huron Pharma Distribution', aliases: ['Huron Pharma'], email_domains: ['huronpharma.example'], key_account: false },
];
/** Fleet numbers in their normalised form (see server/vehicles.ts). */
export const VEHICLES = ['TRK-4512', 'TRK-4518', 'TRK-4527', 'TRK-4533', 'TRK-4541', 'TRK-4560', 'TRK-4572', 'TRK-4589', 'TRK-4603', 'TRK-4611', 'TRL-53012', 'TRL-53044', 'TRL-53071', 'TRL-53108', 'TRL-48215', 'TRL-48230'];
/** Equipment on loads hauled by partner carriers. */
export const MARKET_VEHICLES = ['TRK-9021', 'TRK-9037'];
export const PARTIES = [
	{ name: 'Mike Kowalski', type: 'driver', aliases: ['Mike K'], department: 'Operations' },
	{ name: 'Jasvir Dhillon', type: 'driver', aliases: ['Jasvir'], department: 'Operations' },
	{ name: 'Luis Hernandez', type: 'driver', aliases: ['Luis'], department: 'Operations' },
	{ name: 'Darnell Brooks', type: 'driver', aliases: ['Darnell'], department: 'Operations' },
	{ name: 'Marc Tremblay', type: 'driver', aliases: ['Marc'], department: 'Operations' },
	{ name: 'Sarah Mitchell', type: 'employee', aliases: ['Sarah'], department: 'Operations' },
	{ name: 'Kevin Chen', type: 'employee', aliases: ['Kevin'], department: 'Finance & Billing' },
	{ name: 'Ana Ruiz', type: 'employee', aliases: ['Ana'], department: 'Customer Service' },
	{ name: 'Northern Star Carriers', type: 'vendor', aliases: ['Northern Star'], department: 'Vendor Management' },
	{ name: '401 Truck & Trailer Repair', type: 'vendor', aliases: ['401 Repair'], department: 'Vendor Management' },
];

export interface SynthEmail { subject: string; from: string; body: string; expected: { has_issue: boolean; issues: { category: string; criticality: string }[]; working: string[] } }

/** How the fleet number is written in an email: "truck 4512", "Unit #4518", "trailer 53012". */
const spoken = (v: string, r: () => number) => {
	const id = v.replace(/^(TRK|TRL)-/, '');
	const word = v.startsWith('TRL') ? pick(['trailer', 'Trailer', 'TRL#'], r) : pick(['truck', 'Truck', 'Unit #', 'unit'], r);
	return word.endsWith('#') ? `${word}${id}` : `${word} ${id}`;
};
const CITIES = ['Mississauga', 'Brampton', 'Montreal', 'Calgary', 'Winnipeg', 'Detroit', 'Chicago', 'Laredo', 'Dallas', 'Monterrey'];
const BORDERS = ['Ambassador Bridge', 'Blue Water Bridge', 'Peace Bridge', 'Laredo World Trade Bridge', 'Lacolle crossing'];

type T = (r: () => number) => SynthEmail;
const pick = <X,>(a: X[], r: () => number) => a[Math.floor(r() * a.length)];
const trucks = VEHICLES.filter((v) => v.startsWith('TRK'));
const trailers = VEHICLES.filter((v) => v.startsWith('TRL'));
const load = (r: () => number) => String(88000 + Math.floor(r() * 900));

export const TEMPLATES: Record<string, T> = {
	delay_critical: (r) => { const c = pick(CUSTOMERS, r), v = pick(trucks, r), city = pick(CITIES, r); return { subject: `URGENT: load not received at ${city} plant`, from: `receiving@${c.email_domains[0]}`, body: `Hi team,\n\nOur load on ${spoken(v, r)} was due at our ${city} plant last night. It has still not arrived and our production line will shut down by 2 pm today if it does not get here. Send me the exact ETA right away.\n\nReceiving, ${c.name}`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'Critical' }], working: [] } }; },
	delay_high: (r) => { const c = pick(CUSTOMERS, r), v = pick(trucks, r); return { subject: `Late again - ${c.aliases[0] || c.name}`, from: `logistics@${c.email_domains[0]}`, body: `Hi,\n\n${spoken(v, r)} missed the 10 am delivery appointment today. This is the second late delivery this week. Please confirm the new arrival time and what went wrong.\n\nThanks`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }], working: [] } }; },
	missed_pickup: (r) => { const c = pick(CUSTOMERS, r), city = pick(CITIES, r); return { subject: `Pickup missed at ${city}`, from: `shipping@${c.email_domains[0]}`, body: `Team,\n\nNo truck showed up for the 7 am pickup at our ${city} DC. The freight is staged on the dock. Please get a truck here today.\n\nShipping desk`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }], working: [] } }; },
	border_hold: (r) => { const v = pick(trucks, r), b = pick(BORDERS, r), c = pick(CUSTOMERS, r); return { subject: `Truck held at ${b}`, from: 'border.desk@wheelking-ops.example', body: `${spoken(v, r)} hauling for ${c.name} is held at the ${b} for a secondary inspection. The PAPS on the manifest does not match the BOL. Customs broker needs the corrected paperwork within the hour or the load misses its appointment.`, expected: { has_issue: true, issues: [{ category: 'Compliance / Legal / Regulatory', criticality: 'Critical' }], working: [] } }; },
	breakdown: (r) => { const v = pick(trucks, r), d = pick(PARTIES.filter((p) => p.type === 'driver'), r), city = pick(CITIES, r); return { subject: `${spoken(v, r)} broke down near ${city}`, from: 'dispatch@wheelking-ops.example', body: `Driver ${d.name} reports that ${spoken(v, r)} broke down on the highway 25 miles before ${city} with a turbo failure. Load is secure. We need road service or a replacement tractor by this evening.`, expected: { has_issue: true, issues: [{ category: 'Breakdown / Vehicle Issue', criticality: 'High' }], working: [] } }; },
	tire: (r) => { const v = pick(trailers, r); return { subject: `Blown tire ${spoken(v, r)}`, from: 'fleet.desk@wheelking-ops.example', body: `${spoken(v, r)} had a blown tire on the 401 near exit 320. Driver is on the shoulder. Please send road service. No cargo damage.`, expected: { has_issue: true, issues: [{ category: 'Breakdown / Vehicle Issue', criticality: 'High' }], working: [] } }; },
	accident: (r) => { const v = pick(trucks, r), d = pick(PARTIES.filter((p) => p.type === 'driver'), r); return { subject: `Accident - ${spoken(v, r)}`, from: 'safety@wheelking-ops.example', body: `${spoken(v, r)} was involved in an accident at 4:30 am. Driver ${d.name} has minor injuries and was taken to hospital. The trailer is on its side and part of the cargo is damaged. State police are on scene.`, expected: { has_issue: true, issues: [{ category: 'Accident / Damage / Theft', criticality: 'Critical' }], working: [] } }; },
	theft: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Shortage on delivery - seal broken', from: `receiving@${c.email_domains[0]}`, body: `The load arrived today with the seal broken and 18 cases missing. This looks like theft in transit. We are holding the trailer and need your team here.`, expected: { has_issue: true, issues: [{ category: 'Accident / Damage / Theft', criticality: 'Critical' }], working: [] } }; },
	damage: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Damaged freight received', from: `receiving@${c.email_domains[0]}`, body: `6 drums were received damaged and leaking at unloading and noted as OS&D on the BOL. Photos attached. Please open the claim and confirm next steps.`, expected: { has_issue: true, issues: [{ category: 'Accident / Damage / Theft', criticality: 'High' }], working: [] } }; },
	payment_block: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Payments on hold', from: `ap@${c.email_domains[0]}`, body: `Hello,\n\nAll payments to you are on hold because of the dispute on the October detention charges of $68,400. Please resolve this with our controller this week.`, expected: { has_issue: true, issues: [{ category: 'Billing & Payment', criticality: 'High' }], working: [] } }; },
	invoice_query: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Invoice mismatch', from: `ap@${c.email_domains[0]}`, body: `Invoice 1182 shows an incorrect rate for the Laredo lane. Please send a corrected copy so we can process it.`, expected: { has_issue: true, issues: [{ category: 'Billing & Payment', criticality: 'Medium' }], working: [] } }; },
	pod_missing: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'PODs pending for last week', from: `ap@${c.email_domains[0]}`, body: `The POD is not received for 4 deliveries completed last week. We cannot pay your invoices without them. Please send them as soon as possible.`, expected: { has_issue: true, issues: [{ category: 'Documentation / POD', criticality: 'Medium' }], working: [] } }; },
	carta_porte: (r) => { const v = pick(trucks, r); return { subject: `Carta Porte missing - ${spoken(v, r)}`, from: 'border.desk@wheelking-ops.example', body: `${spoken(v, r)} is due at the Laredo crossing tonight and the Carta Porte is still missing for load ${load(r)}. Please get it from the shipper before 8 pm or the truck cannot cross.`, expected: { has_issue: true, issues: [{ category: 'Documentation / POD', criticality: 'High' }], working: [] } }; },
	driver_behaviour: (r) => { const c = pick(CUSTOMERS, r), d = pick(PARTIES.filter((p) => p.type === 'driver'), r); return { subject: 'Complaint about your driver', from: `security@${c.email_domains[0]}`, body: `Your driver ${d.name} was rude to our security staff at the gate and refused to follow the check-in process. Please take action and confirm.`, expected: { has_issue: true, issues: [{ category: 'Driver Behaviour', criticality: 'High' }], working: [] } }; },
	escalation: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Escalation - repeated service failures', from: `vp.supplychain@${c.email_domains[0]}`, body: `After three failures this month I am escalating this to our CEO. If service does not improve by the end of the month we will terminate the contract and move the lane to another carrier.`, expected: { has_issue: true, issues: [{ category: 'Customer Complaint / Escalation', criticality: 'Critical' }], working: [] } }; },
	complaint: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Poor service on the Chicago lane', from: `logistics@${c.email_domains[0]}`, body: `We are not happy with the service on the Chicago lane. Trucks check in late and tracking updates are missing. Please call us to discuss a fix.`, expected: { has_issue: true, issues: [{ category: 'Customer Complaint / Escalation', criticality: 'High' }], working: [] } }; },
	vendor: (r) => { const v = pick(PARTIES.filter((p) => p.type === 'vendor'), r); return { subject: 'Partner carrier no-show', from: 'carrier.desk@wheelking-ops.example', body: `${v.name} did not cover the Dallas load as committed and the carrier did not show at pickup. Please follow up with the partner carrier and find another truck.`, expected: { has_issue: true, issues: [{ category: 'Vendor / Partner Carrier', criticality: 'Medium' }], working: [] } }; },
	oos: (r) => { const v = pick(trucks, r); return { subject: `${spoken(v, r)} placed out of service`, from: 'safety@wheelking-ops.example', body: `${spoken(v, r)} was placed out of service at the weigh station after a roadside inspection found a brake defect. The driver cannot move until it is repaired. We need a mobile mechanic today.`, expected: { has_issue: true, issues: [{ category: 'Compliance / Legal / Regulatory', criticality: 'Critical' }], working: [] } }; },
	legal: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Legal notice', from: `legal@${c.email_domains[0]}`, body: `Please find our legal notice for recovery of losses from the damaged shipment of August. Reply within 15 days.`, expected: { has_issue: true, issues: [{ category: 'Compliance / Legal / Regulatory', criticality: 'Critical' }], working: [] } }; },
	multi: (r) => { const c = pick(CUSTOMERS, r), v = pick(trucks, r); return { subject: 'Two problems on yesterday\'s load', from: `logistics@${c.email_domains[0]}`, body: `Hi,\n\n${spoken(v, r)} arrived 5 hours late and missed the unloading appointment. Also invoice 2290 has the wrong rate and we cannot pay it as billed.\n\nPlease look into both.`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }, { category: 'Billing & Payment', criticality: 'High' }], working: [] } }; },
	polite_problem: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Tracking update', from: `logistics@${c.email_domains[0]}`, body: `Thanks for the update and your help. However the truck has still not reached our Winnipeg warehouse and it was due this morning. Please check urgently.`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }], working: [] } }; },
	// system-generated reports, as received by reports@
	report_late: (r) => { const c = pick(CUSTOMERS, r), v = pick(trucks, r); return { subject: 'Daily late delivery exception report', from: 'noreply@tms.example', body: `Late delivery exceptions, previous day\nLoad | Customer | Unit | Appointment | Arrived | Late by\n${load(r)} | ${c.name} | ${v.replace('TRK-', '')} | 08:00 | 14:35 | 6 h 35 min\nTotal exceptions: 1`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }], working: [] } }; },
	report_reefer: (r) => { const v = pick(trailers, r); return { subject: 'Reefer temperature exceptions', from: 'noreply@telematics.example', body: `Reefer temperature alerts, last 24 hours\nTrailer ${v.replace('TRL-', '')} | Setpoint 34F | Actual 47F for 3 h 10 min | Load ${load(r)}\nAll other reefers within tolerance.`, expected: { has_issue: true, issues: [{ category: 'Accident / Damage / Theft', criticality: 'High' }], working: [] } }; },
	report_hos: (r) => { const d = pick(PARTIES.filter((p) => p.type === 'driver'), r), v = pick(trucks, r); return { subject: 'ELD hours of service violations', from: 'noreply@eld.example', body: `HOS violations detected\nDriver: ${d.name} | Unit ${v.replace('TRK-', '')} | 11-hour driving limit exceeded by 1 h 20 min | Yesterday\nPlease review and correct the logs.`, expected: { has_issue: true, issues: [{ category: 'Compliance / Legal / Regulatory', criticality: 'High' }], working: [] } }; },
	report_clean: () => ({ subject: 'Daily late delivery exception report', from: 'noreply@tms.example', body: 'Late delivery exceptions, previous day\nNo exceptions. 142 of 142 deliveries on time.', expected: { has_issue: false, issues: [], working: [] } }),
	report_summary: () => ({ subject: 'Weekly fuel summary', from: 'noreply@fuelcard.example', body: 'Fleet fuel summary for the week\nGallons: 48,220 | Average MPG: 6.9 | Cost per mile: $0.71\nAll units within normal range.', expected: { has_issue: false, issues: [], working: [] } }),
	thanks: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Delivery at Mississauga', from: `receiving@${c.email_domains[0]}`, body: `All 24 pallets received in perfect condition and delivered on time. Thank you for the excellent service, please pass our appreciation to the driver.`, expected: { has_issue: false, issues: [], working: ['positive_feedback', 'sla_met'] } }; },
	resolved: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Shortage claim', from: `quality@${c.email_domains[0]}`, body: `We confirm the issue is resolved. The balance cases were delivered this morning and the claim is closed on our side.`, expected: { has_issue: false, issues: [], working: ['resolved_confirmed'] } }; },
	clean: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Urgent extra truck', from: `shipping@${c.email_domains[0]}`, body: `Thank you for the quick turnaround on the extra truck request. It was at our dock within two hours and handled well.`, expected: { has_issue: false, issues: [], working: ['clean_handling', 'positive_feedback'] } }; },
	fyi: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Plant closed on Monday', from: `admin@${c.email_domains[0]}`, body: `Hi team, please note our plant will be closed on Monday for maintenance. Regards.`, expected: { has_issue: false, issues: [], working: [] } }; },
	newsletter: () => ({ subject: 'Monthly freight newsletter', from: 'news@freightweekly.example', body: 'Read the latest on diesel prices, toll changes and fleet technology. Unsubscribe at any time.', expected: { has_issue: false, issues: [], working: [] } }),
	polite_ack: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Schedule for next week', from: `logistics@${c.email_domains[0]}`, body: `Thanks for sending the schedule. Noted.`, expected: { has_issue: false, issues: [], working: [] } }; },
	internal_chatter: () => ({ subject: 'Lunch order', from: 'sarah.mitchell@wheelking-ops.example', body: 'Hi all, ordering lunch for the team meeting at 1 pm. Reply with your choice.', expected: { has_issue: false, issues: [], working: [] } }),
};

/** Deterministic pseudo-random numbers, so generated data is the same every time. */
export function rng(seed: number) {
	let s = seed >>> 0;
	return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

export function goldenSet(): { name: string; email: { subject: string; from: string; body: string }; expected: SynthEmail['expected'] }[] {
	const r = rng(42);
	const out: any[] = [];
	const keys = Object.keys(TEMPLATES);
	for (let round = 0; round < 3; round++) {
		for (const k of keys) {
			if (out.length >= 72) break;
			if (round === 2 && ['newsletter', 'internal_chatter', 'fyi'].includes(k)) continue;
			const e = TEMPLATES[k](r);
			out.push({ name: `${k} #${round + 1}`, email: { subject: e.subject, from: e.from, body: e.body }, expected: e.expected });
		}
	}
	return out;
}
