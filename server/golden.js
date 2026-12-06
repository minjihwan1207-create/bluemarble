// ============================================================
//  황금열쇠 카드 처리 (추첨 + 모든 카드 효과)
//  - 카드 목록/확률(weight)은 server/game.js 의 goldenDeck 에 있습니다.
//  - 서버(server.js)의 기능(납부·이동 등)은 createGolden(deps) 로 주입받습니다.
// ============================================================
const {
  goldenDeck, NUKE_FEE, RADIATION_ROUNDS, TOLL_UP_RATE, TOLL_UP_MAX,
  BUY_STOCK_COUNT, GIVE_STOCK_COUNT, MAX_REDZONES, MIN_CITIES_LEFT, DOUBLE_TOLL_CHARGES, tollFor
} = require("./game");

const PICK_EXTEND_MS = 30000;   // 대상 지정 창이 뜨면 최소 이만큼은 시간을 준다

function createGolden({ addLog, charge, moveTo, getTileByName, startTravelChoice, grantLap, alivePlayers, recordStockSale }) {
  const won = n => Math.round(n).toLocaleString() + "원";
  const pickOne = arr => arr[Math.floor(Math.random() * arr.length)];
  const shuffle = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const others = (room, p) => alivePlayers(room).filter(x => x.id !== p.id);
  const stockCount = p => Object.values(p.stocks || {}).reduce((s, q) => s + (q > 0 ? q : 0), 0);
  const stockValue = (room, p) => Object.entries(p.stocks || {}).reduce((s, [id, q]) => s + (q > 0 ? (room.stocks[+id]?.price || 0) * q : 0), 0);
  const cities = room => room.tiles.filter(t => t.type === "city");
  const redzoneCount = room => room.tiles.filter(t => t.type === "redzone").length;
  const playerInfo = (room, p) => ({ id: p.id, name: p.name, color: p.color, stockValue: stockValue(room, p), stockCount: stockCount(p) });

  // ── 지금 이 플레이어에게 의미 있는 카드만 추첨 대상에 올린다 ──
  function usable(room, p, card) {
    switch (card.type) {
      case "stockLiquidate": return others(room, p).some(o => stockCount(o) > 0);
      case "stockSwap": return others(room, p).length > 0 && (stockCount(p) > 0 || others(room, p).some(o => stockCount(o) > 0));
      case "stockGive": return stockCount(p) > 0 && others(room, p).length > 0;
      case "stockBuy": return room.stocks.length > 0 && p.cash >= Math.min(...room.stocks.map(s => s.price));
      case "redzone": return redzoneCount(room) < MAX_REDZONES && cities(room).length > MIN_CITIES_LEFT && cities(room).some(t => t.owner);
      case "nuke": return cities(room).length > MIN_CITIES_LEFT;
      case "tollUp": return cities(room).some(t => t.owner === p.id && (t.tollBoost || 0) < TOLL_UP_MAX - 1e-9);
      case "halfTollForever": return !p.halfToll;
      default: return true;
    }
  }
  // 가중 추첨: 한 장이 뽑힐 확률 = weight / (지금 뽑을 수 있는 카드들의 weight 합)
  function pickCard(room, p, rand = Math.random) {
    const pool = goldenDeck.filter(c => usable(room, p, c));
    const total = pool.reduce((s, c) => s + (c.weight ?? 1), 0);
    let r = rand() * total;
    for (const c of pool) { r -= (c.weight ?? 1); if (r < 0) return c; }
    return pool[pool.length - 1];
  }

  // ── 대상 지정 요청 (플레이어/도시를 고르는 창을 띄운다) ──
  function startPick(room, p, { kind, action, message, choices = [], players = [] }) {
    room.pendingChoice = { playerId: p.id, kind, action, message, choices, players };
    room.turnDeadline = Math.max(room.turnDeadline || 0, Date.now() + PICK_EXTEND_MS);
    addLog(room, message);
  }

  // ── 주식 효과 ──
  function liquidate(room, p, target) {
    const sold = []; let total = 0;
    for (const [id, qty] of Object.entries(target.stocks)) {
      const s = room.stocks[+id]; if (!(qty > 0) || !s) continue;
      const amt = s.price * qty; recordStockSale(target, s, qty); target.cash += amt; total += amt; sold.push(`${s.name} ${qty}주`);
    }
    addLog(room, sold.length ? `💥 ${p.name}님의 강제 청산! ${target.name}님의 주식(${sold.join(", ")})이 전량 시장가 매도되어 ${won(total)}이 입금되었습니다.` : `${target.name}님은 보유 주식이 없어 아무 일도 일어나지 않았습니다.`);
  }
  function swapStocks(room, p, target) {
    const pv = stockValue(room, p), tv = stockValue(room, target);
    [p.stocks, target.stocks] = [target.stocks, p.stocks];
    [p.stockCost, target.stockCost] = [target.stockCost || {}, p.stockCost || {}];
    addLog(room, `🔄 ${p.name}님과 ${target.name}님이 주식을 전부 맞바꿨습니다! (${p.name}: ${won(pv)} → ${won(tv)} / ${target.name}: ${won(tv)} → ${won(pv)})`);
  }
  function buyRandomStocks(room, p) {
    const s = pickOne(room.stocks), q = Math.min(BUY_STOCK_COUNT, Math.floor(p.cash / s.price));
    if (q <= 0) { addLog(room, `${p.name}님은 현금이 부족해 ${s.name}을(를) 사지 못했습니다.`); return; }
    const cost = s.price * q; p.cash -= cost; p.stocks[s.id] = (p.stocks[s.id] || 0) + q; p.stockCost = p.stockCost || {}; p.stockCost[s.id] = (p.stockCost[s.id] || 0) + cost;
    addLog(room, `📈 ${p.name}님이 ${s.name} ${q}주를 ${won(cost)}에 강제 매수했습니다.${q < BUY_STOCK_COUNT ? " (현금 부족으로 일부만)" : ""}`);
  }
  // 1주를 무상으로 넘긴다. 보낸 사람은 그만큼 손실(실현손익 -원가)로 기록, 받은 사람은 현재 시세를 원가로 기록.
  function giveShare(room, from, to, id) {
    const owned = from.stocks[id] || 0, s = room.stocks[id]; if (owned < 1 || !s) return false;
    from.stockCost = from.stockCost || {}; to.stockCost = to.stockCost || {};
    const basis = from.stockCost[id] !== undefined ? from.stockCost[id] : s.price * owned, moved = Math.round(basis / owned);
    from.stockCost[id] = Math.max(0, basis - moved); from.stockRealized = (from.stockRealized || 0) - moved;
    from.stocks[id] = owned - 1; if (from.stocks[id] <= 0) { from.stocks[id] = 0; from.stockCost[id] = 0; }
    to.stocks[id] = (to.stocks[id] || 0) + 1; to.stockCost[id] = (to.stockCost[id] || 0) + s.price;
    return true;
  }
  // 다른 플레이어 한 명마다 내 보유 주식 GIVE_STOCK_COUNT(5)주씩 준다. 한 종목이 모자라면 다른 보유 종목으로 채우고, 주식이 다 떨어지면 거기서 끝.
  function giveStocks(room, p) {
    const targets = shuffle(others(room, p)), gifts = [];
    for (const to of targets) {
      let need = GIVE_STOCK_COUNT; const got = {};
      while (need > 0) {
        const held = Object.keys(p.stocks).filter(k => p.stocks[k] > 0); if (!held.length) break;
        const id = +pickOne(held), q = Math.min(need, p.stocks[id]);
        for (let i = 0; i < q; i++) giveShare(room, p, to, id);
        got[id] = (got[id] || 0) + q; need -= q;
      }
      const txt = Object.entries(got).map(([id, q]) => `${room.stocks[id].name} ${q}주`).join("+");
      if (txt) gifts.push(`${txt}→${to.name}`); else break;
    }
    addLog(room, gifts.length ? `🎁 ${p.name}님이 주식을 나눠줬습니다: ${gifts.join(", ")}` : `${p.name}님은 나눠줄 주식이 없습니다.`);
  }

  // ── 도시 파괴 (레드존/핵 공통): 건물·소유권을 지우고 칸 종류를 바꾼다 ──
  function destroyCity(room, tile, newType, extra = {}) {
    const owner = tile.owner && room.players.find(x => x.id === tile.owner);
    if (owner) owner.properties = owner.properties.filter(i => i !== tile.index);
    tile.owner = null; tile.level = 0; tile.buildings = [false, false, false]; tile.tollBoost = 0;
    tile.type = newType; Object.assign(tile, extra);
    return owner;
  }
  function redZone(room, p) {
    const tile = pickOne(cities(room).filter(t => t.owner)), built = (tile.buildings || []).filter(Boolean).length;
    const owner = destroyCity(room, tile, "redzone");
    addLog(room, `☠️ 레드존 선포! ${owner ? owner.name + "님의 " : ""}${tile.name}이(가) ${built ? `건물 ${built}동과 함께 ` : ""}지도에서 사라졌습니다. (이 칸은 이제 아무 효과가 없는 폐허입니다)`);
  }
  function detonate(room, p, tile) {
    const owner = destroyCity(room, tile, "radiation", {
      nukedBy: p.id,
      radiationUntil: RADIATION_ROUNDS > 0 ? room.turnCount + alivePlayers(room).length * RADIATION_ROUNDS : null
    });
    addLog(room, `☢️ ${p.name}님이 ${tile.name}에 핵을 발사했습니다! ${owner ? owner.name + "님의 도시와 건물이 모두 파괴되었습니다. " : "도시가 증발했습니다. "}이 칸에 도착하는 플레이어는 은행에 ${won(NUKE_FEE)}을 냅니다.${RADIATION_ROUNDS > 0 ? ` (방사능 ${RADIATION_ROUNDS}라운드 유지)` : ""}`);
  }
  function raiseToll(room, p, tile) {
    tile.tollBoost = Math.min(TOLL_UP_MAX, Math.round(((tile.tollBoost || 0) + TOLL_UP_RATE) * 100) / 100);
    addLog(room, `💹 ${p.name}님의 ${tile.name} 빌딩·호텔 통행료가 총 +${Math.round(tile.tollBoost * 100)}%가 되었습니다. (현재 통행료 ${won(tollFor(tile))})`);
  }
  // 턴이 넘어갈 때마다 호출: 기간이 끝난 방사능 땅을 정화해 빈 도시로 되돌린다.
  function expireRadiation(room) {
    for (const t of room.tiles) {
      if (t.type === "radiation" && t.radiationUntil != null && room.turnCount >= t.radiationUntil) {
        t.type = "city"; delete t.nukedBy; delete t.radiationUntil;
        addLog(room, `🌱 ${t.name}의 방사능이 사라졌습니다. 다시 구매할 수 있는 빈 도시가 되었습니다.`);
      }
    }
  }

  // ── 플레이어가 고른 대상 적용 (server.js 의 resolveChoice 이벤트와 시간 초과 자동 선택에서 호출) ──
  function applyChoice(room, p, choice, { tileIndex, targetId } = {}) {
    if (choice.kind === "pickTile") {
      const hit = choice.choices.find(x => x.index === Number(tileIndex)); if (!hit) return false;
      const tile = room.tiles[hit.index]; room.pendingChoice = null;
      if (choice.action === "nuke") detonate(room, p, tile); else if (choice.action === "tollUp") raiseToll(room, p, tile);
      return true;
    }
    if (choice.kind === "pickPlayer") {
      const target = room.players.find(x => x.id === targetId && !x.bankrupt && x.id !== p.id);
      if (!target || !choice.players.some(x => x.id === target.id)) return false;
      room.pendingChoice = null;
      if (choice.action === "sellAll") liquidate(room, p, target); else if (choice.action === "swap") swapStocks(room, p, target);
      return true;
    }
    return false;
  }
  function autoResolveChoice(room, p) {
    const c = room.pendingChoice; if (!c || c.kind === "travel") return false;
    if (c.kind === "pickTile") return applyChoice(room, p, c, { tileIndex: pickOne(c.choices).index });
    if (c.kind === "pickPlayer") return applyChoice(room, p, c, { targetId: pickOne(c.players).id });
    return false;
  }

  // ── 카드 한 장 뽑아서 효과 적용 ──
  function drawGolden(room, p) {
    const card = pickCard(room, p); room.goldenIndex++;
    // 모든 플레이어 화면에 "누가 어떤 황금열쇠를 뽑았는지" 팝업으로 띄우기 위한 기록 (seq 가 바뀌면 새 카드)
    room.cardSeq = (room.cardSeq || 0) + 1;
    room.lastCard = { seq: room.cardSeq, kind: "key", type: card.type, text: card.text, playerId: p.id, playerName: p.name, color: p.color };
    addLog(room, `🔑 황금열쇠: ${card.text}`);
    switch (card.type) {
      case "money": p.cash += card.amount; break;
      case "pay": charge(room, p, card.amount, null, "황금열쇠 비용"); break;
      case "moveTo": {
        let target;
        if (card.target === "start") target = 0;
        else if (card.target === "island") { const island = room.tiles.find(t => t.type === "island"); if (island) p.position = island.index; p.jailed = 3; addLog(room, `${p.name}님이 무인도로 이동했습니다.`); return; }
        else target = getTileByName(room, card.target)?.index;
        if (target !== undefined) moveTo(room, p, target, { salary: card.target !== "island" });
        break;
      }
      case "moveBackward": moveTo(room, p, (p.position - card.steps + room.tiles.length) % room.tiles.length, { salary: false }); break;
      case "moveForward": moveTo(room, p, (p.position + card.steps) % room.tiles.length, { salary: true }); break;
      case "travel": startTravelChoice(room, p, card.transportId, card.text); break;
      case "space": startTravelChoice(room, p, "columbia", card.text); break;
      case "freePass": p.freePass++; break;
      case "jailFree": p.jailFree++; break;
      case "fund": p.cash += room.fund; addLog(room, `${p.name}님이 사회기금 ${room.fund.toLocaleString()}원을 받았습니다.`); room.fund = 0; break;
      case "collect": for (const other of room.players) { if (other.id !== p.id && other.cash >= card.amount) { other.cash -= card.amount; p.cash += card.amount; } } break;
      case "repair": { const buildings = p.properties.reduce((sum, idx) => sum + (room.tiles[idx]?.level || 0), 0); const fee = buildings * 30000; charge(room, p, fee, null, "건물 점검비"); addLog(room, `건물 점검비 ${fee.toLocaleString()}원을 납부했습니다.`); break; }
      case "worldTour": grantLap(room, p, "세계일주로"); if (room.fund > 0) { p.cash += room.fund; addLog(room, `사회복지기금 ${room.fund.toLocaleString()}원도 함께 받았습니다.`); room.fund = 0; } break;
      case "halfSale": {
        const tile = p.properties.map(idx => room.tiles[idx]).filter(Boolean).sort((a, b) => (b.price + b.level * b.buildCost * .7) - (a.price + a.level * a.buildCost * .7))[0];
        if (tile) { const refund = Math.floor((tile.price + tile.level * tile.buildCost * .7) / 2); p.cash += refund; tile.owner = null; tile.level = 0; tile.buildings = [false, false, false]; p.properties = p.properties.filter(idx => idx !== tile.index); addLog(room, `${tile.name}을(를) 반액 매각하고 ${refund.toLocaleString()}원을 받았습니다.`); }
        else addLog(room, "매각할 도시가 없어 반액 매각 카드를 건너뜁니다.");
        break;
      }
      case "payEach": { const os = alivePlayers(room).filter(o => o.id !== p.id); const total = card.amount * os.length; if (charge(room, p, total, null, "생일 파티 비용")) for (const o of os) o.cash += card.amount; addLog(room, `다른 플레이어 ${room.players.length - 1}명에게 각 ${card.amount.toLocaleString()}원씩 지급했습니다.`); break; }

      // ── 신규 카드 ──
      case "stockLiquidate":
        startPick(room, p, { kind: "pickPlayer", action: "sellAll", message: "💥 주식을 전량 매도시킬 플레이어를 지정하세요.", players: others(room, p).filter(o => stockCount(o) > 0).map(o => playerInfo(room, o)) }); break;
      case "stockSwap":
        startPick(room, p, { kind: "pickPlayer", action: "swap", message: "🔄 주식을 통째로 맞바꿀 플레이어를 지정하세요.", players: others(room, p).map(o => playerInfo(room, o)) }); break;
      case "stockBuy": buyRandomStocks(room, p); break;
      case "stockGive": giveStocks(room, p); break;
      case "redzone": redZone(room, p); break;
      case "nextTollDouble": p.nextCityDouble = true; break;
      case "myTollDouble": p.doubleTollCharges = (p.doubleTollCharges || 0) + DOUBLE_TOLL_CHARGES; addLog(room, `${p.name}님의 도시 통행료 2배 남은 횟수: ${p.doubleTollCharges}회`); break;
      case "allOrNothing": p.allOrNothing = true; break;
      case "nuke":
        startPick(room, p, { kind: "pickTile", action: "nuke", message: "☢️ 핵을 발사할 도시를 보드에서 고르세요.", choices: cities(room).map(t => ({ index: t.index, name: t.name, region: t.region })) }); break;
      case "tollUp":
        startPick(room, p, { kind: "pickTile", action: "tollUp", message: `💹 빌딩·호텔 통행료를 ${Math.round(TOLL_UP_RATE * 100)}% 올릴 내 도시를 고르세요.`, choices: cities(room).filter(t => t.owner === p.id && (t.tollBoost || 0) < TOLL_UP_MAX - 1e-9).map(t => ({ index: t.index, name: t.name, region: t.region })) }); break;
      case "halfTollForever": p.halfToll = true; break;
    }
  }

  return { drawGolden, pickCard, usable, applyChoice, autoResolveChoice, expireRadiation, liquidate, swapStocks, giveStocks, buyRandomStocks, redZone, detonate, raiseToll };
}

module.exports = { createGolden };
