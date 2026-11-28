-- Guest codes admins can look up again (owner's decision, 24 Oct 2026).
--
-- Until now only a slow hash of each code was kept, so a code was shown once
-- and then lost. From now on the code is also stored encrypted with
-- SOCIAL_SECRET_KEY (AES-256-GCM), so the admin Guests screen can show it at
-- any time. Codes issued before this have no copy; resetting one makes it
-- viewable. Sign-in still checks the hash, not this column.
alter table social.code_verifiers add column code_sealed text;
