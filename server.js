const express=require("express");
const http=require("http");
const {Server}=require("socket.io");
const crypto=require("crypto");
const {createGolden}=require("./server/golden");
const {GOAL_MIN,GOAL_MAX,GOAL_STEP,totalAssets,makePlayer,NUKE_FEE,makeRoom,addLog,updateStocks,drawNews,tollFor,buildingValue,publicState,roomSummary,buildingFlags,START_BONUS,TURN_MS,MAX_PLAYERS,NEWS_EVERY_TURNS}=require("./server/game");
const app=express(),server=http.createServer(app),io=new Server(server,{cors:{origin:true}});
app.use(express.static("public"));app.get("/health",(req,res)=>res.json({ok:true,service:"world-capital"}));
// ── 칸 금액 / 시간 설정 (여기 숫자만 고치면 바뀝니다) ─────────────────
// 🏦 은행 칸: 은행 카드를 한 장 뽑는다 (행운카드처럼 모든 플레이어 화면에 팝업). 평균 기대값은 예전 고정 보너스(+100,000원) 정도.
//   w: 뽑힐 가중치 / amount: 고정 금액(+받음 −냄) / calc: 상황별 금액 계산 (현금·총자산 비율)
const BANK_CARDS=[
  {w:3,title:"예금 이자",amount:100000,text:"예금 이자 {n}원이 입금되었습니다."},
  {w:2,title:"적금 이자",amount:150000,text:"적금 이자 {n}원이 입금되었습니다."},
  {w:2,title:"정기예금 만기",amount:300000,text:"정기예금이 만기되어 {n}원을 받습니다."},
  {w:1,title:"우수 고객 이벤트",amount:500000,text:"우수 고객으로 선정되어 축하금 {n}원을 받습니다!"},
  {w:2,title:"현금 이자",calc:(p)=>Math.max(50000,Math.round(p.cash*0.05/100)*100),text:"보유 현금의 5%에 해당하는 이자 {n}원을 받습니다."},
  {w:2,title:"대출 이자",amount:-200000,text:"대출 이자 {n}원을 납부합니다."},
  {w:1.5,title:"계좌 수수료",amount:-100000,text:"계좌 관리 수수료 {n}원을 납부합니다."},
  {w:1,title:"연체 수수료",calc:(p,room)=>-Math.max(50000,Math.round(totalAssets(p,room)*0.02/100)*100),text:"연체 수수료로 총자산의 2%, {n}원을 납부합니다."}
];
function drawBankCard(room,p){
  let r=Math.random()*BANK_CARDS.reduce((a,c)=>a+c.w,0),card=BANK_CARDS[0];for(const c of BANK_CARDS){r-=c.w;if(r<=0){card=c;break;}}
  const amount=card.calc?card.calc(p,room):card.amount,text=card.text.replace("{n}",Math.abs(amount).toLocaleString());
  room.cardSeq=(room.cardSeq||0)+1;room.lastCard={seq:room.cardSeq,kind:"bank",title:card.title,amount,text,playerId:p.id,playerName:p.name,color:p.color};
  addLog(room,`🏦 은행 카드 [${card.title}] ${p.name}님: ${text}`);
  if(amount>0)p.cash+=amount;else if(amount<0)charge(room,p,-amount,null,"은행 수수료");
}
const TAX_RATE=0.05;                     // 세금 칸: 내 총자산(현금+도시·건물+이동수단+주식)의 이 비율을 낸다 (0.05 = 5%)
const CHANCE_MIN=-500000,CHANCE_MAX=500000,CHANCE_STEP=10000;   // 행운카드: 이 범위에서 무작위 (만원 단위)
const AFTER_AUTO_ROLL_MS=12000;          // 시간 초과로 자동 굴림이 일어난 뒤 구매 등을 할 수 있는 여유 시간
const rooms=new Map(),socketRoom=new Map();
const colors=["#ff6b6b","#4dabf7","#ffd43b","#69db7c","#b197fc","#ffa94d","#f06595","#20c997","#a9e34b","#74c0fc"];
const PORT_CITIES=["런던","리스본","로마","이스탄불","싱가포르","홍콩","시드니","도쿄","타이베이","서울","두바이","케이프타운"];
function getRoom(socket){const id=socketRoom.get(socket.id);return id?rooms.get(id):null;}
// 총자산이 목표(room.goalAssets)에 도달한 플레이어가 있으면 게임 종료. 여러 명이면 총자산이 가장 큰 사람이 승리.
// 게임이 끝난 순간의 최종 순위를 고정해 둔다 (엔딩 화면용). 이후 주가가 바뀌어도 결과는 변하지 않는다.
function freezeResults(room,reason){
  if(room.results)return;
  const rows=room.players.map(p=>{const bank=!!p.bankrupt;
    const stockValue=Object.entries(p.stocks||{}).reduce((a,[id,q])=>a+(room.stocks[id]?.price||0)*q,0);
    return{id:p.id,name:p.name,color:p.color,bankrupt:bank,assets:bank?0:totalAssets(p,room),cash:bank?0:p.cash,
      cities:room.tiles.filter(t=>t.owner===p.id&&t.type==="city").length,transports:room.tiles.filter(t=>t.owner===p.id&&t.type==="transport").length,stockValue:bank?0:stockValue};});
  rows.sort((a,b)=>(b.id===room.winnerId)-(a.id===room.winnerId)||b.assets-a.assets);
  rows.forEach((r,i)=>r.rank=i+1);
  room.results=rows;room.endReason=reason;
}
function checkGoal(room){
  if(!room.started||room.gameOver||!room.goalAssets)return;
  let best=null,bv=0;for(const p of alivePlayers(room)){const v=totalAssets(p,room);if(v>=room.goalAssets&&v>bv){best=p;bv=v;}}
  if(best){room.gameOver=true;room.winnerId=best.id;room.turnDeadline=null;room.pendingChoice=null;room.pendingDebt=null;addLog(room,`🏆 ${best.name}님이 총자산 ${bv.toLocaleString()}원으로 목표 ${room.goalAssets.toLocaleString()}원을 달성해 승리했습니다!`);freezeResults(room,"goal");}
}
// 나간 플레이어의 도시·건물·이동수단을 전부 은행에 매각 처리해 빈 땅으로 되돌린다.
function releaseAssets(room,p){
  let cities=0,builds=0,trans=0;
  for(const t of room.tiles){if(t.owner!==p.id)continue;
    if(t.type==="city"){cities++;builds+=(buildingFlags(t)||[]).filter(Boolean).length;}else trans++;
    t.owner=null;t.level=0;t.buildings=[false,false,false];t.tollBoost=0;}
  p.properties=[];p.transports=[];
  if(cities||trans)addLog(room,`🏳️ ${p.name}님이 나가서 도시 ${cities}곳(건물 ${builds}동)${trans?`, 이동수단 ${trans}개`:""}를 모두 매각해 빈 땅으로 되돌렸습니다.`);
}
function emitRoom(room){
  checkGoal(room);
  if(room.gameOver&&!room.results)freezeResults(room,"other");
  const snapshot=publicState(room);
  // 방 브로드캐스트뿐 아니라 참가자 소켓 ID로도 직접 전송해 상태 전달을 보장한다.
  for(const player of room.players) io.to(player.id).emit("state",snapshot);
  console.log(`[STATE] 전송: room=${room.id}, started=${room.started}, players=${room.players.length}, turn=${room.turn}`);
}
function emitRoomList(){io.emit("roomList",[...rooms.values()].filter(r=>r.visibility==="public").map(roomSummary));}
function sendNotice(socket,msg){socket.emit("notice",msg);}
function current(room){if(!room.players.length)return null;for(let i=0;i<room.players.length;i++){const idx=(room.turn+i)%room.players.length;if(!room.players[idx].bankrupt){room.turn=idx;return room.players[idx];}}return null;}
function alivePlayers(room){return room.players.filter(p=>!p.bankrupt);}
function maybeFinish(room){const alive=alivePlayers(room);if(alive.length<=1){room.gameOver=true;room.winnerId=alive[0]?.id||null;room.turnDeadline=null;addLog(room,alive[0]?`🏆 ${alive[0].name}님이 최종 승리했습니다!`:"모든 플레이어가 파산했습니다.");freezeResults(room,alive[0]?"last":"none");return true;}return false;}
function hasLiquidatableAssets(p,room){return Object.values(p.stocks).some(q=>q>0)||p.transports.length>0||p.properties.length>0;}
// 🔄 주식 맞바꾸기 카드가 나와 대상을 고르는 동안에는 누구도 주식을 팔 수 없다 (팔아서 맞바꾸기를 피하는 것 방지)
const swapLocked=room=>room.pendingChoice?.action==="swap";
const SWAP_LOCK_MSG="🔄 주식 맞바꾸기 진행 중에는 주식을 팔 수 없습니다.";
function settleDebt(room){const debt=room.pendingDebt;if(!debt)return;const p=room.players.find(x=>x.id===debt.playerId);if(!p||p.bankrupt){room.pendingDebt=null;return;}if(p.cash>=debt.amount){p.cash-=debt.amount;const creditor=room.players.find(x=>x.id===debt.creditorId&&!x.bankrupt);if(creditor)creditor.cash+=debt.amount;room.pendingDebt=null;addLog(room,`${p.name}님이 미납 금액 ${debt.amount.toLocaleString()}원을 납부했습니다.`);return;}if(!hasLiquidatableAssets(p,room)){const creditor=room.players.find(x=>x.id===debt.creditorId&&!x.bankrupt);if(creditor)creditor.cash+=p.cash;p.bankrupt=true;p.cash=0;for(const i of [...p.properties,...p.transports]){const t=room.tiles[i];if(t?.owner===p.id){t.level=0;t.buildings=[false,false,false];t.owner=creditor?.id||null;if(creditor){if(t.type==="city")creditor.properties.push(i);else creditor.transports.push(i);}}}p.properties=[];p.transports=[];p.stocks={};p.stockCost={};addLog(room,creditor?`${p.name}님이 ${creditor.name}님에게 빚을 갚지 못해 파산했습니다. 남은 부동산과 이동수단은 채권자에게 넘어갑니다.`:`${p.name}님이 은행 채무를 갚지 못해 파산했습니다. 남은 자산은 은행으로 돌아갑니다.`);room.pendingDebt=null;if(!maybeFinish(room)){const idx=room.players.findIndex(x=>x.id===p.id);room.turn=(idx+1)%room.players.length;while(room.players[room.turn]?.bankrupt)room.turn=(room.turn+1)%room.players.length;room.rolled=false;room.extraRoll=false;room.doubleCount=0;room.escapeRoll=false;room.pendingChoice=null;room.turnDeadline=Date.now()+TURN_MS;}}}
function charge(room,p,amount,creditorId=null,reason="납부"){amount=Math.max(0,Math.floor(amount));if(amount===0)return true;if(p.cash>=amount){p.cash-=amount;const c=room.players.find(x=>x.id===creditorId&&!x.bankrupt);if(c)c.cash+=amount;addLog(room,`${p.name}님이 ${reason} ${amount.toLocaleString()}원을 납부했습니다.`);return true;}room.pendingDebt={playerId:p.id,amount,creditorId,reason};addLog(room,`${p.name}님은 ${reason} ${amount.toLocaleString()}원을 낼 현금이 부족합니다. 자산을 정리해 주세요.`);settleDebt(room);return false;}
// 출발지를 한 바퀴 돌아 통과했을 때 월급 지급 + 바퀴 수 증가. 첫 바퀴를 돌면 그 플레이어는 후반전(건설 가능)이 된다.
function grantLap(room,p,label="출발지를 지나"){p.cash+=START_BONUS;p.laps=(p.laps||0)+1;addLog(room,`${p.name}님이 ${label} 월급 ${START_BONUS.toLocaleString()}원을 받았습니다.`);if(p.laps===1)addLog(room,`🏗️ ${p.name}님이 한 바퀴를 돌아 후반전에 진입했습니다! 이제 건물을 건설할 수 있습니다.`);}
// 주식 일부/전부 매도 시 평균 매수가 기준으로 원가를 줄이고 실현 손익을 누적한다.
function recordStockSale(p,s,q){const owned=p.stocks[s.id]||0;p.stockCost=p.stockCost||{};const basis=p.stockCost[s.id]!==undefined?p.stockCost[s.id]:s.price*owned;const soldCost=owned>0?Math.round(basis*q/owned):0;p.stockCost[s.id]=Math.max(0,basis-soldCost);p.stockRealized=(p.stockRealized||0)+(s.price*q-soldCost);p.stocks[s.id]=owned-q;if(p.stocks[s.id]<=0){p.stocks[s.id]=0;p.stockCost[s.id]=0;}}
// 자산 매각은 (1) 빚을 갚아야 할 때 (2) 내 차례일 때 가능하다.
function canSell(room,p){if(!room.started||room.gameOver)return false;if(room.pendingDebt)return room.pendingDebt.playerId===p.id;return current(room)?.id===p.id;}
function sellAsset(room,p,{kind,index,stockId,quantity,buildingType}={}){if(!canSell(room,p))return false;let refund=0,label="";if(kind==="stock"){const id=Number(stockId),q=Math.max(1,Math.floor(Number(quantity)||1)),owned=p.stocks[id]||0,s=room.stocks[id];if(!s||owned<q)return false;refund=s.price*q;recordStockSale(p,s,q);label=`주식 ${s.name} ${q}주`;}else if(kind==="building"){const t=room.tiles[Number(index)],tier=({villa:0,building:1,hotel:2})[buildingType];if(!t||t.owner!==p.id||t.type!=="city"||tier===undefined)return false;const flags=buildingFlags(t);if(!flags[tier])return false;flags[tier]=false;t.buildings=flags;t.level=flags.filter(Boolean).length;refund=t.buildCost*(tier+1);label=`${t.name} ${["별장","빌딩","호텔"][tier]} 매각`;}else if(kind==="city"){const t=room.tiles[Number(index)];if(!t||t.owner!==p.id||t.type!=="city")return false;refund=t.price+buildingValue(t);t.owner=null;t.level=0;t.buildings=[false,false,false];p.properties=p.properties.filter(i=>i!==t.index);label=`${t.name} 도시(건물 포함) 매각`;}else if(kind==="transport"){const t=room.tiles[Number(index)];if(!t||t.owner!==p.id||t.type!=="transport")return false;refund=t.price;t.owner=null;p.transports=p.transports.filter(i=>i!==t.index);label=`${t.name} 매각`;}else return false;p.cash+=refund;addLog(room,`${p.name}님이 ${label}으로 ${refund.toLocaleString()}원을 회수했습니다.`);settleDebt(room);return true;}
async function addPlayer(socket,room,name){
  console.log(`[JOIN] 요청: socket=${socket.id}, room=${room.id}, 현재인원=${room.players.length}`);
  if(socketRoom.has(socket.id)){sendNotice(socket,"이미 다른 게임방에 참가 중입니다.");return false;}
  if(room.started||room.players.length>=MAX_PLAYERS){sendNotice(socket,"이 방에는 참가할 수 없습니다.");return false;}
  const clean=String(name||"플레이어").trim().slice(0,12)||"플레이어";
  const usedColors=new Set(room.players.map(x=>x.color));const player=makePlayer(socket.id,clean,colors.find(c=>!usedColors.has(c))||colors[room.players.length%colors.length]);
  room.players.push(player);
  if(!room.hostId)room.hostId=socket.id;
  // Adapter가 비동기 join을 사용하는 경우에도 상태 브로드캐스트가 누락되지 않도록 대기한다.
  await socket.join(room.id);
  console.log(`[JOIN] socket.join 완료: socket=${socket.id}, room=${room.id}, joinedRooms=${[...socket.rooms].join(",")}`);
  socketRoom.set(socket.id,room.id);
  addLog(room,`${clean}님이 입장했습니다.`);
  // 개별 참가 응답에 현재 방 상태를 포함해 첫 상태 이벤트 유실/순서 문제를 방지한다.
  console.log(`[JOIN] 참가자 추가 완료: room=${room.id}, 인원=${room.players.length}, players=${room.players.map(p=>p.name).join(",")}`);
  console.log(`[EMIT] joined 전송: socket=${socket.id}, players=${room.players.length}`);
  socket.emit("joined",{roomId:room.id,playerId:socket.id,state:publicState(room)});
  console.log(`[EMIT] state 전송: room=${room.id}, players=${room.players.length}`);
  emitRoom(room);
  emitRoomList();
  return true;
}
function endTurn(room){if(!room.started||!room.players.length||room.pendingDebt||room.gameOver)return;if(maybeFinish(room))return;room.turn=(room.turn+1)%room.players.length;while(room.players[room.turn]?.bankrupt)room.turn=(room.turn+1)%room.players.length;room.rolled=false;room.escapeRoll=false;room.extraRoll=false;room.doubleCount=0;room.pendingChoice=null;updateStocks(room);room.turnCount=(room.turnCount||0)+1;golden.expireRadiation(room);const periodic=room.turnCount%NEWS_EVERY_TURNS===0?drawNews(room,"periodic"):null;room.turnDeadline=Date.now()+TURN_MS;addLog(room,`${current(room).name}님의 차례입니다. 가상 주식시장이 갱신되었습니다.`);if(periodic)addLog(room,`📰 [정기 뉴스] ${periodic.text}${periodic.summary?` (${periodic.summary})`:""}`);emitRoom(room);}
async function createRoom(socket,{name,title,visibility,password}={}){const vis=visibility==="private"?"private":"public";if(vis==="private"&&String(password||"").trim().length<4){sendNotice(socket,"비공개 방 비밀번호는 4자 이상이어야 합니다.");return;}const id=crypto.randomBytes(3).toString("hex").toUpperCase();const room=makeRoom(id,{title:String(title||"월드 캐피털 방").trim().slice(0,24)||"월드 캐피털 방",visibility:vis,password:vis==="private"?String(password).trim():null});rooms.set(id,room);await addPlayer(socket,room,name);}
function getTileByName(room,name){return room.tiles.find(t=>t.name===name);}
// 통행료 납부. 황금열쇠 효과가 겹치면: (내 저주 ×2) × (소유자의 '내 도시 통행료 2배' ×2) × (내 영구 반값 ×0.5)
function payToll(room,p,tile,amountOverride,{cursed=false}={}){const owner=room.players.find(x=>x.id===tile.owner);if(!owner||owner.id===p.id)return;if(p.freePass>0){p.freePass--;addLog(room,`${p.name}님이 우대권을 사용해 ${tile.name} 통행료를 면제받았습니다.`);return;}
  let amount=amountOverride??tile.toll;const notes=[];
  if(tile.type==="city"&&cursed){amount*=2;notes.push("😈 불운의 저주 ×2");}
  if(tile.type==="city"&&owner.doubleTollCharges>0){owner.doubleTollCharges--;amount*=2;notes.push(`📈 ${owner.name}님의 도시 통행료 2배(남은 ${owner.doubleTollCharges}회)`);}
  if(p.halfToll){amount/=2;notes.push("💰 영구 반값 ×0.5");}
  amount=Math.round(amount);
  if(notes.length)addLog(room,`${tile.name} 통행료 보정: ${notes.join(" · ")} → ${amount.toLocaleString()}원`);
  charge(room,p,amount,owner.id,`${tile.name} 통행료`);}
function resolveLanding(room,p,{skipPurchase=false}={}){const tile=room.tiles[p.position];if(!tile)return;
  if(tile.type==="city"){
    const cursed=!!p.nextCityDouble;p.nextCityDouble=false;   // '불운의 저주'는 다음에 도착한 도시 한 곳에서 소모된다
    if(cursed&&(!tile.owner||tile.owner===p.id))addLog(room,`😈 ${p.name}님의 불운의 저주가 ${tile.name}에서 아무 효과 없이 사라졌습니다.`);
    if(tile.owner&&tile.owner!==p.id)payToll(room,p,tile,tollFor(tile),{cursed});
    else if(!tile.owner)addLog(room,`${p.name}님이 빈 도시 ${tile.name}에 도착했습니다. 구매 버튼으로 소유할 수 있습니다.`);
    else addLog(room,`${p.name}님이 자신의 도시 ${tile.name}에 도착했습니다.`);
  }else if(tile.type==="transport"){
    if(tile.owner&&tile.owner!==p.id)payToll(room,p,tile);
    else if(!tile.owner)addLog(room,`${p.name}님이 ${tile.name}에 도착했습니다. 구매 버튼으로 소유할 수 있습니다.`);
    else addLog(room,`${p.name}님이 자신이 소유한 ${tile.name}에 도착했습니다.`);
  }else if(tile.type==="tax"){const assets=totalAssets(p,room),fee=Math.round(assets*TAX_RATE/100)*100;addLog(room,`🧾 ${p.name}님의 총자산 ${assets.toLocaleString()}원의 ${Math.round(TAX_RATE*100)}%가 세금으로 부과됩니다.`);charge(room,p,fee,null,"세금");}
  else if(tile.type==="bank"){drawBankCard(room,p);}
  else if(tile.type==="fund"){charge(room,p,90000,null,"사회복지기금");room.fund+=90000;addLog(room,`${p.name}님이 사회복지기금에 기부했습니다. 누적 기금 ${room.fund.toLocaleString()}원.`);}
  else if(tile.type==="chance"){const steps=Math.round((CHANCE_MAX-CHANCE_MIN)/CHANCE_STEP),amount=CHANCE_MIN+Math.floor(Math.random()*(steps+1))*CHANCE_STEP;
    // 모든 플레이어 화면에 행운카드 팝업을 띄우기 위한 기록 (seq 가 바뀌면 새 카드)
    room.cardSeq=(room.cardSeq||0)+1;room.lastCard={seq:room.cardSeq,kind:"chance",amount,text:amount>0?`행운! 은행에서 ${amount.toLocaleString()}원을 받습니다.`:amount<0?`불운… 은행에 ${(-amount).toLocaleString()}원을 냅니다.`:"아무 일도 일어나지 않았습니다.",playerId:p.id,playerName:p.name,color:p.color};if(amount<0){addLog(room,`${p.name}님에게 행운 이벤트(?)… ${(-amount).toLocaleString()}원을 잃었습니다.`);charge(room,p,-amount,null,"행운 이벤트 비용");}else{p.cash+=amount;addLog(room,amount===0?`${p.name}님의 행운 이벤트: 아무 일도 일어나지 않았습니다.`:`${p.name}님이 행운 이벤트로 +${amount.toLocaleString()}원을 받았습니다.`);}}
  else if(tile.type==="key")drawGolden(room,p);
  else if(tile.type==="island"){p.jailed=3;addLog(room,`${p.name}님이 무인도에 갇혔습니다. 최대 3회 탈출을 시도할 수 있고, 더블이 나오면 즉시 탈출해 주사위를 한 번 더 굴립니다.`);}
  else if(tile.type==="news"){const n=drawNews(room);addLog(room,n?`${p.name}님이 뉴스 칸에 도착했습니다. 📰 ${n.text}${n.summary?` (${n.summary})`:""}`:`${p.name}님이 뉴스 칸에 도착했습니다. 오늘은 새 뉴스가 없습니다.`);}
  else if(tile.type==="space")startTravelChoice(room,p,"columbia","우주여행: 컬럼비아호를 이용해 전 세계 도시 중 한 곳을 선택하세요.");
  else if(tile.type==="start")addLog(room,`${p.name}님이 출발지에 도착했습니다.`);
  else if(tile.type==="redzone")addLog(room,`☠️ ${p.name}님이 레드존 ${tile.name} 폐허에 도착했습니다. 아무 일도 일어나지 않습니다.`);
  else if(tile.type==="radiation"){addLog(room,`☢️ ${p.name}님이 방사능 땅 ${tile.name}에 도착했습니다!`);charge(room,p,NUKE_FEE,null,"방사능 피폭 치료비");}   // 30만원은 은행이 걷는다 (핵 발사자도 예외 없음)
  else addLog(room,`${p.name}님이 ${tile.name}에 도착했습니다.`);
}
function moveTo(room,p,targetIndex,{salary=true,skipIslandSalary=false}={}){const old=p.position;let target=Number(targetIndex);if(!Number.isInteger(target)||target<0||target>=room.tiles.length)return false;const passed=target<old&&target!==old;if(passed&&salary&&!skipIslandSalary)grantLap(room,p);p.position=target;resolveLanding(room,p);return true;}
function eligibleDestinations(room,transportId){const cityTiles=room.tiles.filter(t=>t.type==="city");if(transportId==="concorde")return cityTiles.filter(t=>t.region==="아시아");if(transportId==="queen")return cityTiles.filter(t=>PORT_CITIES.includes(t.name));if(transportId==="rail")return cityTiles.filter(t=>t.region==="유럽"||t.region==="아시아");return cityTiles;}
function startTravelChoice(room,p,transportId,message){const transport=room.tiles.find(t=>t.transportId===transportId);if(transport?.owner&&transport.owner!==p.id){const fee=transport.transportId==="columbia"?120000:transport.toll;payToll(room,p,transport,fee);}const choices=eligibleDestinations(room,transportId);room.pendingChoice={playerId:p.id,kind:"travel",transportId,message,choices:choices.map(t=>({index:t.index,name:t.name,region:t.region}))};addLog(room,message);}
// 황금열쇠 카드 추첨·효과는 server/golden.js (카드 목록과 확률 weight 는 server/game.js 의 goldenDeck)
const golden=createGolden({addLog,charge,moveTo,getTileByName,startTravelChoice,grantLap,alivePlayers,recordStockSale});
function drawGolden(room,p){golden.drawGolden(room,p);}
// 주사위 굴리기 본체. 플레이어가 직접 굴릴 때와, 제한 시간이 지나 자동으로 굴려질 때 모두 이 함수를 쓴다.
function performRoll(room,p){
    const die=()=>1+Math.floor(Math.random()*6);
    // 황금열쇠 '모 아니면 도': 다음에 실제로 굴리는 주사위 한 번이 (1·1) 또는 (6·6) 이 된다. (무인도 탈출 시도 굴림에도 적용)
    const rollPair=()=>{if(p.allOrNothing){p.allOrNothing=false;const v=Math.random()<.5?1:6;addLog(room,`🎰 모 아니면 도! ${p.name}님의 주사위가 (${v}·${v})로 고정되었습니다. ${v===6?"도!!":"모…"}`);return [v,v];}return [die(),die()];};
    // ── 무인도: 더블이면 탈출 후 한 번 더 굴림, 아니면 시도 횟수 차감 ──
    if(p.jailed>0){if(p.jailFree>0){p.jailFree--;p.jailed=0;addLog(room,`${p.name}님이 무인도 탈출권을 사용했습니다.`);}else{const [a,b]=rollPair();room.rollSeq=(room.rollSeq||0)+1;room.lastRoll={id:room.rollSeq,playerId:p.id,a,b,steps:0,tile:"무인도",jailRoll:true,double:a===b};if(a===b){/* 더블: 탈출 성공. 같은 턴에 주사위를 한 번 더 굴려 그 눈만큼 이동한다. */p.jailed=0;room.escapeRoll=true;room.rolled=false;addLog(room,`🎲 ${p.name}님이 더블(${a}·${b})을 굴려 무인도에서 탈출했습니다! 주사위를 한 번 더 굴려 나온 눈만큼 이동합니다.`);emitRoom(room);return;}room.rolled=true;p.jailed--;addLog(room,p.jailed>0?`${p.name}님은 무인도 탈출에 실패했습니다. (${a}·${b}) 남은 시도 ${p.jailed}회.`:`${p.name}님은 3회 모두 실패했습니다. (${a}·${b}) 다음 차례부터 무인도에서 나와 이동합니다.`);emitRoom(room);return;}}
    // ── 일반 이동 ──
    const wasEscape=room.escapeRoll;const escapeDice=wasEscape&&room.lastRoll?{a:room.lastRoll.a,b:room.lastRoll.b}:null;room.escapeRoll=false;room.extraRoll=false;
    const [a,b]=rollPair(),steps=a+b,old=p.position,isDouble=a===b&&!wasEscape;room.rollSeq=(room.rollSeq||0)+1;
    if(isDouble)room.doubleCount=(room.doubleCount||0)+1;   // 연속 더블 횟수(기록용, 제한 없음)
    room.rolled=true;const N=room.tiles.length,passed=old+steps>=N;p.position=(old+steps)%N;if(passed)grantLap(room,p);room.lastRoll={id:room.rollSeq,playerId:p.id,a,b,steps,tile:room.tiles[p.position].name,escapeDice,double:isDouble};resolveLanding(room,p);
    // 더블이면 (도착 칸 처리가 끝난 뒤) 한 번 더 굴릴 수 있다. 무인도에 갇히거나 파산하면 보너스 없음.
    if(isDouble&&!p.bankrupt&&!room.gameOver&&p.jailed===0&&current(room)?.id===p.id){room.rolled=false;room.extraRoll=true;room.turnDeadline=Math.max(room.turnDeadline||0,Date.now()+25000);addLog(room,`🎲 더블(${a}·${b})! ${p.name}님이 한 번 더 굴립니다. (${room.doubleCount}연속)`);}
    emitRoom(room);
}
io.on("connection",socket=>{
  console.log(`[SOCKET] 연결됨: ${socket.id}`);
  socket.on("listRooms",()=>{console.log(`[EVENT] listRooms: ${socket.id}`);socket.emit("roomList",[...rooms.values()].filter(r=>r.visibility==="public").map(roomSummary));});
  socket.on("createRoom",data=>{console.log(`[EVENT] createRoom: ${socket.id}`,data);createRoom(socket,data).catch(err=>{console.error("createRoom failed",err);sendNotice(socket,"방 생성 중 오류가 발생했습니다. 다시 시도해 주세요.");});});
  socket.on("joinRoom",async({roomId,name,password}={})=>{console.log(`[EVENT] joinRoom: ${socket.id}, room=${roomId}`);try{const room=rooms.get(String(roomId||"").toUpperCase());if(!room){sendNotice(socket,"방을 찾을 수 없습니다.");return;}if(room.visibility==="private"&&room.password!==String(password||"")){sendNotice(socket,"비밀번호가 올바르지 않습니다.");return;}await addPlayer(socket,room,name);}catch(err){console.error("joinRoom failed",err);sendNotice(socket,"방 참가 중 오류가 발생했습니다. 다시 시도해 주세요.");}});
  socket.on("quickJoin",async({name}={})=>{console.log(`[EVENT] quickJoin: ${socket.id}, name=${name}`);try{let room=[...rooms.values()].find(r=>r.visibility==="public"&&!r.started&&r.players.length<MAX_PLAYERS);if(!room){const id=crypto.randomBytes(3).toString("hex").toUpperCase();room=makeRoom(id);rooms.set(id,room);}await addPlayer(socket,room,name);}catch(err){console.error("quickJoin failed",err);sendNotice(socket,"빠른 참가 중 오류가 발생했습니다. 다시 시도해 주세요.");}});
  socket.on("startGame",(ack)=>{
    console.log(`[EVENT] startGame 요청: socket=${socket.id}`);
    const reply=(result)=>{if(typeof ack==="function")ack(result);};
    const room=getRoom(socket);
    if(!room||!room.players.some(p=>p.id===socket.id)){const message="게임방 연결을 확인할 수 없습니다. 방에서 나갔다가 다시 참가해 주세요.";console.log(`[START] 거부: ${message}`);sendNotice(socket,message);reply({ok:false,message});return;}
    console.log(`[START] 방 확인: room=${room.id}, host=${room.hostId}, players=${room.players.length}, started=${room.started}`);
    if(room.hostId!==socket.id){const message="방장만 게임을 시작할 수 있습니다.";sendNotice(socket,message);reply({ok:false,message});return;}
    if(room.started||room.gameOver){const message="이미 시작했거나 종료된 게임입니다.";reply({ok:false,message});return;}
    if(room.players.length<2){const message=`현재 참가 인원은 ${room.players.length}명입니다. 게임 시작에는 최소 2명이 필요합니다.`;sendNotice(socket,message);reply({ok:false,message});return;}
    room.started=true;room.turn=0;room.rolled=false;room.turnDeadline=Date.now()+TURN_MS;
    addLog(room,"게임 시작! 출발지를 한 바퀴 돌기 전은 전반전(구매만 가능), 한 바퀴를 돈 뒤부터는 후반전(건설 가능)입니다.");
    console.log(`[START] 게임 시작 처리 완료: room=${room.id}, first=${room.players[0]?.name}`);
    emitRoom(room);emitRoomList();reply({ok:true,roomId:room.id,started:true});
  });
  // 🏠 엔딩 화면 → 대기실. 게임 상태를 새로 만들고 플레이어(이름·색)와 방 설정(목표 금액 등)은 그대로 유지한다.
  socket.on("returnToLobby",()=>{const room=getRoom(socket);if(!room||!room.gameOver||!room.players.some(p=>p.id===socket.id))return;
    const {id,title,visibility,password,hostId,goalAssets}=room;
    Object.assign(room,makeRoom(id,{title,visibility,password}),{players:room.players.map(p=>makePlayer(p.id,p.name,p.color)),hostId,goalAssets});
    addLog(room,"🏠 대기실로 돌아왔습니다. 방장이 새 게임을 시작할 수 있어요.");emitRoom(room);emitRoomList();});
  socket.on("roll",()=>{const room=getRoom(socket);if(!room?.started||room.gameOver||room.pendingDebt)return;const p=current(room);if(p?.id!==socket.id){sendNotice(socket,"아직 본인의 차례가 아닙니다.");return;}if(room.rolled){sendNotice(socket,"이미 주사위를 굴렸습니다.");return;}if(room.pendingChoice){sendNotice(socket,"먼저 이동 목적지를 선택하세요.");return;}
    performRoll(room,p);
  });
  socket.on("buyProperty",()=>{const room=getRoom(socket);if(!room?.started||room.gameOver||room.pendingDebt||(!room.rolled&&!room.extraRoll))return;const p=current(room);if(p?.id!==socket.id)return;const tile=room.tiles[p.position];if(!["city","transport"].includes(tile.type)||tile.owner||p.cash<tile.price){sendNotice(socket,"구매하려면 내 차례에 주사위를 굴린 뒤, 소유자가 없는 도시 또는 이동수단에 도착해야 하며 구매 금액이 필요합니다.");return;}tile.owner=p.id;p.cash-=tile.price;if(tile.type==="city"){p.properties.push(tile.index);}else p.transports.push(tile.index);addLog(room,`${p.name}님이 ${tile.name}을(를) ${tile.price.toLocaleString()}원에 구매했습니다.`);emitRoom(room);});
  // 건설: 후반전이어야 하고, 내 말이 서 있는 "내 도시"에서만 가능 (굴리기 전/후 상관없이 내 차례면 OK)
  socket.on("buildProperty",()=>{const room=getRoom(socket);if(!room?.started||room.gameOver||room.pendingDebt)return;const p=current(room);if(p?.id!==socket.id)return;if((p.laps||0)<1){sendNotice(socket,"전반전에는 건물을 지을 수 없습니다. 출발지를 한 바퀴 돌아 후반전에 들어서면 건설할 수 있습니다.");return;}if(room.pendingChoice){sendNotice(socket,"이동 목적지를 먼저 선택하세요.");return;}const tile=room.tiles[p.position];if(!tile||tile.type!=="city"||tile.owner!==p.id){sendNotice(socket,"건물은 내 말이 서 있는 내 도시에서만 지을 수 있습니다.");return;}const flags=buildingFlags(tile);const tier=flags.findIndex(v=>!v);if(tier<0){sendNotice(socket,"이 도시는 호텔까지 완성되었습니다.");return;}const cost=tile.buildCost*(tier+1);if(p.cash<cost){sendNotice(socket,"건설 비용이 부족합니다.");return;}p.cash-=cost;flags[tier]=true;tile.buildings=flags;tile.level=flags.filter(Boolean).length;const names=["별장","빌딩","호텔"];addLog(room,`${p.name}님이 ${tile.name}에 ${names[tier]}을(를) 건설했습니다. (${cost.toLocaleString()}원)`);emitRoom(room);});
  socket.on("chooseDestination",({tileIndex}={})=>{const room=getRoom(socket);if(!room?.pendingChoice||room.pendingChoice.playerId!==socket.id)return;const p=current(room);if(p?.id!==socket.id)return;const choice=room.pendingChoice;const valid=choice.choices.find(x=>x.index===Number(tileIndex));if(!valid){sendNotice(socket,"이 이동수단으로 갈 수 없는 목적지입니다.");return;}room.pendingChoice=null;moveTo(room,p,valid.index,{salary:true});addLog(room,`${p.name}님이 ${valid.name}(으)로 이동했습니다.`);emitRoom(room);});
  // 황금열쇠 대상 지정(핵 발사·통행료 인상: 도시 칸 / 주식 청산·맞교환: 플레이어)
  socket.on("resolveChoice",({tileIndex,targetId}={})=>{const room=getRoom(socket);const c=room?.pendingChoice;if(!c||c.kind==="travel"||c.playerId!==socket.id)return;const p=current(room);if(p?.id!==socket.id)return;if(!golden.applyChoice(room,p,c,{tileIndex,targetId})){sendNotice(socket,"선택할 수 없는 대상입니다.");return;}emitRoom(room);});
  socket.on("endTurn",()=>{const room=getRoom(socket);if(!room?.started||room.gameOver||room.pendingDebt||current(room)?.id!==socket.id||!room.rolled)return;if(room.pendingChoice){sendNotice(socket,"이동 목적지를 먼저 선택하세요.");return;}endTurn(room);});
  socket.on("tradeStock",({stockId,quantity,side}={})=>{const room=getRoom(socket);if(!room||room.gameOver)return;const p=room.players.find(x=>x.id===socket.id);if(!p||p.bankrupt)return;const s=room.stocks[Number(stockId)],q=Math.max(1,Math.min(1000,Math.floor(Number(quantity)||1)));if(!s||!["buy","sell"].includes(side))return;const cost=s.price*q;if(side==="buy"){if(p.cash<cost){sendNotice(socket,"보유 현금이 부족합니다.");return;}p.cash-=cost;p.stocks[s.id]=(p.stocks[s.id]||0)+q;p.stockCost=p.stockCost||{};p.stockCost[s.id]=(p.stockCost[s.id]||0)+cost;addLog(room,`${p.name}님이 ${s.name} ${q}주를 매수했습니다.`);}else{if(swapLocked(room)){sendNotice(socket,SWAP_LOCK_MSG);return;}if((p.stocks[s.id]||0)<q){sendNotice(socket,"보유 주식 수량이 부족합니다.");return;}recordStockSale(p,s,q);p.cash+=cost;addLog(room,`${p.name}님이 ${s.name} ${q}주를 매도했습니다.`);}settleDebt(room);emitRoom(room);});   // 자산 정리(빚) 중에도 거래 가능. 매도로 현금이 모이면 바로 납부된다
  socket.on("sellAsset",({kind,index,stockId,quantity,buildingType}={})=>{const room=getRoom(socket);if(!room)return;const p=room.players.find(x=>x.id===socket.id);if(!p)return;if(kind==="stock"&&swapLocked(room)){sendNotice(socket,SWAP_LOCK_MSG);return;}if(!canSell(room,p)){sendNotice(socket,"내 차례에만 도시와 건물을 매각할 수 있습니다.");return;}if(!sellAsset(room,p,{kind,index,stockId,quantity,buildingType})){sendNotice(socket,"매각할 수 없는 자산입니다.");return;}emitRoom(room);});
  // 방장 강퇴 (게임 시작 전 대기실에서만)
  socket.on("kickPlayer",({targetId}={})=>{const room=getRoom(socket);if(!room)return;if(room.hostId!==socket.id){sendNotice(socket,"방장만 강퇴할 수 있습니다.");return;}if(room.started){sendNotice(socket,"게임이 시작된 뒤에는 강퇴할 수 없습니다.");return;}if(!targetId||targetId===socket.id){sendNotice(socket,"자기 자신은 강퇴할 수 없습니다.");return;}const idx=room.players.findIndex(x=>x.id===targetId);if(idx<0){sendNotice(socket,"대상 플레이어를 찾을 수 없습니다.");return;}const [kicked]=room.players.splice(idx,1);socketRoom.delete(targetId);const target=io.sockets.sockets.get(targetId);if(target){target.leave(room.id);target.emit("kicked",{message:"방장에 의해 강퇴되었습니다."});}addLog(room,`${kicked.name}님이 방장에 의해 강퇴되었습니다.`);sendNotice(socket,`${kicked.name}님을 강퇴했습니다.`);emitRoom(room);emitRoomList();});
  // 승리 목표 자산 설정 (방장, 게임 시작 전)
  socket.on("setGoal",({goal}={})=>{const room=getRoom(socket);if(!room||room.started)return;if(room.hostId!==socket.id){sendNotice(socket,"방장만 목표 금액을 바꿀 수 있습니다.");return;}const g=Math.min(GOAL_MAX,Math.max(GOAL_MIN,Math.round(Number(goal)/GOAL_STEP)*GOAL_STEP));if(!Number.isFinite(g))return;room.goalAssets=g;emitRoom(room);});
  socket.on("disconnect",reason=>{console.log(`[SOCKET] 연결 종료: ${socket.id}, reason=${reason}`);const room=getRoom(socket);socketRoom.delete(socket.id);if(!room)return;const idx=room.players.findIndex(p=>p.id===socket.id);if(idx>=0){const [p]=room.players.splice(idx,1);addLog(room,`${p.name}님이 연결을 종료했습니다.`);
    if(!room.players.length){rooms.delete(room.id);}
    else{
      if(room.hostId===socket.id)room.hostId=room.players[0].id;
      if(room.started&&!room.gameOver){
        releaseAssets(room,p);                                   // 도시·건물 → 빈 땅
        if(room.pendingDebt){if(room.pendingDebt.playerId===p.id)room.pendingDebt=null;else if(room.pendingDebt.creditorId===p.id)room.pendingDebt.creditorId=null;}
        if(room.pendingChoice?.playerId===p.id)room.pendingChoice=null;
        const wasCurrent=idx===room.turn;
        if(idx<room.turn)room.turn--;
        if(room.turn>=room.players.length)room.turn=0;
        if(!maybeFinish(room)&&wasCurrent){const n=current(room);room.rolled=false;room.extraRoll=false;room.escapeRoll=false;room.doubleCount=0;room.turnDeadline=Date.now()+TURN_MS;if(n)addLog(room,`${n.name}님의 차례입니다.`);}
      }
      emitRoom(room);}
    emitRoomList();}});
});
setInterval(()=>{for(const room of rooms.values()){if(room.started&&!room.gameOver&&!room.pendingDebt&&room.turnDeadline&&Date.now()>room.turnDeadline){const p=current(room);
  // 황금열쇠 대상 지정 중 시간이 초과되면 무작위 대상으로 자동 적용하고, 잠깐 여유 시간을 준다.
  if(p&&room.pendingChoice&&room.pendingChoice.kind!=="travel"&&room.pendingChoice.playerId===p.id){addLog(room,`⏱ ${p.name}님의 시간이 초과되어 대상이 무작위로 지정됩니다.`);golden.autoResolveChoice(room,p);room.turnDeadline=Date.now()+AFTER_AUTO_ROLL_MS;emitRoom(room);continue;}
  // 아직 주사위를 굴리지 않았다면 자동으로 굴려 주고, 구매 등을 할 수 있게 잠깐 여유 시간을 준다.
  if(p&&!room.rolled&&!room.pendingChoice){addLog(room,`⏱ ${p.name}님의 시간이 초과되어 주사위가 자동으로 굴려집니다.`);room.turnDeadline=Date.now()+AFTER_AUTO_ROLL_MS;performRoll(room,p);continue;}
  if(p)addLog(room,`${p.name}님의 시간이 초과되어 자동으로 턴이 종료되었습니다.`);endTurn(room);}}},1000);
const port=process.env.PORT||3000;server.listen(port,()=>console.log(`WORLD CAPITAL running on ${port}`));

// 테스트용 내보내기 (node server.js 로 실행할 때는 사용되지 않음)
if(require.main!==module)module.exports={rooms,golden,performRoll,resolveLanding,payToll,endTurn,current,charge,addLog};
