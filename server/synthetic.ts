/**
 * Synthetic, fictional data for the golden evaluation set, the demo and the tests (spec §7: no real Wheel King
 * email content in code, tests, fixtures or screenshots). Companies use the reserved .example domain.
 */
export const CUSTOMERS = [
	{ name: 'Sahyadri Auto Components Pvt Ltd', aliases: ['Sahyadri Auto', 'SACPL'], email_domains: ['sahyadri-auto.example'], key_account: true },
	{ name: 'Deccan Agro Foods', aliases: ['Deccan Agro'], email_domains: ['deccanagro.example'], key_account: false },
	{ name: 'Narmada Steel Tubes Ltd', aliases: ['Narmada Steel', 'NSTL'], email_domains: ['narmadasteel.example'], key_account: true },
	{ name: 'Konkan Packaging Industries', aliases: ['Konkan Packaging'], email_domains: ['konkanpack.example'], key_account: false },
	{ name: 'Shivam Pharma Distributors', aliases: ['Shivam Pharma'], email_domains: ['shivampharma.example'], key_account: false },
	{ name: 'Vindhya Cement Works', aliases: ['Vindhya Cement'], email_domains: ['vindhyacement.example'], key_account: false },
	{ name: 'Godavari Polymers Pvt Ltd', aliases: ['Godavari Polymers'], email_domains: ['godavaripoly.example'], key_account: false },
	{ name: 'Kaveri Beverages', aliases: ['Kaveri Bev'], email_domains: ['kaveribev.example'], key_account: false },
	{ name: 'Aravali Textiles', aliases: [], email_domains: ['aravalitex.example'], key_account: false },
	{ name: 'Satpura Tyres Pvt Ltd', aliases: ['Satpura Tyres'], email_domains: ['satpuratyres.example'], key_account: true },
];
export const VEHICLES = ['MH12AB1234', 'MH14CD5678', 'GJ01EF2345', 'KA05GH6789', 'TN09JK3456', 'RJ14LM7890', 'DL01NP4567', 'HR55QR8901', 'UP32ST2345', 'MH04UV6789', 'GJ06WX1357', 'KA01YZ2468', '22BH1234AA', '23BH5678BC', 'MH46AA9090', 'MP09BB1212'];
export const MARKET_VEHICLES = ['RJ27CA4411', 'UP78DE5522'];
export const PARTIES = [
	{ name: 'Ramesh Yadav', type: 'driver', aliases: ['Ramesh'], department: 'Operations' },
	{ name: 'Suresh Patil', type: 'driver', aliases: ['Suresh'], department: 'Operations' },
	{ name: 'Imran Shaikh', type: 'driver', aliases: ['Imran'], department: 'Operations' },
	{ name: 'Gurpreet Singh', type: 'driver', aliases: ['Gurpreet'], department: 'Operations' },
	{ name: 'Manoj Kumar', type: 'driver', aliases: ['Manoj'], department: 'Operations' },
	{ name: 'Priya Sharma', type: 'employee', aliases: ['Priya'], department: 'Operations' },
	{ name: 'Anil Mehta', type: 'employee', aliases: ['Anil'], department: 'Finance & Billing' },
	{ name: 'Kavita Rao', type: 'employee', aliases: ['Kavita'], department: 'Customer Service' },
	{ name: 'Shree Ganesh Transport', type: 'vendor', aliases: ['Ganesh Transport'], department: 'Vendor Management' },
	{ name: 'Balaji Roadlines', type: 'vendor', aliases: ['Balaji'], department: 'Vendor Management' },
];

export interface SynthEmail { subject: string; from: string; body: string; expected: { has_issue: boolean; issues: { category: string; criticality: string }[]; working: string[] } }

const spaced = (v: string) => (/BH/.test(v) ? `${v.slice(0, 2)} BH ${v.slice(4, 8)} ${v.slice(8)}` : `${v.slice(0, 2)} ${v.slice(2, 4)} ${v.slice(4, v.length - 4)} ${v.slice(-4)}`);
const CITIES = ['Pune', 'Nashik', 'Ahmedabad', 'Bengaluru', 'Chennai', 'Jaipur', 'Indore', 'Nagpur', 'Hyderabad', 'Surat'];

type T = (r: () => number) => SynthEmail;
const pick = <X,>(a: X[], r: () => number) => a[Math.floor(r() * a.length)];

export const TEMPLATES: Record<string, T> = {
	delay_critical: (r) => { const c = pick(CUSTOMERS, r), v = pick(VEHICLES, r), city = pick(CITIES, r); return { subject: `URGENT: material not received at ${city} plant`, from: `stores@${c.email_domains[0]}`, body: `Dear team,\n\nOur consignment on vehicle ${spaced(v)} was due at our ${city} plant yesterday evening. It has still not reached and our production line will stop by 2 pm today if it does not arrive. Please share the exact ETA immediately.\n\nRegards,\nStores, ${c.name}`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'Critical' }], working: [] } }; },
	delay_high: (r) => { const c = pick(CUSTOMERS, r), v = pick(VEHICLES, r); return { subject: `Delivery delayed again - ${c.aliases[0] || c.name}`, from: `logistics@${c.email_domains[0]}`, body: `Hi,\n\nThe truck ${spaced(v)} missed the 10 am delivery slot today. This is the second delay this week and it breaches the agreed TAT. Please confirm the revised arrival time and the reason.\n\nThanks`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }], working: [] } }; },
	missed_pickup: (r) => { const c = pick(CUSTOMERS, r), city = pick(CITIES, r); return { subject: `Pickup not done at ${city}`, from: `dispatch@${c.email_domains[0]}`, body: `Team,\n\nNo vehicle reported for the pickup scheduled at our ${city} warehouse this morning. Material is ready and waiting. Please arrange a vehicle today.\n\nDispatch desk`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }], working: [] } }; },
	breakdown: (r) => { const v = pick(VEHICLES, r), d = pick(PARTIES.filter((p) => p.type === 'driver'), r), city = pick(CITIES, r); return { subject: `Vehicle ${spaced(v)} breakdown near ${city}`, from: 'control.room@wheelking-ops.example', body: `Driver ${d.name} reports that ${spaced(v)} broke down on the highway 40 km before ${city} with a clutch failure. Load is safe. We need a mechanic or a replacement vehicle by evening.`, expected: { has_issue: true, issues: [{ category: 'Breakdown / Vehicle Issue', criticality: 'High' }], working: [] } }; },
	tyre: (r) => { const v = pick(VEHICLES, r); return { subject: `Tyre burst ${spaced(v)}`, from: 'fleet.desk@wheelking-ops.example', body: `${spaced(v)} had a tyre burst near the toll plaza. Spare is also damaged. Please send the tyre van. No cargo damage.`, expected: { has_issue: true, issues: [{ category: 'Breakdown / Vehicle Issue', criticality: 'High' }], working: [] } }; },
	accident: (r) => { const v = pick(VEHICLES, r), d = pick(PARTIES.filter((p) => p.type === 'driver'), r); return { subject: `Accident - ${spaced(v)}`, from: 'control.room@wheelking-ops.example', body: `Vehicle ${spaced(v)} met with an accident at 4:30 am. Driver ${d.name} has minor injuries and is at the district hospital. The trailer is overturned and the cargo is partly damaged. Police have registered the case.`, expected: { has_issue: true, issues: [{ category: 'Accident / Damage / Theft', criticality: 'Critical' }], working: [] } }; },
	theft: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Shortage on delivery - seal broken', from: `quality@${c.email_domains[0]}`, body: `We received the consignment today with the seal broken and 18 cartons missing. This looks like pilferage in transit. We are holding the vehicle and need your team on site.`, expected: { has_issue: true, issues: [{ category: 'Accident / Damage / Theft', criticality: 'Critical' }], working: [] } }; },
	damage: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Damaged goods received', from: `stores@${c.email_domains[0]}`, body: `6 drums were received damaged and leaking at unloading. Photos attached. Please raise the claim and confirm how you will compensate.`, expected: { has_issue: true, issues: [{ category: 'Accident / Damage / Theft', criticality: 'High' }], working: [] } }; },
	payment_block: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Payment on hold', from: `accounts@${c.email_domains[0]}`, body: `Dear Sir,\n\nAll payments to you are on hold because of the dispute on the October debit note of Rs 6.8 lakh. Please resolve this with our finance head this week.`, expected: { has_issue: true, issues: [{ category: 'Billing & Payment', criticality: 'High' }], working: [] } }; },
	invoice_query: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Invoice mismatch', from: `ap@${c.email_domains[0]}`, body: `Invoice 1182 shows an incorrect rate for the Nagpur lane. Please send a corrected copy so we can process it.`, expected: { has_issue: true, issues: [{ category: 'Billing & Payment', criticality: 'Medium' }], working: [] } }; },
	pod_missing: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'POD pending for last week deliveries', from: `accounts@${c.email_domains[0]}`, body: `The POD is not received for 4 deliveries completed last week. We cannot clear your bills without them. Please share at the earliest.`, expected: { has_issue: true, issues: [{ category: 'Documentation / POD', criticality: 'Medium' }], working: [] } }; },
	eway: (r) => { const v = pick(VEHICLES, r); return { subject: `E-way bill expiring - ${spaced(v)}`, from: 'compliance@wheelking-ops.example', body: `The e-way bill for ${spaced(v)} expires tonight and the vehicle is still 300 km from destination. Please extend it before midnight to avoid a penalty.`, expected: { has_issue: true, issues: [{ category: 'Documentation / POD', criticality: 'High' }], working: [] } }; },
	driver_behaviour: (r) => { const c = pick(CUSTOMERS, r), d = pick(PARTIES.filter((p) => p.type === 'driver'), r); return { subject: 'Complaint about your driver', from: `security@${c.email_domains[0]}`, body: `Your driver ${d.name} was rude to our security staff at the gate and refused to follow the reporting process. Please take action and confirm.`, expected: { has_issue: true, issues: [{ category: 'Driver Behaviour', criticality: 'High' }], working: [] } }; },
	escalation: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Escalation - repeated service failures', from: `vp.supplychain@${c.email_domains[0]}`, body: `After three failures this month I am escalating this to our MD. If service does not improve by the end of this month we will terminate the contract and move the lane to another transporter.`, expected: { has_issue: true, issues: [{ category: 'Customer Complaint / Escalation', criticality: 'Critical' }], working: [] } }; },
	complaint: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Poor service on Surat lane', from: `logistics@${c.email_domains[0]}`, body: `We are not happy with the service on the Surat lane. Vehicles report late and tracking updates are missing. Please call us to discuss a fix.`, expected: { has_issue: true, issues: [{ category: 'Customer Complaint / Escalation', criticality: 'High' }], working: [] } }; },
	vendor: (r) => { const v = pick(PARTIES.filter((p) => p.type === 'vendor'), r), mv = pick(MARKET_VEHICLES, r); return { subject: 'Market vehicle not placed', from: 'vendor.desk@wheelking-ops.example', body: `${v.name} did not place the market vehicle ${spaced(mv)} for the Jaipur load as committed. Please follow up with the vendor and arrange another vehicle.`, expected: { has_issue: true, issues: [{ category: 'Vendor / Market Vehicle', criticality: 'Medium' }], working: [] } }; },
	rto: (r) => { const v = pick(VEHICLES, r); return { subject: `RTO seized vehicle ${spaced(v)}`, from: 'compliance@wheelking-ops.example', body: `The RTO flying squad has seized ${spaced(v)} at the check post for an expired permit. A challan of Rs 25,000 is issued. We need the permit documents at the RTO office today.`, expected: { has_issue: true, issues: [{ category: 'Compliance / Legal / RTO', criticality: 'Critical' }], working: [] } }; },
	legal: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Legal notice', from: `legal@${c.email_domains[0]}`, body: `Please find our legal notice for recovery of losses from the damaged consignment of August. Reply within 15 days.`, expected: { has_issue: true, issues: [{ category: 'Compliance / Legal / RTO', criticality: 'Critical' }], working: [] } }; },
	multi: (r) => { const c = pick(CUSTOMERS, r), v = pick(VEHICLES, r); return { subject: 'Two issues on yesterday\'s trip', from: `logistics@${c.email_domains[0]}`, body: `Hi,\n\nTruck ${spaced(v)} reached 5 hours late and missed the unloading slot. Also invoice 2290 has the wrong rate and we cannot pay it as raised.\n\nPlease look into both.`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }, { category: 'Billing & Payment', criticality: 'High' }], working: [] } }; },
	polite_problem: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Tracking update', from: `logistics@${c.email_domains[0]}`, body: `Thanks for the update and your help. However the truck has still not reached our Indore warehouse and it was due this morning. Please check urgently.`, expected: { has_issue: true, issues: [{ category: 'Delivery Delay', criticality: 'High' }], working: [] } }; },
	thanks: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Delivery at Nashik', from: `stores@${c.email_domains[0]}`, body: `All 24 pallets received in perfect condition and delivered on time. Thank you for the excellent service, please convey our appreciation to the driver.`, expected: { has_issue: false, issues: [], working: ['positive_feedback', 'sla_met'] } }; },
	resolved: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Shortage claim', from: `quality@${c.email_domains[0]}`, body: `We confirm the issue is resolved. The balance cartons were delivered this morning and the claim is closed from our side.`, expected: { has_issue: false, issues: [], working: ['resolved_confirmed'] } }; },
	clean: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Urgent extra vehicle', from: `dispatch@${c.email_domains[0]}`, body: `Thank you for the quick turnaround on the extra vehicle request. It was placed within two hours and handled well.`, expected: { has_issue: false, issues: [], working: ['clean_handling', 'positive_feedback'] } }; },
	fyi: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Plant holiday on Monday', from: `admin@${c.email_domains[0]}`, body: `Dear team, please note our plant will be closed on Monday for maintenance. Regards.`, expected: { has_issue: false, issues: [], working: [] } }; },
	newsletter: () => ({ subject: 'Monthly logistics newsletter', from: 'news@freightweekly.example', body: 'Read the latest on diesel prices, toll changes and fleet technology. Unsubscribe at any time.', expected: { has_issue: false, issues: [], working: [] } }),
	polite_ack: (r) => { const c = pick(CUSTOMERS, r); return { subject: 'Re: Schedule for next week', from: `logistics@${c.email_domains[0]}`, body: `Thanks for sharing the schedule. Noted.`, expected: { has_issue: false, issues: [], working: [] } }; },
	internal_chatter: () => ({ subject: 'Lunch order', from: 'priya.sharma@wheelking-ops.example', body: 'Hi all, ordering lunch for the team meeting at 1 pm. Reply with your choice.', expected: { has_issue: false, issues: [], working: [] } }),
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
			if (out.length >= 66) break;
			if (round === 2 && ['newsletter', 'internal_chatter', 'fyi'].includes(k)) continue;
			const e = TEMPLATES[k](r);
			out.push({ name: `${k} #${round + 1}`, email: { subject: e.subject, from: e.from, body: e.body }, expected: e.expected });
		}
	}
	return out;
}
