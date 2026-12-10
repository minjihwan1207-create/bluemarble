// ============================================================
//  WORLD CAPITAL 클라이언트
//  - 서버가 보내는 state 를 화면으로 그리고(render), 이전 상태와 비교해(processEvents)
//    주사위/이동 애니메이션과 효과음을 "큐"에 넣어 순서대로 재생한다.
//  - 효과음은 sound.js (Sound.play) 가 담당한다.
// ============================================================
const socket=io();
const $=id=>document.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const wait=ms=>document.hidden?Promise.resolve():sleep(ms);      // 숨겨진 탭에서는 애니메이션을 건너뜀
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const rand6=()=>1+Math.floor(Math.random()*6);
const STEP_MS=210;      // 말이 한 칸 이동하는 시간
const DICE_MS=1000;     // 주사위 굴러가는 시간

let state=null,playerId=null,roomId=null,roomList=[],openTile=null,clockOffset=0;
let selectedStock=0;                 // 내가 고른 주식 (턴이 바뀌어도 유지)
let travelPick=null,travelListOpen=false,lastChoiceKey=null;
let busy=0,queue=Promise.resolve();  // 애니메이션 큐 (busy>0 이면 재생 중)
let seenRollId=null,seenNewsSeq=null,seenCardSeq=null,lastActiveId=null,logInit=false,lastBoardSig="";
const displayPos={},salaryPending={},pawnEls={};
let tileEls=[];

const regionColors={"유럽":"#a78bfa","아시아":"#f472b6","북아메리카":"#60a5fa","남아메리카":"#34d399","아프리카":"#fb923c","오세아니아":"#facc15"};
const SIDE=26;   // 한 변 26칸 → 4×25 = 100칸 (server/game.js 의 BOARD_SIDE 와 같아야 함)
const positions=[];for(let c=1;c<=SIDE;c++)positions.push([1,c]);for(let r=2;r<=SIDE;r++)positions.push([r,SIDE]);for(let c=SIDE-1;c>=1;c--)positions.push([SIDE,c]);for(let r=SIDE-1;r>=2;r--)positions.push([r,1]);
const N=()=>state?.tiles?.length||positions.length;   // 보드 칸 수
const SHORT={"사회복지기금":"기금","황금열쇠":"열쇠","우주여행":"우주","국제철도":"철도","퀸 엘리자베스호":"퀸호","콩코드 여객기":"콩코드","컬럼비아호":"컬럼","행운카드":"행운","출발지":"출발"};
const shortName=n=>SHORT[n]||(n.length>3?n.slice(0,2):n);
const TYPE_ICON={start:"🏁",key:"🔑",news:"📰",island:"🏝️",bank:"🏦",tax:"💸",space:"🚀",fund:"🤝",chance:"🍀",redzone:"☠️",radiation:"☢️"};
const TRANSPORT_ICON={concorde:"✈️",queen:"🚢",columbia:"🚀",rail:"🚆"};
const TYPE_SUB={start:"월급",key:"황금열쇠",news:"뉴스",island:"대기",bank:"카드",tax:"5%",space:"우주여행",fund:"기금",chance:"랜덤",redzone:"폐허",radiation:"30만"};
const BUILD_NAMES=["별장","빌딩","호텔"],BUILD_ICONS=["🏠","🏢","🏨"],BUILD_KEYS=["villa","building","hotel"];
const PIPS={0:[],1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};

/* ───────── 작은 도우미 ───────── */
function toast(msg){const t=$("toast");t.textContent=msg;t.classList.add("show");clearTimeout(toast._t);toast._t=setTimeout(()=>t.classList.remove("show"),2400)}
function money(n){return Math.round(n||0).toLocaleString("ko-KR")+"원"}
function compact(n){n=Math.round(n||0);if(n>=10000){const v=n/10000;return(Number.isInteger(v)?v:v.toFixed(1))+"만"}return n.toLocaleString("ko-KR")}
function signed(n){return(n>0?"+":n<0?"-":"")+money(Math.abs(n))}
function plClass(n){return n>0?"up":n<0?"down":""}
function setHTML(el,html){if(el._html===html)return;const st=el.scrollTop;el.innerHTML=html;el._html=html;el.scrollTop=st;}   // 스크롤 위치 유지
function restartAnim(el,cls){el.classList.remove(cls);void el.offsetWidth;el.classList.add(cls);}
const tileClass=t=>t.type==="city"?"city":t.type;
const flagsOf=t=>t.buildings||[t.level>=1,t.level>=2,t.level>=3];
const me=()=>state?.players.find(p=>p.id===playerId)||null;
const isMyTurn=()=>!!state&&state.started&&!state.gameOver&&state.players[state.turn]?.id===playerId;
const myChoice=()=>{const c=state?.pendingChoice;return c&&c.playerId===playerId?c:null;};
function enqueue(fn){busy++;queue=queue.then(fn).catch(e=>console.error("[anim]",e)).then(()=>{busy--;if(busy===0)render();});}

/* ───────── 방 목록 ───────── */
function renderRoomList(){const el=$("roomList");if(!roomList.length){el.innerHTML='<p class="muted small">현재 참가 가능한 공개 방이 없습니다. 새 방을 만들거나 새로고침해 주세요.</p>';return;}
  el.innerHTML=roomList.map(r=>`<div class="room-card"><div><strong>${esc(r.title)}</strong><small>코드 ${esc(r.id)} · ${esc(r.host)} · ${r.count}/${r.maxPlayers}명 · ${r.started?"게임 중":"대기 중"}</small></div><button data-room="${esc(r.id)}" ${r.started||r.count>=r.maxPlayers?"disabled":""}>참가</button></div>`).join("");
  el.querySelectorAll("button[data-room]").forEach(b=>b.onclick=()=>socket.emit("joinRoom",{roomId:b.dataset.room,name:$("nickname").value}));}

/* ───────── 보드 ───────── */
function buildingIcons(t){const f=flagsOf(t);const all=f.map((v,i)=>v?BUILD_ICONS[i]:"").join("");let top="";for(let i=2;i>=0;i--)if(f[i]){top=BUILD_ICONS[i];break;}return `<span class="full-ic">${all}</span><span class="top-ic">${top}</span>`;}
function tileHTML(t){
  const nm=`<div class="tn"><span class="full">${esc(t.name)}</span><span class="short">${esc(shortName(t.name))}</span></div>`;
  if(t.type==="city")return `${nm}<div class="tp">${compact(t.price)}</div><div class="tb">${buildingIcons(t)}</div>`;
  if(t.type==="transport")return `<div class="ti">${TRANSPORT_ICON[t.transportId]||"🚆"}</div>${nm}<div class="tp">${compact(t.price)}</div>`;
  return `<div class="ti">${TYPE_ICON[t.type]||"⭐"}</div>${nm}<div class="ts">${TYPE_SUB[t.type]||""}</div>`;
}
function renderBoard(){
  const board=$("board");if(!state)return;
  const choice=myChoice(),eligible=choice&&!busy?new Set(choice.choices.map(c=>c.index)):null;
  const sig=JSON.stringify([state.id,playerId,state.tiles.map(t=>[t.type,t.owner,t.buildings,t.price,t.nukedBy]),state.players.map(p=>p.color),eligible?[...eligible]:null,travelPick]);
  if(sig!==lastBoardSig||tileEls.length!==state.tiles.length){
    lastBoardSig=sig;
    board.querySelectorAll(".tile").forEach(e=>e.remove());tileEls=[];
    state.tiles.forEach((t,i)=>{const [r,c]=positions[i],el=document.createElement("div");
      el.className=`tile ${t.type==="city"?"city":"special "+t.type}`;el.style.gridRow=r;el.style.gridColumn=c;
      if(t.type==="city")el.style.setProperty("--region",regionColors[t.region]||"#4dabf7");
      if(t.owner){const o=state.players.find(p=>p.id===t.owner);el.classList.add("owned");el.style.setProperty("--owner",o?.color||"#fff");}
      if(eligible?.has(i))el.classList.add("selectable");
      if(travelPick===i)el.classList.add("picked");
      el.innerHTML=tileHTML(t);el.onclick=()=>onTileClick(i);board.appendChild(el);tileEls[i]=el;});
  }
  updateHere();layoutPawns();
}
function onTileClick(i){
  const choice=myChoice();
  if(choice&&!busy&&choice.kind!=="pickPlayer"){if(choice.choices.some(c=>c.index===i)){travelPick=i;Sound.play("click");render();return;}toast(choice.kind==="pickTile"?"지정할 수 없는 칸입니다. 반짝이는 칸을 눌러 주세요.":"이 이동수단으로는 갈 수 없는 칸입니다. 반짝이는 칸을 눌러 주세요.");return;}
  openTile=i;renderTileModal();
}
// 내 차례일 때, 내 말이 서 있는 칸을 반짝이게 한다.
function updateHere(){if(!tileEls.length)return;const m=me();const idx=isMyTurn()&&m&&!m.bankrupt?(displayPos[playerId]??m.position):null;tileEls.forEach((el,i)=>el&&el.classList.toggle("here",idx===i));}

/* ───────── 말(Pawn) ───────── */
function layoutPawns(){
  const layer=$("pawns");if(!layer||!state||!tileEls.length)return;
  const alive=state.started?state.players.filter(p=>!p.bankrupt):[];const ids=new Set(alive.map(p=>p.id));
  Object.keys(pawnEls).forEach(id=>{if(!ids.has(id)){pawnEls[id].remove();delete pawnEls[id];}});
  const groups={};alive.forEach(p=>{const idx=displayPos[p.id]??p.position;(groups[idx]=groups[idx]||[]).push(p);});
  for(const [idx,list] of Object.entries(groups)){
    const tel=tileEls[idx];if(!tel||!tel.offsetWidth)continue;
    const tw=tel.offsetWidth,n=list.length,base=Math.max(13,Math.min(30,tw*.55)),size=n>1?base*.82:base;
    list.forEach((p,k)=>{
      let el=pawnEls[p.id];
      if(!el){el=document.createElement("div");el.className="pawn noanim";el.innerHTML="<i></i>";layer.appendChild(el);pawnEls[p.id]=el;requestAnimationFrame(()=>requestAnimationFrame(()=>el.classList.remove("noanim")));}
      el.classList.toggle("me",p.id===playerId);el.style.setProperty("--c",p.color);
      const ch=el.firstChild;const letter=[...(p.name||"?")][0]||"?";if(ch.textContent!==letter)ch.textContent=letter;
      let dx=0,dy=0;if(n>1){const ang=-Math.PI/2+2*Math.PI*k/n,r=tw*(.14+.035*Math.min(n,6));dx=Math.cos(ang)*r;dy=Math.sin(ang)*r;}
      el.style.width=el.style.height=size+"px";el.style.fontSize=size*.5+"px";el.style.zIndex=String(p.id===playerId?3:1);
      el.style.transform=`translate(${tel.offsetLeft+tw/2+dx-size/2}px,${tel.offsetTop+tel.offsetHeight/2+dy-size/2}px)`;
    });
  }
}
function hopPawn(pid){const el=pawnEls[pid];if(!el||document.hidden)return;const h=-(parseFloat(el.style.width)||20)*.55;el.firstChild.animate([{transform:"translateY(0)"},{transform:`translateY(${h}px)`},{transform:"translateY(0)"}],{duration:STEP_MS*.85,easing:"ease-out"});}
// 한 칸씩 걸어서 이동 (dir=1 앞으로, -1 뒤로)
async function walk(pid,target,dir){
  let k=0,guard=0;const vol=pid===playerId?1:.65;
  while(displayPos[pid]!==target&&guard++<N()+2){
    displayPos[pid]=(displayPos[pid]+dir+N())%N();layoutPawns();updateHere();hopPawn(pid);Sound.step(k++,vol);
    if(dir>0&&displayPos[pid]===0&&salaryPending[pid]){delete salaryPending[pid];Sound.play("salary",pid===playerId?1:.4);}   // 출발지를 지나는 순간 월급 효과음
    await wait(STEP_MS);
  }
}
// 먼 거리 순간이동 (우주여행·카드 이동 등): 사라졌다가 목적지에 나타남
async function warp(pid,target){
  const el=pawnEls[pid];Sound.play("warp",pid===playerId?1:.6);
  if(el&&!document.hidden){const out=el.animate([{opacity:1,scale:"1"},{opacity:0,scale:"0.2"}],{duration:230,fill:"forwards"});await sleep(240);
    displayPos[pid]=target;el.classList.add("noanim");layoutPawns();void el.offsetWidth;el.classList.remove("noanim");out.cancel();
    el.animate([{opacity:0,scale:"0.2"},{opacity:1,scale:"1"}],{duration:280});await sleep(290);}
  else{displayPos[pid]=target;layoutPawns();}
  updateHere();
}
async function animateTo(pid,target){
  const cur=displayPos[pid];if(cur===undefined){displayPos[pid]=target;layoutPawns();return;}if(cur===target)return;
  const fwd=(target-cur+N())%N();
  if(fwd<=12)await walk(pid,target,1);else if(N()-fwd<=4)await walk(pid,target,-1);else await warp(pid,target);
}
async function settlePositions(){for(const p of state.players){if(p.bankrupt)continue;if(displayPos[p.id]!==p.position)await animateTo(p.id,p.position);}layoutPawns();updateHere();}

/* ───────── 주사위 ───────── */
function setDie(el,n){const k=n+"";if(el.dataset.v===k)return;el.dataset.v=k;const on=PIPS[n]||[];el.innerHTML=Array.from({length:9},(_,i)=>`<i class="pip${on.includes(i)?" on":""}"></i>`).join("");}
function setDice(a,b){setDie($("die1"),a);setDie($("die2"),b);}
function diceInfoHTML(r){
  if(r.jailRoll)return `🏝 ${r.a} · ${r.b} — ${r.double?"더블! 탈출 성공":"탈출 실패"}`;
  return `${r.escapeDice?`🔓 탈출 더블 ${r.escapeDice.a}·${r.escapeDice.b} → 이동 굴림 `:""}${r.a} + ${r.b} = <b>${r.a+r.b}</b>${r.double?'<span class="dbl">DOUBLE!</span>':""}`;
}
async function playDice(roll){
  const wrap=$("diceDisplay"),who=state.players.find(p=>p.id===roll.playerId)?.name||"";
  $("diceWho").textContent=`${who}님의 주사위`;$("diceInfo").textContent="";
  wrap.classList.remove("settle");wrap.classList.add("rolling");Sound.play("dice",roll.playerId===playerId?1:.7);
  if(!document.hidden){const t0=performance.now();while(performance.now()-t0<DICE_MS){setDice(rand6(),rand6());await sleep(75);}}
  wrap.classList.remove("rolling");setDice(roll.a,roll.b);restartAnim(wrap,"settle");
  $("diceInfo").innerHTML=diceInfoHTML(roll);
  if(roll.double)Sound.play("double");
  await wait(420);
}
async function playRoll(roll,card){
  await playDice(roll);
  const pid=roll.playerId;
  if(roll.steps>0&&displayPos[pid]!==undefined)await walk(pid,(displayPos[pid]+roll.steps)%N(),1);   // 주사위 눈만큼 한 칸씩
  if(card)await showCard(card);                                                                      // 도착한 칸이 황금열쇠/행운카드면 카드 팝업
  await settlePositions();                                                                          // 카드/우주여행 등 추가 이동
}
function renderDice(){
  if(busy||!state?.lastRoll){if(!state?.lastRoll&&!$("die1").dataset.v){setDice(0,0);}return;}
  const r=state.lastRoll;setDice(r.a,r.b);$("diceWho").textContent=`${state.players.find(p=>p.id===r.playerId)?.name||""}님의 주사위`;$("diceInfo").innerHTML=diceInfoHTML(r);
}

/* ───────── 이벤트 감지 → 큐 ───────── */
function initTracking(s){
  Object.keys(displayPos).forEach(k=>delete displayPos[k]);Object.keys(salaryPending).forEach(k=>delete salaryPending[k]);
  s.players.forEach(p=>displayPos[p.id]=p.position);
  seenRollId=s.lastRoll?.id??null;seenNewsSeq=s.lastNews?.seq??null;seenCardSeq=s.lastCard?.seq??null;
  lastActiveId=s.started&&!s.gameOver?s.players[s.turn]?.id:null;
  logInit=false;lastBoardSig="";
}
const bcount=t=>flagsOf(t).filter(Boolean).length;
function processEvents(prev,s){
  s.players.forEach(p=>{if(displayPos[p.id]===undefined)displayPos[p.id]=p.position;});
  s.players.forEach(p=>{const o=prev.players.find(x=>x.id===p.id);if(o&&(p.laps||0)>(o.laps||0))salaryPending[p.id]=true;});
  // 1) 주사위·이동
  const roll=s.lastRoll&&s.lastRoll.id!==seenRollId?s.lastRoll:null;
  const card=s.lastCard&&s.lastCard.seq!==seenCardSeq?s.lastCard:null;   // 새로 뽑힌 황금열쇠 / 행운카드
  if(card)seenCardSeq=card.seq;
  if(roll){seenRollId=roll.id;enqueue(()=>playRoll(roll,card));}          // 칸에 도착한 직후(카드로 순간이동하기 전)에 카드를 보여준다
  else{if(s.players.some(p=>!p.bankrupt&&displayPos[p.id]!==p.position))enqueue(settlePositions);if(card)enqueue(()=>showCard(card));}
  // 2) 월급(이동 없이 받은 경우)
  if(Object.keys(salaryPending).length)enqueue(async()=>{for(const pid of Object.keys(salaryPending)){Sound.play("salary",pid===playerId?1:.4);delete salaryPending[pid];}await wait(250);});
  // 3) 도시/건물/주식 효과음
  const fx=[];
  s.tiles.forEach((t,i)=>{const o=prev.tiles[i];if(!o)return;
    if(t.type==="city"||t.type==="transport"){if(!o.owner&&t.owner)fx.push(["cityBuy",t.owner===playerId?1:.55]);else if(o.owner&&!t.owner)fx.push(["citySell",o.owner===playerId?1:.55]);}
    if(t.type==="city"&&o.owner&&t.owner===o.owner){const a=bcount(o),b=bcount(t);if(b>a)fx.push(["build",t.owner===playerId?1:.6]);else if(b<a)fx.push(["demolish",t.owner===playerId?1:.6]);}});
  const mp=prev.players.find(p=>p.id===playerId),mn=s.players.find(p=>p.id===playerId);
  if(mp&&mn)for(const st of s.stocks){const a=mp.stocks?.[st.id]||0,b=mn.stocks?.[st.id]||0;if(b>a)fx.push(["stockBuy",1]);else if(b<a)fx.push(["stockSell",1]);}
  if(fx.length)enqueue(async()=>{fx.slice(0,2).forEach(([n,v],i)=>setTimeout(()=>Sound.play(n,v),i*260));await wait(200);});
  // 4) 뉴스
  if(s.lastNews&&s.lastNews.seq!==seenNewsSeq){seenNewsSeq=s.lastNews.seq;const n=s.lastNews;enqueue(()=>showNews(n));}
  // 5) 내 차례 알림
  const active=s.started&&!s.gameOver?s.players[s.turn]?.id:null;
  if(active!==lastActiveId){lastActiveId=active;if(active&&active===playerId)enqueue(myTurnAlert);}
}
/* ───────── 황금열쇠 / 행운카드 팝업 (모든 플레이어 화면에 표시) ───────── */
const KEY_ICON={money:"💰",pay:"💸",moveTo:"🧭",moveBackward:"⏪",moveForward:"⏩",travel:"✈️",space:"🚀",freePass:"🎫",jailFree:"🗝️",fund:"🤝",collect:"🎂",repair:"🔧",worldTour:"🌍",halfSale:"🏷️",payEach:"🎉",stockLiquidate:"💥",stockBuy:"📈",stockSwap:"🔄",stockGive:"🎁",redzone:"☠️",nextTollDouble:"😈",myTollDouble:"📈",allOrNothing:"🎰",nuke:"☢️",tollUp:"💹",halfTollForever:"💎"};
const KEY_TITLE={money:"보너스",pay:"지출",moveTo:"이동",moveBackward:"뒤로 이동",moveForward:"앞으로 이동",travel:"여행",space:"우주여행",freePass:"우대권",jailFree:"탈출권",fund:"기금 배당",collect:"생일 축하",repair:"건물 점검",worldTour:"세계일주",halfSale:"반액 매각",payEach:"생일 파티",stockLiquidate:"주식 강제 청산",stockBuy:"묻지마 투자",stockSwap:"주식 맞교환",stockGive:"주식 나눔",redzone:"레드존 선포",nextTollDouble:"불운의 저주",myTollDouble:"통행료 폭등",allOrNothing:"모 아니면 도",nuke:"핵 발사",tollUp:"통행료 인상",halfTollForever:"영구 통행료 반값"};
const BAD_KEYS=new Set(["pay","repair","payEach","stockGive","stockLiquidate","redzone","nextTollDouble","halfSale","moveBackward"]);
let cardClose=null;
function showCard(c){
  return new Promise(resolve=>{
    const el=$("cardPop"),mine=c.playerId===playerId,bankC=c.kind==="bank",chance=c.kind==="chance"||bankC;
    const bad=chance?(c.amount<0):BAD_KEYS.has(c.type);
    const icon=bankC?(c.amount>=0?"💰":"💸"):chance?(c.amount>0?"🍀":c.amount<0?"🌧️":"🍀"):(KEY_ICON[c.type]||"🔑");
    const title=bankC?"은행 카드":chance?"행운카드":"황금열쇠",sub=bankC?c.title:chance?(c.amount>0?"행운!":c.amount<0?"불운…":"평범한 하루"):(KEY_TITLE[c.type]||"카드");
    const amt=chance&&c.amount?`<div class="cp-amount ${c.amount>0?"up":"down"}">${c.amount>0?"+":"-"}${money(Math.abs(c.amount))}</div>`:"";
    el.className=`card-pop ${bankC?"bank":chance?"chance":"key"} ${bad?"bad":"good"} ${mine?"mine":""}`;
    el.innerHTML=`<div class="cp-card"><div class="cp-head">${bankC?"🏦":chance?"🍀":"🔑"} ${title}</div><div class="cp-icon">${icon}</div><div class="cp-sub">${esc(sub)}</div>${amt}<div class="cp-text">${esc(c.text)}</div><div class="cp-who"><i class="dot" style="background:${esc(c.color||"#fff")}"></i>${mine?"내가 뽑은 카드예요!":`${esc(c.playerName)}님이 뽑은 카드`}</div><div class="cp-hint">화면을 누르면 닫혀요</div></div>`;
    Sound.play(bad?"cardBad":"card",mine?1:.6);
    if(document.hidden){resolve();return;}
    let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(tm);el.classList.remove("show");cardClose=null;el.onclick=null;setTimeout(resolve,180);};
    const tm=setTimeout(finish,mine?4800:3600);
    cardClose=finish;el.onclick=finish;
    restartAnim(el,"show");
  });
}
async function showNews(n){
  Sound.play("news");const el=$("newsPop");
  el.innerHTML=`<b>${n.source==="periodic"?"📰 정기 뉴스 속보":"📰 뉴스 속보"}</b>${esc(n.text)}${n.summary?`<small>${esc(n.summary)}</small>`:""}`;restartAnim(el,"show");await wait(500);
}
let titleTimer=null;const baseTitle=document.title;
function flashTitle(){if(titleTimer)return;let on=false;titleTimer=setInterval(()=>{on=!on;document.title=on?"🎲 내 차례입니다!":baseTitle;},900);}
document.addEventListener("visibilitychange",()=>{if(!document.hidden){if(titleTimer){clearInterval(titleTimer);titleTimer=null;document.title=baseTitle;}if(state)enqueue(settlePositions);}});
async function myTurnAlert(){
  Sound.play("myTurn");restartAnim($("turnBanner"),"show");restartAnim($("turnFlash"),"show");
  try{navigator.vibrate&&navigator.vibrate([120,80,160]);}catch(e){}
  if(document.hidden)flashTitle();
  await wait(450);
}

/* ───────── 칸 정보 모달 ───────── */
const TILE_INFO={start:"출발지를 통과할 때마다 +500,000원. 한 바퀴를 돌면 후반전에 들어서서 건물을 지을 수 있습니다.",bank:"도착하면 은행 카드를 한 장 뽑습니다. 예금·적금 이자나 만기금을 받을 수도, 대출 이자·수수료를 낼 수도 있어요.",tax:"도착하면 내 총자산(현금·도시·건물·이동수단·주식)의 5%를 세금으로 납부합니다.",fund:"도착하면 90,000원을 사회복지기금으로 냅니다. 황금열쇠의 기금 배당 카드로 누적액을 받을 수 있습니다.",chance:"도착하면 -500,000원 ~ +500,000원 사이의 행운 이벤트가 일어납니다.",key:"도착하면 황금열쇠 카드를 한 장 뽑아 효과를 적용합니다.",island:"도착하면 무인도에 갇힙니다. 최대 3회 탈출을 시도할 수 있고, 더블이 나오면 즉시 탈출한 뒤 주사위를 한 번 더 굴려 나온 눈만큼 이동합니다.",news:"도착하면 무작위 뉴스가 발표되고, 관련 종목의 주가가 변동합니다. (3턴마다 정기 뉴스도 자동 발표)",space:"도착하면 보드에서 원하는 도시 칸을 눌러 이동할 수 있습니다.",redzone:"레드존 카드로 도시가 건물과 함께 사라진 자리입니다. 영구적인 폐허이며 도착해도 아무 일도 일어나지 않습니다.",radiation:"핵 공격으로 도시와 건물이 모두 파괴된 방사능 땅입니다. 도착하면 은행에 300,000원을 냅니다. (핵을 쏜 사람도 예외 없음) 시간이 지나면 정화되어 다시 빈 도시가 됩니다."};
function ownerLabel(t){if(!t.owner)return"소유자 없음";const o=state.players.find(p=>p.id===t.owner);return`<i class="dot" style="background:${o?.color||"#fff"}"></i>${esc(o?.name||"플레이어")}${o?.id===playerId?" (나)":""}`;}
function renderTileModal(){
  const m=$("tileModal");if(openTile===null||!state||!state.tiles[openTile]){m.classList.add("hidden");return;}
  const t=state.tiles[openTile];m.classList.remove("hidden");let body="";
  if(t.type==="city"){const f=flagsOf(t),tier=t.tier??bcount(t),tt=t.tollTable||[t.toll,t.toll,t.toll,t.toll];
    body=`<div class="info-row"><span>지역</span><b>${esc(t.region)}</b></div><div class="info-row"><span>소유자</span><b>${ownerLabel(t)}</b></div><div class="info-row"><span>구매가</span><b>${money(t.price)}</b></div><div class="info-row"><span>현재 통행료</span><b class="gold">${money(tt[tier])}</b></div>${t.tollBoost>0?`<div class="info-row"><span>통행료 인상</span><b class="gold">빌딩·호텔 +${Math.round(t.tollBoost*100)}%</b></div>`:""}
    <table class="info-table"><thead><tr><th>단계</th><th>건설 비용</th><th>완성 시 통행료</th></tr></thead><tbody><tr class="${tier===0?"now":""}"><td>대지 (건물 없음)</td><td>-</td><td>${money(tt[0])}</td></tr>${BUILD_NAMES.map((n,i)=>`<tr class="${tier===i+1?"now":""}"><td>${f[i]?"✔ ":""}${n}</td><td>${money(t.buildCost*(i+1))}</td><td>${money(tt[i+1])}</td></tr>`).join("")}</tbody></table><p class="panel-hint">통행료 = 그 단계 건설비 × (별장 1.5 / 빌딩 2 / 호텔 3). 건물은 후반전에 내 말이 그 도시 위에 있을 때만 지을 수 있어요.</p>`;
  }else if(t.type==="transport"){body=`<div class="info-row"><span>소유자</span><b>${ownerLabel(t)}</b></div><div class="info-row"><span>구매가</span><b>${money(t.price)}</b></div><div class="info-row"><span>통행료</span><b class="gold">${money(t.toll)}</b></div><p class="panel-hint">${esc(t.description||"")}</p>`;
  }else{body=`<p class="panel-hint tile-desc">${TILE_INFO[t.type]||""}</p>`;if(t.type==="radiation"){const o=state.players.find(p=>p.id===t.nukedBy);body+=`<div class="info-row"><span>핵 발사자</span><b>${esc(o?.name||"-")}</b></div><div class="info-row"><span>피폭 비용</span><b class="gold">${money(300000)}</b></div>${t.radiationRoundsLeft?`<div class="info-row"><span>정화까지</span><b>약 ${t.radiationRoundsLeft}라운드</b></div>`:""}`;}if(t.type==="fund")body+=`<div class="info-row"><span>현재 누적 기금</span><b>${money(state.fund)}</b></div>`;if(t.type==="news"&&state.lastNews)body+=`<div class="news-banner">📰 ${esc(state.lastNews.text)}<small>${esc(state.lastNews.summary||"")}</small></div>`;}
  $("tileModalTitle").textContent=t.name;$("tileModalBody").innerHTML=body;
}

/* ───────── 플레이어 / 대기실 ───────── */
function fxTags(p){const t=[p.halfToll?"💰통행료 영구 반값":"",p.doubleTollCharges>0?`📈내 도시 통행료×2 (${p.doubleTollCharges}회)`:"",p.nextCityDouble?"😈다음 도시 통행료×2":"",p.allOrNothing?"🎰모 아니면 도":""].filter(Boolean);return t.length?`<small class="fx-tags">${t.map(x=>`<span>${x}</span>`).join("")}</small>`:"";}
const goalText=n=>{const m=Math.round(n/10000);return m.toLocaleString("ko-KR")+"만원";};
function renderGoal(){
  const r=$("goalRange");if(!r||!state)return;const host=state.hostId===playerId;
  r.min=state.goalMin;r.max=state.goalMax;r.step=state.goalStep;r.disabled=!host||state.started;
  if(document.activeElement!==r)r.value=state.goalAssets;
  $("goalValue").textContent=goalText(Number(document.activeElement===r?r.value:state.goalAssets));
  $("goalHint").textContent=host?"슬라이더로 정하세요. 총자산(현금+도시·건물+이동수단+주식)이 이 금액에 가장 먼저 도달한 사람이 승리합니다.":"방장이 정한 금액입니다. 총자산(현금+도시·건물+이동수단+주식)이 이 금액에 가장 먼저 도달한 사람이 승리합니다.";
}
function renderPlayers(){
  setHTML($("players"),state.players.map(p=>`<div class="player-row ${state.started&&state.players[state.turn]?.id===p.id?"active":""} ${p.id===playerId?"me":""}"><i class="dot" style="background:${p.color}"></i><span class="pn">${esc(p.name)}${p.id===playerId?" (나)":""}${p.bankrupt?" · 파산":""} <small class="phase-tag ${p.laps>0?"late":""}">${p.laps>0?"후반전":"전반전"}</small><small class="as">총자산 ${money(p.assets)}</small>${fxTags(p)}</span><span class="cash">${money(p.cash)}</span></div>`).join(""));
  renderGoal();
  const isHost=state.hostId===playerId;
  setHTML($("lobbyPlayers"),state.players.map(p=>`<div class="lobby-player"><i class="dot" style="background:${p.color}"></i><span class="pname">${state.hostId===p.id?"👑 ":""}${esc(p.name)}${p.id===playerId?" (나)":""}</span>${isHost&&p.id!==playerId&&!state.started?`<button class="kick-btn" data-kick="${esc(p.id)}" data-name="${esc(p.name)}">강퇴</button>`:""}</div>`).join(""));
  $("playerCount").textContent=state.players.length+"/10";$("lobbyCount").textContent=state.players.length+" / 10";
  const start=$("startBtn");
  if(start){start.disabled=!isHost||state.players.length<2||state.started||state.gameOver;start.textContent=state.started?"게임 진행 중":state.players.length<2?"게임 시작 (2명 필요)":isHost?"게임 시작":"방장만 시작 가능";}
}

/* ───────── 주식 ───────── */
function holdingStats(){
  const m=me(),rows=[];let val=0,cost=0;
  Object.entries(m?.stocks||{}).forEach(([id,q])=>{if(!(q>0))return;const st=state.stocks[+id];if(!st)return;
    const c=m.stockCost&&m.stockCost[id]!==undefined?m.stockCost[id]:st.price*q,v=st.price*q;
    rows.push({id:+id,st,q,c,v,pl:v-c,pct:c?(v-c)/c*100:0,avg:Math.round(c/q)});val+=v;cost+=c;});
  return{rows,val,cost,unreal:val-cost,real:m?.stockRealized||0};
}
function renderStocks(){
  const swapLock=state.pendingChoice?.action==="swap",sb=$("sellStock");   // 맞바꾸기 대상 선택 중에는 주식 매도 불가
  if(sb){sb.disabled=swapLock;sb.title=swapLock?"주식 맞바꾸기 진행 중에는 팔 수 없어요":"";sb.classList.toggle("locked",swapLock);}
  const nb=$("newsBanner");
  if(!(busy&&nb.dataset.init)){const n=state.lastNews;nb.innerHTML=n?`${n.source==="periodic"?"📰 [정기 뉴스] ":"📰 "}<b>${esc(n.text)}</b><small>${esc(n.summary||"")}</small>`:"📰 아직 발표된 뉴스가 없습니다. 뉴스 칸에 도착하거나 3턴이 지나면 뉴스가 나옵니다.";nb.dataset.init="1";}
  const sel=$("stockSelect"),sig=state.stocks.map(s=>s.id+":"+s.name).join("|");
  if(sel.dataset.sig!==sig){sel.innerHTML=state.stocks.map(s=>`<option value="${s.id}"></option>`).join("");sel.dataset.sig=sig;}
  state.stocks.forEach((s,i)=>{const o=sel.options[i],t=`${s.name} · ${money(s.price)}`;if(o&&o.textContent!==t)o.textContent=t;});
  if(!state.stocks.some(s=>s.id===selectedStock))selectedStock=state.stocks[0]?.id??0;
  if(String(sel.value)!==String(selectedStock))sel.value=String(selectedStock);          // 내가 고른 주식 유지
  const m=me();
  setHTML($("stockList"),state.stocks.map(s=>{const held=m?.stocks?.[s.id]||0;
    return `<div class="stock-row ${s.id===selectedStock?"sel":""}" data-id="${s.id}"><span><b>${esc(s.name)}</b><small>${esc(s.sector)}${held?` · <span class="held">보유 ${held}주</span>`:""}</small></span><span class="stock-price">${money(s.price)}${s.limit?`<span class="lim ${s.limit}">${s.limit==="max"?"상한가":"하한가"}</span>`:""}</span><span class="stock-chg ${s.change>=0?"up":"down"}">${s.change>=0?"+":""}${s.change.toLocaleString()}</span></div>`;}).join(""));
  updateTradeInfo();
}
function updateTradeInfo(){
  const st=state?.stocks[selectedStock],m=me();if(!st||!m){$("tradeInfo").innerHTML="";return;}
  const qty=Math.max(1,Math.min(1000,Math.floor(Number($("stockQty").value)||1))),held=m.stocks?.[st.id]||0;
  let own="보유 없음";
  if(held>0){const c=m.stockCost?.[st.id]??st.price*held,pl=st.price*held-c;own=`보유 <b>${held}주</b> · 평균 ${money(c/held)} · 평가손익 <b class="${plClass(pl)}">${signed(pl)} (${(c?pl/c*100:0).toFixed(1)}%)</b>`;}
  $("tradeInfo").innerHTML=`${own}<br>${qty}주 거래 금액 <b>${money(st.price*qty)}</b> · 내 현금 ${money(m.cash)}`;
}
function renderHoldings(){
  const m=me();if(!m)return;const h=holdingStats(),total=h.unreal+h.real;
  $("holdTotalTag").innerHTML=h.rows.length?`<span class="${plClass(total)}">총 ${signed(total)}</span>`:"";
  setHTML($("holdSummary"),`<div class="hold-stat total"><small>총 손익 (보유분 + 매도분)</small><b class="${plClass(total)}">${signed(total)}</b></div><div class="hold-stat"><small>평가금액 / 투자원금</small><b>${compact(h.val)} / ${compact(h.cost)}</b></div><div class="hold-stat"><small>평가손익 · 실현손익</small><b><span class="${plClass(h.unreal)}">${signed(h.unreal)}</span> · <span class="${plClass(h.real)}">${signed(h.real)}</span></b></div>`);
  setHTML($("holdList"),h.rows.length?h.rows.map(r=>`<div class="hold-row ${r.id===selectedStock?"sel":""}" data-id="${r.id}"><span><b>${esc(r.st.name)}</b><small>평균 ${money(r.avg)} · 현재 ${money(r.st.price)}</small></span><span class="hold-qty">${r.q}주</span><span class="hold-pl ${plClass(r.pl)}">${signed(r.pl)}<small>${r.pct>=0?"+":""}${r.pct.toFixed(1)}%</small></span></div>`).join(""):'<div class="hold-empty">보유 중인 주식이 없습니다. 위에서 종목을 골라 매수해 보세요.</div>');
}
function selectStock(id){selectedStock=id;const sel=$("stockSelect");if(String(sel.value)!==String(id))sel.value=String(id);if(state){renderStocks();renderHoldings();}}

/* ───────── 건설 / 매각 ───────── */
function renderBuild(){
  const m=me(),info=$("buildInfo"),btn=$("buildBtn");if(!m)return;
  if(busy){btn.disabled=true;return;}
  const t=state.tiles[m.position];btn.textContent="건물 건설";
  if((m.laps||0)<1){info.innerHTML="⏳ <b>전반전</b>입니다. 출발지를 한 바퀴 돌아야 후반전이 되어 건물을 지을 수 있어요.";btn.disabled=true;return;}
  if(!t||t.type!=="city"){info.innerHTML=`📍 현재 위치: <b>${esc(t?.name||"-")}</b><br>도시 칸 위에 서 있을 때만 건설할 수 있어요.`;btn.disabled=true;return;}
  if(t.owner!==playerId){info.innerHTML=`📍 현재 위치: <b>${esc(t.name)}</b> — ${t.owner?"다른 플레이어의 도시":"아직 주인이 없는 도시"}입니다.<br>내 도시 위에서만 건설할 수 있어요.`;btn.disabled=true;return;}
  const f=flagsOf(t),next=f.findIndex(v=>!v),cur=f.map((v,i)=>v?BUILD_NAMES[i]:null).filter(Boolean).join("·")||"빈 땅";
  if(next<0){info.innerHTML=`📍 <b>${esc(t.name)}</b> (내 도시)<br>호텔까지 건설이 완료됐어요. 🏨`;btn.disabled=true;return;}
  const cost=t.buildCost*(next+1);
  info.innerHTML=`📍 <b>${esc(t.name)}</b> (내 도시) · 현재 ${cur}<br>다음: <b>${BUILD_NAMES[next]}</b> · 비용 ${money(cost)}<br>건설 후 통행료 ${money((t.tollTable||[])[next+1])} <small>(지금 ${money(t.tollNow)})</small>`;
  btn.textContent=`${BUILD_NAMES[next]} 건설 (${money(cost)})`;
  btn.disabled=!isMyTurn()||!!state.pendingChoice||!!state.pendingDebt||m.cash<cost;
}
function renderSell(){
  if(busy)return;
  const panel=$("debtPanel"),debt=state.pendingDebt&&state.pendingDebt.playerId===playerId?state.pendingDebt:null,myTurn=isMyTurn();
  if(!debt&&!myTurn){panel.classList.add("hidden");return;}
  panel.classList.remove("hidden");panel.classList.toggle("debt-panel",!!debt);const m=me();
  $("sellTitle").textContent=debt?"⚠️ 자산 정리":"💰 자산 매각";
  $("debtInfo").textContent=debt?`${debt.reason} ${money(debt.amount)}을 납부해야 합니다. 현재 현금 ${money(m.cash)}. 부족한 금액을 마련할 수 있도록 자산을 매각하세요. (📈 주식 패널에서 일부만 사고팔 수도 있어요 — 거래 중에도 시간은 멈춰 있습니다)`:"내 차례에는 보유한 건물·도시·이동수단을 자유롭게 팔 수 있습니다. 도시를 팔면 건물 가치도 함께 환급됩니다.";
  const actions=[],add=(label,btn,data,text)=>actions.push(`<div class="debt-asset"><span>${label}</span><button ${data} data-label="${esc(text)}">${btn}</button></div>`);
  if(debt)for(const [id,qty] of Object.entries(m.stocks||{})){if(qty>0){const st=state.stocks[Number(id)];actions.push(`<div class="debt-asset"><span>주식 ${esc(st.name)} · ${qty}주</span><button data-kind="stock" data-stock="${id}" data-qty="${qty}" data-label="${esc(st.name)} ${qty}주 전량 매도">전량 매도 (${money(st.price*qty)})</button></div>`);}}
  for(const t of state.tiles.filter(t=>t.owner===playerId)){
    if(t.type==="city"){flagsOf(t).forEach((yes,i)=>{if(yes)add(`${esc(t.name)} · ${BUILD_NAMES[i]}`,`${BUILD_NAMES[i]} 매각 (+${money(t.buildCost*(i+1))})`,`data-kind="building" data-building="${BUILD_KEYS[i]}" data-index="${t.index}"`,`${t.name} ${BUILD_NAMES[i]} 매각`);});
      const ic=flagsOf(t).map((v,i)=>v?BUILD_ICONS[i]:"").join("");
      add(`${esc(t.name)} · 도시${ic?" "+ic:""}`,`도시 매각 (+${money(t.price+(t.buildingValue||0))})`,`data-kind="city" data-index="${t.index}"`,`${t.name} 도시${t.buildingValue?"(건물 포함)":""} 매각`);
    }else if(t.type==="transport")add(esc(t.name),`이동수단 매각 (+${money(t.price)})`,`data-kind="transport" data-index="${t.index}"`,`${t.name} 매각`);
  }
  const box=$("debtAssets");const st=box.scrollTop;
  box.innerHTML=actions.length?actions.join(""):`<p class="muted small">${debt?"정리할 자산이 없습니다. 파산 처리됩니다.":"매각할 도시·건물·이동수단이 없습니다."}</p>`;box.scrollTop=st;
  box.querySelectorAll("button").forEach(b=>b.onclick=async()=>{if(!debt&&!(await askConfirm({icon:"💰",title:"자산 매각",message:`<b>${esc(b.dataset.label)}</b><br>정말 매각할까요?`,okText:"매각",danger:true})))return;socket.emit("sellAsset",{kind:b.dataset.kind,index:b.dataset.index,stockId:b.dataset.stock,quantity:b.dataset.qty,buildingType:b.dataset.building});});
}
function renderLog(){if(busy&&logInit)return;logInit=true;setHTML($("gameLog"),state.log.map(x=>`<div class="log-item">${esc(x)}</div>`).join(""));}

/* ───────── 우주여행 / 이동 목적지 선택 (보드 칸을 직접 눌러서) ───────── */
const PICK_LABEL={travel:"이동 확정",nuke:"☢️ 핵 발사 확정",tollUp:"💹 통행료 인상 확정"};
const PICK_TITLE={travel:"🧭 이동 목적지 선택",nuke:"☢️ 핵 발사 대상 선택",tollUp:"💹 통행료를 올릴 도시 선택"};
const PICK_HINT={travel:"목적지",nuke:"핵을 발사할 도시",tollUp:"통행료를 올릴 내 도시"};
function renderTravel(){
  const choice=myChoice(),banner=$("travelBanner"),modal=$("travelModal"),active=!!choice&&!busy;
  const playerPick=active&&choice.kind==="pickPlayer",tilePick=active&&!playerPick;
  document.body.classList.toggle("choosing",tilePick);
  renderPickModal(playerPick?choice:null);
  if(!tilePick){banner.classList.add("hidden");modal.classList.add("hidden");if(!choice){travelPick=null;lastChoiceKey=null;travelListOpen=false;}return;}
  const mode=choice.kind==="pickTile"?choice.action:"travel";
  const key=mode+"|"+(choice.transportId||"")+"|"+choice.message;if(key!==lastChoiceKey){lastChoiceKey=key;travelPick=null;travelListOpen=false;}
  banner.classList.remove("hidden");
  const pickName=travelPick!==null?state.tiles[travelPick]?.name:null;
  $("travelBannerMsg").innerHTML=`${esc(choice.message)}<br>${pickName?`📍 <b>${esc(pickName)}</b> 선택됨 — <b>${PICK_LABEL[mode]}</b> 버튼을 눌러 주세요`:mode==="travel"?"👆 보드에서 반짝이는 도시 칸을 눌러 목적지를 고르세요":`👆 보드에서 반짝이는 칸을 눌러 ${PICK_HINT[mode]} 하나를 고르세요`}`;
  $("travelConfirmBtn").textContent=PICK_LABEL[mode];
  $("travelConfirmBtn").disabled=travelPick===null;
  $("travelModalTitle").textContent=PICK_TITLE[mode];
  modal.classList.toggle("hidden",!travelListOpen);
  if(travelListOpen){$("travelMessage").textContent=choice.message;
    $("travelChoices").innerHTML=choice.choices.map(c=>`<button data-destination="${c.index}"><b>${esc(c.name)}</b><small>${esc(c.region)}</small></button>`).join("");
    $("travelChoices").querySelectorAll("button").forEach(b=>b.onclick=()=>{travelPick=Number(b.dataset.destination);travelListOpen=false;render();});}
}
// 황금열쇠: 주식 청산/맞교환 대상 플레이어를 고르는 창
function renderPickModal(choice){
  const modal=$("pickModal");if(!choice){modal.classList.add("hidden");return;}
  modal.classList.remove("hidden");const swap=choice.action==="swap",m=me();
  $("pickTitle").textContent=swap?"🔄 주식 맞교환 상대 지정":"💥 주식 강제 청산 대상 지정";
  $("pickMessage").innerHTML=swap?`${esc(choice.message)}<br><small>내 주식: ${m?holdingText(m):""}</small>`:esc(choice.message);
  setHTML($("pickChoices"),choice.players.map(p=>`<button data-target="${esc(p.id)}"><b><i class="dot" style="background:${esc(p.color)}"></i> ${esc(p.name)}</b><small>${p.stockCount>0?`보유 주식 ${p.stockCount}주 · 평가 ${money(p.stockValue)}`:"보유 주식 없음"}</small></button>`).join(""));
}
function holdingText(m){const n=Object.values(m.stocks||{}).reduce((s,q)=>s+(q>0?q:0),0),v=Object.entries(m.stocks||{}).reduce((s,[id,q])=>s+(q>0?(state.stocks[+id]?.price||0)*q:0),0);return n>0?`${n}주 · 평가 ${money(v)}`:"없음";}

/* ───────── 컨트롤 / 타이머 / 전체 렌더 ───────── */
function renderControls(){
  const active=state.players[state.turn],myTurn=isMyTurn(),m=me(),lock=busy>0||!!state.pendingChoice||!!state.pendingDebt||state.gameOver;
  const rb=$("rollBtn");
  rb.textContent=myTurn&&state.escapeRoll?"🔓 탈출 성공! 한 번 더 굴리기":myTurn&&state.extraRoll?"🎲 더블! 한 번 더 굴리기":myTurn&&m?.jailed>0?"🏝 무인도 탈출 시도":"주사위 굴리기";
  rb.disabled=!myTurn||state.rolled||lock;rb.classList.toggle("attn",!rb.disabled);
  $("endBtn").disabled=!myTurn||!state.rolled||lock;
  const tile=m?state.tiles[m.position]:null,purchasable=tile&&(tile.type==="city"||tile.type==="transport");
  $("buyBtn").textContent=purchasable&&!tile.owner?`${tile.type==="transport"?"이동수단":"도시"} 구매 (${compact(tile.price)})`:tile?.type==="transport"?"이동수단 구매":"도시 구매";
  $("buyBtn").disabled=!myTurn||(!state.rolled&&!state.extraRoll)||!purchasable||!!tile.owner||m.cash<tile.price||lock;
  const pill=$("turnPill");
  pill.textContent=state.gameOver?(state.winnerId?`🏆 ${state.players.find(p=>p.id===state.winnerId)?.name||"플레이어"} 승리`:"게임 종료"):state.started?(myTurn?"🎲 내 차례입니다!":active?`${active.name}님의 차례`:"게임 진행 중"):"게임 대기 중";
  pill.classList.toggle("mine",myTurn&&!state.gameOver);
  $("centerStatus").textContent=state.gameOver?(state.winnerId?`🏆 ${state.players.find(p=>p.id===state.winnerId)?.name||"플레이어"} 승리!`:"게임 종료"):state.started?(active?`현재 차례: ${active.name} · 🎯 목표 ${goalText(state.goalAssets)}`:"게임 진행 중"):"게임 시작을 기다리는 중";
}
function render(){
  if(!state)return;
  $("roomLabel").textContent="ROOM "+state.id;$("lobbyRoom").textContent=state.id;$("lobbyVisibility").textContent=state.visibility==="private"?"비공개":"공개";
  renderPlayers();
  if(!state.started)return;
  renderTravel();renderBoard();renderStocks();renderHoldings();renderBuild();renderSell();renderLog();renderTileModal();renderTimer();renderControls();renderDice();
}
function renderTimer(){
  const el=$("turnTimer");if(!el)return;
  if(!state||!state.started||state.gameOver){el.textContent="";el.className="turn-timer";return;}
  const active=state.players[state.turn];
  if(state.pendingDebt){el.textContent="⏸ 자산 정리 중 · 시간 정지";el.className="turn-timer";return;}
  if(!state.turnDeadline){el.textContent="";return;}
  const left=Math.max(0,Math.ceil((state.turnDeadline-(Date.now()+clockOffset))/1000));
  el.textContent=`⏱ ${active?.name||""}님 남은 시간 ${left}초`;el.className="turn-timer"+(active?.id===playerId?" mine":"")+(left<=10?" urgent":"");
}
setInterval(renderTimer,250);

/* ───────── 게임 안 확인 창 (브라우저 기본 confirm 대신) ───────── */
let confirmResolve=null;
function askConfirm({icon="❓",title="확인",message="",okText="확인",cancelText="취소",danger=false}={}){
  return new Promise(resolve=>{
    if(confirmResolve)confirmResolve(false);
    confirmResolve=resolve;
    $("confirmIcon").textContent=icon;$("confirmTitle").textContent=title;$("confirmMsg").innerHTML=message;
    const ok=$("confirmOk");ok.textContent=okText;ok.classList.toggle("danger",danger);$("confirmCancel").textContent=cancelText;
    $("confirmModal").classList.remove("hidden");Sound.play("click");ok.focus();
  });
}
function closeConfirm(v){$("confirmModal").classList.add("hidden");const r=confirmResolve;confirmResolve=null;if(r)r(v);}
$("confirmOk").onclick=()=>closeConfirm(true);$("confirmCancel").onclick=()=>closeConfirm(false);
$("confirmModal").addEventListener("click",e=>{if(e.target===$("confirmModal"))closeConfirm(false);});

/* ───────── 소켓 이벤트 ───────── */
function showScreen(name){
  $("joinScreen").classList.toggle("hidden",name!=="join");$("lobby").classList.toggle("hidden",name!=="lobby");$("gameScreen").classList.toggle("hidden",name!=="game");
  document.body.classList.toggle("in-game",name==="game");
}
socket.on("connect",()=>{$("connection").textContent="서버 연결됨";socket.emit("listRooms");});
socket.on("disconnect",()=>$("connection").textContent="연결 끊김");
socket.on("roomList",list=>{roomList=list;renderRoomList();});
socket.on("joined",d=>{roomId=d.roomId;playerId=d.playerId;if(d.state){state=d.state;initTracking(state);}showScreen("lobby");$("lobbyRoom").textContent=roomId;if(state){try{render();}catch(err){console.error("[CLIENT] joined 렌더링 오류:",err);}}toast("게임방에 참가했습니다.");});
socket.on("state",s=>{
  const prev=state,wasStarted=!!prev?.started;
  state=s;clockOffset=(s?.serverNow||Date.now())-Date.now();
  const wasReset=!!(prev&&prev.gameOver&&!s.gameOver);   // 엔딩 후 대기실로 리셋된 상태
  if(prev&&prev.id===s.id&&!wasReset){try{processEvents(prev,s);}catch(err){console.error("[CLIENT] 이벤트 처리 오류:",err);}}else initTracking(s);
  if(!s.gameOver)endingShown=false;
  if(s.gameOver&&s.results&&!endingShown){endingShown=true;endData={results:s.results,reason:s.endReason,winnerId:s.winnerId,goal:s.goalAssets};enqueue(async()=>{await wait(700);showEnding();});}   // 마지막 이동·카드 연출이 끝난 뒤 엔딩
  if(s.started){showScreen("game");if(!wasStarted)toast("게임이 시작되었습니다.");}else if(roomId)showScreen("lobby");
  try{render();}catch(err){console.error("[CLIENT] 화면 렌더링 오류:",err);}
});
socket.on("notice",toast);
socket.on("kicked",d=>{
  state=null;roomId=null;playerId=null;lastBoardSig="";busy=0;
  Object.keys(pawnEls).forEach(k=>{pawnEls[k].remove();delete pawnEls[k];});
  showScreen("join");toast(d?.message||"방장에 의해 강퇴되었습니다.");socket.emit("listRooms");
});

/* ───────── 버튼 연결 ───────── */
$("joinBtn").onclick=()=>socket.emit("quickJoin",{name:$("nickname").value});
$("nickname").addEventListener("keydown",e=>{if(e.key==="Enter")$("joinBtn").click();});
$("createRoomBtn").onclick=()=>socket.emit("createRoom",{name:$("nickname").value,title:$("roomTitle").value,visibility:$("roomVisibility").value,password:$("roomPassword").value});
$("roomVisibility").onchange=()=>{$("roomPassword").disabled=$("roomVisibility").value!=="private";};$("roomVisibility").dispatchEvent(new Event("change"));
$("joinPrivateBtn").onclick=()=>socket.emit("joinRoom",{roomId:$("roomCodeInput").value,name:$("nickname").value,password:$("roomJoinPassword").value});
$("refreshRoomsBtn").onclick=()=>socket.emit("listRooms");
$("startBtn").onclick=()=>{if(!socket.connected){toast("서버 연결이 끊겼습니다.");return;}socket.emit("startGame",result=>{if(!result?.ok&&result?.message)toast(result.message);});};
$("lobbyPlayers").onclick=async e=>{const b=e.target.closest("[data-kick]");if(!b)return;if(await askConfirm({icon:"🚪",title:"플레이어 강퇴",message:`<b>${b.dataset.name}</b>님을 이 방에서 내보낼까요?`,okText:"강퇴",danger:true}))socket.emit("kickPlayer",{targetId:b.dataset.kick});};
$("rollBtn").onclick=()=>socket.emit("roll");
$("buyBtn").onclick=()=>socket.emit("buyProperty");
$("endBtn").onclick=()=>socket.emit("endTurn");
$("buildBtn").onclick=()=>socket.emit("buildProperty");
$("travelConfirmBtn").onclick=async()=>{if(travelPick===null)return;const c=myChoice(),t=travelPick;
  if(c&&c.kind==="pickTile"){
    if(c.action==="nuke"&&!(await askConfirm({icon:"☢️",title:"핵 발사",message:`<b>${esc(state.tiles[t]?.name)}</b>에 핵을 발사할까요?<br>도시와 건물이 모두 파괴되고 방사능 땅이 됩니다.`,okText:"발사",danger:true})))return;
    travelPick=null;socket.emit("resolveChoice",{tileIndex:t});return;}
  travelPick=null;socket.emit("chooseDestination",{tileIndex:t});};
$("pickChoices").addEventListener("click",async e=>{const b=e.target.closest("[data-target]");if(!b)return;const c=myChoice();if(!c||c.kind!=="pickPlayer")return;const nm=b.querySelector("b")?.textContent.trim()||"";
  if(await askConfirm({icon:c.action==="swap"?"🔄":"💥",title:c.action==="swap"?"주식 맞교환":"주식 강제 청산",message:`<b>${esc(nm)}</b>님을 지정할까요?`,okText:"지정",danger:true}))socket.emit("resolveChoice",{targetId:b.dataset.target});});
$("travelListBtn").onclick=()=>{travelListOpen=true;render();};
$("cancelTravelBtn").onclick=()=>{travelListOpen=false;render();};
// 주식: 고른 종목은 상태가 갱신(턴 변경 포함)되어도 유지된다.
$("stockSelect").onchange=()=>selectStock(Number($("stockSelect").value));
$("stockQty").addEventListener("input",updateTradeInfo);
$("stockList").addEventListener("click",e=>{const r=e.target.closest(".stock-row");if(r)selectStock(Number(r.dataset.id));});
$("holdList").addEventListener("click",e=>{const r=e.target.closest(".hold-row");if(r)selectStock(Number(r.dataset.id));});
const trade=side=>socket.emit("tradeStock",{stockId:$("stockSelect").value,quantity:$("stockQty").value,side});
$("buyStock").onclick=()=>trade("buy");$("sellStock").onclick=()=>trade("sell");
$("qtyHeld").onclick=()=>{const q=me()?.stocks?.[selectedStock]||0;if(!q){toast("이 종목은 보유 수량이 없습니다.");return;}$("stockQty").value=Math.min(q,1000);updateTradeInfo();};
$("qtyMax").onclick=()=>{const st=state?.stocks[selectedStock],m=me();if(!st||!m)return;$("stockQty").value=Math.max(1,Math.min(1000,Math.floor(m.cash/st.price)));updateTradeInfo();};
$("qty10").onclick=()=>{$("stockQty").value=10;updateTradeInfo();};
/* ───────── 🏁 엔딩 화면: 승리자 · 최저 자산 · 전체 순위 · 대기실로 ───────── */
let endingShown=false,endData=null;
function showEnding(){
  const d=endData;if(!d)return;const el=$("endingModal"),rs=d.results||[];
  const win=rs.find(r=>r.id===d.winnerId),low=rs.length>=2?[...rs].sort((a,b)=>a.assets-b.assets||(b.rank-a.rank))[0]:null,showLow=low&&(!win||low.id!==win.id);
  const reason=d.reason==="goal"?`🎯 목표 자산 ${goalText(d.goal)}을 가장 먼저 달성!`:d.reason==="last"?"마지막까지 살아남았어요!":d.reason==="none"?"모든 플레이어가 파산했어요":"게임 종료";
  const detail=r=>r.bankrupt?"파산":`현금 ${money(r.cash)} · 도시 ${r.cities}${r.transports?` · 이동수단 ${r.transports}`:""} · 주식 ${money(r.stockValue)}`;
  const dot=c=>`<i class="dot" style="background:${esc(c||"#fff")}"></i>`;
  const winCard=win?`<div class="end-card win"><div class="end-crown">👑</div><div class="end-label">🏆 승리</div><div class="end-name">${dot(win.color)}${esc(win.name)}${win.id===playerId?" (나)":""}</div><div class="end-assets">${money(win.assets)}</div><div class="end-detail">${esc(detail(win))}</div><div class="end-reason">${esc(reason)}</div></div>`:`<div class="end-card"><div class="end-label">게임 종료</div><div class="end-reason">${esc(reason)}</div></div>`;
  const lowCard=showLow?`<div class="end-card low"><div class="end-label">💸 최저 자산</div><div class="end-name">${dot(low.color)}${esc(low.name)}${low.id===playerId?" (나)":""}</div><div class="end-assets">${low.bankrupt?"파산":money(low.assets)}</div><div class="end-detail">${esc(detail(low))}</div></div>`:"";
  const rows=rs.map(r=>`<div class="end-row ${r.id===d.winnerId?"first":""} ${showLow&&r.id===low.id?"last":""} ${r.id===playerId?"me":""}"><span class="rk">${r.id===d.winnerId?"🏆":r.rank}</span><span class="nm">${dot(r.color)}${esc(r.name)}${r.id===playerId?" (나)":""}</span><span class="as">${r.bankrupt?"파산":money(r.assets)}</span></div>`).join("");
  const confetti=win?Array.from({length:26},(_,i)=>`<i style="left:${(i*37)%100}%;animation-delay:${(i%9)*.18}s;background:hsl(${(i*47)%360} 90% 60%)"></i>`).join(""):"";
  el.innerHTML=`<div class="confetti">${confetti}</div><div class="end-box"><div class="end-title">🏁 게임 종료</div><div class="end-cards">${winCard}${lowCard}</div><div class="end-rank-title">최종 순위 (총자산)</div><div class="end-rank">${rows}</div><div class="end-btns"><button id="endLobbyBtn" class="primary">🏠 대기실로</button><button id="endCloseBtn" class="ghost">보드 보기</button></div></div>`;
  el.classList.remove("hidden");Sound.play(win&&win.id===playerId?"salary":"card",.9);
  $("endLobbyBtn").onclick=()=>{if(state?.gameOver)socket.emit("returnToLobby");el.classList.add("hidden");if(state&&!state.started)showScreen("lobby");};
  $("endCloseBtn").onclick=()=>el.classList.add("hidden");
}
$("turnPill").addEventListener("click",()=>{if(state?.gameOver&&endData)showEnding();});
// 보드 확대: 보드 가운데(버튼 제외)를 누르면 보드만 크게, ↩ 돌아가기로 복귀
let zoomed=false;
function setZoom(on){
  zoomed=on;$("zoomBackBtn").classList.toggle("hidden",!on);document.querySelector(".board-wrap").classList.toggle("zoom",on);document.body.classList.toggle("zooming",on);
  setTimeout(()=>{layoutPawns();if(on){const m=me(),el=m&&tileEls[displayPos[playerId]??m.position];if(el)el.scrollIntoView({block:"center",inline:"center"});}else window.scrollTo(0,0);},60);
}
document.querySelector(".board-center").addEventListener("click",e=>{if(zoomed||e.target.closest("button"))return;setZoom(true);});
$("zoomBackBtn").onclick=()=>setZoom(false);
$("goalRange").addEventListener("input",()=>{$("goalValue").textContent=goalText(Number($("goalRange").value));});
$("goalRange").addEventListener("change",()=>socket.emit("setGoal",{goal:Number($("goalRange").value)}));
// 효과음 켜기/끄기
function syncSoundButtons(){document.querySelectorAll(".snd-toggle").forEach(b=>{b.textContent=Sound.muted?"🔇":"🔊";b.classList.toggle("off",Sound.muted);});}
document.querySelectorAll(".snd-toggle").forEach(b=>b.onclick=()=>{Sound.toggle();syncSoundButtons();});syncSoundButtons();
// 규칙 / 칸 정보 모달
$("rulesBtn").onclick=()=>$("rulesModal").classList.remove("hidden");$("rulesClose").onclick=()=>$("rulesModal").classList.add("hidden");
$("rulesModal").addEventListener("click",e=>{if(e.target===$("rulesModal"))$("rulesModal").classList.add("hidden");});
function closeTileModal(){openTile=null;renderTileModal();}
$("tileModalClose").onclick=closeTileModal;$("tileModal").addEventListener("click",e=>{if(e.target===$("tileModal"))closeTileModal();});
document.addEventListener("keydown",e=>{if(confirmResolve){if(e.key==="Escape")closeConfirm(false);else if(e.key==="Enter")closeConfirm(true);return;}if(e.key==="Escape"){if(zoomed)setZoom(false);closeTileModal();$("rulesModal").classList.add("hidden");if(cardClose)cardClose();if(travelListOpen){travelListOpen=false;render();}}});
// 화면 크기/회전이 바뀌면 말 위치를 다시 계산
if(window.ResizeObserver)new ResizeObserver(()=>layoutPawns()).observe($("board"));
window.addEventListener("orientationchange",()=>setTimeout(layoutPawns,250));
