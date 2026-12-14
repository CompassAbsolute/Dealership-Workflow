-- Run once in the Supabase SQL editor.
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  type text not null check (type in ('booking', 'enquiry')),
  name text not null,
  email text not null,
  phone text not null,
  vehicle text,
  message text,
  preferred_at text,
  contact_by text not null check (contact_by in ('email', 'whatsapp')),
  consent boolean not null default false,
  status text not null default 'new' check (status in ('new', 'confirmed', 'resolved_by_phone', 'cancelled')),
  appointment_at timestamptz,
  call_notes text,
  followed_up_at timestamptz,
  found text check (found in ('yes', 'partly', 'no')),
  feedback text,
  reminded_at timestamptz,        -- visit reminder sent
  nudged_at timestamptz,          -- sales told nobody had called yet
  second_followup_at timestamptz, -- feedback reminder sent
  ip text                         -- sender's IP, only for the spam limit
);

-- No policies on purpose: the public (anon) key can read and write nothing.
-- Only the secret key stored in n8n gets through.
alter table public.bookings enable row level security;

create index bookings_due_followup on public.bookings (appointment_at)
  where followed_up_at is null;
create index bookings_new on public.bookings (created_at) where status = 'new';

-- Already set up with the first version? Skip everything above and run only this:
-- alter table public.bookings
--   add column if not exists reminded_at timestamptz,
--   add column if not exists nudged_at timestamptz,
--   add column if not exists second_followup_at timestamptz,
--   add column if not exists ip text;
-- create index if not exists bookings_new on public.bookings (created_at) where status = 'new';

-- Privacy: a client asks you to delete their details (replace the email):
-- delete from public.bookings where email = 'client@example.com';
-- Then delete their rows from the Google Sheet too.
-- IP addresses are only needed for 10 minutes. Clear older ones (n8n or pg_cron can run this daily):
-- update public.bookings set ip = null where ip is not null and created_at < now() - interval '1 day';
