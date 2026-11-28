-- Where a guest came from, as a stable key, so a re-sync from the same source
-- updates the same person instead of adding them again.
--   kiez:<request id>            the person who RSVP'd on the Kiez page
--   kiez:<request id>:p<n>       their nth plus-one
--   kiez:manual:<name key>       a row added to the sheet by hand (no request id)
alter table social.guest_private add column source_key text;
create unique index guest_private_source_key_idx on social.guest_private (source_key) where source_key is not null;
