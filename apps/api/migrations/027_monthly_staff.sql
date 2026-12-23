-- Staff roles are explicitly provisioned, never inferred from a player name.
-- Audit IDs refer to pseudonymous user UUIDs, not editable display names.
CREATE TABLE monthly_staff (
 user_id uuid PRIMARY KEY REFERENCES users(id),
 role text NOT NULL CHECK(role IN ('admin','arbiter','reviewer')),
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz
);
CREATE TABLE monthly_staff_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid,
 actor_role text NOT NULL CHECK(actor_role IN ('admin','arbiter','reviewer','bootstrap')),
 month varchar(7) CHECK(month IS NULL OR month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 fixture_id varchar(24),
 target_id uuid,
 action text NOT NULL CHECK(action IN ('grant','revoke','create','freeze','advance','review','appeal','reschedule','cancel','publish','report','inspect','audit-read')),
 justification varchar(500) NOT NULL CHECK(length(justification)>=12),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((actor_role='bootstrap')=(actor_id IS NULL)),
 CHECK((actor_role='bootstrap')=(action IN ('grant','revoke'))),
 CHECK((month IS NULL)=(actor_role='bootstrap')),
 CHECK(actor_role<>'bootstrap' OR target_id IS NOT NULL)
);
CREATE INDEX monthly_staff_audit_month ON monthly_staff_audit(month,id DESC);
