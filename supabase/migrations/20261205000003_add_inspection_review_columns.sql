-- Move AI condition grade & confidence to server-side human inspection workflow
alter table public.storage_applications
  add column if not exists inspection_status text not null default '검수 대기'
    check (inspection_status in ('검수 대기', '검수 완료', '반려')),
  add column if not exists ai_grade_draft text,
  add column if not exists ai_confidence numeric(4,3),
  add column if not exists confirmed_grade text;
