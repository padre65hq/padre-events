-- Where each tag's label box sits relative to its dot, as fractions of the
-- photo's width (dx) and height (dy). Set by dragging the box in the admin
-- editor; the default puts the box just below the dot.
alter table social.people_tags add column label_dx real not null default 0 check (label_dx between -1 and 1);
alter table social.people_tags add column label_dy real not null default 0.09 check (label_dy between -1 and 1);
alter table social.product_tags add column label_dx real not null default 0 check (label_dx between -1 and 1);
alter table social.product_tags add column label_dy real not null default 0.09 check (label_dy between -1 and 1);
