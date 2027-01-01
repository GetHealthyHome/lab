-- The bits of the shared Supabase project this app leans on, for a plain local Postgres.
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
alter role service_role bypassrls;
create schema auth; create schema private; create schema storage; create schema extensions;
create extension pgcrypto schema extensions;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public, private, storage to anon, authenticated, service_role;
create table public.profiles (
  id uuid primary key, email text not null, name text not null default '', role text not null default 'auditor', active boolean not null default true
);
create function private.touch() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
-- As on the live project since 2026-10-19: new objects have no access until a migration grants it.
alter default privileges revoke execute on functions from public;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant select, insert on storage.objects to authenticated;
