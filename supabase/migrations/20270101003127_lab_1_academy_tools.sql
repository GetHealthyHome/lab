-- Lab Toolbox 1: the Healthy Home Academy's tool checkout app (issue #37).
--
-- The gate kiosk keeps its own copy and works offline; these tables replace the
-- Google Sheet it used to report to. Who gets in is this app's own list
-- (lab_members). Being a company admin is not enough.
--
-- The kiosk never signs in. It talks to the lab-kiosk edge function with its own
-- key, and that function (service role) calls lab_kiosk_push and lab_kiosk_pull.

-- ---------------------------------------------------------------------------
-- Who can use the app
-- ---------------------------------------------------------------------------
create table public.lab_members (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  role       text not null default 'staff' check (role in ('admin', 'staff')),
  added_by   uuid references public.profiles (id) on delete set null,
  added_at   timestamptz not null default now()
);

-- 'admin', 'staff' or null. An account switched off in profiles loses access here too.
create function private.lab_role()
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.lab_members m join public.profiles p on p.id = m.profile_id
   where m.profile_id = auth.uid() and p.active
$$;
create function private.lab_is_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.lab_role() is not null
$$;
create function private.lab_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.lab_role() = 'admin', false)
$$;
grant execute on function private.lab_role(), private.lab_is_member(), private.lab_is_admin() to authenticated, service_role;

create function public.lab_my_role()
returns text language sql stable security definer set search_path = '' as $$
  select private.lab_role()
$$;
grant execute on function public.lab_my_role() to authenticated;

-- The access list with names, for its admins.
create function public.lab_members_list()
returns table (profile_id uuid, name text, email text, role text, active boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.lab_is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query select m.profile_id, p.name, p.email, m.role, p.active
                 from public.lab_members m join public.profiles p on p.id = m.profile_id order by p.name, p.email;
end $$;
grant execute on function public.lab_members_list() to authenticated;

-- Adds someone who already has a Healthy Home login, or changes their level. A null role removes them.
create function public.lab_set_member(p_email text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not private.lab_is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select id into v_id from public.profiles where lower(email) = lower(trim(p_email)) and (active or p_role is null);
  if v_id is null then raise exception 'No active Healthy Home login uses that email'; end if;
  if v_id = auth.uid() then raise exception 'Ask another admin to change your own access'; end if;
  if p_role is null then
    delete from public.lab_members where profile_id = v_id;
  else
    insert into public.lab_members (profile_id, role, added_by) values (v_id, p_role, auth.uid())
    on conflict (profile_id) do update set role = excluded.role;
  end if;
end $$;
grant execute on function public.lab_set_member(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Records. Column names match the kiosk's own database.
-- ---------------------------------------------------------------------------
create table public.lab_tools (
  asset_id         text primary key check (asset_id = trim(asset_id) and asset_id <> ''),
  qr_code          text unique,          -- blank means the asset number itself is the code
  name             text not null check (trim(name) <> ''),
  category         text,
  brand            text,
  model            text,
  serial           text,
  spot_id          text,
  status           text not null default 'available' check (status in ('available', 'quarantined', 'retired')),
  notes            text,
  nfc_uid          text unique,
  photo_path       text,                 -- in the lab-photos bucket
  photo_source_url text check (photo_source_url ~ '^https://'),  -- copied into the bucket by lab-jobs, then cleared
  photo_error      text,
  needs_battery    boolean not null default false,
  battery_group_id text,
  is_battery       boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- The same serial on the same brand is the same tool: stops a label photo being added twice.
create unique index lab_tools_serial_key on public.lab_tools (lower(coalesce(brand, '')), lower(serial)) where serial <> '';
create trigger lab_tools_touch before update on public.lab_tools for each row execute function private.touch();

create table public.lab_people (
  person_id  text primary key check (trim(person_id) <> ''),
  id_code    text unique,
  name       text not null check (trim(name) <> ''),
  email      text,
  role       text not null default 'student' check (role in ('student', 'instructor', 'supervisor')),
  pin_hash   text unique,                -- made by the kiosk; useless without the key that never leaves it
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);
create trigger lab_people_touch before update on public.lab_people for each row execute function private.touch();

-- No foreign keys on what the kiosk reports: it may have been offline for days, and one
-- refused record would hold up everything queued behind it.
create table public.lab_transactions (
  txn_id            text primary key,
  ts                timestamptz not null,
  asset_id          text not null,
  person_id         text not null,
  action            text not null check (action in ('out', 'in')),
  session_id        text,
  gate_photo        text,
  override_by       text,
  kiosk_id          text not null,
  paired_battery_id text,
  kit_id            text,
  due_at            timestamptz,
  seq               bigint generated always as identity
);
create index lab_transactions_asset on public.lab_transactions (asset_id, ts desc, seq desc);
create index lab_transactions_person on public.lab_transactions (person_id, ts desc);

create table public.lab_extensions (
  id     uuid primary key default gen_random_uuid(),
  txn_id text not null,
  due_at timestamptz not null,
  by     text not null,
  ts     timestamptz not null default now(),
  reason text,
  unique (txn_id, ts)
);

create table public.lab_alerts (
  alert_id        text primary key,
  opened          timestamptz not null,
  type            text not null,
  spot_id         text,
  asset_id        text,
  last_person_id  text,
  last_checkout   timestamptz,
  snapshot_photo  text,
  gate_photo      text,
  details         text,
  last_seen       timestamptz,
  status          text not null default 'open' check (status in ('open', 'acknowledged', 'resolved', 'false_alarm')),
  resolved_by     text,
  resolution_note text
);

create table public.lab_damage (
  report_id   text primary key,
  asset_id    text not null,
  reported_by text,
  severity    text not null,
  tags        text,
  notes       text,
  photo       text,
  opened      timestamptz not null,
  resolved_by text,
  resolution  text,
  resolved_at timestamptz
);

create table public.lab_checks (
  day        date primary key,
  signed_by  text not null,
  signed_at  timestamptz not null default now(),
  confirmed  integer not null,
  exceptions jsonb not null default '[]'::jsonb   -- [{asset_id, name, note}]
);

-- What the kiosk reports that has no screen yet (cage snapshots, kits, worn labels, its
-- change log), kept as it came so nothing is lost.
create table public.lab_kiosk_log (
  id      bigint generated always as identity primary key,
  kind    text not null,
  key     text not null,
  payload jsonb not null,
  at      timestamptz not null default now(),
  unique (kind, key)
);

create table public.lab_kiosks (
  kiosk_id      text primary key,
  last_sync     timestamptz,
  queue_size    integer,
  last_snapshot timestamptz
);
create table private.lab_kiosk_keys (
  kiosk_id   text primary key,
  key_hash   text not null,
  created_at timestamptz not null default now()
);

create table public.lab_settings (
  key   text primary key,
  value text not null
);
insert into public.lab_settings (key, value) values
  ('loan_hours', '4'), ('lab_close', '21:00'), ('grace_minutes', '15'), ('hold_overdue', 'yes'),
  ('snapshot_interval_hours', '1'), ('screen_theme', 'dark'),
  ('emails_on', 'no'), ('alert_email', ''), ('digest_email', ''), ('digest_hour', '7');

-- One row per email sent, so nobody gets the same one twice.
create table public.lab_emails (
  key     text primary key,     -- overdue:<txn>:<due>, missing:<alert>, digest:<day>
  sent_to text not null,
  sent_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Every tool with where it is now
-- ---------------------------------------------------------------------------
create view public.lab_v_tools with (security_invoker = true) as
select t.asset_id, t.qr_code, t.name, t.category, t.brand, t.model, t.serial, t.spot_id, t.status, t.notes,
       t.nfc_uid, t.photo_path, t.photo_source_url, t.photo_error, t.created_at,
       case when t.status <> 'available' then t.status
            when last.action = 'out' then 'out'
            when exists (select 1 from public.lab_alerts a where a.asset_id = t.asset_id and a.type = 'missing_tool'
                            and a.status in ('open', 'acknowledged')) then 'missing'
            else 'available' end as state,
       o.txn_id, o.person_id as holder_id, p.name as holder, o.ts as out_since, due.at as due_at,
       coalesce(now() > due.at + make_interval(mins => g.minutes), false) as overdue
  from public.lab_tools t
  left join lateral (select x.* from public.lab_transactions x where x.asset_id = t.asset_id
                      order by x.ts desc, x.seq desc limit 1) last on true
  left join lateral (select last.txn_id, last.person_id, last.ts where last.action = 'out') o on true
  left join public.lab_people p on p.person_id = o.person_id
  left join lateral (select coalesce((select e.due_at from public.lab_extensions e where e.txn_id = o.txn_id
                                       order by e.ts desc limit 1), last.due_at) as at where o.txn_id is not null) due on true
  cross join (select coalesce((select case when value ~ '^[0-9]{1,4}$' then value::int end
                                 from public.lab_settings where key = 'grace_minutes'), 15) as minutes) g;

-- ---------------------------------------------------------------------------
-- What staff do from the app
-- ---------------------------------------------------------------------------
-- Who is acting, as written on records.
create function private.lab_me()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(trim(name), ''), email) from public.profiles where id = auth.uid()
$$;
grant execute on function private.lab_me() to authenticated;

-- "It's back": a return recorded by staff when the student never scanned it in.
create function public.lab_record_return(p_asset_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v record;
begin
  if not private.lab_is_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform 1 from public.lab_tools where asset_id = p_asset_id for update;
  select * into v from public.lab_transactions where asset_id = p_asset_id order by ts desc, seq desc limit 1;
  if v.action is distinct from 'out' then raise exception 'That tool is already in'; end if;
  insert into public.lab_transactions (txn_id, ts, asset_id, person_id, action, session_id, override_by, kiosk_id)
  values (gen_random_uuid()::text, greatest(now(), v.ts), p_asset_id, v.person_id, 'in', 'app', private.lab_me(), 'dashboard');
end $$;

create function public.lab_extend(p_txn_id text, p_due_at timestamptz, p_reason text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.lab_is_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_due_at is null or p_due_at <= now() then raise exception 'Pick a time later than now'; end if;
  if not exists (select 1 from public.lab_transactions where txn_id = p_txn_id and action = 'out') then
    raise exception 'That checkout was not found';
  end if;
  insert into public.lab_extensions (txn_id, due_at, by, reason) values (p_txn_id, p_due_at, private.lab_me(), p_reason);
end $$;

create function public.lab_answer_alert(p_alert_id text, p_status text, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.lab_is_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_status in ('resolved', 'false_alarm') and coalesce(trim(p_note), '') = '' then
    raise exception 'Say what happened before closing an alert';
  end if;
  update public.lab_alerts set status = p_status, resolution_note = nullif(trim(p_note), ''), resolved_by = private.lab_me()
   where alert_id = p_alert_id;
  if not found then raise exception 'That alert was not found'; end if;
end $$;

-- Ends a damage hold: back in use, or retired for good.
create function public.lab_end_hold(p_asset_id text, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.lab_is_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('available', 'retired') then raise exception 'Release or retire only'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Say what was checked or fixed'; end if;
  update public.lab_tools set status = p_status where asset_id = p_asset_id and status = 'quarantined';
  if not found then raise exception 'That tool is not on hold'; end if;
  update public.lab_damage set resolved_at = now(), resolved_by = private.lab_me(),
         resolution = case p_status when 'retired' then 'retired: ' else 'released: ' end || trim(p_note)
   where asset_id = p_asset_id and resolved_at is null;
end $$;

-- Tonight's sign-off. Signing again the same day replaces it.
create function public.lab_sign_check(p_confirmed integer, p_exceptions jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.lab_is_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.lab_checks (day, signed_by, confirmed, exceptions)
  values ((now() at time zone 'America/New_York')::date, private.lab_me(), p_confirmed, coalesce(p_exceptions, '[]'::jsonb))
  on conflict (day) do update set signed_by = excluded.signed_by, signed_at = now(),
         confirmed = excluded.confirmed, exceptions = excluded.exceptions;
end $$;

-- A new key for a kiosk, shown once. The old key stops working.
create function public.lab_new_kiosk_key(p_kiosk_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not private.lab_is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(trim(p_kiosk_id), '') = '' then raise exception 'Name the kiosk'; end if;
  insert into private.lab_kiosk_keys (kiosk_id, key_hash) values (trim(p_kiosk_id), encode(sha256(v_key::bytea), 'hex'))
  on conflict (kiosk_id) do update set key_hash = excluded.key_hash, created_at = now();
  insert into public.lab_kiosks (kiosk_id) values (trim(p_kiosk_id)) on conflict do nothing;
  return v_key;
end $$;
grant execute on function public.lab_record_return(text), public.lab_extend(text, timestamptz, text),
  public.lab_answer_alert(text, text, text), public.lab_end_hold(text, text, text),
  public.lab_sign_check(integer, jsonb), public.lab_new_kiosk_key(text) to authenticated;

-- ---------------------------------------------------------------------------
-- The kiosk's side (edge functions only)
-- ---------------------------------------------------------------------------
-- The kiosk a key belongs to, or null.
create function public.lab_kiosk_for_key(p_key text)
returns text language sql stable security definer set search_path = '' as $$
  select kiosk_id from private.lab_kiosk_keys where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
$$;

-- One queued record. Safe to send again. Updates touch only the fields that were sent.
create function public.lab_kiosk_push(p_kiosk text, p_kind text, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_kind = 'transaction' then
    insert into public.lab_transactions (txn_id, ts, asset_id, person_id, action, session_id, gate_photo, override_by,
                                         kiosk_id, paired_battery_id, kit_id, due_at)
    values (p ->> 'txn_id', (p ->> 'ts')::timestamptz, p ->> 'asset_id', p ->> 'person_id', p ->> 'action', p ->> 'session_id',
            p ->> 'gate_photo', p ->> 'override_by', p_kiosk, p ->> 'paired_battery_id', p ->> 'kit_id', (p ->> 'due_at')::timestamptz)
    on conflict (txn_id) do nothing;
  elsif p_kind = 'extension' then
    insert into public.lab_extensions (txn_id, due_at, by, ts, reason)
    values (p ->> 'txn_id', (p ->> 'due_at')::timestamptz, coalesce(p ->> 'by', ''), (p ->> 'ts')::timestamptz, p ->> 'reason')
    on conflict (txn_id, ts) do nothing;
  elsif p_kind = 'alert' then
    -- Staff answer alerts in the app, so the kiosk never changes an answer.
    insert into public.lab_alerts (alert_id, opened, type, spot_id, asset_id, last_person_id, last_checkout,
                                   snapshot_photo, gate_photo, details, last_seen)
    values (p ->> 'alert_id', (p ->> 'opened')::timestamptz, p ->> 'type', p ->> 'spot_id', p ->> 'asset_id', p ->> 'last_person_id',
            nullif(p ->> 'last_checkout', '')::timestamptz, p ->> 'snapshot_photo', p ->> 'gate_photo', p ->> 'details',
            (p ->> 'last_seen')::timestamptz)
    on conflict (alert_id) do update set last_seen = coalesce(excluded.last_seen, public.lab_alerts.last_seen),
            snapshot_photo = coalesce(excluded.snapshot_photo, public.lab_alerts.snapshot_photo),
            details = coalesce(excluded.details, public.lab_alerts.details);
  elsif p_kind = 'damage' then
    if p ? 'asset_id' then
      insert into public.lab_damage (report_id, asset_id, reported_by, severity, tags, notes, photo, opened)
      values (p ->> 'report_id', p ->> 'asset_id', p ->> 'reported_by', p ->> 'severity', p ->> 'tags', p ->> 'notes',
              p ->> 'photo', (p ->> 'opened')::timestamptz)
      on conflict (report_id) do nothing;
    else
      update public.lab_damage set resolved_by = p ->> 'resolved_by', resolution = p ->> 'resolution',
             resolved_at = (p ->> 'resolved_at')::timestamptz
       where report_id = p ->> 'report_id' and resolved_at is null;
    end if;
  elsif p_kind = 'person' then
    update public.lab_people set pin_hash = p ->> 'pin_hash' where person_id = p ->> 'person_id' and p ? 'pin_hash';
  elsif p_kind = 'tool' then
    if nullif(p ->> 'nfc_uid', '') is not null then  -- a sticker moved to another tool leaves the old one
      update public.lab_tools set nfc_uid = null where nfc_uid = p ->> 'nfc_uid' and asset_id <> p ->> 'asset_id';
    end if;
    update public.lab_tools set
           nfc_uid = case when p ? 'nfc_uid' then nullif(p ->> 'nfc_uid', '') else nfc_uid end,
           photo_path = coalesce(p ->> 'photo', photo_path),
           -- a tool retired in the app stays retired, whatever an offline kiosk says later
           status = case when p ? 'status' and status <> 'retired' then p ->> 'status' else status end
     where asset_id = p ->> 'asset_id';
  elsif p_kind = 'health' then
    insert into public.lab_kiosks (kiosk_id, last_sync, queue_size, last_snapshot)
    values (p_kiosk, now(), (p ->> 'queue_size')::int, (p ->> 'last_snapshot')::timestamptz)
    on conflict (kiosk_id) do update set last_sync = excluded.last_sync, queue_size = excluded.queue_size,
            last_snapshot = excluded.last_snapshot;
  else
    insert into public.lab_kiosk_log (kind, key, payload)
    values (p_kind, coalesce(p ->> 'snapshot_id', p ->> 'reprint_id', md5(p::text)), p)
    on conflict (kind, key) do nothing;
  end if;
end $$;

-- Everything the kiosk keeps a copy of.
create function public.lab_kiosk_pull()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'tools', (select coalesce(jsonb_agg(to_jsonb(t) - 'photo_source_url' - 'photo_error' - 'created_at' - 'updated_at'), '[]') from public.lab_tools t),
    'people', (select coalesce(jsonb_agg(to_jsonb(p) - 'updated_at'), '[]') from public.lab_people p),
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}') from public.lab_settings
                  where key not in ('emails_on', 'alert_email', 'digest_email', 'digest_hour')),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('alert_id', alert_id, 'status', status, 'resolution_note', resolution_note)), '[]')
                 from public.lab_alerts where opened > now() - interval '90 days'),
    'returns', (select coalesce(jsonb_agg(to_jsonb(x) - 'seq' order by x.seq), '[]') from public.lab_transactions x
                 where x.kiosk_id = 'dashboard' and x.ts > now() - interval '90 days'),
    'extensions', (select coalesce(jsonb_agg(jsonb_build_object('txn_id', txn_id, 'due_at', due_at, 'by', by, 'ts', ts, 'reason', reason) order by ts), '[]')
                     from public.lab_extensions where ts > now() - interval '90 days'))
$$;
revoke all on function public.lab_kiosk_for_key(text), public.lab_kiosk_push(text, text, jsonb), public.lab_kiosk_pull() from public, anon, authenticated;
grant execute on function public.lab_kiosk_for_key(text), public.lab_kiosk_push(text, text, jsonb), public.lab_kiosk_pull() to service_role;

-- ---------------------------------------------------------------------------
-- The five-minute job (lab-jobs): copies tool pictures in and sends the emails
-- ---------------------------------------------------------------------------
create table private.lab_secrets (key text primary key, value text not null);
insert into private.lab_secrets (key, value) values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

create function public.lab_cron_secret_ok(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.lab_secrets where key = 'cron_secret' and value = p_secret)
$$;
revoke all on function public.lab_cron_secret_ok(text) from public, anon, authenticated;
grant execute on function public.lab_cron_secret_ok(text) to service_role;

-- Skipped where pg_cron isn't installed (the local test database).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lab-jobs-every-5-min', '*/5 * * * *', $job$
      select net.http_post(
        url := 'https://xeiyzuolymbytegenevi.supabase.co/functions/v1/lab-jobs',
        headers := jsonb_build_object('Content-Type', 'application/json',
                     'x-lab-cron', (select value from private.lab_secrets where key = 'cron_secret')),
        body := '{}'::jsonb, timeout_milliseconds := 60000)
    $job$);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Who can read and change what
-- ---------------------------------------------------------------------------
alter table public.lab_members      enable row level security;
alter table public.lab_tools        enable row level security;
alter table public.lab_people       enable row level security;
alter table public.lab_transactions enable row level security;
alter table public.lab_extensions   enable row level security;
alter table public.lab_alerts       enable row level security;
alter table public.lab_damage       enable row level security;
alter table public.lab_checks       enable row level security;
alter table public.lab_kiosk_log    enable row level security;
alter table public.lab_kiosks       enable row level security;
alter table public.lab_settings     enable row level security;
alter table public.lab_emails       enable row level security;
alter table private.lab_kiosk_keys  enable row level security;
alter table private.lab_secrets     enable row level security;

revoke all on public.lab_members, public.lab_tools, public.lab_people, public.lab_transactions, public.lab_extensions,
  public.lab_alerts, public.lab_damage, public.lab_checks, public.lab_kiosk_log, public.lab_kiosks, public.lab_settings,
  public.lab_emails, public.lab_v_tools from anon, authenticated;
revoke all on private.lab_kiosk_keys, private.lab_secrets from public, anon, authenticated;

grant select on public.lab_tools, public.lab_transactions, public.lab_extensions, public.lab_alerts, public.lab_damage,
  public.lab_checks, public.lab_kiosks, public.lab_settings, public.lab_v_tools to authenticated;
-- Everything about a person except the PIN mark.
grant select (person_id, id_code, name, email, role, active, updated_at) on public.lab_people to authenticated;
grant insert (person_id, id_code, name, email, role, active) on public.lab_people to authenticated;
grant update (id_code, name, email, role, active) on public.lab_people to authenticated;
grant insert (asset_id, qr_code, name, category, brand, model, serial, spot_id, notes, photo_path, photo_source_url) on public.lab_tools to authenticated;
grant update (qr_code, name, category, brand, model, serial, spot_id, status, notes, nfc_uid, photo_path, photo_source_url, photo_error) on public.lab_tools to authenticated;
grant update (value) on public.lab_settings to authenticated;
grant all on public.lab_members, public.lab_tools, public.lab_people, public.lab_transactions, public.lab_extensions,
  public.lab_alerts, public.lab_damage, public.lab_checks, public.lab_kiosk_log, public.lab_kiosks, public.lab_settings,
  public.lab_emails, public.lab_v_tools to service_role;

create policy "lab members read" on public.lab_tools        for select to authenticated using (private.lab_is_member());
create policy "lab members add"  on public.lab_tools        for insert to authenticated with check (private.lab_is_member());
create policy "lab members edit" on public.lab_tools        for update to authenticated using (private.lab_is_member()) with check (private.lab_is_member());
create policy "lab members read" on public.lab_people       for select to authenticated using (private.lab_is_member());
create policy "lab members add"  on public.lab_people       for insert to authenticated with check (private.lab_is_member());
create policy "lab members edit" on public.lab_people       for update to authenticated using (private.lab_is_member()) with check (private.lab_is_member());
create policy "lab members read" on public.lab_transactions for select to authenticated using (private.lab_is_member());
create policy "lab members read" on public.lab_extensions   for select to authenticated using (private.lab_is_member());
create policy "lab members read" on public.lab_alerts       for select to authenticated using (private.lab_is_member());
create policy "lab members read" on public.lab_damage       for select to authenticated using (private.lab_is_member());
create policy "lab members read" on public.lab_checks       for select to authenticated using (private.lab_is_member());
create policy "lab members read" on public.lab_kiosks       for select to authenticated using (private.lab_is_member());
create policy "lab members read" on public.lab_settings     for select to authenticated using (private.lab_is_member());
create policy "lab admins edit"  on public.lab_settings     for update to authenticated using (private.lab_is_admin()) with check (private.lab_is_admin());

-- Tool, gate and damage photos: private, members only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lab-photos', 'lab-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "lab photos read" on storage.objects for select to authenticated
  using (bucket_id = 'lab-photos' and private.lab_is_member());
create policy "lab photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'lab-photos' and private.lab_is_member() and name ~ '^tools/[0-9a-f-]{36}\.jpg$');
