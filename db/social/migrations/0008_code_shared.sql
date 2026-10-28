-- When an admin marked a guest's current code as sent to them ("Code shared"
-- on the Guests screen). A new or reset code clears it, because the guest
-- hasn't been sent that one yet.
alter table social.code_verifiers add column shared_at timestamptz;
alter table social.code_verifiers add column shared_by uuid references social.admins (id) on delete set null;
