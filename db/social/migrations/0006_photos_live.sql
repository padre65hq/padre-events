-- Whether guests can see the photos yet.
--
-- Until an admin switches this on, a signed-in guest gets a coming-soon screen
-- and every photo, comment and upload route refuses them; admins always see
-- the gallery. Stored as a row in social.settings (key 'photos_live', value
-- true or false). A missing row also means "not live", so the app is safe
-- whether or not this migration has run; this just makes the starting state
-- explicit and never overwrites a value an admin has already set.
insert into social.settings (key, value) values ('photos_live', 'false'::jsonb)
on conflict (key) do nothing;
