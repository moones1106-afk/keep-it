-- 박준영 가격·플랜 기준 반영 (2026-12-06)
-- 3일 대여료 = max(2만원, 확정 가액 × 8% × 수요계수(높음 1.2 / 보통 1.0 / 낮음 0.85))
--   최소 2만원: 대여 1건 고정비(약 7~8천원) ÷ 키빗 몫(약 38%) ≈ 손익분기 대여료
--   상한: 대여자 표시 3일 가격 ≤ 신품가의 4%, 전자기기는 2%, 캠핑은 최대 6만원 (2026-12 렌탈샵 조사)
--   최소 2만원이 상한보다 우선해요
--   물건마다 대여료 = max(2만원, 3일 대여료 × 기간 배수) → 1~2일 대여도 최소 2만원
--   기간 배수: 1~3일 일수÷3, 4~7일 1 + 15%씩, 8일부터 1.6 + 10%씩 (장기 할인)
-- day_rate(대여자 표시 하루 가격) = 3일 대여료 ÷ 3 × 1.1(수수료 10% 포함), 보증금 50,000원 고정
-- 보관 신청: 플랜(안심 60 / 기본 70 / 수익 80%), 추가 보장(월 가액 0.5%, 최소 500원), 수거 방법
-- 대여 주문: 받는 방법(택배/보관소), 반납 방법(문 앞/보관소), 보관소 할인
-- 새 컬럼은 모두 nullable 이거나 기본값이 있어, 앱이 이 마이그레이션 전후 모두 동작해요.

-- 1. 보관 신청
alter table public.storage_applications
  add column if not exists plan text
    check (plan in ('safe', 'basic', 'profit')),
  add column if not exists protection text
    check (protection in ('basic', 'plus')),
  add column if not exists protection_fee integer not null default 0
    check (protection_fee >= 0),
  add column if not exists est_value_min integer
    check (est_value_min >= 0),
  add column if not exists est_value_max integer
    check (est_value_max >= 0),
  add column if not exists demand_level text
    check (demand_level in ('높음', '보통', '낮음')),
  add column if not exists rent_3d_owner integer not null default 0
    check (rent_3d_owner >= 0),
  add column if not exists per_rental_income integer not null default 0
    check (per_rental_income >= 0),
  add column if not exists pickup_method text not null default 'visit'
    check (pickup_method in ('visit', 'self')),
  add column if not exists pickup_fee integer not null default 0
    check (pickup_fee >= 0),
  add column if not exists new_price integer
    check (new_price >= 0);

-- 2. 대여 주문
alter table public.rental_orders
  add column if not exists receive_method text not null default 'parcel'
    check (receive_method in ('parcel', 'store')),
  add column if not exists return_method text not null default 'door'
    check (return_method in ('door', 'store')),
  add column if not exists store_discount integer not null default 0
    check (store_discount >= 0);

-- 3. 대여 카탈로그: 크기 + 새 가격
alter table public.rental_catalog
  add column if not exists size text not null default '중형'
    check (size in ('소형', '중형', '대형'));

update public.rental_catalog as c
set day_rate = v.day_rate,
    deposit = 50000,
    size = v.size
from (values
  ('tent', 7300, '중형'),
  ('sleep', 7300, '중형'),
  ('chair', 7300, '중형'),
  ('lamp', 7300, '소형'),
  ('cool', 7300, '중형'),
  ('cam', 7300, '소형'),
  ('bag', 7300, '중형')
) as v(id, day_rate, size)
where c.id = v.id;
