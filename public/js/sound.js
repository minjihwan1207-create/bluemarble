// ============================================================
//  효과음 모듈 — 오디오 파일 없이 브라우저에서 직접 합성합니다 (Web Audio API)
//  사용법:  Sound.play("dice")  /  Sound.play("salary", 0.5)  /  Sound.step(번호)
//  소리 이름: dice, step, warp, myTurn, salary, stockBuy, stockSell, cityBuy, citySell,
//             build, demolish, news, double, click
//  끄기/켜기: Sound.toggle()  (설정은 localStorage 에 저장)
// ============================================================
const Sound=(()=>{
  let ctx=null,master=null,noiseBuf=null;
  let muted=false;
  try{muted=localStorage.getItem("wc_muted")==="1";}catch(e){}

  function ensure(){
    if(!ctx){
      const AC=window.AudioContext||window.webkitAudioContext;
      if(!AC)return null;
      ctx=new AC();
      master=ctx.createGain();master.gain.value=0.85;master.connect(ctx.destination);
      noiseBuf=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate);
      const d=noiseBuf.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
    }
    if(ctx.state==="suspended")ctx.resume();
    return ctx;
  }

  // 음 하나: f 에서 f2 로 미끄러지며(선택) 지수 감쇠
  function tone(bus,{f=440,f2=null,t=0,d=.15,type="sine",v=.2,a=.004}){
    const now=ctx.currentTime+t,o=ctx.createOscillator(),g=ctx.createGain();
    o.type=type;o.frequency.setValueAtTime(f,now);
    if(f2)o.frequency.exponentialRampToValueAtTime(f2,now+d);
    g.gain.setValueAtTime(0.0001,now);
    g.gain.exponentialRampToValueAtTime(v,now+a);
    g.gain.exponentialRampToValueAtTime(0.0001,now+d);
    o.connect(g);g.connect(bus);o.start(now);o.stop(now+d+.03);
  }
  // 잡음 한 번(타격·바스락): 필터 종류/주파수 지정, 주파수 스윕(f2) 가능
  function noise(bus,{t=0,d=.06,v=.3,type="bandpass",f=1500,f2=null,q=1}){
    const now=ctx.currentTime+t,src=ctx.createBufferSource(),fl=ctx.createBiquadFilter(),g=ctx.createGain();
    src.buffer=noiseBuf;src.loop=true;
    fl.type=type;fl.frequency.setValueAtTime(f,now);fl.Q.value=q;
    if(f2)fl.frequency.exponentialRampToValueAtTime(f2,now+d);
    g.gain.setValueAtTime(0.0001,now);
    g.gain.exponentialRampToValueAtTime(v,now+.004);
    g.gain.exponentialRampToValueAtTime(0.0001,now+d);
    src.connect(fl);fl.connect(g);g.connect(bus);
    src.start(now,Math.random()*.5);src.stop(now+d+.03);
  }
  const note=(bus,f,t,d,v=.18,type="triangle")=>{tone(bus,{f,t,d,type,v});tone(bus,{f:f*2,t,d:d*.6,type:"sine",v:v*.35});};

  const S={
    // 🎲 주사위가 컵 안에서 또르르 구르는 소리 (약 1초)
    dice(b){let t=0;for(let i=0;i<13;i++){t+=.034+Math.random()*.03+i*.0045;
        noise(b,{t,d:.045,v:.34*(1-i/22),type:"bandpass",f:1500+Math.random()*2200,q:3});
        tone(b,{f:150+Math.random()*130,f2:90,t,d:.05,type:"triangle",v:.12});}
      noise(b,{t:t+.05,d:.1,v:.4,type:"lowpass",f:700,q:1});tone(b,{f:110,f2:60,t:t+.05,d:.14,type:"sine",v:.35});},
    // 👣 말이 한 칸 콩 하고 내딛는 소리 (pitch 를 올리면 점점 높아짐)
    step(b,pitch=0){const f=330+pitch*14;tone(b,{f,f2:f*.62,d:.085,type:"triangle",v:.26});noise(b,{d:.04,v:.12,type:"bandpass",f:900,q:2});},
    // 🚀 순간이동(우주여행·카드 이동): 위로 쓸어올리는 소리
    warp(b){tone(b,{f:220,f2:1500,d:.42,type:"sawtooth",v:.07});tone(b,{f:330,f2:2200,d:.42,type:"sine",v:.12});noise(b,{d:.4,v:.1,type:"bandpass",f:600,f2:5000,q:2});
      tone(b,{f:1760,t:.4,d:.2,type:"sine",v:.12});},
    // 🔔 내 차례 알림 (밝은 3음 차임 + 여운)
    myTurn(b){note(b,659.25,0,.5,.22);note(b,783.99,.13,.5,.22);note(b,1046.5,.26,.9,.26);
      tone(b,{f:523.25,t:.26,d:.9,type:"sine",v:.1});tone(b,{f:1318.5,t:.42,d:.7,type:"sine",v:.1});},
    // 💰 월급·돈 받는 소리 (동전 짤랑)
    salary(b){tone(b,{f:987.77,t:0,d:.18,type:"square",v:.07});tone(b,{f:1318.5,t:.09,d:.45,type:"square",v:.07});
      tone(b,{f:987.77,t:0,d:.2,type:"sine",v:.2});tone(b,{f:1318.5,t:.09,d:.55,type:"sine",v:.22});
      for(let i=0;i<5;i++)tone(b,{f:2200+Math.random()*1800,t:.12+i*.055,d:.12,type:"sine",v:.07});
      noise(b,{t:.08,d:.25,v:.07,type:"highpass",f:5000,q:1});},
    // 📈 주식 매수: 경쾌한 두 음 상승
    stockBuy(b){tone(b,{f:523.25,t:0,d:.1,type:"square",v:.09});tone(b,{f:783.99,t:.08,d:.2,type:"square",v:.09});
      tone(b,{f:523.25,t:0,d:.12,type:"sine",v:.2});tone(b,{f:783.99,t:.08,d:.28,type:"sine",v:.22});},
    // 📉 주식 매도: 계산대 '찰칵+딩'
    stockSell(b){noise(b,{d:.07,v:.3,type:"highpass",f:3500,q:1});noise(b,{t:.05,d:.05,v:.2,type:"bandpass",f:2200,q:3});
      tone(b,{f:1567.98,t:.1,d:.5,type:"sine",v:.22});tone(b,{f:2093,t:.16,d:.6,type:"sine",v:.16});},
    // 🏙️ 도시/이동수단 매수: 도장 쿵 + 화음
    cityBuy(b){tone(b,{f:130,f2:55,d:.22,type:"sine",v:.55});noise(b,{d:.08,v:.3,type:"lowpass",f:600,q:1});
      [523.25,659.25,783.99].forEach((f,i)=>note(b,f,.1+i*.07,.55,.17));},
    // 🏷️ 도시/이동수단 매도: 하강 3음 + 동전
    citySell(b){[783.99,659.25,523.25].forEach((f,i)=>note(b,f,i*.09,.4,.17));
      for(let i=0;i<3;i++)tone(b,{f:2400+Math.random()*1500,t:.3+i*.06,d:.12,type:"sine",v:.09});},
    // 🔨 건물 건설: 망치 3번 + 상승음
    build(b){[0,.15,.3].forEach(t=>{noise(b,{t,d:.06,v:.5,type:"lowpass",f:1800,f2:300,q:1});tone(b,{f:180,f2:90,t,d:.09,type:"square",v:.12});tone(b,{f:2600,t,d:.04,type:"sine",v:.08});});
      tone(b,{f:600,f2:1000,t:.48,d:.25,type:"triangle",v:.18});tone(b,{f:1200,t:.62,d:.4,type:"sine",v:.14});},
    // 💥 건물 매각(철거): 우르르 무너지는 소리
    demolish(b){noise(b,{d:.55,v:.5,type:"lowpass",f:1800,f2:150,q:1});
      for(let i=0;i<6;i++)noise(b,{t:.05+i*.07,d:.05,v:.3,type:"bandpass",f:400+Math.random()*900,q:2});
      tone(b,{f:90,f2:40,d:.4,type:"sine",v:.45});},
    // 📰 뉴스 속보 징글
    news(b){[[784,0],[784,.12],[1046.5,.24],[1318.5,.4]].forEach(([f,t],i)=>{tone(b,{f,t,d:i===3?.7:.14,type:"square",v:.07});tone(b,{f,t,d:i===3?.8:.2,type:"sine",v:.18});});
      noise(b,{d:.25,v:.08,type:"bandpass",f:800,f2:4000,q:1});},
    // ✨ 더블!
    double(b){[880,1108.7,1318.5,1760].forEach((f,i)=>tone(b,{f,t:i*.06,d:.22,type:"triangle",v:.16}));},
    // 🔑 황금열쇠 / 🍀 행운카드가 뽑힐 때: 반짝이는 상승 차임
    card(b){[1046.5,1318.5,1568,2093].forEach((f,i)=>{tone(b,{f,t:i*.07,d:.35,type:"sine",v:.2});tone(b,{f:f*2,t:i*.07,d:.2,type:"sine",v:.05});});
      noise(b,{d:.3,v:.07,type:"highpass",f:6000,q:1});},
    // 😖 나쁜 카드(돈을 잃는 카드): 내려가는 두 음
    cardBad(b){tone(b,{f:392,f2:330,d:.25,type:"triangle",v:.2});tone(b,{f:294,f2:233,t:.18,d:.4,type:"triangle",v:.2});},
    click(b){tone(b,{f:900,f2:600,d:.04,type:"square",v:.05});}
  };

  function play(name,vol=1){
    if(muted||!S[name])return;
    if(!ensure())return;
    try{const bus=ctx.createGain();bus.gain.value=Math.max(0,Math.min(1,vol));bus.connect(master);S[name](bus);}catch(e){console.warn("sound error",name,e);}
  }
  function step(i=0,vol=1){
    if(muted||!ensure())return;
    try{const bus=ctx.createGain();bus.gain.value=vol;bus.connect(master);S.step(bus,i);}catch(e){}
  }
  function toggle(){muted=!muted;try{localStorage.setItem("wc_muted",muted?"1":"0");}catch(e){}if(!muted){ensure();play("click");}return muted;}
  // 브라우저 정책상 첫 터치/클릭 뒤에야 소리가 나므로, 첫 입력 때 오디오를 깨워 둔다.
  const unlock=()=>{ensure();};
  ["pointerdown","keydown","touchstart"].forEach(ev=>window.addEventListener(ev,unlock,{once:false,passive:true}));
  return {play,step,toggle,unlock,get muted(){return muted;}};
})();
