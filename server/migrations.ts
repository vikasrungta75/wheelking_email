export const migrations: { id: string; sql: string }[] = [
	{
		id: '001_init',
		sql: `
create table users (
	id serial primary key,
	email text not null unique,
	name text not null default '',
	password_hash text not null,
	role text not null default 'viewer' check (role in ('admin','viewer')),
	created_at timestamptz not null default now(),
	last_login_at timestamptz
);

create table settings (
	key text primary key,
	value jsonb not null,
	updated_at timestamptz not null default now(),
	updated_by text
);

create table mailboxes (
	id serial primary key,
	address text not null unique,
	display_name text not null default '',
	enabled boolean not null default true,
	folders text[] not null default '{inbox,sentitems}',
	sync_state jsonb not null default '{}',
	last_sync_at timestamptz,
	last_error text,
	created_at timestamptz not null default now()
);

-- Report families: the kinds of system-generated report emails (seeded from the sample emails, new ones found automatically)
create table report_families (
	key text primary key,
	name text not null,
	category text not null default 'other',
	kind text not null default 'exception' check (kind in ('exception','kpi','notice')),
	action_required boolean not null default false,
	entity_column text,
	columns jsonb not null default '[]',
	description text not null default '',
	enabled boolean not null default true,
	-- raise an in-app alert when one item stays in this report for N days (Settings → Alerts)
	alert boolean not null default false,
	source text not null default 'seed',
	created_at timestamptz not null default now()
);

create table threads (
	id bigserial primary key,
	thread_key text not null unique,
	mailbox_id int references mailboxes(id) on delete cascade,
	subject text not null default '',
	first_at timestamptz,
	last_at timestamptz,
	message_count int not null default 0,
	participants text[] not null default '{}',
	external_party text,
	needs_analysis boolean not null default true,
	analysis jsonb,
	summary text,
	sentiment text,
	rag text,
	rag_reason text,
	customer_state text,
	topic text,
	tags text[] not null default '{}',
	model text,
	analysed_at timestamptz,
	reviewed_rag text,
	reviewed_topic text,
	reviewed_by text,
	reviewed_at timestamptz
);
create index threads_last_at on threads (last_at desc);
create index threads_rag on threads (rag);

create table messages (
	id bigserial primary key,
	mailbox_id int references mailboxes(id) on delete cascade,
	provider_id text not null,
	internet_message_id text,
	conversation_id text,
	folder text not null default 'inbox',
	sent_at timestamptz not null,
	from_addr text not null default '',
	from_name text not null default '',
	to_addrs text not null default '',
	cc_addrs text not null default '',
	subject text not null default '',
	body_text text not null default '',
	attachment_names text not null default '',
	is_system boolean not null default false,
	family_key text references report_families(key) on update cascade on delete set null,
	team text,
	division text,
	person text,
	subject_count int,
	row_count int,
	thread_id bigint references threads(id) on delete set null,
	created_at timestamptz not null default now(),
	unique (mailbox_id, provider_id)
);
create unique index messages_imid on messages (internet_message_id) where internet_message_id is not null;
create index messages_sent on messages (sent_at desc);
create index messages_family on messages (family_key, sent_at);
create index messages_thread on messages (thread_id);

-- One line of the table inside a report email (a late load, a truck out of the yard, a POD not uploaded ...)
create table report_rows (
	id bigserial primary key,
	message_id bigint not null references messages(id) on delete cascade,
	family_key text not null,
	sent_at timestamptz not null,
	day date not null,
	entity_key text,
	team text,
	division text,
	cells jsonb not null default '{}'
);
create index report_rows_family_entity on report_rows (family_key, entity_key, day);
create index report_rows_day on report_rows (day);
create index report_rows_message on report_rows (message_id);

create table action_items (
	id bigserial primary key,
	thread_id bigint not null references threads(id) on delete cascade,
	description text not null,
	owner text,
	due_date date,
	is_commitment boolean not null default false,
	status text not null default 'open'
);

create table alerts (
	id bigserial primary key,
	rule text not null,
	ref_key text not null,
	title text not null,
	detail text not null default '',
	severity text not null default 'amber',
	link text,
	created_at timestamptz not null default now(),
	acknowledged_at timestamptz,
	acknowledged_by text,
	useful boolean,
	unique (rule, ref_key)
);
create index alerts_created on alerts (created_at desc);

create table digests (
	id serial primary key,
	day date not null unique,
	stats jsonb not null,
	narrative text not null default '',
	model text,
	created_at timestamptz not null default now()
);

create table kb_docs (
	id serial primary key,
	slug text not null unique,
	kind text not null check (kind in ('skill','knowledge')),
	title text not null,
	body text not null default '',
	used_for text[] not null default '{threads,digest}',
	enabled boolean not null default true,
	updated_at timestamptz not null default now(),
	updated_by text
);
create table kb_versions (
	id serial primary key,
	doc_id int not null references kb_docs(id) on delete cascade,
	body text not null,
	created_at timestamptz not null default now(),
	created_by text
);

create table ai_usage (
	id bigserial primary key,
	at timestamptz not null default now(),
	provider text not null,
	model text not null,
	purpose text not null,
	input_tokens int not null default 0,
	output_tokens int not null default 0
);

create table audit_log (
	id bigserial primary key,
	at timestamptz not null default now(),
	user_email text,
	action text not null,
	detail text not null default ''
);
`,
	},
	{
		id: '002_rules_ai_retention',
		sql: `
-- Emails are kept for at most 90 days; after that the email content is removed ("purged") but the
-- analysis (report lines, conversation analysis, counts by day) is kept for good.
alter table messages add column purged_at timestamptz;
alter table messages add column body_hash text;
-- AI reading of report emails: pending, done, cached (same email already read), skipped, failed
alter table messages add column ai_status text;
alter table messages add column ai_reading jsonb;
alter table messages add column ai_model text;
alter table messages add column ai_read_at timestamptz;
create index messages_ai_pending on messages (sent_at desc) where ai_status = 'pending';
create index messages_body_hash on messages (body_hash) where ai_status in ('done','cached');

-- Report lines outlive the email they came from
alter table report_rows alter column message_id drop not null;
alter table report_rows drop constraint if exists report_rows_message_id_fkey;
alter table report_rows add constraint report_rows_message_id_fkey foreign key (message_id) references messages(id) on delete set null;
alter table report_rows add column person text;
alter table report_rows add column truck text;
alter table report_rows add column trailer text;
alter table report_rows add column driver text;
alter table report_rows add column customer text;
alter table report_rows add column location text;
alter table report_rows add column source text not null default 'rules';
update report_rows r set person = m.person from messages m where m.id = r.message_id and m.person is not null;
create index report_rows_truck on report_rows (truck, day) where truck is not null;
create index report_rows_driver on report_rows (driver, day) where driver is not null;
create index report_rows_customer on report_rows (customer, day) where customer is not null;
create index report_rows_trailer on report_rows (trailer, day) where trailer is not null;

-- Per-report rules
alter table report_families add column status_list boolean not null default false;
alter table report_families add column stuck_days int;
alter table report_families add column ai_read boolean not null default true;

-- Where the AI reading disagrees with the rules (Rules → AI checks)
create table ai_checks (
	id bigserial primary key,
	family_key text,
	message_id bigint references messages(id) on delete set null,
	kind text not null,
	detail text not null default '',
	rules_value text,
	ai_value text,
	suggestion jsonb,
	created_at timestamptz not null default now(),
	resolved_at timestamptz,
	resolved_by text,
	resolution text,
	occurrences int not null default 1,
	last_seen timestamptz not null default now()
);
create unique index ai_checks_open on ai_checks (family_key, kind) where resolved_at is null;
`,
	},
	{
		id: '003_health_accountability',
		sql: `
-- Report catalogue: who owns each report, when it should arrive, and its own limits (Rules → Report rules)
alter table report_families add column owner text;
alter table report_families add column escalate_to text;
-- learned from history: {cadence, hour, minute, dows, per_day, days_seen, learned_at}
alter table report_families add column schedule jsonb;
-- set by Wheel King: {cadence, hour, minute, dows, toleranceMinutes}; wins over the learned one
alter table report_families add column schedule_override jsonb;
-- true: the report is not sent when there is nothing to report (a quiet day is not a failure)
alter table report_families add column zero_silent boolean;
alter table report_families add column sla_hours numeric;
alter table report_families add column in_use boolean not null default true;

-- Read from the subject or body at ingest
alter table messages add column alert_level smallint;
alter table messages add column threshold text;
alter table messages add column subject_value numeric;
alter table messages add column error_type text;
alter table messages add column error_text text;
create index messages_error on messages (sent_at) where error_type is not null;

-- Report emails per recipient per day (kept after the email content is removed)
create table recipient_daily (
	day date not null,
	address text not null,
	family_key text not null,
	emails int not null default 0,
	primary key (day, address, family_key)
);
create index recipient_daily_address on recipient_daily (address, day);

-- Bounces, out-of-office replies and people's replies to report emails
create table mail_events (
	id bigserial primary key,
	kind text not null check (kind in ('bounce','auto_reply','reply')),
	address text not null,
	family_key text,
	person text,
	subject text not null default '',
	at timestamptz not null,
	message_id bigint references messages(id) on delete set null,
	unique (message_id, kind, address)
);
create index mail_events_at on mail_events (kind, at);

-- Staff directory (Knowledge & Skills → People): who is who behind the names and addresses in the reports
create table people (
	id serial primary key,
	name text not null,
	email text,
	aliases text[] not null default '{}',
	role text not null default '',
	team text not null default '',
	division text not null default '',
	manager text not null default '',
	deputy text not null default '',
	active boolean not null default true,
	left_on date,
	notes text not null default '',
	updated_at timestamptz not null default now(),
	updated_by text
);
create unique index people_email on people (lower(email)) where email is not null and email <> '';
create unique index people_name on people (lower(name));

-- Department health reports (Health → Departments), one per department per day
create table health_reports (
	id serial primary key,
	day date not null,
	department text not null,
	stats jsonb not null,
	narrative text not null default '',
	model text,
	created_at timestamptz not null default now(),
	unique (day, department)
);
`,
	},
];
