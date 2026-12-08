/**
 * Database schema. Each migration runs once, in order (see db.ts ensureSchema).
 *
 * Privacy (spec §7): email bodies are never stored long-term. processed_emails keeps IDs and metadata;
 * issues keep a short evidence quote; thread_cache holds message text for at most the configured hours
 * (default 48) so follow-ups can be read with their thread, then the purge job deletes it.
 */
export const migrations: { id: string; sql: string }[] = [
	{
		id: '001_v2_issue_intelligence',
		sql: `
-- ── People and access ────────────────────────────────────────────────────────
create table roles (
	key text primary key,
	label text not null,
	description text not null
);
insert into roles values
	('admin', 'Admin', 'Everything, including settings, users, knowledge base and logs'),
	('management', 'Management', 'All departments; can act on issues and export'),
	('dept_head', 'Department head', 'Own department(s) only; can act on issues and export'),
	('viewer', 'Viewer', 'Read-only, chosen departments');

create table departments (
	id serial primary key,
	name text not null unique,
	head_user_id int,
	alert_emails text[] not null default '{}',
	teams_webhook_enc text not null default '',
	active boolean not null default true,
	sort int not null default 100
);

create table users (
	id serial primary key,
	email text not null unique,
	name text not null default '',
	password_hash text,
	role text not null default 'viewer' references roles(key),
	active boolean not null default true,
	sso_subject text,
	created_at timestamptz not null default now(),
	last_login_at timestamptz
);
alter table departments add constraint departments_head_fk foreign key (head_user_id) references users(id) on delete set null;

create table user_departments (
	user_id int not null references users(id) on delete cascade,
	department_id int not null references departments(id) on delete cascade,
	primary key (user_id, department_id)
);

-- ── Configuration ────────────────────────────────────────────────────────────
create table settings (
	key text primary key,
	value jsonb not null,
	updated_at timestamptz not null default now(),
	updated_by text
);

create table categories (
	id serial primary key,
	name text not null,
	parent_id int references categories(id) on delete cascade,
	default_department_id int references departments(id) on delete set null,
	description text not null default '',
	active boolean not null default true,
	sort int not null default 100
);
create unique index categories_name on categories (coalesce(parent_id, 0), lower(name));

create table routing_rules (
	id serial primary key,
	kind text not null check (kind in ('keyword','sender_domain','mailbox','category')),
	pattern text not null,
	department_id int not null references departments(id) on delete cascade,
	priority int not null default 100,
	active boolean not null default true,
	note text not null default ''
);

create table mailboxes (
	id serial primary key,
	address text not null unique,
	display_name text not null default '',
	enabled boolean not null default true,
	paused boolean not null default false,
	folders text[] not null default '{inbox,sentitems}',
	default_department_id int references departments(id) on delete set null,
	last_run_at timestamptz,
	last_success_at timestamptz,
	last_cursor timestamptz,
	last_error text,
	created_at timestamptz not null default now()
);

-- ── Knowledge base: entity masters (proposed entities wait for admin approval) ──
create table customers (
	id serial primary key,
	name text not null,
	aliases text[] not null default '{}',
	email_domains text[] not null default '{}',
	key_account boolean not null default false,
	status text not null default 'approved' check (status in ('approved','proposed','rejected')),
	merged_into int references customers(id),
	source text not null default 'admin',
	seen_count int not null default 0,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	updated_by text
);
create table vehicles (
	id serial primary key,
	registration text not null unique,
	aliases text[] not null default '{}',
	ownership text not null default 'unknown' check (ownership in ('owned','market','unknown')),
	status text not null default 'approved' check (status in ('approved','proposed','rejected')),
	merged_into int references vehicles(id),
	source text not null default 'admin',
	seen_count int not null default 0,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	updated_by text
);
create table parties (
	id serial primary key,
	name text not null,
	type text not null check (type in ('employee','driver','vendor','department')),
	aliases text[] not null default '{}',
	emails text[] not null default '{}',
	department_id int references departments(id) on delete set null,
	status text not null default 'approved' check (status in ('approved','proposed','rejected')),
	merged_into int references parties(id),
	source text not null default 'admin',
	seen_count int not null default 0,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	updated_by text
);

-- Glossary, service standards / SOPs, category definitions
create table kb_entries (
	id serial primary key,
	kind text not null check (kind in ('glossary','sop','category_definition')),
	title text not null,
	body text not null default '',
	active boolean not null default true,
	version int not null default 1,
	updated_at timestamptz not null default now(),
	updated_by text
);
-- Every change to any knowledge-base object, kept for history and rollback
create table kb_versions (
	id bigserial primary key,
	object_type text not null,
	object_id int not null,
	version int not null,
	data jsonb not null,
	note text not null default '',
	changed_by text,
	changed_at timestamptz not null default now()
);
create index kb_versions_obj on kb_versions (object_type, object_id, version desc);

create table few_shot_examples (
	id serial primary key,
	label text not null check (label in ('positive','negative','working')),
	title text not null default '',
	email jsonb not null,
	expected jsonb not null,
	note text not null default '',
	active boolean not null default true,
	source text not null default 'seed',
	created_at timestamptz not null default now(),
	created_by text
);

create table prompt_versions (
	id serial primary key,
	name text not null check (name in ('extractor','critic')),
	version int not null,
	body text not null,
	status text not null default 'draft' check (status in ('draft','live','archived')),
	note text not null default '',
	eval jsonb,
	created_by text,
	created_at timestamptz not null default now(),
	published_at timestamptz,
	unique (name, version)
);
create unique index prompt_one_live on prompt_versions (name) where status = 'live';

create table golden_cases (
	id serial primary key,
	name text not null,
	email jsonb not null,
	expected jsonb not null,
	source text not null default 'seed',
	active boolean not null default true,
	created_at timestamptz not null default now()
);

-- ── Processing ───────────────────────────────────────────────────────────────
create table runs (
	id bigserial primary key,
	kind text not null check (kind in ('scheduled','manual','backfill','reanalyse')),
	started_at timestamptz not null default now(),
	finished_at timestamptz,
	status text not null default 'running' check (status in ('running','ok','partial','failed')),
	mailboxes text[] not null default '{}',
	stats jsonb not null default '{}',
	error text,
	tokens_in bigint not null default 0,
	tokens_out bigint not null default 0,
	cost numeric(12,5) not null default 0,
	started_by text
);
create index runs_started on runs (started_at desc);

-- The ledger: one row per distinct email, however many mailboxes it arrived in
create table processed_emails (
	id bigserial primary key,
	ledger_key text not null unique,
	internet_message_id text,
	content_hash text not null,
	conversation_id text,
	first_mailbox_id int references mailboxes(id) on delete set null,
	received_at timestamptz not null,
	email_day date not null,
	subject text not null default '',
	sender text not null default '',
	sender_name text not null default '',
	web_link text,
	status text not null check (status in ('pending','analysed','no_issue','skipped_excluded','skipped_out_of_window','analysis_failed','needs_review')),
	reason text,
	run_id bigint references runs(id) on delete set null,
	attempts int not null default 0,
	analysed_at timestamptz,
	created_at timestamptz not null default now()
);
create index processed_emails_conv on processed_emails (conversation_id);
create index processed_emails_day on processed_emails (email_day);

create table email_mailbox_links (
	email_id bigint not null references processed_emails(id) on delete cascade,
	mailbox_id int not null references mailboxes(id) on delete cascade,
	graph_id text,
	web_link text,
	linked_at timestamptz not null default now(),
	primary key (email_id, mailbox_id)
);

-- Per-email processing log (every outcome, including duplicates and skips)
create table email_log (
	id bigserial primary key,
	at timestamptz not null default now(),
	run_id bigint references runs(id) on delete set null,
	mailbox_id int references mailboxes(id) on delete set null,
	email_id bigint references processed_emails(id) on delete set null,
	ledger_key text,
	subject text not null default '',
	status text not null,
	reason text not null default ''
);
create index email_log_at on email_log (at desc);

-- Short-lived message text for thread context (purged after settings.security.threadCacheHours)
create table thread_cache (
	email_id bigint primary key references processed_emails(id) on delete cascade,
	conversation_id text,
	received_at timestamptz not null,
	sender text not null default '',
	subject text not null default '',
	body text not null,
	expires_at timestamptz not null
);
create index thread_cache_conv on thread_cache (conversation_id, received_at);
create index thread_cache_exp on thread_cache (expires_at);

-- ── Issues ───────────────────────────────────────────────────────────────────
create table issues (
	id bigserial primary key,
	title text not null,
	summary text not null default '',
	category_id int references categories(id) on delete set null,
	sub_category_id int references categories(id) on delete set null,
	criticality text not null check (criticality in ('Critical','High','Medium','Low')),
	base_criticality text not null check (base_criticality in ('Critical','High','Medium','Low')),
	criticality_reason text not null default '',
	escalations jsonb not null default '[]',
	department_id int references departments(id) on delete set null,
	department_source text not null default 'llm',
	customer_id int references customers(id) on delete set null,
	customer_raw text,
	customer_verified boolean not null default false,
	vehicles jsonb not null default '[]',
	party_id int references parties(id) on delete set null,
	party_type text,
	party_raw text,
	party_verified boolean not null default false,
	needs_entity_confirmation boolean not null default false,
	action_required text not null default '',
	deadline date,
	evidence_quote text not null default '',
	confidence numeric(4,3) not null default 0,
	verification text not null check (verification in ('verified','needs_review')),
	status text not null default 'open' check (status in ('open','acknowledged','in_progress','resolved','dismissed')),
	owner_user_id int references users(id) on delete set null,
	false_positive boolean not null default false,
	merged_into bigint references issues(id),
	origin_email_id bigint references processed_emails(id) on delete set null,
	conversation_id text,
	email_day date not null,
	first_email_at timestamptz not null,
	last_activity_at timestamptz not null,
	followup_count int not null default 0,
	recurring_of bigint references issues(id),
	backfill boolean not null default false,
	moved_to_historical_at timestamptz,
	resolved_at timestamptz,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);
create index issues_day on issues (email_day desc);
create index issues_dept on issues (department_id);
create index issues_conv on issues (conversation_id);
create index issues_customer on issues (customer_id);
create index issues_party on issues (party_id);

create table issue_emails (
	issue_id bigint not null references issues(id) on delete cascade,
	email_id bigint not null references processed_emails(id) on delete cascade,
	role text not null check (role in ('origin','followup','merged')),
	evidence_quote text,
	added_at timestamptz not null default now(),
	primary key (issue_id, email_id)
);

-- Issue audit trail (append-only)
create table issue_events (
	id bigserial primary key,
	issue_id bigint not null references issues(id) on delete cascade,
	at timestamptz not null default now(),
	actor text not null default 'system',
	type text not null,
	before jsonb,
	after jsonb,
	reason text not null default ''
);
create index issue_events_issue on issue_events (issue_id, at);

create table issue_links (
	issue_id bigint not null references issues(id) on delete cascade,
	linked_issue_id bigint not null references issues(id) on delete cascade,
	kind text not null check (kind in ('recurring','related','merged')),
	created_at timestamptz not null default now(),
	primary key (issue_id, linked_issue_id, kind)
);

-- "Working well": explicit positives and clean closures only
create table working_signals (
	id bigserial primary key,
	type text not null check (type in ('positive_feedback','sla_met','resolved_confirmed','clean_handling')),
	summary text not null,
	department_id int references departments(id) on delete set null,
	customer_id int references customers(id) on delete set null,
	customer_raw text,
	customer_verified boolean not null default false,
	vehicles jsonb not null default '[]',
	evidence_quote text not null,
	confidence numeric(4,3) not null default 0,
	verification text not null check (verification in ('verified','needs_review')),
	email_id bigint references processed_emails(id) on delete set null,
	email_day date not null,
	backfill boolean not null default false,
	created_at timestamptz not null default now()
);
create index working_day on working_signals (email_day desc);

-- Grounding and critic outcome for every candidate (including rejected ones)
create table verification_results (
	id bigserial primary key,
	at timestamptz not null default now(),
	email_id bigint references processed_emails(id) on delete set null,
	record_kind text not null check (record_kind in ('issue','working')),
	record_id bigint,
	candidate jsonb not null,
	checks jsonb not null,
	critic jsonb,
	verdict text not null check (verdict in ('verified','needs_review','rejected')),
	reason text not null default '',
	final_confidence numeric(4,3)
);
create index verification_at on verification_results (at desc);

-- User corrections: the improvement loop (§5.3, §11.5)
create table corrections (
	id bigserial primary key,
	issue_id bigint references issues(id) on delete set null,
	kind text not null check (kind in ('false_positive','wrong_category','wrong_criticality','wrong_entity','wrong_department','duplicate_merge','review_rejected','review_approved')),
	before jsonb,
	after jsonb,
	note text not null default '',
	created_by text,
	created_at timestamptz not null default now(),
	triage_status text not null default 'new' check (triage_status in ('new','applied','ignored')),
	triage_action text,
	triaged_by text,
	triaged_at timestamptz
);

create table alerts (
	id bigserial primary key,
	issue_id bigint references issues(id) on delete cascade,
	kind text not null,
	dedupe_key text not null unique,
	channels text[] not null default '{}',
	recipients text[] not null default '{}',
	status text not null check (status in ('sent','failed','skipped')),
	error text,
	created_at timestamptz not null default now()
);

-- ── Logs ─────────────────────────────────────────────────────────────────────
create table audit_log (
	id bigserial primary key,
	at timestamptz not null default now(),
	actor text,
	action text not null,
	entity text,
	entity_id text,
	before jsonb,
	after jsonb,
	reason text not null default '',
	ip text
);
create index audit_at on audit_log (at desc);

-- Graph, LLM and alert errors, retries
create table error_log (
	id bigserial primary key,
	at timestamptz not null default now(),
	source text not null,
	level text not null default 'error',
	message text not null,
	detail jsonb,
	run_id bigint references runs(id) on delete set null
);
create index error_log_at on error_log (at desc);

create table llm_usage (
	id bigserial primary key,
	at timestamptz not null default now(),
	run_id bigint references runs(id) on delete set null,
	mailbox_id int references mailboxes(id) on delete set null,
	provider text not null,
	model text not null,
	purpose text not null,
	tokens_in int not null default 0,
	tokens_out int not null default 0,
	cost numeric(12,6) not null default 0
);
create index llm_usage_at on llm_usage (at desc);

-- Append-only logs: updates are refused; deletes only by the retention job (app.retention = on)
create function refuse_change() returns trigger language plpgsql as $$
begin
	if tg_op = 'DELETE' and current_setting('app.retention', true) = 'on' then return old; end if;
	raise exception '% is append-only', tg_table_name;
end $$;
create trigger audit_log_append before update or delete on audit_log for each row execute function refuse_change();
create trigger issue_events_append before update on issue_events for each row execute function refuse_change();
`,
	},
];
