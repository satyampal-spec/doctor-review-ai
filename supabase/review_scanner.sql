-- Run once in Supabase → SQL Editor (project used by doctor-review-ai).

-- 1. Private feedback from patients who rate 1–2 stars on /review/scan/<clinic_id>
create table if not exists public.review_feedback (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  clinic_id    text not null,
  doctor_name  text,
  rating       smallint not null check (rating between 1 and 5),
  patient_name text,
  phone        text,
  issue        text,
  details      text,
  resolved     boolean not null default false
);
create index if not exists review_feedback_clinic_idx on public.review_feedback (clinic_id, created_at desc);

-- Patients (anon key) may only INSERT feedback; they can't read anyone's
-- feedback back. Read it from the Supabase dashboard (or a service-role key).
alter table public.review_feedback enable row level security;
drop policy if exists "anon can submit feedback" on public.review_feedback;
create policy "anon can submit feedback" on public.review_feedback
  for insert to anon with check (true);

-- Optional per-doctor Google Form for ratings below 3 stars:
alter table public.clinics add column if not exists feedback_form_url text;

-- 2. Onboard Dr. Neelima Talari (gynecologist, Marathahalli).
--    clinic_name '' = not shown on the page (column is NOT NULL). Set it, and replace google_profile_url with the
--    https://search.google.com/local/writereview?placeid=<PLACE_ID> link
--    once you have her Place ID (opens the review box directly on Android).
insert into public.clinics (id, doctor_name, clinic_name, specialization, location, google_profile_url)
values (
  'clinic_neelima',
  'Dr. Neelima Talari',
  '',
  'Gynecologist & Obstetrician',
  'Marathahalli, Bengaluru, Karnataka',
  'https://share.google/6jEygaDdDsn7UHqrM'
)
on conflict (id) do nothing;
