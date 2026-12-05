// ============================================================
//  뉴스 설정 파일  (여기만 고치면 뉴스 칸에서 나오는 뉴스가 바뀝니다)
// ============================================================
//
//  플레이어가 "뉴스" 칸에 도착하면 아래 목록에서 무작위로 1개가 발표되고,
//  effects 에 적힌 대로 주가가 즉시 변동합니다.
//
//  [뉴스 한 개의 형식]
//   {
//     text: "화면과 게임 기록에 표시될 뉴스 문장",
//     effects: [ { 대상, pct } , ... ]
//   }
//
//  [effects 의 대상 - 셋 중 하나를 쓰세요]
//   stock:  "KOREA TECH"   → 해당 이름의 종목 (stocks.js 의 name 과 똑같이)
//   sector: "항공"          → 해당 업종의 모든 종목 (stocks.js 의 sector 와 똑같이)
//   all:    true           → 모든 종목
//
//  [pct]  변동률. 0.12 = +12% 상승, -0.15 = -15% 하락
//
//  뉴스를 추가하려면 { ... }, 블록을 복사해서 아래에 붙여넣으면 됩니다.
//  (쉼표 , 빼먹지 않기!)
const NEWS = [
  { text: "반도체 수출이 사상 최대치를 기록했습니다!",
    effects: [{ stock: "KOREA TECH", pct: 0.12 }] },

  { text: "대형 해킹 사고로 반도체 공장 가동이 중단되었습니다.",
    effects: [{ stock: "KOREA TECH", pct: -0.12 }] },

  { text: "중앙은행이 기준금리를 인하했습니다. 금융·건설 업종이 들썩입니다.",
    effects: [{ stock: "WORLD BANK", pct: -0.05 }, { stock: "META BUILD", pct: 0.10 }] },

  { text: "국제 유가가 폭등했습니다. 항공사는 울상, 에너지 기업은 웃습니다.",
    effects: [{ stock: "SKY AIR", pct: -0.14 }, { stock: "NEXT ENERGY", pct: 0.13 }] },

  { text: "해외여행 수요가 폭발하며 항공권이 매진되었습니다.",
    effects: [{ stock: "SKY AIR", pct: 0.15 }] },

  { text: "세계적인 흉작으로 식품 가격이 급등했습니다.",
    effects: [{ stock: "GLOBAL FOOD", pct: 0.10 }] },

  { text: "식품 안전 문제가 발견되어 대규모 리콜이 발표되었습니다.",
    effects: [{ stock: "GLOBAL FOOD", pct: -0.11 }] },

  { text: "신재생 에너지 보조금이 확대됩니다.",
    effects: [{ stock: "NEXT ENERGY", pct: 0.12 }] },

  { text: "대규모 신도시 개발 계획이 발표되었습니다.",
    effects: [{ stock: "META BUILD", pct: 0.13 }, { stock: "OCEAN LOGI", pct: 0.05 }] },

  { text: "항만 파업으로 물류 대란이 발생했습니다.",
    effects: [{ stock: "OCEAN LOGI", pct: -0.13 }] },

  { text: "신약 임상 3상 성공! 바이오 업종이 급등합니다.",
    effects: [{ stock: "NOVA BIO", pct: 0.18 }] },

  { text: "신약 임상 실패 소식에 바이오 주가가 폭락했습니다.",
    effects: [{ stock: "NOVA BIO", pct: -0.16 }] },

  { text: "글로벌 경기 호황! 모든 종목이 오릅니다.",
    effects: [{ all: true, pct: 0.06 }] },

  { text: "글로벌 금융 위기 우려로 모든 종목이 하락합니다.",
    effects: [{ all: true, pct: -0.07 }] },
];

module.exports = { NEWS };
