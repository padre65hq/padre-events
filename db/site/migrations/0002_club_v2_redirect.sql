-- The club page's v2 lives on club.padre65.com only (28 Nov 2026). On Vercel its folder
-- would otherwise also load at events.padre65.com/club/v2, so that address redirects.
insert into site.route_settings (host, path, redirect_to, note) values
  ('events', '/club/v2', 'https://club.padre65.com/v2', 'v2 of the club page lives on club.padre65.com')
on conflict (host, path) do nothing;
