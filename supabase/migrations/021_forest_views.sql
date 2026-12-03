-- 021: Forest views — satellite "before and after" pictures of places with forest-loss alerts.
--
-- A weekly job finds places where both pictures are cloud-free and the vegetation drop can be measured.
-- Every new pair starts as 'pending' and is NOT shown on the site. A person looks at both pictures
-- and sets it to 'approved' (shown) or 'rejected' (never shown). Pictures that are unclear, or where
-- the change could be something other than clearing (for example forest turning brown), are rejected.
--
-- To review: Supabase → Table editor → forest_views. Open before_url and after_url, then change
-- status to approved or rejected. Or in the SQL editor:
--   update forest_views set status = 'approved', reviewed_at = now() where id = <id>;
--
-- Pictures: Copernicus Sentinel-2, free and open; the credit line is built in the public view.
-- Safe to run more than once.

create table if not exists forest_views (
  id             bigint generated always as identity primary key,
  cluster_id     bigint,                                  -- deforestation_clusters.id when made
  lat            numeric(6,2) not null,                   -- same ~1 km grid as the alert clusters
  lon            numeric(6,2) not null,
  province_id    smallint references provinces(id),
  before_url     text not null,
  after_url      text not null,
  before_date    date not null,
  after_date     date not null,
  before_scene   text not null,                           -- Sentinel-2 scene ids, so anyone can check
  after_scene    text not null,
  loss_share     real,                                    -- share of the middle 1.2 km that went from forest to bare
  forest_before  real,
  alert_count    integer,
  first_detected date,
  status         text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note    text,
  created_at     timestamptz not null default now(),
  reviewed_at    timestamptz,
  unique (lat, lon, after_scene)
);
create index if not exists forest_views_status_idx on forest_views (status, after_date desc);

alter table forest_views enable row level security;
revoke all on forest_views from anon, authenticated;
grant select on forest_views to anon, authenticated;
grant all on forest_views to service_role;
-- Visitors can only ever read approved pairs; pending and rejected stay hidden.
drop policy if exists "approved forest views are public" on forest_views;
create policy "approved forest views are public" on forest_views for select to anon, authenticated
  using (status = 'approved');

-- What the website reads: approved pairs, newest first, with the Copernicus credit line.
create or replace view forest_views_public with (security_invoker = true) as
select f.id, f.lat::float8 as lat, f.lon::float8 as lon, p.name_en as province_en, p.name_id as province_id,
       f.before_url, f.after_url, f.before_date, f.after_date, f.alert_count, f.first_detected,
       'Contains modified Copernicus Sentinel data ' ||
         case when extract(year from f.before_date) = extract(year from f.after_date)
              then extract(year from f.after_date)::text
              else extract(year from f.before_date)::text || ', ' || extract(year from f.after_date)::text end as attribution,
       row_number() over (order by f.after_date desc, f.loss_share desc nulls last) as rank
from forest_views f
left join provinces p on p.id = f.province_id
where f.status = 'approved';
grant select on forest_views_public to anon, authenticated;

-- Public picture bucket (satellite pictures only; nothing about people).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('forest-views', 'forest-views', true, 1048576, array['image/jpeg'])
on conflict (id) do update set public = excluded.public,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Check. Expected: table_ok = true, view_ok = true, bucket_ok = true, policy_ok = true
select
  exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'forest_views') as table_ok,
  exists (select 1 from information_schema.views where table_schema = 'public' and table_name = 'forest_views_public') as view_ok,
  exists (select 1 from storage.buckets where id = 'forest-views' and public) as bucket_ok,
  exists (select 1 from pg_policies where tablename = 'forest_views' and policyname = 'approved forest views are public') as policy_ok;
