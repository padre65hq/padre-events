-- 28 Nov 2026: v2 of the club page became club.padre65.com itself. The first page is
-- archived at /v1 and hidden (it redirects to the front page); /v2 redirects to the
-- front page so links to it keep working. Both can be changed in the site index.
insert into site.route_settings (host, path, hidden, redirect_to, note) values
  ('club', '/v1', true, null, 'The first club page, archived 28 Nov 2026'),
  ('club', '/v2', false, '/', 'v2 is now the club front page')
on conflict (host, path) do nothing;
