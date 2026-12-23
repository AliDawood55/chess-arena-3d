-- New events may opt into v2. Never rewrite an existing event's consent.
ALTER TABLE monthly_competitions DROP CONSTRAINT monthly_competitions_rules_version_check;
ALTER TABLE monthly_competitions ADD CONSTRAINT monthly_competitions_rules_version_check CHECK(rules_version IN ('royal-monthly-v1','royal-monthly-v2'));
ALTER TABLE monthly_competition_entries
 ADD COLUMN withdrawal_resolved_at timestamptz,
 ADD COLUMN withdrawal_resolved_by uuid REFERENCES users(id),
 ADD CONSTRAINT monthly_withdrawal_resolution CHECK(
  (withdrawal_resolved_at IS NULL AND withdrawal_resolved_by IS NULL)
  OR (withdrawn_at IS NOT NULL AND withdrawal_resolved_at>=withdrawn_at AND withdrawal_resolved_by IS NOT NULL));
ALTER TABLE monthly_staff_audit DROP CONSTRAINT monthly_staff_audit_action_check;
ALTER TABLE monthly_staff_audit ADD CONSTRAINT monthly_staff_audit_action_check CHECK(action IN ('grant','revoke','create','freeze','advance','review','appeal','reschedule','cancel','publish','report','inspect','audit-read','withdraw','resolve-withdrawal'));
