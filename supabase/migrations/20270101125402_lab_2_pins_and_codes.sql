-- PINs given on the website. The kiosk shares the key it makes PIN marks with, so the website can make the same
-- mark and check that nobody else has that PIN. The PIN itself is shown once and never stored.
-- shortcut: one kiosk. A second one would need to take this key instead of making its own.

alter table public.lab_people add column has_pin boolean not null generated always as (pin_hash is not null) stored;
grant select (has_pin) on public.lab_people to authenticated;

create function public.lab_kiosk_pin_key(p_key text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then raise exception 'Bad PIN key'; end if;
  insert into private.lab_secrets (key, value) values ('pin_key', p_key)
  on conflict (key) do update set value = excluded.value where private.lab_secrets.value <> excluded.value;
end $$;
grant execute on function public.lab_kiosk_pin_key(text) to service_role;

-- A new random PIN nobody else has: 4 digits for students, 6 for staff. Any older PIN stops working.
create function public.lab_give_pin(p_person_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  k bytea := (select decode(value, 'hex') from private.lab_secrets where key = 'pin_key');
  digits int := (select case role when 'student' then 4 else 6 end from public.lab_people where person_id = p_person_id);
  pin text;
begin
  if not private.lab_is_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if digits is null then raise exception 'That person isn''t on the list any more'; end if;
  if k is null then raise exception 'The kiosk isn''t ready for this yet. Check that it''s connected and up to date.'; end if;
  for i in 1..50 loop
    pin := lpad((('x' || encode(extensions.gen_random_bytes(7), 'hex'))::bit(56)::bigint % (10 ^ digits)::bigint)::text, digits, '0');
    begin
      update public.lab_people set pin_hash = 'h1$' || encode(extensions.hmac(convert_to(pin, 'UTF8'), k, 'sha256'), 'hex')
       where person_id = p_person_id;
      insert into public.lab_kiosk_log (kind, key, payload)
      values ('website_pin', gen_random_uuid()::text, jsonb_build_object('person_id', p_person_id, 'by', auth.uid()));
      return pin;
    exception when unique_violation then null; -- someone has that one, so draw again
    end;
  end loop;
  raise exception 'No free PIN found. Try again.';
end $$;
grant execute on function public.lab_give_pin(text) to authenticated;

-- A short code for each tool, for labels and notes: letter, digit, letter, such as K7M. No I, L or O, and never a word.
-- The arithmetic walks through all 4,232 codes in a mixed-up order before one could repeat.
alter table public.lab_tools add column code_no bigint not null generated always as identity;
alter table public.lab_tools add column code text not null unique generated always as (
  substr('ABCDEFGHJKMNPQRSTUVWXYZ', ((code_no * 1789 + 1000) % 4232 / 184)::int + 1, 1)
  || substr('23456789', ((code_no * 1789 + 1000) % 184 / 23)::int + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ', ((code_no * 1789 + 1000) % 23)::int + 1, 1)) stored;

create or replace view public.lab_v_tools with (security_invoker = true) as
select t.asset_id, t.qr_code, t.name, t.category, t.brand, t.model, t.serial, t.spot_id, t.status, t.notes,
       t.nfc_uid, t.photo_path, t.photo_source_url, t.photo_error, t.created_at,
       case when t.status <> 'available' then t.status
            when last.action = 'out' then 'out'
            when exists (select 1 from public.lab_alerts a where a.asset_id = t.asset_id and a.type = 'missing_tool'
                            and a.status in ('open', 'acknowledged')) then 'missing'
            else 'available' end as state,
       o.txn_id, o.person_id as holder_id, p.name as holder, o.ts as out_since, due.at as due_at,
       coalesce(now() > due.at + make_interval(mins => g.minutes), false) as overdue, t.code
  from public.lab_tools t
  left join lateral (select x.* from public.lab_transactions x where x.asset_id = t.asset_id
                      order by x.ts desc, x.seq desc limit 1) last on true
  left join lateral (select last.txn_id, last.person_id, last.ts where last.action = 'out') o on true
  left join public.lab_people p on p.person_id = o.person_id
  left join lateral (select coalesce((select e.due_at from public.lab_extensions e where e.txn_id = o.txn_id
                                       order by e.ts desc limit 1), last.due_at) as at where o.txn_id is not null) due on true
  cross join (select coalesce((select case when value ~ '^[0-9]{1,4}$' then value::int end
                                 from public.lab_settings where key = 'grace_minutes'), 15) as minutes) g;
