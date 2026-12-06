// 최소 대여료: 3일 기준 2만원(수수료 전) → 대여자 표시가 22,000원 (박준영 손익분기 기준)
export const MIN_RENT_3D = 20000;
export const MIN_RENT_SHOWN = 22000;

// day_rate = 대여자에게 보이는 하루 가격(수수료 10% 포함) = 3일 대여료 ÷ 3 × 1.1
// 3일 대여료 상한: 대여자 표시가 ≤ 신품가의 4%(전자기기 2%), 캠핑은 최대 6만원 (렌탈샵보다 싸게). 최소 2만원이 상한보다 우선

// 장기 할인: 3일 넘으면 4~7일째는 하루 3일 요금의 15%, 8일째부터 10%만 더 받아요 (앱 rentMult와 같은 식)
export const rentMult = (d) => (d <= 3 ? d / 3 : d <= 7 ? 1 + (d - 3) * 0.15 : 1.6 + (d - 7) * 0.1);
const r100 = (n) => Math.round(n / 100) * 100;
// 대여자가 내는 물건 1개 대여료(수수료 포함) — 앱 showFor와 같은 계산
export const rentShown = (dayRate, days) => {
  const b3 = Math.max(MIN_RENT_3D, r100((Number(dayRate) || 0) * 3 / 1.1));
  return r100(Math.max(MIN_RENT_3D, r100(b3 * rentMult(days))) * 1.1);
};
export const DEFAULT_CATALOG = [
  {
    id: 'tent',
    art_key: 'tent',
    name: '3~4인 원터치 텐트',
    category: '캠핑',
    day_rate: 7300,
    deposit: 50000,
    size: '중형',
    why: '처음이어도 5분이면 설치돼요',
    description:
      '펼치기만 하면 서는 원터치 텐트라 첫 캠핑에 부담이 적어요. 3~4인 가족이 자기 넉넉하고, 플라이와 그라운드시트까지 함께 보내드려요.',
    condition_text: 'A등급 · 2회 사용, 오염 없음',
    owner_initial: '민',
    rating: 4.9,
    review_count: 31,
    included: '텐트 본체, 플라이, 그라운드시트, 팩·스트링',
    tags: ['가족', '첫 캠핑', '3~4인', '설치 쉬움'],
    sort_order: 1,
  },
  {
    id: 'sleep',
    art_key: 'sleep',
    name: '동계 침낭 2개',
    category: '캠핑',
    day_rate: 7300,
    deposit: 50000,
    size: '중형',
    why: '산은 밤에 영하로 떨어질 수 있어요',
    description:
      '영하 5도까지 버티는 동계 침낭 2개예요. 산속은 밤 기온이 많이 떨어지니 봄·가을에도 챙기면 든든해요. 사용 후 전문 세탁해서 보내드려요.',
    condition_text: 'A등급 · 전문 세탁 완료',
    owner_initial: '서',
    rating: 4.8,
    review_count: 18,
    included: '침낭 2개, 압축 색 2개',
    tags: ['산', '겨울', '보온', '백패킹'],
    sort_order: 2,
  },
  {
    id: 'chair',
    art_key: 'chair',
    name: '캠핑 체어 4개 세트',
    category: '캠핑',
    day_rate: 7300,
    deposit: 50000,
    size: '중형',
    why: '4인 가족이 함께 앉기 좋아요',
    description:
      '접으면 우산처럼 작아지는 릴렉스 체어 4개 세트예요. 등받이가 높아 오래 앉아도 편해요.',
    condition_text: 'B등급 · 팔걸이 사용감 약간',
    owner_initial: '준',
    rating: 4.7,
    review_count: 42,
    included: '체어 4개, 수납 가방 4개',
    tags: ['가족', '4인', '피크닉', '캠핑'],
    sort_order: 3,
  },
  {
    id: 'lamp',
    art_key: 'lamp',
    name: 'LED 캠핑 랜턴 2개',
    category: '캠핑',
    day_rate: 7300,
    deposit: 50000,
    size: '소형',
    why: '텐트 안과 테이블에 하나씩',
    description:
      '충전식 LED 랜턴 2개라 텐트 안과 테이블에 하나씩 두기 좋아요. 한 번 충전으로 하룻밤 넉넉해요.',
    condition_text: 'A등급 · 작동 확인 완료',
    owner_initial: '하',
    rating: 4.9,
    review_count: 27,
    included: '랜턴 2개, 충전 케이블',
    tags: ['야간', '차박', '인원 무관', '백패킹'],
    sort_order: 4,
  },
  {
    id: 'cool',
    art_key: 'cool',
    name: '하드 쿨러 45L',
    category: '캠핑',
    day_rate: 7300,
    deposit: 50000,
    size: '중형',
    why: '1박 2일 식재료가 넉넉히 들어가요',
    description:
      '4인 가족 1박 2일 식재료와 음료가 넉넉히 들어가는 45L 하드 쿨러예요. 얼음이 이틀 정도 유지돼요.',
    condition_text: 'B등급 · 외관 생활 기스',
    owner_initial: '윤',
    rating: 4.6,
    review_count: 12,
    included: '쿨러 본체',
    tags: ['여름', '계곡', '바다', '4인', '식재료'],
    sort_order: 5,
  },
  {
    id: 'cam',
    art_key: 'cam',
    name: '소니 미러리스 카메라',
    category: '전자기기',
    day_rate: 7300,
    deposit: 50000,
    size: '소형',
    why: '가족 사진을 남기기 좋아요',
    description:
      '가볍게 들고 다니기 좋은 입문용 미러리스예요. 번들 렌즈와 배터리 2개, 충전기까지 함께 보내드려요.',
    condition_text: 'A등급 · 외관 흠집 거의 없음',
    owner_initial: '지',
    rating: 4.9,
    review_count: 54,
    included: '본체, 번들 렌즈, 배터리 2개, 충전기',
    tags: ['여행', '촬영', '브이로그', '가족 사진'],
    sort_order: 6,
  },
  {
    id: 'bag',
    art_key: 'bag',
    name: '28인치 여행 캐리어',
    category: '여행',
    day_rate: 7300,
    deposit: 50000,
    size: '중형',
    why: '일주일 이상 여행에 넉넉해요',
    description:
      '일주일 이상 장기 여행에 넉넉한 28인치 하드 캐리어예요. TSA 잠금장치가 있고 바퀴 소음이 적어요.',
    condition_text: 'A등급 · 내외부 클리닝 완료',
    owner_initial: '현',
    rating: 4.8,
    review_count: 39,
    included: '캐리어 본체',
    tags: ['해외', '장기 여행', '여행'],
    sort_order: 7,
  },
];

export function getCatalogMap(rows = DEFAULT_CATALOG) {
  const map = new Map();
  for (const item of rows) {
    map.set(item.id, item);
  }
  return map;
}

export function toCatalogPromptSummary(rows = DEFAULT_CATALOG) {
  return rows.map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    day_rate: item.day_rate,
    tags: item.tags || [],
    description: item.description || item.why || '',
    included: item.included || [],
  }));
}
