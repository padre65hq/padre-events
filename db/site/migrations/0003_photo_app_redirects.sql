-- The photos app moved to club.padre65.com/event on 17 Oct 2026. Its old addresses on
-- events.padre65.com redirect there. Until 28 Nov these two lived in next.config.ts, so
-- the site index could only switch them off; as settings they can be edited or removed.
-- (Deeper links such as /event/photo/... still redirect from next.config.ts.)
insert into site.route_settings (host, path, redirect_to, note) values
  ('events', '/event', 'https://club.padre65.com/event', 'The photos app moved to club.padre65.com (17 Oct)'),
  ('events', '/social', 'https://club.padre65.com/event', 'Old address of the photos app')
on conflict (host, path) do nothing;
