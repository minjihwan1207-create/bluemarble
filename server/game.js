const { STOCKS, SETTINGS: STOCK_SETTINGS } = require("./data/stocks");
const { NEWS } = require("./data/news");
const MONEY_SCALE = 6;
const START_CASH = 3000000;
const START_BONUS = 500000;
const TURN_MS = 45000;
const MAX_PLAYERS = 10;
// ── 통행료 / 뉴스 설정 (여기 숫자만 고치면 바뀝니다) ─────────────────
// 이동수단 통행료 배수: 기본 통행료 × 이 값
const TRANSPORT_TOLL_MULT = 1.2;
// 도시 건물 통행료 = (그 단계의 건설비) × 배수.  순서: [별장, 빌딩, 호텔]
const BUILD_TOLL_MULT = [1.5, 2, 3];
// 몇 턴(턴 종료 횟수)마다 정기 뉴스가 자동으로 나오는지
const NEWS_EVERY_TURNS = 3;
// ── 황금열쇠 신규 카드 설정 (밸런스는 여기 + 아래 goldenDeck 의 weight 로 조절) ──
const NUKE_FEE = 300000;            // 방사능 칸에 도착한 사람이 은행에 내는 금액
const RADIATION_ROUNDS = 6;         // 방사능이 유지되는 라운드 수(전원이 한 번씩 도는 횟수). 지나면 정화되어 빈 도시로 복구. 0 = 영구
const TOLL_UP_RATE = 0.1;           // '통행료 인상' 1회당 빌딩·호텔 통행료 증가율
const TOLL_UP_MAX = 0.5;            // 한 도시의 통행료 인상 누적 상한 (+50%)
const DOUBLE_TOLL_CHARGES = 3;      // '내 도시 통행료 2배' 효과가 적용되는 횟수
const BUY_STOCK_COUNT = 5;          // '묻지마 투자' 매수 수량
const MAX_REDZONES = 4;             // 레드존으로 사라질 수 있는 도시 수 상한
const MIN_CITIES_LEFT = 12;         // 레드존/핵 이후에도 최소한 남겨 둘 도시 수 (이보다 적으면 해당 카드는 안 나옴)

const cities = [
  ["런던","유럽",30000],["파리","유럽",32000],["베를린","유럽",28000],["모스크바","유럽",30000],
  ["두바이","아시아",36000],["방콕","아시아",22000],["싱가포르","아시아",38000],["타이베이","아시아",24000],
  ["도쿄","아시아",42000],["서울","아시아",40000],["베이징","아시아",34000],["홍콩","아시아",39000],
  ["시드니","오세아니아",35000],["멜버른","오세아니아",30000],["나이로비","아프리카",18000],
  ["카이로","아프리카",22000],["케이프타운","아프리카",26000],["상파울루","남아메리카",28000],
  ["리우데자네이루","남아메리카",26000],["멕시코시티","북아메리카",32000],
  ["로스앤젤레스","북아메리카",44000],["샌프란시스코","북아메리카",46000],
  ["뉴욕","북아메리카",50000],["워싱턴","북아메리카",42000],
  ["토론토","북아메리카",38000],["밴쿠버","북아메리카",40000],
  ["마드리드","유럽",26000],["로마","유럽",32000],["이스탄불","유럽",24000],["리스본","유럽",22000]
];
const special = [
  ["출발지","start"],["황금열쇠","key"],["뉴스","news"],["무인도","island"],
  ["사회복지기금","fund"],["세금","tax"],["이동수단","transport"],["행운카드","chance"],
  ["뉴스","news"],["세금","tax"],["이동수단","transport"],["황금열쇠","key"],
  ["무인도","island"],["은행","bank"],["뉴스","news"],["세금","tax"],
  ["행운카드","chance"],["이동수단","transport"],["황금열쇠","key"],["뉴스","news"],
  ["세금","tax"],["은행","bank"],["우주여행","space"],["행운카드","chance"],
  ["황금열쇠","key"],["무인도","island"],["세금","tax"],["국제철도","transport"],
  ["은행","bank"],["행운카드","chance"]
];
const transportDefs = [
  {name:"콩코드 여객기",transportId:"concorde",price:200000,toll:30000,description:"아시아 권역 도시로 항공 이동"},
  {name:"퀸 엘리자베스호",transportId:"queen",price:300000,toll:25000,description:"항구 도시 사이를 항해"},
  {name:"컬럼비아호",transportId:"columbia",price:450000,toll:40000,description:"우주여행 칸에서 전 세계로 이동"},
  {name:"국제철도",transportId:"rail",price:150000,toll:20000,description:"대륙 내 주요 도시를 연결"}
];
const citySlots = new Set([1,2,3,5,7,8,10,11,13,14,16,17,19,20,22,23,25,26,28,29,31,32,34,35,37,38,40,41,43,44]);
const tiles=[]; let ci=0,si=0,ti=0;
for(let i=0;i<60;i++){
  if(citySlots.has(i)){const [name,region,basePrice]=cities[ci++];const price=basePrice*MONEY_SCALE;tiles.push({index:i,name,type:"city",region,price,toll:Math.round(price*.18/100)*100,buildCost:Math.round(price*.35/100)*100,owner:null,level:0,buildings:[false,false,false]});}
  else {const [name,kind]=special[si++];if(kind==="transport"){const d=transportDefs[ti++];tiles.push({index:i,...d,price:d.price*MONEY_SCALE,toll:Math.round(d.toll*MONEY_SCALE*TRANSPORT_TOLL_MULT),type:"transport",owner:null,level:0});}else tiles.push({index:i,name,type:kind,owner:null,level:0});}
}
// 원작 카드의 효과 유형을 참고해 프로젝트용으로 새로 구성한 24장 카드
const goldenDeck = [
    { type: "money", amount: 50000, text: "국제 공모전 수상: 은행에서 50,000원을 받습니다." },
    { type: "money", amount: 50000, text: "뫄이엇의 은혜로 30만원을 받습니다!!." },
  {type:"money",amount:30000,text:"투자 배당금: 30,000원을 받습니다."},
  {type:"money",amount:20000,text:"장학 지원금: 20,000원을 받습니다."},
  {type:"money",amount:10000,text:"뜻밖의 환급: 10,000원을 받습니다."},
  {type:"pay",amount:30000,text:"건물 유지비: 은행에 30,000원을 냅니다."},
  {type:"pay",amount:20000,text:"병원·보험 비용: 은행에 20,000원을 냅니다."},
  {type:"pay",amount:10000,text:"교통 범칙금: 은행에 10,000원을 냅니다."},
  {type:"pay",amount:50000,text:"종합 세금: 은행에 50,000원을 냅니다."},
  {type:"moveTo",target:"서울",text:"서울로 이동합니다."},
  {type:"moveTo",target:"뉴욕",text:"뉴욕으로 이동합니다."},
  {type:"moveTo",target:"런던",text:"런던으로 이동합니다."},
  {type:"moveTo",target:"시드니",text:"시드니로 이동합니다."},
  {type:"moveTo",target:"start",text:"출발지로 이동하고 월급을 받습니다."},
  {type:"moveTo",target:"island",text:"무인도로 이동합니다. 출발지 보너스는 받지 않습니다."},
  {type:"moveBackward",steps:3,text:"뒤로 3칸 이동합니다."},
  {type:"moveForward",steps:4,text:"앞으로 4칸 이동합니다."},
  {type:"travel",transportId:"concorde",text:"항공여행 초대권: 콩코드 여객기를 타고 아시아 도시로 이동합니다."},
  {type:"travel",transportId:"queen",text:"유람선 여행 초대권: 퀸 엘리자베스호를 타고 항구 도시로 이동합니다."},
  {type:"space",text:"우주여행 초대권: 컬럼비아호를 이용해 원하는 도시로 이동합니다."},
  {type:"freePass",text:"우대권: 다음에 도착하는 도시·이동수단 통행료 1회를 면제받습니다."},
  {type:"jailFree",text:"무인도 탈출권: 무인도에 갇혔을 때 사용할 수 있습니다."},
  {type:"fund",text:"사회공헌 기금 배당: 누적 기금 전액을 받습니다."},
  {type:"collect",amount:10000,text:"생일 축하: 모든 플레이어에게 10,000원씩 받습니다."},
  {type:"repair",text:"건물 점검: 보유한 도시 건물 수에 따라 5,000원씩 은행에 냅니다."},
  {type:"money",amount:100000,text:"국제상 수상: 은행에서 100,000원을 받습니다."},
  {type:"travel",transportId:"rail",text:"철도 여행 초대권: 국제철도를 타고 유럽 또는 아시아 도시로 이동합니다."},
  {type:"moveTo",target:"타이베이",text:"타이베이로 이동합니다."},
  {type:"worldTour",text:"세계일주 초대권: 한 바퀴를 돌아 월급을 받고, 누적 사회복지기금도 받습니다."},
  {type:"halfSale",text:"반액 매각: 가장 비싼 보유 도시 하나를 건물 포함 절반 가치로 은행에 매각합니다."},
  {type:"payEach",amount:10000,text:"생일 파티: 다른 모든 플레이어에게 10,000원씩 지급합니다."},
  // ── 신규 카드 ─────────────────────────────────────────────────────
  // weight = 등장 가중치. 기존 카드는 모두 1. 숫자가 클수록 자주, 작을수록 드물게 나옵니다.
  // (한 장이 뽑힐 확률 = 그 카드 weight ÷ 지금 뽑을 수 있는 카드 weight 합계)
  {type:"stockLiquidate",weight:1,text:"주식 강제 청산: 지정한 플레이어의 보유 주식을 전량 시장가로 매도시킵니다."},
  {type:"stockBuy",weight:1,text:`묻지마 투자: 무작위 종목 ${BUY_STOCK_COUNT}주를 시가로 매수합니다. (현금이 모자라면 살 수 있는 만큼만)`},
  {type:"stockSwap",weight:.5,text:"주식 맞교환: 지정한 플레이어와 보유 주식 전부를 맞바꿉니다."},
  {type:"stockGive",weight:.8,text:"주식 나눔: 다른 플레이어 한 명마다 내가 가진 무작위 종목 1주씩을 나눠줍니다. (주식이 떨어지면 거기까지)"},
  {type:"redzone",weight:.5,text:"레드존 선포: 무작위 도시 하나가 건물과 함께 지도에서 사라집니다."},
  {type:"nextTollDouble",weight:1,text:"불운의 저주: 다음에 도착하는 도시에서 내 통행료가 2배가 됩니다."},
  {type:"myTollDouble",weight:1,text:`통행료 폭등: 다른 플레이어가 내 도시에 도착해 내는 통행료가 앞으로 ${DOUBLE_TOLL_CHARGES}번 2배가 됩니다.`},
  {type:"allOrNothing",weight:.8,text:"모 아니면 도: 다음 주사위는 (1·1) 아니면 (6·6)! 어느 쪽이든 더블입니다."},
  {type:"nuke",weight:.25,text:`핵 발사: 지정한 도시를 건물까지 모두 파괴하고 방사능 땅으로 만듭니다. 그 칸에 도착하는 사람은 은행에 ${NUKE_FEE.toLocaleString()}원을 내게 됩니다.`},
  {type:"tollUp",weight:1.2,text:`통행료 인상: 지정한 내 도시의 빌딩·호텔 통행료가 ${Math.round(TOLL_UP_RATE*100)}% 오릅니다. (도시당 최대 +${Math.round(TOLL_UP_MAX*100)}%)`},
  {type:"halfTollForever",weight:.04,text:"영구 통행료 반값: 이제부터 내가 내는 모든 통행료가 평생 반값입니다!"}
];
for(const card of goldenDeck)if(typeof card.amount==="number")card.amount*=MONEY_SCALE;
function makePlayer(id,name,color){return {id,name,color,cash:START_CASH,position:0,properties:[],transports:[],stocks:{},stockCost:{},stockRealized:0,jailed:0,bankrupt:false,freePass:0,jailFree:0,laps:0,halfToll:false,nextCityDouble:false,doubleTollCharges:0,allOrNothing:false};}
function makeRoom(id,options={}){return {id,players:[],started:false,gameOver:false,winnerId:null,turn:0,rolled:false,turnDeadline:null,hostId:null,pendingDebt:null,visibility:options.visibility||"public",password:options.password||null,title:options.title||"월드 캐피털 방",tiles:tiles.map(t=>({...t})),stocks:STOCKS.map(({name,sector,price,volatility,drift},i)=>({id:i,name,sector,price,base:price,change:0,volatility,drift})),lastNews:null,newsIndex:-1,escapeRoll:false,marketTick:0,log:["월드 캐피털에 오신 것을 환영합니다."],lastRoll:null,goldenIndex:0,fund:0,pendingChoice:null,rollSeq:0,doubleCount:0,extraRoll:false,turnCount:0,newsSeq:0};}
function buildingFlags(t){if(Array.isArray(t.buildings))return t.buildings;return [t.level>=1,t.level>=2,t.level>=3];}
// 통행료 계산식: 건물이 없으면 대지 통행료(t.toll), 있으면 "가장 높은 건물 단계의 건설비 × 배수".
//   별장 = 별장 건설비 × 1.5 / 빌딩 = 빌딩 건설비 × 2 / 호텔 = 호텔 건설비 × 3  (건설비는 1·2·3단계 = 기본 건설비 × 1·2·3)
function highestTier(t){const f=buildingFlags(t);for(let i=2;i>=0;i--)if(f[i])return i+1;return 0;}
// 빌딩(2단계)·호텔(3단계)은 황금열쇠 '통행료 인상' 카드로 쌓인 t.tollBoost(0.1 = +10%)가 추가로 곱해진다.
function tollAtTier(t,tier){if(tier<=0)return t.toll;const boost=tier>=2?1+(t.tollBoost||0):1;return Math.round(t.buildCost*tier*BUILD_TOLL_MULT[tier-1]*boost);}
const tollAt=tollAtTier;
function tollFor(t){return tollAtTier(t,highestTier(t));}
function buildingValue(t){return buildingFlags(t).reduce((v,b,i)=>v+(b?t.buildCost*(i+1):0),0);}
function totalAssets(p,room){const propertyValue=p.properties.reduce((s,idx)=>{const t=room.tiles[idx];return s+(t?t.price+t.buildCost*buildingFlags(t).reduce((v,b,i)=>v+(b?i+1:0),0):0)},0);const transportValue=p.transports.reduce((s,idx)=>s+(room.tiles[idx]?.price||0),0);const stockValue=Object.entries(p.stocks).reduce((s,[id,qty])=>s+(room.stocks[+id]?.price||0)*qty,0);return p.cash+propertyValue+transportValue+stockValue;}
function addLog(room,msg){room.log.unshift(msg);room.log=room.log.slice(0,60);}
function clampPrice(v){return Math.max(STOCK_SETTINGS.minPrice,Math.min(STOCK_SETTINGS.maxPrice,Math.round(v)));}
// 턴이 끝날 때마다 호출되는 주가 변동. 숫자는 server/data/stocks.js 의 SETTINGS 와 종목별 volatility/drift 로 조절한다.
function updateStocks(room){room.marketTick++;room.stocks.forEach(s=>{const old=s.price;s.price=nextPrice(s);s.change=s.price-old;});}
// 한 종목의 다음 턴 가격.
//  - 평균회귀(시작가 쪽으로 끌어당김) + 변동성 보정으로 한쪽 벽(상/하한)에 쏠리지 않게 한다.
//  - 상/하한가에 붙어 있으면 다음 턴에 반드시 안쪽으로 최소 minMove 이상 움직인다.
//  - 상/하한을 넘으려 하면 벽에 붙어 멈추는 대신 안쪽으로 튕겨(반사) 나온다.
function nextPrice(s){const {minPrice:lo,maxPrice:hi,shockChance,shockSize,reversion,minMove}=STOCK_SETTINGS;const old=s.price;
  const noise=(Math.random()*2-1)*s.volatility;
  const shock=Math.random()<shockChance?(Math.random()<.5?-shockSize:shockSize):0;
  const pull=reversion*Math.log((s.base||old)/old);
  let rate=s.drift+s.volatility*s.volatility/6+pull+noise+shock;
  if(old>=hi)rate=-Math.max(Math.abs(rate),minMove);
  else if(old<=lo)rate=Math.max(Math.abs(rate),minMove);
  let next=old*(1+rate);
  if(next>hi)next=hi-(next-hi);
  if(next<lo)next=lo+(lo-next);
  next=Math.round(Math.min(hi,Math.max(lo,next)));
  if(next===old)next=clampPrice(old*(1+(rate>=0?1:-1)*0.005));
  return next;}
// 뉴스 칸에 도착했을 때 호출. server/data/news.js 의 뉴스 중 하나를 무작위로 뽑아 주가에 반영한다.
function drawNews(room,source="tile"){
  if(!NEWS.length)return null;
  let i=Math.floor(Math.random()*NEWS.length);
  if(NEWS.length>1&&i===room.newsIndex)i=(i+1)%NEWS.length;
  room.newsIndex=i;const news=NEWS[i];const touched=new Map();
  for(const e of news.effects||[]){
    const pct=Number(e.pct)||0;
    const targets=e.all?room.stocks:room.stocks.filter(s=>(e.stock!==undefined&&s.name===e.stock)||(e.sector!==undefined&&s.sector===e.sector));
    for(const s of targets){const old=s.price;s.price=clampPrice(s.price*(1+pct));s.change=s.price-old;touched.set(s.id,s);}
  }
  const summary=[...touched.values()].map(s=>s.change===0?`${s.name} ${s.price>=STOCK_SETTINGS.maxPrice?"상한가 유지":s.price<=STOCK_SETTINGS.minPrice?"하한가 유지":"변동 없음"}`:`${s.name} ${s.change>=0?"+":""}${s.change.toLocaleString()}원`).join(", ");
  room.newsSeq=(room.newsSeq||0)+1;
  room.lastNews={text:news.text,summary,tick:Date.now(),seq:room.newsSeq,source};
  return room.lastNews;
}
function publicState(room){return {id:room.id,title:room.title,visibility:room.visibility,started:room.started,serverNow:Date.now(),turn:room.turn,rolled:room.rolled,extraRoll:room.extraRoll,doubleCount:room.doubleCount,turnCount:room.turnCount,turnDeadline:room.turnDeadline,lastRoll:room.lastRoll,marketTick:room.marketTick,players:room.players.map(p=>({...p,assets:totalAssets(p,room)})),tiles:room.tiles.map(t=>t.type==="city"?{...t,tollNow:tollFor(t),tier:highestTier(t),tollTable:[0,1,2,3].map(n=>tollAtTier(t,n)),buildingValue:buildingValue(t)}:t.type==="radiation"?{...t,radiationRoundsLeft:t.radiationUntil==null?null:Math.max(1,Math.ceil((t.radiationUntil-room.turnCount)/Math.max(1,room.players.filter(p=>!p.bankrupt).length)))}:{...t}),stocks:room.stocks.map(({volatility,drift,base,...s})=>({...s,limit:s.price>=STOCK_SETTINGS.maxPrice?"max":s.price<=STOCK_SETTINGS.minPrice?"min":null})),log:room.log,turnMs:TURN_MS,hostId:room.hostId,fund:room.fund,lastNews:room.lastNews,escapeRoll:room.escapeRoll,pendingChoice:room.pendingChoice,pendingDebt:room.pendingDebt,gameOver:room.gameOver,winnerId:room.winnerId};}
function roomSummary(room){return {id:room.id,title:room.title,visibility:room.visibility,started:room.started,count:room.players.length,maxPlayers:MAX_PLAYERS,host:room.players.find(p=>p.id===room.hostId)?.name||"방장"};}
module.exports={goldenDeck,NUKE_FEE,RADIATION_ROUNDS,TOLL_UP_RATE,TOLL_UP_MAX,DOUBLE_TOLL_CHARGES,BUY_STOCK_COUNT,MAX_REDZONES,MIN_CITIES_LEFT,NEWS_EVERY_TURNS,highestTier,tollAtTier,nextPrice,MONEY_SCALE,START_CASH,START_BONUS,TURN_MS,MAX_PLAYERS,tiles,makePlayer,makeRoom,totalAssets,buildingFlags,addLog,updateStocks,drawNews,tollAt,tollFor,buildingValue,publicState,roomSummary};
