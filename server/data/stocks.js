// ============================================================
//  주식 설정 파일  (여기만 고치면 주식 이름·가격·변동이 바뀝니다)
// ============================================================
//
//  [종목 목록 STOCKS]
//   name       : 종목 이름 (뉴스 파일의 stock 값과 똑같이 써야 뉴스 효과가 적용됨)
//   sector     : 업종 (뉴스 파일에서 sector 로 업종 전체에 효과를 줄 때 사용)
//   price      : 게임 시작 가격 (원 단위, 이 숫자 그대로 사용됩니다)
//   volatility : 턴이 끝날 때마다 생기는 무작위 변동 폭. 0.10 = 최대 ±10%
//   drift      : 턴마다 깔리는 기본 추세. 0.005 = 매 턴 평균 +0.5% 상승 (음수면 하락)
//
//  종목을 추가/삭제/이름 변경해도 됩니다. (최대 개수 제한 없음, 화면 목록이 길어지면 스크롤)
const STOCKS = [
  { name: "엔비디아",  sector: "반도체", price: 72000, volatility: 0.10,  drift: 0.005 },
  { name: "KB금융은행",  sector: "금융",   price: 60000, volatility: 0.055, drift: 0.002 },
  { name: "대한항공",     sector: "항공",   price: 51000, volatility: 0.15,  drift: 0.001 },
  { name: "삼양식품", sector: "식품",   price: 57000, volatility: 0.065, drift: 0.003 },
  { name: "두산에너빌리티", sector: "에너지", price: 66000, volatility: 0.12,  drift: 0.002 },
  { name: "현대건설",  sector: "건설",   price: 63000, volatility: 0.09,  drift: 0.004 },
    { name: "CJ대한통운",  sector: "물류",   price: 54000, volatility: 0.11,  drift: 0.002 },
    { name: "셀트리온",    sector: "바이오", price: 45000, volatility: 0.18,  drift: 0.001 },
];

//  [가격 변동 규칙 SETTINGS]  (턴 종료 때마다 game.js 의 updateStocks 가 사용)
//   minPrice    : 이 가격 아래로는 절대 내려가지 않음
//   maxPrice    : 이 가격 위로는 절대 올라가지 않음
//   shockChance : 턴마다 종목이 "급등/급락 쇼크"를 받을 확률 (0.08 = 8%)
//   shockSize   : 쇼크가 올 때 변동 폭 (0.08 = ±8%)
//
//   reversion   : 시작 가격 쪽으로 끌어당기는 힘(평균회귀). 클수록 시작가 근처에 머뭅니다.
//   maxMove     : 턴 종료 때 한 번에 움직일 수 있는 최대 변동폭 (0.15 = 최대 -15% ~ +15%)
//   newsMaxMove : 뉴스 한 건이 줄 수 있는 최대 변동폭 (0.30 = 최대 -30% ~ +30%). news.js 의 pct 가 이보다 크면 이 값으로 잘림
//   minMove     : 상한가/하한가에 붙었을 때 다음 턴에 반드시 움직이는 최소 변동폭 (0.01 = 1%)
//
//  턴마다 새 가격 = 이전 가격 × (1 + drift + 무작위(±volatility) + 쇼크 + 평균회귀)
//  가격이 상한/하한을 넘으려 하면 벽에 붙어 멈추지 않고 안쪽으로 튕겨 나옵니다.
const SETTINGS = {
  minPrice: 12000,
  maxPrice: 300000,
  shockChance: 0.08,
  shockSize: 0.08,
  reversion: 0.04,
  minMove: 0.01,
  maxMove: 0.15,
  newsMaxMove: 0.30,
};

module.exports = { STOCKS, SETTINGS };
