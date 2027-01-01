-- Staff choose their own 6-digit PIN on the website. Only the mark is stored, the same one lab_give_pin makes.
create function public.lab_choose_pin(p_person_id text, p_pin text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  k bytea := (select decode(value, 'hex') from private.lab_secrets where key = 'pin_key');
begin
  if not private.lab_is_member() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{6}$' then raise exception 'A PIN is 6 numbers'; end if;
  if p_pin ~ '^(.)\1+$' or strpos('01234567890', p_pin) > 0 or strpos('09876543210', p_pin) > 0 then
    raise exception 'That PIN is too easy to guess. Pick another one.';
  end if;
  if k is null then raise exception 'The kiosk isn''t ready for this yet. Check that it''s connected and up to date.'; end if;
  update public.lab_people set pin_hash = 'h1$' || encode(extensions.hmac(convert_to(p_pin, 'UTF8'), k, 'sha256'), 'hex')
   where person_id = p_person_id and role <> 'student';
  if not found then raise exception 'Only staff choose their own PIN'; end if;
  insert into public.lab_kiosk_log (kind, key, payload)
  values ('website_pin', gen_random_uuid()::text, jsonb_build_object('person_id', p_person_id, 'by', auth.uid()));
exception when unique_violation then raise exception 'You can''t use that PIN. Pick another one.';
end $$;
grant execute on function public.lab_choose_pin(text, text) to authenticated;
