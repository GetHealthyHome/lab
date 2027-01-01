-- Who gets in, what the kiosk sends, and what staff do with it (issue #37).
\set ON_ERROR_STOP 1
alter default privileges grant execute on functions to public;  -- this file's own helpers only
\set admin  '''00000000-0000-0000-0000-00000000000a'''
\set staff  '''00000000-0000-0000-0000-00000000000b'''
\set boss   '''00000000-0000-0000-0000-00000000000c'''
create function pg_temp.ok(ok boolean, what text) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if; raise notice 'ok: %', what; end $$;
-- Runs SQL that must be refused.
create function pg_temp.refused(sql text, what text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'ok: % (%)', what, sqlerrm; return; end;
  raise exception 'FAILED, it was allowed: %', what;
end $$;
insert into public.profiles (id, email, name, role) values
  (:admin, 'lab.admin@example.com', 'Lab Admin', 'field'), (:staff, 'lab.staff@example.com', 'Lab Staff', 'field'),
  (:boss, 'company.admin@example.com', 'Company Admin', 'admin');
insert into public.lab_members (profile_id, role) values (:admin, 'admin');

-- The list decides, not the company role ------------------------------------
select set_config('request.jwt.claim.sub', :admin, false);
set role authenticated;
select public.lab_set_member('LAB.staff@example.com', 'staff');
select pg_temp.ok(public.lab_my_role() = 'admin' and (select count(*) = 2 from public.lab_members_list()), 'an admin adds people by email');
select pg_temp.refused($$select public.lab_set_member('nobody@example.com', 'staff')$$, 'only someone with a login can be added');
select pg_temp.refused($$select public.lab_set_member('lab.admin@example.com', null)$$, 'an admin can''t lock themselves out');
insert into public.lab_tools (asset_id, name, brand, serial) values ('HHA-001', 'Impact driver', 'Milwaukee', 'AB12'), ('HHA-002', 'Gauge', 'Fieldpiece', null);
insert into public.lab_people (person_id, name) values ('S-1', 'Sam Student');
select pg_temp.refused($$insert into public.lab_tools (asset_id, name, brand, serial) values ('HHA-003', 'Again', 'milwaukee', 'ab12')$$, 'the same serial is not added twice');

select set_config('request.jwt.claim.sub', :boss, false);
select pg_temp.ok(public.lab_my_role() is null, 'a company admin off the list has no role');
select pg_temp.ok((select count(*) from public.lab_tools) + (select count(name) from public.lab_people) + (select count(*) from public.lab_v_tools)
                  + (select count(*) from public.lab_settings) = 0, 'and sees nothing');
select pg_temp.refused($$insert into public.lab_tools (asset_id, name) values ('X', 'X')$$, 'and adds nothing');
select pg_temp.refused($$select public.lab_record_return('HHA-001')$$, 'and records nothing');
select pg_temp.refused($$select public.lab_set_member('company.admin@example.com', 'admin')$$, 'and can''t add themselves');
select pg_temp.refused($$insert into public.lab_members (profile_id) values ('00000000-0000-0000-0000-00000000000c')$$, 'not even directly');

select set_config('request.jwt.claim.sub', :staff, false);
select pg_temp.ok((select count(*) = 2 from public.lab_v_tools where state = 'available'), 'staff see the tools');
select pg_temp.refused($$select pin_hash from public.lab_people$$, 'staff can''t read PIN marks');
select pg_temp.refused($$update public.lab_people set pin_hash = 'x'$$, 'or set them');
select pg_temp.refused($$select public.lab_new_kiosk_key('gate-1')$$, 'staff can''t make a kiosk key');
select pg_temp.refused($$select public.lab_kiosk_pull()$$, 'only the kiosk function can pull');
select pg_temp.refused($$delete from public.lab_transactions$$, 'history can''t be deleted');
update public.lab_settings set value = 'yes' where key = 'emails_on';
select pg_temp.ok((select value = 'no' from public.lab_settings where key = 'emails_on'), 'staff can''t switch emails on');
reset role;
set role anon;
select pg_temp.refused($$select * from public.lab_tools$$, 'signed-out visitors see nothing');
reset role;

-- The kiosk ------------------------------------------------------------------
select set_config('request.jwt.claim.sub', :admin, false);
set role authenticated;
select public.lab_new_kiosk_key('gate-1') as key \gset
reset role;
set role service_role;
select pg_temp.ok(public.lab_kiosk_for_key(:'key') = 'gate-1' and public.lab_kiosk_for_key('nope') is null, 'the key names the kiosk');
create function pg_temp.push(kind text, p jsonb) returns void language sql as $$ select public.lab_kiosk_push('gate-1', kind, p) $$;
select pg_temp.push('transaction', jsonb_build_object('txn_id', 't1', 'ts', now() - interval '5 hours', 'asset_id', 'HHA-001',
  'person_id', 'S-1', 'action', 'out', 'session_id', 's', 'due_at', now() - interval '1 hour')) from generate_series(1, 2);
select pg_temp.push('person', '{"person_id": "S-1", "pin_hash": "h1$abc"}');
select pg_temp.push('tool', '{"asset_id": "HHA-001", "nfc_uid": "04AA"}');
select pg_temp.push('tool', '{"asset_id": "HHA-002", "nfc_uid": "04AA"}');
select pg_temp.push('snapshot', '{"snapshot_id": "sn1", "spots": "{}"}') from generate_series(1, 2);
select pg_temp.push('health', '{"queue_size": 0}');
select pg_temp.ok((select count(*) = 1 from public.lab_transactions) and (select count(*) = 1 from public.lab_kiosk_log), 'sent twice, kept once');
select pg_temp.ok((select overdue and holder = 'Sam Student' and nfc_uid is null from public.lab_v_tools where asset_id = 'HHA-001'), 'overdue with its borrower; a moved sticker leaves the old tool');
select pg_temp.ok((select nfc_uid = '04AA' from public.lab_tools where asset_id = 'HHA-002'), 'and lands on the new one');
select pg_temp.ok((select j #>> '{people,0,pin_hash}' = 'h1$abc' and not j -> 'settings' ? 'alert_email' and jsonb_array_length(j -> 'tools') = 2
                     from public.lab_kiosk_pull() j), 'the kiosk gets PIN marks back, and no staff emails');
-- PINs from the website: the same mark the kiosk would make (pins.py: 'h1$' + HMAC-SHA256 of the PIN).
select pg_temp.refused($$select public.lab_kiosk_pin_key('short')$$, 'a bad PIN key is refused');
reset role;
select set_config('request.jwt.claim.sub', :staff, false);
set role authenticated;
select pg_temp.refused($$select public.lab_give_pin('S-1')$$, 'no website PINs before the kiosk shares its key');
select pg_temp.refused($$select public.lab_kiosk_pin_key(repeat('ab', 32))$$, 'staff can''t set the key');
set role service_role;
select public.lab_kiosk_pin_key(repeat('ab', 32));
set role authenticated;
insert into public.lab_people (person_id, name, role) values ('P-8', 'Ina Instructor', 'instructor');
select public.lab_give_pin('S-1') as pin \gset
select pg_temp.ok(:'pin' ~ '^\d{4}$' and public.lab_give_pin('P-8') ~ '^\d{6}$', 'students get 4 digits, staff 6');
select pg_temp.ok((select has_pin from public.lab_people where person_id = 'P-8'), 'staff see that someone has a PIN');
-- Staff choose their own.
select public.lab_choose_pin('P-8', '482915');
select pg_temp.refused($$select public.lab_choose_pin('P-8', '48291')$$, 'a chosen PIN has 6 digits');
select pg_temp.refused($$select public.lab_choose_pin('P-8', '777777')$$, 'not all the same digit');
select pg_temp.refused($$select public.lab_choose_pin('P-8', '456789')$$, 'not a run of digits');
select pg_temp.refused($$select public.lab_choose_pin('S-1', '482916')$$, 'students don''t choose');
insert into public.lab_people (person_id, name, role) values ('P-7', 'Ida Instructor', 'instructor');
select pg_temp.refused($$select public.lab_choose_pin('P-7', '482915')$$, 'a PIN someone has is refused');
select set_config('request.jwt.claim.sub', :boss, false);
select pg_temp.refused($$select public.lab_give_pin('S-1')$$, 'someone off the list can''t give PINs');
select pg_temp.refused($$select public.lab_choose_pin('P-8', '593027')$$, 'or choose them');
reset role;
select pg_temp.ok((select pin_hash = 'h1$' || encode(extensions.hmac('482915', decode(repeat('ab', 32), 'hex'), 'sha256'), 'hex')
                     from public.lab_people where person_id = 'P-8'), 'a chosen PIN gets the kiosk''s mark');
select pg_temp.ok((select pin_hash = 'h1$' || encode(extensions.hmac(convert_to(:'pin', 'UTF8'), decode(repeat('ab', 32), 'hex'), 'sha256'), 'hex')
                     from public.lab_people where person_id = 'S-1'), 'the mark is the one the kiosk makes');
delete from public.lab_people where person_id = 'P-8';
set role service_role;
-- A late offline sync: an older return arriving after a newer checkout doesn't win.
select pg_temp.push('transaction', jsonb_build_object('txn_id', 't0', 'ts', now() - interval '9 hours', 'asset_id', 'HHA-001', 'person_id', 'S-1', 'action', 'in'));
select pg_temp.ok((select state = 'out' from public.lab_v_tools where asset_id = 'HHA-001'), 'late records keep their own time');
select pg_temp.push('alert', jsonb_build_object('alert_id', 'a1', 'opened', now(), 'type', 'missing_tool', 'asset_id', 'HHA-002'));
select pg_temp.push('damage', jsonb_build_object('report_id', 'd1', 'opened', now(), 'severity', 'safety_hazard', 'asset_id', 'HHA-002'));
select pg_temp.ok((select state = 'missing' from public.lab_v_tools where asset_id = 'HHA-002'), 'a missing tool shows as missing');
select pg_temp.push('tool', '{"asset_id": "HHA-002", "status": "quarantined"}');
reset role;

-- Staff answer ----------------------------------------------------------------
select set_config('request.jwt.claim.sub', :staff, false);
set role authenticated;
select public.lab_extend('t1', now() + interval '1 day');
select pg_temp.ok((select not overdue from public.lab_v_tools where asset_id = 'HHA-001'), 'an extended loan is no longer overdue');
select public.lab_record_return('HHA-001');
select pg_temp.ok((select state = 'available' and holder is null and due_at is null from public.lab_v_tools where asset_id = 'HHA-001'), 'staff record a return');
select pg_temp.refused($$select public.lab_record_return('HHA-001')$$, 'not twice');
select pg_temp.refused($$select public.lab_answer_alert('a1', 'resolved', '')$$, 'closing an alert needs a note');
select public.lab_answer_alert('a1', 'resolved', 'Found on the bench');
select public.lab_end_hold('HHA-002', 'retired', 'Cracked case');
select pg_temp.ok((select resolved_by = 'Lab Staff' and resolution = 'retired: Cracked case' from public.lab_damage), 'ending a hold closes its damage report');
select public.lab_sign_check(1, '[]'), public.lab_sign_check(2, '[]');
select pg_temp.ok((select count(*) = 1 and max(confirmed) = 2 from public.lab_checks), 'signing twice keeps the last');
insert into storage.objects (bucket_id, name) values ('lab-photos', 'tools/' || gen_random_uuid() || '.jpg');
select pg_temp.refused($$insert into storage.objects (bucket_id, name) values ('other', 'tools/' || gen_random_uuid() || '.jpg')$$, 'photos only go in this app''s bucket');
reset role;
set role service_role;
select pg_temp.push('alert', jsonb_build_object('alert_id', 'a1', 'opened', now(), 'type', 'missing_tool', 'last_seen', now()));
select pg_temp.push('tool', '{"asset_id": "HHA-002", "status": "available"}');
select pg_temp.ok((select status = 'resolved' from public.lab_alerts) and (select status = 'retired' from public.lab_tools where asset_id = 'HHA-002'),
                  'the kiosk never undoes a staff answer');
reset role;
update public.profiles set active = false where id = :staff;
select set_config('request.jwt.claim.sub', :staff, false);
set role authenticated;
select pg_temp.ok((select count(*) = 0 from public.lab_tools), 'a switched-off login loses access');
reset role;
