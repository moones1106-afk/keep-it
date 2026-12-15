-- 골프 전환 및 등급별 선택형 손해면책 (현금 보증금 5만원 폐지) 반영 (2026-12-15)
-- 새 컬럼은 모두 기본값이 있어 마이그레이션 전후 모두 호환됩니다.

alter table public.rental_orders
  add column if not exists waiver_plan text not null default 'basic'
    check (waiver_plan in ('basic', 'full')),
  add column if not exists waiver_fee integer not null default 0
    check (waiver_fee >= 0);

alter table public.rental_catalog
  add column if not exists grade text not null default '스탠다드'
    check (grade in ('스탠다드', '프리미엄', '투어')),
  add column if not exists waiver_fee integer not null default 6000
    check (waiver_fee >= 0),
  add column if not exists deductible_cap integer not null default 200000
    check (deductible_cap >= 0);

update public.rental_catalog
set deposit = 0;
