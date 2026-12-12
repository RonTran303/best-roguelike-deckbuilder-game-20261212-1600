// TIDEBOUND RELIQUARY — a roguelike deckbuilder in a drowned cathedral.
// Every card you play raises the flood: the Tide is a second energy bar.
// 3 acts of branching maps, 85 cards, 26 foes, 36 relics, 24 events, 12 potions.
import { CARDS, CARD, POOL, ENEMIES, ENEMY, RELICS, RELIC, POTIONS, POTION, EVENTS } from './data.js';

const $ = s => document.querySelector(s);
const app = $('#app');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

// ---------- seeded rng ----------
function mulberry(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let rng = mulberry(1);
const ri = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = arr => arr[Math.floor(rng() * arr.length)];
const shuffle = arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- audio (synthesized, no assets) ----------
let AC = null, muted = false;
function beep(freq, dur = 0.12, type = 'sine', vol = 0.08) {
  if (muted) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + dur);
    o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* no audio */ }
}
const sfx = {
  card: () => beep(520, 0.08, 'triangle'), hit: () => beep(140, 0.16, 'sawtooth', 0.1),
  block: () => beep(300, 0.1, 'square', 0.05), coin: () => { beep(880, 0.09); setTimeout(() => beep(1320, 0.12), 70); },
  hurt: () => beep(90, 0.22, 'sawtooth', 0.12), win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.25, 'triangle'), i * 130)),
  tide: () => beep(220 + G.tide * 40, 0.18, 'sine', 0.06),
};

// ---------- animated background: god-rays + rising bubbles ----------
const bg = $('#bg'), bctx = bg.getContext('2d');
let bubbles = [];
function drawBg(t) {
  const w = bg.width = innerWidth, h = bg.height = innerHeight;
  const grad = bctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#0a3a56'); grad.addColorStop(0.55, '#06283d'); grad.addColorStop(1, '#03141f');
  bctx.fillStyle = grad; bctx.fillRect(0, 0, w, h);
  bctx.save(); bctx.globalAlpha = 0.10; bctx.fillStyle = '#bfe9fb';
  for (let i = 0; i < 5; i++) {
    const x = w * (0.14 + i * 0.18) + Math.sin(t / 2600 + i) * 40;
    bctx.beginPath(); bctx.moveTo(x, 0); bctx.lineTo(x + 90, 0); bctx.lineTo(x + 260, h); bctx.lineTo(x + 40, h); bctx.fill();
  }
  bctx.restore();
  if (bubbles.length < 70 && Math.random() < 0.3) bubbles.push({ x: Math.random() * w, y: h + 8, r: 1.5 + Math.random() * 4, s: 0.4 + Math.random() * 1.1 });
  bctx.strokeStyle = 'rgba(180,230,255,.5)';
  bubbles = bubbles.filter(b => b.y > -10);
  for (const b of bubbles) { b.y -= b.s; b.x += Math.sin((t / 700) + b.y / 40) * 0.4; bctx.beginPath(); bctx.arc(b.x, b.y, b.r, 0, 7); bctx.stroke(); }
  // drowned arches silhouette
  bctx.fillStyle = 'rgba(2,16,26,.55)';
  for (let i = 0; i < 6; i++) { const x = i * (w / 5.2) - 30; bctx.fillRect(x, h * 0.34, 34, h * 0.66); bctx.beginPath(); bctx.arc(x + 17 + w / 10.4, h * 0.34, w / 10.4, Math.PI, 0); bctx.lineWidth = 30; bctx.strokeStyle = 'rgba(2,16,26,.55)'; bctx.stroke(); }
  requestAnimationFrame(drawBg);
}
requestAnimationFrame(drawBg);

// ---------- game state ----------
const ACTS = [
  { name: 'Act I — The Flooded Nave', boss: 'choir' },
  { name: 'Act II — The Sunken Cloister', boss: 'admiral' },
  { name: 'Act III — The Heart of the Deep', boss: 'keeper' },
];
let G = null;          // run state
let screen = 'title';  // title | map | combat | reward | shop | rest | event | treasure | codex | deck | pick | end
let ascension = +(localStorage.getItem('tidebound-asc') || 0);
let codexTab = 'cards';
let pickCtx = null;    // {title, sub, filter, onPick, allowSkip}
let bannerText = '';
let logLines = [];

function newRun(seed) {
  rng = mulberry(seed);
  G = {
    seed, act: 0, floor: 0, hp: 72, maxHp: 72, gold: 99,
    deck: [...Array(5)].map(() => inst('strike')).concat([...Array(4)].map(() => inst('guard')), [inst('surge')]),
    relics: ['brasskey'], potions: ['heal'], map: null, node: null,
    stats: { kills: 0, elites: 0, cards: 0, goldEarned: 0, turns: 0, maxTide: 0 },
    combat: null, reviveUsed: false, asc: ascension, over: false, won: false,
  };
  if (ascension >= 3) G.maxHp = G.hp = 64;
  if (ascension >= 6) G.gold = 60;
  genMap();
}
let uid = 1;
function inst(id, upgraded = false) { return { uid: uid++, id, up: upgraded }; }
function cardDef(c) { const d = CARD[c.id]; return c.up ? { ...d, ...d.up, fx: { ...d.fx, ...(d.up.fx || {}), ...pickFx(d.up) }, name: d.name + '+' } : d; }
function pickFx(up) { const o = {}; for (const k in up) if (k !== 'cost' && k !== 'innate') o[k] = up[k]; return o; }
function cardCost(c) { const d = CARD[c.id]; return (c.up && d.up.cost !== undefined) ? d.up.cost : d.cost; }
const hasRelic = hook => G.relics.some(id => RELIC[id].hook === hook);
const SCHOOL_ART = { tide: '🌊', ember: '🔥', thorn: '🌿', relic: '🗝️', curse: '💧' };
function cardHTML(c, cls = '') {
  const d = cardDef(c);
  return `<div class="card ${d.school} ${cls}" data-uid="${c.uid}">
    <div class="cost">${cardCost(c)}</div>
    <div class="cname">${esc(d.name)}</div>
    <div class="cart">${SCHOOL_ART[d.school]}</div>
    <div class="ctype">${d.type} · ${d.school}</div>
    <div class="ctext">${esc(d.text)}</div>
    <div class="rar">${d.rarity}</div></div>`;
}

// ---------- map generation ----------
const NODE_ICON = { battle: '⚔️', elite: '💀', event: '❓', shop: '🛒', rest: '🏕️', treasure: '🎁', boss: '👑' };
function genMap() {
  const rows = 15, cols = 7, nodes = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    const count = r === rows - 1 ? 1 : ri(3, 5);
    const xs = shuffle([...Array(cols).keys()]).slice(0, count).sort((a, b) => a - b);
    for (const x of xs) {
      let type = 'battle';
      if (r === rows - 1) type = 'boss';
      else if (r === 0) type = 'battle';
      else if (r === 8) type = 'treasure';
      else if (r === rows - 2) type = 'rest';
      else {
        const roll = rng();
        const eventW = hasRelic('moreEvents') ? 0.30 : 0.16;
        if (roll < 0.14 && r > 2) type = 'elite';
        else if (roll < 0.14 + eventW) type = 'event';
        else if (roll < 0.14 + eventW + 0.09) type = 'shop';
        else if (roll < 0.14 + eventW + 0.20) type = 'rest';
      }
      row.push({ r, x, type, next: [], done: false });
    }
    nodes.push(row);
  }
  for (let r = 0; r < rows - 1; r++) for (const n of nodes[r]) {
    const sorted = [...nodes[r + 1]].sort((a, b) => Math.abs(a.x - n.x) - Math.abs(b.x - n.x));
    n.next = sorted.slice(0, ri(1, 2)).map(m => nodes[r + 1].indexOf(m));
  }
  // ensure every node reachable-ish: give orphans an incoming edge
  for (let r = 1; r < rows; r++) nodes[r].forEach((n, i) => {
    if (!nodes[r - 1].some(p => p.next.includes(i))) {
      const p = [...nodes[r - 1]].sort((a, b) => Math.abs(a.x - n.x) - Math.abs(b.x - n.x))[0];
      p.next.push(i);
    }
  });
  G.map = nodes; G.node = null;
}
function availableNodes() {
  if (!G.node) return G.map[0];
  return G.node.next.map(i => G.map[G.node.r + 1][i]);
}

// ---------- shared chrome ----------
function topbar() {
  if (!G) return '';
  return `<div class="topbar">
    <span class="stat">🗝️ <b>${esc(ACTS[G.act].name)}</b></span>
    <span class="stat">❤️ <b>${G.hp}/${G.maxHp}</b></span>
    <span class="stat">🪙 <b>${G.gold}</b></span>
    <span class="stat">🃏 Deck <b>${G.deck.length}</b></span>
    <span class="stat">Seed <b>${G.seed}</b>${G.asc ? ` · Ascension <b>${G.asc}</b>` : ''}</span>
    <span>${G.relics.map(id => `<span class="relicchip" title="${esc(RELIC[id].text)}">✦ ${esc(RELIC[id].name)}</span>`).join(' ')}</span>
    <span class="spacer"></span>
    ${G.potions.map((p, i) => `<button class="iconbtn" data-potion="${i}" title="${esc(POTION[p].text)}">🧪 ${esc(POTION[p].name)}</button>`).join('')}
    <button class="iconbtn" id="btn-deck">Deck</button>
    <button class="iconbtn" id="btn-codex">Codex</button>
    <button class="iconbtn" id="btn-mute">${muted ? '🔇' : '🔊'}</button>
  </div>`;
}
function render(html) {
  app.innerHTML = (screen === 'title' ? '' : topbar()) + `<div class="screen">${html}</div>`;
  const bd = $('#btn-deck'), bc = $('#btn-codex'), bm = $('#btn-mute');
  if (bd) bd.onclick = () => { screen = 'deck'; renderDeck(); };
  if (bc) bc.onclick = () => { screen = 'codex'; renderCodex(); };
  if (bm) bm.onclick = () => { muted = !muted; renderCurrent(); };
  document.querySelectorAll('[data-potion]').forEach(b => b.onclick = () => usePotion(+b.dataset.potion));
  const st = $('#status'); if (st) st.textContent = screen + (G ? ` act ${G.act + 1} hp ${G.hp}` : '');
}
function renderCurrent() {
  ({ title: renderTitle, map: renderMap, combat: renderCombat, reward: renderReward, shop: renderShop,
     rest: renderRest, event: renderEvent, treasure: renderTreasure, codex: renderCodex, deck: renderDeck,
     pick: renderPick, end: renderEnd })[screen]();
}
function backToMap() { screen = 'map'; saveRun(); renderMap(); }

// ---------- title ----------
function renderTitle() {
  screen = 'title';
  const saved = localStorage.getItem('tidebound-save');
  render(`<div class="title-wrap">
    <div style="font-size:76px">🌊🗝️🌊</div>
    <h1 class="logo">TIDEBOUND<br><span class="gold">RELIQUARY</span></h1>
    <p class="tagline">Every card you play raises the flood. The <b>Tide</b> is a second energy bar:
      your cards grow stronger underwater — but at full flood, the drowned things hit harder.
      Climb three drowned acts and take the First Keeper's key.</p>
    <div class="volume">
      <span><b>3</b> acts · branching maps</span><span><b>${CARDS.length}</b> cards</span>
      <span><b>${ENEMIES.length}</b> foes · 3 bosses</span><span><b>${RELICS.length}</b> relics</span>
      <span><b>${EVENTS.length}</b> events</span><span><b>${POTIONS.length}</b> potions</span>
      <span><b>10</b> ascensions</span>
    </div>
    <div class="menu">
      <button class="bigbtn" id="btn-new">⚔️ Begin the Descent</button>
      ${saved ? '<button class="bigbtn alt" id="btn-continue">↩ Continue Run</button>' : ''}
      <button class="bigbtn alt" id="btn-how">📜 How to Play &amp; Codex</button>
      <div class="ascrow"><button id="asc-down">−</button><span>Ascension <b>${ascension}</b>/10</span><button id="asc-up">+</button></div>
      <div class="hint">Mouse: click cards, click a foe to target · Keys: 1–9 play card · E end turn · M map/codex</div>
    </div></div>`);
  $('#btn-new').onclick = () => { newRun((Math.random() * 1e9) | 0); screen = 'map'; saveRun(); renderMap(); };
  const bc = $('#btn-continue');
  if (bc) bc.onclick = () => { if (loadRun()) { screen = 'map'; renderMap(); } };
  $('#btn-how').onclick = () => { if (!G) newRun(7); screen = 'codex'; codexTab = 'how'; renderCodex(); };
  $('#asc-up').onclick = () => { ascension = Math.min(10, ascension + 1); localStorage.setItem('tidebound-asc', ascension); renderTitle(); };
  $('#asc-down').onclick = () => { ascension = Math.max(0, ascension - 1); localStorage.setItem('tidebound-asc', ascension); renderTitle(); };
}

// ---------- map ----------
function renderMap() {
  screen = 'map';
  const W = 880, H = 548, rows = G.map.length;
  const px = n => 70 + n.x * ((W - 140) / 6);
  const py = n => H - 44 - n.r * ((H - 88) / (rows - 1));
  const avail = availableNodes();
  let edges = '', circles = '';
  for (const row of G.map) for (const n of row) for (const i of n.next) {
    const m = G.map[n.r + 1][i];
    const hot = G.node === n && avail.includes(m);
    edges += `<line x1="${px(n)}" y1="${py(n)}" x2="${px(m)}" y2="${py(m)}" stroke="${hot ? '#ffd97a' : '#2a6285'}" stroke-width="${hot ? 3.5 : 2}" stroke-dasharray="5 5" opacity=".85"/>`;
  }
  for (const row of G.map) for (const n of row) {
    const isAvail = avail.includes(n), isCur = G.node === n;
    circles += `<g class="node ${isAvail ? 'avail' : ''}" data-r="${n.r}" data-x="${n.x}">
      <circle cx="${px(n)}" cy="${py(n)}" r="${n.type === 'boss' ? 30 : 23}"
        fill="${isCur ? '#7a5c10' : n.done ? '#123c2a' : isAvail ? '#0e4a6e' : '#082a40'}"
        stroke="${isAvail ? '#aee6ff' : '#2a6285'}" stroke-width="${isAvail ? 3 : 2}"/>
      <text x="${px(n)}" y="${py(n) + 8}" text-anchor="middle" font-size="${n.type === 'boss' ? 30 : 22}">${NODE_ICON[n.type]}</text></g>`;
  }
  render(`<div class="panel-wrap">
    <h2 class="ptitle">${esc(ACTS[G.act].name)}</h2>
    <p class="psub">Choose your route up through the flood. ⚔️ battle · 💀 elite (relic!) · ❓ event ·
      🛒 shop · 🏕️ rest · 🎁 treasure · 👑 the act boss. The Tide resets each combat — spend it or drown in it.</p>
    <svg id="mapsvg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${edges}${circles}</svg>
    <div class="hint">Floor ${G.floor + 1} · HP ${G.hp}/${G.maxHp} · ${G.gold} gold · deck of ${G.deck.length}</div>
  </div>`);
  document.querySelectorAll('.node.avail').forEach(el => el.onclick = () => {
    const n = G.map[+el.dataset.r].find(m => m.x === +el.dataset.x);
    enterNode(n);
  });
}
function enterNode(n) {
  G.node = n; n.done = true; G.floor++;
  if (n.type === 'battle') startCombat(encounter('normal'));
  else if (n.type === 'elite') startCombat(encounter('elite'));
  else if (n.type === 'boss') startCombat([ACTS[G.act].boss]);
  else if (n.type === 'shop') { genShop(); screen = 'shop'; renderShop(); }
  else if (n.type === 'rest') { screen = 'rest'; renderRest(); }
  else if (n.type === 'treasure') { screen = 'treasure'; renderTreasure(); }
  else { G.event = pick(EVENTS); screen = 'event'; renderEvent(); }
}
function encounter(tier) {
  const pool = ENEMIES.filter(e => e.act === G.act + 1 && e.tier === tier);
  if (tier === 'elite') return [pick(pool).id];
  const n = G.floor <= 1 ? 1 : pick([1, 1, 2, 2, 3]);
  return Array.from({ length: n }, () => pick(pool).id);
}

// ---------- combat ----------
function startCombat(ids) {
  const foes = ids.map(id => spawnFoe(id));
  G.combat = {
    foes, turn: 0, energy: 3, energyNext: 0, tide: 0, lockTide: false,
    drawPile: shuffle(G.deck.map(c => ({ ...c }))), hand: [], discard: [], exhaustPile: [],
    block: 0, str: 0, dex: 0, thorns: 0, weak: 0, frail: 0, powers: [], playedThisTurn: 0,
    firstAttackDone: false, exhaustDrawUsed: false, selected: null, busy: false,
  };
  G.tide = 0;
  const C = G.combat;
  if (hasRelic('startTide2')) setTide(2);
  if (hasRelic('startTide5')) setTide(5);
  if (hasRelic('startBlock6')) C.block += 6;
  if (hasRelic('startStr')) C.str += 1;
  if (hasRelic('startDex')) C.dex += 1;
  if (hasRelic('startStrDex')) { C.str += 2; C.dex += 2; }
  if (hasRelic('startThorns')) C.thorns += 3;
  if (hasRelic('enemyWeak')) foes.forEach(f => f.weak += 1);
  if (hasRelic('healStart')) heal(2);
  logLines = [`${foes.map(f => f.name).join(', ')} rises from the flood!`];
  screen = 'combat';
  startTurn(true);
}
function spawnFoe(id) {
  const d = ENEMY[id];
  const scale = 1 + G.asc * 0.06 + (G.act * 0.04);
  const hp = Math.round(ri(d.hp[0], d.hp[1]) * scale);
  return { id, name: d.name, art: d.art, tier: d.tier, hp, maxHp: hp, block: 0,
    str: 0, weak: 0, vuln: 0, poison: 0, burn: 0, moveIdx: ri(0, d.moves.length - 1), charged: false, intent: null };
}
function setTide(v) {
  const C = G.combat; if (!C) return;
  const before = C.tide;
  C.tide = Math.max(0, Math.min(10, v));
  G.tide = C.tide;
  G.stats.maxTide = Math.max(G.stats.maxTide, C.tide);
  if (C.tide === 10 && before < 10) {
    if (C.powers.includes('bell')) { log('🔔 The Drowned Bell tolls!'); C.foes.forEach(f => damageFoe(f, 8, true)); }
    if (hasRelic('tideFullHeal')) heal(3);
    sfx.tide();
  }
}
function log(s) { logLines.unshift(s); logLines = logLines.slice(0, 6); }
function heal(n) { G.hp = Math.min(G.maxHp, G.hp + n); }
function drawCards(n) {
  const C = G.combat;
  for (let i = 0; i < n; i++) {
    if (!C.drawPile.length) { C.drawPile = shuffle(C.discard); C.discard = []; }
    if (!C.drawPile.length) return;
    if (C.hand.length >= 10) { C.discard.push(C.drawPile.pop()); continue; }
    C.hand.push(C.drawPile.pop());
  }
}
function startTurn(first = false) {
  const C = G.combat;
  C.turn++; G.stats.turns++;
  if (!C.powers.includes('ironwood')) C.block = 0;
  C.energy = 3 + C.energyNext; C.energyNext = 0;
  if (hasRelic('energyPerTurn')) C.energy += 1;
  if (first && hasRelic('firstEnergy')) C.energy += 1;
  if (first && hasRelic('diceEnergy')) C.energy += ri(0, 2);
  if (C.turn % 3 === 0 && hasRelic('thirdEnergy')) C.energy += 1;
  C.playedThisTurn = 0; C.exhaustDrawUsed = false;
  // powers at turn start
  if (C.powers.includes('pressure')) C.block += C.tide;
  if (C.powers.includes('furnace')) C.foes.forEach(f => f.burn += 2);
  if (C.powers.includes('plague')) C.foes.forEach(f => f.poison += 1);
  if (C.powers.includes('worldroot')) { C.str += 1; C.dex += 1; }
  if (C.powers.includes('forge')) {
    const ember = POOL.filter(c => c.school === 'ember');
    const c = inst(pick(ember).id); c.free = true; C.hand.push(c);
  }
  drawCards(5 + (first && hasRelic('firstDraw') ? 1 : 0));
  C.foes.forEach(f => f.intent = nextIntent(f));
  bannerText = first ? '' : `Turn ${C.turn}`;
  renderCombat();
  if (bannerText) setTimeout(() => { bannerText = ''; if (screen === 'combat') renderCombat(); }, 900);
}
function nextIntent(f) {
  const moves = ENEMY[f.id].moves;
  let m = moves[f.moveIdx % moves.length]; f.moveIdx++;
  if (f.charged) { f.charged = false; return m.k === 'atk' ? m : { k: 'atk', v: 18 }; }
  return m;
}
function intentText(f) {
  const m = f.intent; if (!m) return '';
  const atk = v => Math.max(0, Math.floor((v + f.str) * (f.weak > 0 ? 0.75 : 1)));
  switch (m.k) {
    case 'atk': return `⚔️ Attack ${atk(m.v)}`;
    case 'atkMulti': return `⚔️ Attack ${atk(m.v)}×${m.n}`;
    case 'block': return `🛡️ Block ${m.v}`;
    case 'buff': return `⬆️ Gains Strength`;
    case 'debuff': return m.s === 'weak' ? '💫 Weakens you' : '🥀 Frails you';
    case 'summon': return '🌀 Summons help';
    case 'heal': return `💚 Heals ${m.v}`;
    case 'charge': return '☄️ Charging…';
    default: return m.k;
  }
}
function statusChips(o, isHero) {
  const chips = [];
  if (o.str) chips.push(`💪 Str ${o.str}`);
  if (o.dex) chips.push(`🦶 Dex ${o.dex}`);
  if (o.thorns) chips.push(`🌵 Thorns ${o.thorns}`);
  if (o.weak) chips.push(`💫 Weak ${o.weak}`);
  if (o.vuln) chips.push(`🎯 Vuln ${o.vuln}`);
  if (o.frail) chips.push(`🥀 Frail ${o.frail}`);
  if (o.poison) chips.push(`☠️ Poison ${o.poison}`);
  if (o.burn) chips.push(`🔥 Burn ${o.burn}`);
  if (isHero && G.combat.powers.length) chips.push('✦ ' + G.combat.powers.join(', '));
  return chips.map(c => `<span class="st">${c}</span>`).join('');
}
function renderCombat() {
  screen = 'combat';
  const C = G.combat;
  const foeHTML = C.foes.map((f, i) => `
    <div class="foe ${C.selected ? 'targetable' : ''}" data-foe="${i}">
      <div class="intent ${f.intent && (f.intent.k === 'atk' || f.intent.k === 'atkMulti') ? '' : 'safe'}">${intentText(f)}</div>
      <div class="art">${f.art}</div>
      ${f.block > 0 ? `<div class="blockchip">🛡${f.block}</div>` : ''}
      <div class="fname">${esc(f.name)}${f.tier !== 'normal' ? ' · ' + f.tier : ''}</div>
      <div class="hpbar"><i style="width:${Math.max(0, f.hp / f.maxHp * 100)}%"></i><span>${Math.max(0, f.hp)}/${f.maxHp}</span></div>
      <div class="statuses">${statusChips(f)}</div>
    </div>`).join('');
  const handHTML = C.hand.map(c => {
    const d = cardDef(c);
    const playable = !d.fx.unplayable && (c.free || cardCost(c) <= C.energy);
    return cardHTML(c, `${playable ? '' : 'unplayable'} ${C.selected === c.uid ? 'selected' : ''}`);
  }).join('');
  render(`
    <div class="arena">
      <div class="waterline" style="height:${C.tide * 4.6}%"></div>
      <div class="log">${logLines.map(esc).join('<br>')}</div>
      <div class="foes">${foeHTML}</div>
      ${bannerText ? `<div class="banner">${esc(bannerText)}</div>` : ''}
      <div class="hero">
        <div class="art">🤿</div>
        ${C.block > 0 ? `<div class="blockchip">🛡${C.block}</div>` : ''}
        <div class="fname">The Keeper</div>
        <div class="hpbar"><i style="width:${G.hp / G.maxHp * 100}%"></i><span>${G.hp}/${G.maxHp}</span></div>
        <div class="statuses">${statusChips(C, true)}</div>
      </div>
      <div class="tidegauge">
        <div class="tube"><div class="fill" style="height:${C.tide * 10}%"></div></div>
        <div class="tlabel">🌊 TIDE<br><b>${C.tide}</b>/10</div>
      </div>
    </div>
    <div class="combatbar">
      <div class="energy"><div class="e-num">${C.energy}</div><div class="e-lab">ENERGY</div></div>
      <div class="piles">
        <div class="pile">Draw<span class="n">${C.drawPile.length}</span></div>
        <div class="pile">Discard<span class="n">${C.discard.length}</span></div>
        <div class="pile">Exhaust<span class="n">${C.exhaustPile.length}</span></div>
      </div>
      <div class="hand">${handHTML}</div>
      <button class="endturn" id="btn-end">End Turn ⏭</button>
    </div>
    <div class="hint">${C.selected ? 'Choose a target…' : 'Click a card to play it · every card raises the Tide by 1 · Tide drains 3 at end of turn'}</div>`);
  document.querySelectorAll('.hand .card').forEach(el => el.onclick = () => clickCard(+el.dataset.uid));
  document.querySelectorAll('.foe').forEach(el => el.onclick = () => {
    if (C.selected) { const c = C.hand.find(h => h.uid === C.selected); C.selected = null; if (c) playCard(c, C.foes[+el.dataset.foe]); }
  });
  $('#btn-end').onclick = endTurn;
}
function needsTarget(d) {
  const fx = d.fx;
  if (fx.all || fx.weakAll || fx.vulnAll || fx.poisonAll || fx.burnAll) return false;
  return !!(fx.dmg || fx.poison || fx.burn || fx.weak || fx.vuln || fx.drainDmg || fx.detonate || fx.doublePoison || fx.poisonDmg);
}
function clickCard(uid) {
  const C = G.combat; if (C.busy) return;
  const c = C.hand.find(h => h.uid === uid); if (!c) return;
  const d = cardDef(c);
  if (d.fx.unplayable || (!c.free && cardCost(c) > C.energy)) { beep(160, 0.1, 'square', 0.05); return; }
  if (needsTarget(d) && C.foes.length > 1) { C.selected = C.selected === uid ? null : uid; renderCombat(); return; }
  playCard(c, C.foes[0]);
}
function damageFoe(f, amount, pierce = false) {
  if (f.hp <= 0) return 0;
  let dmg = Math.max(0, Math.floor(amount));
  if (!pierce && f.block > 0) { const absorbed = Math.min(f.block, dmg); f.block -= absorbed; dmg -= absorbed; }
  f.hp -= dmg;
  floatText(f, dmg > 0 ? `-${dmg}` : 'Blocked');
  if (dmg > 0) sfx.hit();
  if (f.hp <= 0) { G.stats.kills++; if (f.tier === 'elite') G.stats.elites++; log(`💀 ${f.name} sinks.`); }
  return dmg;
}
function floatText(f, txt) {
  const i = G.combat.foes.indexOf(f);
  const el = document.querySelectorAll('.foe')[i];
  if (!el) return;
  const s = document.createElement('div');
  s.className = 'floatdmg'; s.textContent = txt;
  s.style.left = '70px'; s.style.top = '60px';
  el.appendChild(s); setTimeout(() => s.remove(), 1000);
}
function hurtHero(amount, attacker) {
  const C = G.combat;
  let dmg = Math.max(0, Math.floor(amount));
  if (C.block > 0) { const absorbed = Math.min(C.block, dmg); C.block -= absorbed; dmg -= absorbed; }
  if (dmg > 0) { G.hp -= dmg; sfx.hurt(); log(`🩸 You take ${dmg} damage.`); }
  if (attacker && C.thorns > 0) damageFoe(attacker, C.thorns, true);
  if (attacker && C.powers.includes('thorncrown')) attacker.poison += 3;
  if (G.hp <= 0) {
    if (hasRelic('phoenix') && !G.reviveUsed) {
      G.reviveUsed = true; G.hp = Math.max(1, Math.floor(G.maxHp * 0.3));
      log('🔥 The Phoenix Feather burns — you rise!');
    } else { G.over = true; G.won = false; screen = 'end'; localStorage.removeItem('tidebound-save'); renderEnd(); }
  }
}
function playCard(c, target) {
  const C = G.combat, d = cardDef(c), fx = d.fx;
  C.hand = C.hand.filter(h => h.uid !== c.uid);
  if (!c.free) C.energy -= cardCost(c);
  C.playedThisTurn++; G.stats.cards++;
  sfx.card();
  log(`🃏 ${d.name}`);
  const targets = fx.all ? [...C.foes] : (target ? [target] : []);
  const applyTo = (fn, allFx) => { (allFx ? C.foes : targets).forEach(fn); };
  // damage
  let baseDmg = fx.dmg || 0;
  if (fx.tideDmg) baseDmg += fx.tideDmg * C.tide;
  if (fx.burnDmg && target) baseDmg += fx.burnDmg * target.burn;
  if (fx.drainDmg) { baseDmg = fx.drainDmg * C.tide; setTide(0); }
  if (fx.detonate && target) { baseDmg = fx.detonate * target.burn; target.burn = 0; }
  if (fx.poisonDmg && target) baseDmg = target.poison;
  if (d.type === 'attack' && baseDmg > 0) {
    let dmg = baseDmg + C.str;
    if (C.powers.includes('leviathan')) dmg += Math.floor(C.tide / 2);
    if (hasRelic('tideAtk') && C.tide >= 6) dmg += 2;
    const hits = fx.hits || 1;
    for (const f of targets) for (let h = 0; h < hits; h++) {
      let dd = dmg;
      if (f.vuln > 0) dd = Math.floor(dd * 1.5);
      if (hasRelic('execute') && f.hp <= f.maxHp * 0.25) dd *= 2;
      const before = f.hp;
      damageFoe(f, dd);
      if (fx.bounty && before > 0 && f.hp <= 0) { G.gold += fx.bounty; log(`🪙 Bounty +${fx.bounty} gold`); }
    }
    if (hasRelic('doubleFirstAttack') && !C.firstAttackDone) {
      C.firstAttackDone = true;
      log('🪞 Smoked Mirror: the attack echoes!');
      for (const f of targets) if (f.hp > 0) damageFoe(f, dmg);
    }
  }
  // statuses on foes
  const burnAdd = (fx.burn || 0) + (fx.burn && hasRelic('burnPlus') ? 1 : 0);
  const poisonAdd = (fx.poison || 0) + (fx.poison && hasRelic('poisonPlus') ? 1 : 0);
  if (burnAdd) applyTo(f => f.burn += burnAdd);
  if (fx.burnAll) C.foes.forEach(f => f.burn += fx.burnAll + (hasRelic('burnPlus') ? 1 : 0));
  if (poisonAdd) applyTo(f => f.poison += poisonAdd);
  if (fx.poisonAll) C.foes.forEach(f => f.poison += fx.poisonAll + (hasRelic('poisonPlus') ? 1 : 0));
  if (fx.weak) applyTo(f => f.weak += fx.weak);
  if (fx.weakAll) C.foes.forEach(f => f.weak += fx.weakAll);
  if (fx.vuln) applyTo(f => f.vuln += fx.vuln);
  if (fx.vulnAll) C.foes.forEach(f => f.vuln += fx.vulnAll);
  if (fx.doubleBurn) C.foes.forEach(f => f.burn *= 2);
  if (fx.doublePoison && target) target.poison *= 2;
  // self effects
  if (fx.block || fx.tideBlock) {
    let b = (fx.block || 0) + (fx.tideBlock ? fx.tideBlock * C.tide : 0) + C.dex;
    if (C.frail > 0) b = Math.floor(b * 0.75);
    C.block += Math.max(0, b); sfx.block();
  }
  if (fx.drainBlock) { C.block += fx.drainBlock * C.tide; setTide(0); }
  if (fx.draw) drawCards(fx.draw);
  if (fx.drawBurning) drawCards(C.foes.filter(f => f.burn > 0).length);
  if (fx.drawPoisoned && target && target.poison > 0) drawCards(1);
  if (fx.energy) C.energy += fx.energy;
  if (fx.energyNext) C.energyNext += fx.energyNext;
  if (fx.heal) heal(fx.heal);
  if (fx.siphon) heal(Math.floor(C.tide / 2));
  if (fx.str) C.str += fx.str;
  if (fx.dex) C.dex += fx.dex;
  if (fx.thorns) C.thorns += fx.thorns;
  if (fx.power && !C.powers.includes(fx.power)) C.powers.push(fx.power);
  if (fx.lockTide) C.lockTide = true;
  if (fx.cleanse) { C.weak = 0; C.frail = 0; }
  if (fx.selfDmg) hurtHero(fx.selfDmg);
  if (fx.gambit) { C.discard.push(...C.hand); C.hand = []; drawCards(5); }
  if (fx.copyRandom && C.hand.length) { const copy = { ...pick(C.hand), uid: uid++, free: true }; C.hand.push(copy); }
  if (fx.exhaustRandom && C.hand.length) { const i = Math.floor(rng() * C.hand.length); C.exhaustPile.push(C.hand.splice(i, 1)[0]); }
  if (fx.setTide !== undefined) setTide(fx.setTide);
  if (fx.doubleTide) setTide(C.tide * 2);
  if (fx.tide) setTide(C.tide + fx.tide);
  // every card raises the flood
  setTide(C.tide + 1);
  if (C.playedThisTurn === 3 && hasRelic('thirdDraw')) drawCards(1);
  if (fx.exhaust || d.type === 'power') {
    C.exhaustPile.push(c);
    if (C.powers.includes('coalwalk')) C.block += 3;
    if (hasRelic('exhaustDraw') && !C.exhaustDrawUsed) { C.exhaustDrawUsed = true; drawCards(1); }
  } else C.discard.push(c);
  cleanupFoes();
  if (checkCombatEnd()) return;
  renderCombat();
}
function cleanupFoes() { G.combat.foes = G.combat.foes.filter(f => f.hp > 0); }
function checkCombatEnd() {
  if (G.over) return true;
  if (G.combat.foes.length === 0) { combatWon(); return true; }
  return false;
}
function endTurn() {
  const C = G.combat; if (C.busy) return;
  C.busy = true; C.selected = null;
  // end-of-turn card penalties + powers
  for (const c of C.hand) if (cardDef(c).fx.endDmg) hurtHero(cardDef(c).fx.endDmg);
  if (C.powers.includes('regrowth')) heal(2);
  if (C.powers.includes('heart') && C.tide >= 6) heal(2);
  C.discard.push(...C.hand); C.hand = [];
  // poison & burn tick on foes
  for (const f of C.foes) {
    if (f.poison > 0) { damageFoe(f, f.poison, true); f.poison--; }
    if (f.burn > 0) { damageFoe(f, f.burn, true); if (!C.powers.includes('inferno')) f.burn = Math.max(0, f.burn - 1); }
  }
  cleanupFoes();
  if (checkCombatEnd()) { C.busy = false; return; }
  renderCombat();
  // foes act one by one
  let i = 0;
  const step = () => {
    if (G.over) return;
    if (i >= C.foes.length) {
      // tide drains, debuffs tick
      if (!C.lockTide) setTide(C.tide - Math.max(0, 3 - (hasRelic('tideDrainLess') ? 1 : 0)));
      C.lockTide = false;
      if (C.weak > 0) C.weak--;
      if (C.frail > 0) C.frail--;
      C.foes.forEach(f => { if (f.weak > 0) f.weak--; if (f.vuln > 0) f.vuln--; f.block = 0; });
      C.busy = false;
      startTurn();
      return;
    }
    const f = C.foes[i++];
    if (f.hp > 0) foeAct(f);
    cleanupFoes();
    if (checkCombatEnd()) { C.busy = false; return; }
    renderCombat();
    setTimeout(step, SHOT ? 10 : 420);
  };
  setTimeout(step, SHOT ? 10 : 350);
}
function foeAct(f) {
  const C = G.combat, m = f.intent || { k: 'atk', v: 6 };
  const atkVal = v => Math.max(0, Math.floor((v + f.str + (C.tide >= 8 ? 2 : 0)) * (f.weak > 0 ? 0.75 : 1)));
  switch (m.k) {
    case 'atk': hurtHero(atkVal(m.v), f); break;
    case 'atkMulti': for (let h = 0; h < m.n; h++) { if (f.hp > 0 && !G.over) hurtHero(atkVal(m.v), f); } break;
    case 'block': f.block += m.v; log(`🛡️ ${f.name} braces.`); break;
    case 'buff': f.str += m.v || 2; log(`⬆️ ${f.name} grows stronger.`); break;
    case 'debuff': if (m.s === 'weak') C.weak += m.v; else C.frail += m.v; log(`💫 ${f.name} curses you.`); break;
    case 'heal': f.hp = Math.min(f.maxHp, f.hp + m.v); log(`💚 ${f.name} heals.`); break;
    case 'summon': if (C.foes.length < 3) { const s = spawnFoe(m.id); s.intent = nextIntent(s); C.foes.push(s); log(`🌀 ${f.name} summons ${s.name}!`); } break;
    case 'charge': f.charged = true; log(`☄️ ${f.name} is charging a huge blow…`); break;
  }
}
function combatWon() {
  const node = G.node;
  if (hasRelic('healAfter')) heal(2);
  let gold = node.type === 'boss' ? 90 : node.type === 'elite' ? ri(35, 55) : ri(14, 28);
  if (hasRelic('gold15')) gold = Math.floor(gold * 1.15);
  G.gold += gold; G.stats.goldEarned += gold;
  G.reward = { gold, cards: rollCardRewards(node.type), relic: null, potion: null };
  if (node.type === 'elite' || node.type === 'boss') G.reward.relic = rollRelic();
  if (node.type === 'elite' && hasRelic('elitePotion')) G.reward.potion = pick(POTIONS).id;
  else if (rng() < 0.35) G.reward.potion = pick(POTIONS).id;
  sfx.win(); sfx.coin();
  screen = 'reward'; renderReward();
}
function rollCardRewards(kind) {
  const n = 3 + (hasRelic('extraReward') ? 1 : 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const roll = rng();
    let rarity = 'common';
    const rareW = (kind === 'boss' ? 0.45 : kind === 'elite' ? 0.22 : 0.07) + (hasRelic('rareLuck') ? 0.08 : 0);
    if (roll < rareW) rarity = 'rare';
    else if (roll < rareW + 0.34) rarity = 'uncommon';
    out.push(inst(pick(POOL.filter(c => c.rarity === rarity)).id));
  }
  return out;
}
function rollRelic() {
  const owned = new Set(G.relics);
  const pool = RELICS.filter(r => !owned.has(r.id) && r.rarity !== 'starter');
  return pool.length ? pick(pool).id : null;
}
function gainRelic(id) {
  if (!id || G.relics.includes(id)) return;
  G.relics.push(id);
  const hook = RELIC[id].hook;
  if (hook === 'maxHp10') { G.maxHp += 10; heal(10); }
  if (hook === 'maxHp20') { G.maxHp += 20; heal(20); }
  log(`✦ Relic: ${RELIC[id].name}`);
}

// ---------- reward / shop / rest / event / treasure ----------
function afterNode() {
  if (G.node && G.node.type === 'boss') {
    if (G.act >= 2) { G.over = true; G.won = true; screen = 'end'; localStorage.removeItem('tidebound-save'); renderEnd(); return; }
    G.act++; G.floor = 0; heal(Math.floor(G.maxHp * 0.35));
    genMap();
    bannerText = ACTS[G.act].name;
  }
  backToMap();
}
function renderReward() {
  screen = 'reward';
  const r = G.reward;
  render(`<div class="panel-wrap">
    <h2 class="ptitle">🏆 Victory!</h2>
    <p class="psub">The flood recedes. You claim <b style="color:#ffd97a">${r.gold} gold</b>${r.relic ? ` and the relic <b style="color:#ffd97a">${esc(RELIC[r.relic].name)}</b> — ${esc(RELIC[r.relic].text)}` : ''}${r.potion ? ` and a <b style="color:#ffd97a">${esc(POTION[r.potion].name)}</b>` : ''}. Choose a card for your deck, or skip to keep it lean.</p>
    <div class="rewardrow">${r.cards.map(c => cardHTML(c)).join('')}</div>
    <div class="menu"><button class="bigbtn alt" id="btn-skip">Skip card →</button></div>
  </div>`);
  document.querySelectorAll('.rewardrow .card').forEach(el => el.onclick = () => {
    const c = r.cards.find(x => x.uid === +el.dataset.uid);
    G.deck.push(inst(c.id)); claimRewardRest(); afterNode();
  });
  $('#btn-skip').onclick = () => { claimRewardRest(); afterNode(); };
}
function claimRewardRest() {
  if (G.reward.relic) gainRelic(G.reward.relic);
  if (G.reward.potion && G.potions.length < 3) G.potions.push(G.reward.potion);
}
function genShop() {
  const disc = hasRelic('shopDiscount') ? 0.8 : 1;
  G.shop = {
    cards: Array.from({ length: 5 }, () => {
      const c = pick(POOL);
      const base = c.rarity === 'rare' ? 150 : c.rarity === 'uncommon' ? 85 : 50;
      return { card: inst(c.id), price: Math.round(base * disc * (0.9 + rng() * 0.25)), sold: false };
    }),
    relic: rollRelic(), relicPrice: Math.round(160 * disc), relicSold: false,
    potions: [pick(POTIONS).id, pick(POTIONS).id].map(id => ({ id, price: Math.round(35 * disc), sold: false })),
    removePrice: Math.round(75 * disc), removed: false,
  };
}
function renderShop() {
  screen = 'shop';
  const s = G.shop;
  render(`<div class="panel-wrap">
    <h2 class="ptitle">🛒 The Drowned Merchant</h2>
    <p class="psub">"Everything must go," he bubbles. "The tide insists." You have <b style="color:#ffd97a">${G.gold} gold</b>.</p>
    <div class="shopgrid">
      ${s.cards.map((it, i) => `<div class="shopitem">${cardHTML(it.card, it.sold ? 'unplayable' : '')}
        <div class="price">${it.sold ? 'Sold' : `🪙 ${it.price} <button class="buybtn" data-buy-card="${i}" ${G.gold < it.price ? 'disabled' : ''}>Buy</button>`}</div></div>`).join('')}
    </div>
    <div class="choices" style="margin-top:20px">
      ${s.relic && !s.relicSold ? `<button class="choice" id="buy-relic" ${G.gold < s.relicPrice ? 'disabled' : ''}>✦ Relic: <b>${esc(RELIC[s.relic].name)}</b> — ${esc(RELIC[s.relic].text)} · 🪙 ${s.relicPrice}</button>` : ''}
      ${s.potions.map((p, i) => p.sold ? '' : `<button class="choice" data-buy-potion="${i}" ${G.gold < p.price || G.potions.length >= 3 ? 'disabled' : ''}>🧪 ${esc(POTION[p.id].name)} — ${esc(POTION[p.id].text)} · 🪙 ${p.price}</button>`).join('')}
      ${!s.removed ? `<button class="choice" id="buy-remove" ${G.gold < s.removePrice ? 'disabled' : ''}>🗑️ Remove a card from your deck · 🪙 ${s.removePrice}</button>` : ''}
      <button class="choice" id="shop-leave">Leave the raft →</button>
    </div></div>`);
  document.querySelectorAll('[data-buy-card]').forEach(b => b.onclick = () => {
    const it = s.cards[+b.dataset.buyCard];
    G.gold -= it.price; it.sold = true; G.deck.push(inst(it.card.id)); sfx.coin(); renderShop();
  });
  document.querySelectorAll('[data-buy-potion]').forEach(b => b.onclick = () => {
    const p = s.potions[+b.dataset.buyPotion];
    G.gold -= p.price; p.sold = true; G.potions.push(p.id); sfx.coin(); renderShop();
  });
  const br = $('#buy-relic'); if (br) br.onclick = () => { G.gold -= s.relicPrice; s.relicSold = true; gainRelic(s.relic); sfx.coin(); renderShop(); };
  const rm = $('#buy-remove'); if (rm) rm.onclick = () => pickCard('Remove a card', 'The merchant feeds it to the flood.', () => true, c => {
    G.gold -= s.removePrice; s.removed = true;
    G.deck = G.deck.filter(x => x.uid !== c.uid); screen = 'shop'; renderShop();
  }, () => { screen = 'shop'; renderShop(); });
  $('#shop-leave').onclick = () => afterNode();
}
function renderRest() {
  screen = 'rest';
  const healAmt = Math.floor(G.maxHp * 0.3 * (hasRelic('restHeal') ? 1.5 : 1));
  render(`<div class="panel-wrap">
    <h2 class="ptitle">🏕️ A Dry Ledge</h2>
    <p class="psub">For one hour, the water forgets this place. Your lantern burns steady. HP ${G.hp}/${G.maxHp}.</p>
    <div class="eventart">🏕️🗼</div>
    <div class="choices">
      <button class="choice" id="rest-heal">😴 Rest — heal ${healAmt} HP</button>
      <button class="choice" id="rest-smith">⚒️ Smith — upgrade a card${hasRelic('smithHeal') ? ' and heal 8 HP' : ''}</button>
      <button class="choice" id="rest-leave">Move on →</button>
    </div></div>`);
  $('#rest-heal').onclick = () => { heal(healAmt); afterNode(); };
  $('#rest-smith').onclick = () => pickCard('Upgrade a card', 'Hammer, anvil, and a little floodwater for the quench.',
    c => !c.up && CARD[c.id].rarity !== 'curse', c => {
      c.up = true; if (hasRelic('smithHeal')) heal(8); afterNode();
    }, () => { screen = 'rest'; renderRest(); });
  $('#rest-leave').onclick = () => afterNode();
}
function renderTreasure() {
  screen = 'treasure';
  if (!G.treasure) {
    G.treasure = { relics: [rollRelic()], gold: ri(30, 60) };
    if (hasRelic('doubleTreasure')) G.treasure.relics.push(rollRelic());
  }
  render(`<div class="panel-wrap">
    <h2 class="ptitle">🎁 A Reliquary Chest</h2>
    <div class="eventart">🎁✨</div>
    <p class="psub">Inside: <b style="color:#ffd97a">${G.treasure.gold} gold</b>${G.treasure.relics.filter(Boolean).map(id => ` and <b style="color:#ffd97a">${esc(RELIC[id].name)}</b> — ${esc(RELIC[id].text)}`).join('')}.</p>
    <div class="menu"><button class="bigbtn" id="treasure-take">Take it all</button></div>
  </div>`);
  $('#treasure-take').onclick = () => {
    G.gold += G.treasure.gold; G.stats.goldEarned += G.treasure.gold;
    G.treasure.relics.forEach(gainRelic); G.treasure = null; sfx.coin(); afterNode();
  };
}
function renderEvent() {
  screen = 'event';
  const ev = G.event;
  render(`<div class="panel-wrap">
    <h2 class="ptitle">${esc(ev.title)}</h2>
    <div class="eventart">${ev.art}</div>
    <p class="psub">${esc(ev.body)}</p>
    ${G.eventMsg ? `<p class="psub" style="color:#ffd97a">${esc(G.eventMsg)}</p>` : ''}
    <div class="choices">
      ${G.eventMsg
        ? '<button class="choice" id="ev-done">Continue →</button>'
        : ev.choices.map((c, i) => `<button class="choice" data-ev="${i}">${esc(c.t)}</button>`).join('')}
    </div></div>`);
  const done = $('#ev-done');
  if (done) done.onclick = () => { G.eventMsg = null; afterNode(); };
  document.querySelectorAll('[data-ev]').forEach(b => b.onclick = () => doEvent(ev.choices[+b.dataset.ev].do));
}
function eventResult(msg) { G.eventMsg = msg; screen = 'event'; renderEvent(); }
function doEvent(code) {
  const gainRandomCard = (filter) => { const c = pick(POOL.filter(filter || (() => true))); G.deck.push(inst(c.id)); return c.name; };
  switch (code) {
    case 'leave': afterNode(); return;
    case 'heal8': heal(8); return eventResult('You feel steadier. +8 HP.');
    case 'heal10': heal(10); return eventResult('Warmth returns to your hands. +10 HP.');
    case 'heal14': heal(14); return eventResult('The vegetables taste like before. +14 HP.');
    case 'heal15': heal(15); return eventResult('The ninth wave spares you. +15 HP.');
    case 'heal16': heal(16); return eventResult('The little light mends you. +16 HP.');
    case 'heal25': heal(25); return eventResult('Clear water, clear head. +25 HP.');
    case 'gold20': G.gold += 20; return eventResult('A crab tips you for watching. +20 gold.');
    case 'gold35': G.gold += 35; return eventResult('The coins spell "take". +35 gold.');
    case 'gold40': G.gold += 40; return eventResult('Something glints in the ripples. +40 gold.');
    case 'gold45': G.gold += 45; return eventResult('A modest theft. +45 gold.');
    case 'gold60': G.gold += 60; return eventResult('The deck hold is full of coin. +60 gold.');
    case 'payGold30Relic':
      if (G.gold < 30) return eventResult('The shrine ignores empty hands.');
      G.gold -= 30; { const r = rollRelic(); gainRelic(r); return eventResult(`The water gives back: ${r ? RELIC[r].name : 'nothing but calm'}.`); }
    case 'diveRelic': G.hp -= 8; if (G.hp <= 0) { G.hp = 1; } { const r = rollRelic(); gainRelic(r); return eventResult(`You surface gasping, holding ${r ? RELIC[r].name : 'a wet boot'}. −8 HP.`); }
    case 'buyCard':
      if (G.gold < 40) return eventResult('He shakes his head, slowly, underwater.');
      G.gold -= 40; return eventResult(`You buy: ${gainRandomCard()}.`);
    case 'buyPotion':
      if (G.gold < 25 || G.potions.length >= 3) return eventResult('No deal.');
      G.gold -= 25; { const p = pick(POTIONS); G.potions.push(p.id); return eventResult(`You buy a ${p.name}.`); }
    case 'buyRelic':
      if (G.gold < 75) return eventResult('The sailors laugh like gulls.');
      G.gold -= 75; { const r = rollRelic(); gainRelic(r); return eventResult(`Sold! ${r ? RELIC[r].name : 'A memory of a relic'}.`); }
    case 'ringBell': { const r = rollRelic(); gainRelic(r); G.deck.push(inst('waterlogged')); return eventResult(`The tolling shakes something loose: ${r ? RELIC[r].name : 'silence'}. Your deck feels heavier (Curse added).`); }
    case 'upgradeRandom': { const c = pick(G.deck.filter(x => !x.up)); if (c) c.up = true; return eventResult(c ? `${CARD[c.id].name} is improved.` : 'Nothing to improve.'); }
    case 'drinkCurse': heal(12); G.deck.push(inst('barnacled')); return eventResult('+12 HP. Something small now lives in your deck (Curse added).');
    case 'gainThorn': return eventResult(`You take a cutting: ${gainRandomCard(c => c.school === 'thorn')}.`);
    case 'upgradeChoose': return pickCard('Upgrade a card', 'The silhouette smith waits.', c => !c.up && CARD[c.id].rarity !== 'curse',
      c => { c.up = true; eventResult(`${CARD[c.id].name} rings true now.`); }, () => { screen = 'event'; renderEvent(); });
    case 'removeGold': return pickCard('Melt a card down', 'It becomes 50 gold and a smell.', () => true,
      c => { G.deck = G.deck.filter(x => x.uid !== c.uid); G.gold += 50; eventResult('Melted. +50 gold.'); }, () => { screen = 'event'; renderEvent(); });
    case 'removeGold90': return pickCard('Sell a memory', 'Choose what to forget.', () => true,
      c => { G.deck = G.deck.filter(x => x.uid !== c.uid); G.gold += 90; eventResult('Forgotten. +90 gold.'); }, () => { screen = 'event'; renderEvent(); });
    case 'removeChoose': return pickCard('Wash a card away', 'The fountain takes it gently.', () => true,
      c => { G.deck = G.deck.filter(x => x.uid !== c.uid); eventResult('Cleaner. Leaner.'); }, () => { screen = 'event'; renderEvent(); });
    case 'removeHeal': return pickCard('Shatter a card', 'The shards are warm.', () => true,
      c => { G.deck = G.deck.filter(x => x.uid !== c.uid); heal(10); eventResult('Shattered. +10 HP.'); }, () => { screen = 'event'; renderEvent(); });
    case 'transform': return pickCard('Transform a card', 'She turns it over. It is a different card.', c => CARD[c.id].rarity !== 'curse',
      c => { const nc = pick(POOL); c.id = nc.id; c.up = false; eventResult(`It is now ${nc.name}. It always was.`); }, () => { screen = 'event'; renderEvent(); });
    case 'duplicate': return pickCard('Duplicate a card', 'The pool gives you the card you will own.', c => CARD[c.id].rarity !== 'curse',
      c => { G.deck.push(inst(c.id, c.up)); eventResult(`Two ${CARD[c.id].name}s. The future approves.`); }, () => { screen = 'event'; renderEvent(); });
    case 'maxHp5': G.maxHp += 5; heal(5); return eventResult('She tells you how it ends. +5 Max HP.');
    case 'gamble':
      if (G.gold < 50) return eventResult('The crabs wave you off.');
      G.gold -= 50;
      if (rng() < 0.5) { G.gold += 130; return eventResult('You win! The crabs applaud with their whole bodies. +80 gold net.'); }
      return eventResult('The house wins. The house is small but thorough. −50 gold.');
    case 'readRare': G.hp = Math.max(1, G.hp - 6); return eventResult(`The last page is a technique: ${gainRandomCard(c => c.rarity === 'rare')}. −6 HP.`);
    case 'gainCard': return eventResult(`You take: ${gainRandomCard()}.`);
    case 'lanternCurse': { const r = rollRelic(); gainRelic(r); G.deck.push(inst('waterlogged')); return eventResult(`You take ${r ? RELIC[r].name : 'the light'}. The statue keeps your shadow (Curse added).`); }
    case 'fightElite': G.eventMsg = null; startCombat(encounter('elite')); return;
    case 'mushroom':
      if (rng() < 0.5) { heal(10); return eventResult('It tastes like rain. +10 HP.'); }
      G.hp = Math.max(1, G.hp - 10); return eventResult('It tastes like decisions. −10 HP.');
    case 'twoPotions': { const got = []; for (let i = 0; i < 2 && G.potions.length < 3; i++) { const p = pick(POTIONS); G.potions.push(p.id); got.push(p.name); } return eventResult(got.length ? `You bottle: ${got.join(', ')}.` : 'Your belt is full.'); }
    case 'gainPotion':
      if (G.potions.length >= 3) return eventResult('Your belt is full.');
      { const p = pick(POTIONS); G.potions.push(p.id); return eventResult(`Bottled: ${p.name}.`); }
    case 'offerEmber': G.hp = Math.max(1, G.hp - 10); return eventResult(`The fire accepts: ${gainRandomCard(c => c.school === 'ember' && c.rarity === 'rare')}. −10 HP.`);
    case 'stormCard': G.hp = Math.max(1, G.hp - 8); return eventResult(`Lightning writes a card into your hand: ${gainRandomCard(c => c.school === 'tide' && c.rarity === 'rare')}. −8 HP.`);
    case 'seedRare': return eventResult(`The seeds sprout instantly: ${gainRandomCard(c => c.school === 'thorn' && c.rarity === 'rare')}.`);
    case 'vaultGold': G.gold += 120; G.deck.push(inst('barnacled')); return eventResult('+120 gold. The held breath follows you (Curse added).');
    case 'sing': { const cs = shuffle(G.deck.filter(x => !x.up)).slice(0, 2); cs.forEach(c => c.up = true); G.hp = Math.max(1, G.hp - 5); return eventResult(`Harmony! ${cs.length} card(s) upgraded. −5 HP.`); }
    case 'wish':
      if (G.gold < 20) return eventResult('The well waits.');
      G.gold -= 20;
      if (rng() < 0.4) { const r = rollRelic(); gainRelic(r); return eventResult(`The well grants: ${r ? RELIC[r].name : 'a ripple'}.`); }
      heal(12); return eventResult('The well grants rest. +12 HP.');
    case 'freeDiver': { const r = rollRelic(); gainRelic(r); heal(10); return eventResult(`He surfaces, laughs, and presses ${r ? RELIC[r].name : 'a pearl'} into your hand. +10 HP.`); }
    case 'gearRelic': { const r = rollRelic(); gainRelic(r); G.deck.push(inst('waterlogged')); return eventResult(`You take ${r ? RELIC[r].name : 'his gear'}. His eyes follow you (Curse added).`); }
    case 'gainRelic': { const r = rollRelic(); gainRelic(r); return eventResult(`The light leads to ${r ? RELIC[r].name : 'a quiet corner'}.`); }
    default: afterNode();
  }
}

// ---------- pick / deck / codex / end ----------
function pickCard(title, sub, filter, onPick, onCancel) {
  pickCtx = { title, sub, filter, onPick, onCancel };
  screen = 'pick'; renderPick();
}
function renderPick() {
  screen = 'pick';
  const cards = G.deck.filter(pickCtx.filter);
  render(`<div class="panel-wrap"><h2 class="ptitle">${esc(pickCtx.title)}</h2>
    <p class="psub">${esc(pickCtx.sub)}</p>
    <div class="cardgrid">${cards.map(c => cardHTML(c)).join('') || '<p class="psub">No eligible cards.</p>'}</div>
    <div class="menu"><button class="bigbtn alt" id="pick-cancel">Cancel</button></div></div>`);
  document.querySelectorAll('.cardgrid .card').forEach(el => el.onclick = () => {
    const c = G.deck.find(x => x.uid === +el.dataset.uid);
    const cb = pickCtx.onPick; pickCtx = null; cb(c);
  });
  $('#pick-cancel').onclick = () => { const cb = pickCtx.onCancel; pickCtx = null; cb(); };
}
function renderDeck() {
  screen = 'deck';
  render(`<div class="panel-wrap"><h2 class="ptitle">🃏 Your Deck (${G.deck.length})</h2>
    <p class="psub">Relics: ${G.relics.map(id => esc(RELIC[id].name)).join(' · ') || 'none'}</p>
    <div class="cardgrid">${[...G.deck].sort((a, b) => CARD[a.id].name.localeCompare(CARD[b.id].name)).map(c => cardHTML(c)).join('')}</div>
    <div class="menu"><button class="bigbtn alt" id="deck-back">← Back</button></div></div>`);
  $('#deck-back').onclick = () => { screen = G.combat && G.combat.foes.length && !G.over ? 'combat' : 'map'; renderCurrent(); };
}
function renderCodex() {
  screen = 'codex';
  const tabs = [['how', '📜 How to Play'], ['cards', `🃏 Cards (${CARDS.length})`], ['foes', `👹 Bestiary (${ENEMIES.length})`],
    ['relics', `✦ Relics (${RELICS.length})`], ['events', `❓ Events (${EVENTS.length})`], ['potions', `🧪 Potions (${POTIONS.length})`]];
  let body = '';
  if (codexTab === 'how') body = `<div class="codexgrid">
    ${[['🌊 The Tide', 'Every card you play raises the Tide by 1 (max 10). Tide cards scale with it; Drain cards cash it out. It drains 3 at the end of your turn. At Tide 8+, drowned things hit +2 harder — spend it or drown in it.'],
       ['⚔️ Combat', 'You have 3 Energy and draw 5 cards each turn. Enemy intents are shown above their heads — plan around them. Block absorbs damage and expires next turn. Weak = −25% attack damage. Vulnerable = +50% damage taken. Frail = −25% Block gained. Poison and Burn tick at end of turn.'],
       ['🗺️ The Map', 'Three acts of branching routes. Elites 💀 drop relics. Rests 🏕️ heal or upgrade. Shops 🛒 sell cards, relics, potions and card removal. Beat each act boss 👑 to climb.'],
       ['🃏 Deckbuilding', 'After each fight, draft 1 of 3 cards — or skip. A lean deck draws its best cards more often. Upgrade at rests, remove weak cards at shops and events.'],
       ['✦ Schools', 'Tide 🌊 scales with the flood. Ember 🔥 burns and exhausts. Thorn 🌿 poisons and outlasts. Relic 🗝️ cards bend the rules. Mix two schools for a build.'],
       ['🏆 Ascension', 'Win to unlock harder ascensions: tougher foes, less HP, less gold. Seeds make runs shareable; your run auto-saves between rooms.']]
      .map(([t, b]) => `<div class="codexitem"><b>${t}</b><br>${b}</div>`).join('')}</div>`;
  else if (codexTab === 'cards') body = `<div class="cardgrid">${CARDS.map(c => cardHTML(inst(c.id))).join('')}</div>`;
  else if (codexTab === 'foes') body = `<div class="codexgrid">${ENEMIES.map(e => `<div class="codexitem"><b>${e.art} ${esc(e.name)}</b> · Act ${e.act} ${e.tier} · HP ${e.hp[0]}–${e.hp[1]}<br><i>${esc(e.flavor)}</i></div>`).join('')}</div>`;
  else if (codexTab === 'relics') body = `<div class="codexgrid">${RELICS.map(r => `<div class="codexitem"><b>✦ ${esc(r.name)}</b> (${r.rarity})<br>${esc(r.text)}</div>`).join('')}</div>`;
  else if (codexTab === 'events') body = `<div class="codexgrid">${EVENTS.map(e => `<div class="codexitem"><b>${e.art} ${esc(e.title)}</b><br>${esc(e.body)}</div>`).join('')}</div>`;
  else body = `<div class="codexgrid">${POTIONS.map(p => `<div class="codexitem"><b>🧪 ${esc(p.name)}</b><br>${esc(p.text)}</div>`).join('')}</div>`;
  render(`<div class="panel-wrap"><h2 class="ptitle">📚 Codex of the Reliquary</h2>
    <div class="tabs">${tabs.map(([id, label]) => `<button class="tab ${codexTab === id ? 'on' : ''}" data-tab="${id}">${label}</button>`).join('')}</div>
    ${body}
    <div class="menu"><button class="bigbtn alt" id="codex-back">← Back</button></div></div>`);
  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { codexTab = b.dataset.tab; renderCodex(); });
  $('#codex-back').onclick = () => { if (!G || G.over) renderTitle(); else { screen = G.combat && G.combat.foes.length ? 'combat' : 'map'; renderCurrent(); } };
}
function renderEnd() {
  screen = 'end';
  const s = G.stats;
  render(`<div class="title-wrap">
    <div style="font-size:90px">${G.won ? '🗝️🌅' : '🌊💀'}</div>
    <h1 class="logo" style="font-size:52px">${G.won ? 'THE LIGHT IS <span class="gold">YOURS</span>' : 'THE FLOOD <span class="gold">TAKES YOU</span>'}</h1>
    <p class="tagline">${G.won
      ? 'The First Keeper bows, and the reliquary drains. Somewhere above, a bell rings dry for the first time in a hundred years.'
      : `The reliquary keeps another keeper. You fell in ${esc(ACTS[G.act].name)}, floor ${G.floor}.`}</p>
    <div class="stats">
      Foes sunk <b>${s.kills}</b> · Elites <b>${s.elites}</b> · Cards played <b>${s.cards}</b><br>
      Gold earned <b>${s.goldEarned}</b> · Turns <b>${s.turns}</b> · Highest Tide <b>${s.maxTide}/10</b><br>
      Deck <b>${G.deck.length}</b> cards · Relics <b>${G.relics.length}</b> · Seed <b>${G.seed}</b> · Ascension <b>${G.asc}</b>
    </div>
    <div class="menu">
      <button class="bigbtn" id="end-new">⚔️ Descend Again</button>
      <button class="bigbtn alt" id="end-title">Title Screen</button>
    </div></div>`);
  $('#end-new').onclick = () => { newRun((Math.random() * 1e9) | 0); screen = 'map'; saveRun(); renderMap(); };
  $('#end-title').onclick = () => renderTitle();
}

// ---------- potions / save ----------
function usePotion(i) {
  if (screen !== 'combat' || !G.combat || G.combat.busy) { if (screen !== 'combat') log('Potions are for combat.'); return; }
  const id = G.potions[i]; if (!id) return;
  G.potions.splice(i, 1);
  const fx = POTION[id].fx, C = G.combat;
  log(`🧪 ${POTION[id].name}`);
  if (fx.heal) heal(fx.heal);
  if (fx.block) C.block += fx.block;
  if (fx.energy) C.energy += fx.energy;
  if (fx.draw) drawCards(fx.draw);
  if (fx.str) C.str += fx.str;
  if (fx.dex) C.dex += fx.dex;
  if (fx.poisonAll) C.foes.forEach(f => f.poison += fx.poisonAll);
  if (fx.burnAll) C.foes.forEach(f => f.burn += fx.burnAll);
  if (fx.weakAll) C.foes.forEach(f => f.weak += fx.weakAll);
  if (fx.vulnAll) C.foes.forEach(f => f.vuln += fx.vulnAll);
  if (fx.setTide !== undefined) setTide(fx.setTide);
  if (fx.dmg) C.foes.forEach(f => damageFoe(f, fx.dmg));
  cleanupFoes();
  if (!checkCombatEnd()) renderCombat();
}
function saveRun() {
  if (!G || G.over) return;
  try {
    localStorage.setItem('tidebound-save', JSON.stringify({
      seed: G.seed, act: G.act, floor: G.floor, hp: G.hp, maxHp: G.maxHp, gold: G.gold,
      deck: G.deck, relics: G.relics, potions: G.potions, stats: G.stats, asc: G.asc,
      map: G.map, nodePos: G.node ? [G.node.r, G.node.x] : null, reviveUsed: G.reviveUsed,
    }));
  } catch (e) { /* storage unavailable */ }
}
function loadRun() {
  try {
    const s = JSON.parse(localStorage.getItem('tidebound-save'));
    if (!s) return false;
    rng = mulberry(s.seed + s.floor * 7919);
    G = { ...s, combat: null, over: false, won: false, tide: 0, event: null, eventMsg: null, treasure: null };
    G.node = s.nodePos ? G.map[s.nodePos[0]].find(n => n.x === s.nodePos[1]) : null;
    uid = 10000;
    return true;
  } catch (e) { return false; }
}

// ---------- keyboard ----------
addEventListener('keydown', e => {
  if (screen === 'combat' && G.combat) {
    if (e.key === 'e' || e.key === 'E' || e.key === 'Enter') endTurn();
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 9 && G.combat.hand[n - 1]) clickCard(G.combat.hand[n - 1].uid);
    if (e.key === 'Escape' && G.combat.selected) { G.combat.selected = null; renderCombat(); }
  } else if (screen === 'title' && e.key === 'Enter') { newRun((Math.random() * 1e9) | 0); screen = 'map'; renderMap(); }
});

// ---------- screenshot scenes (real state, seeded) ----------
function shotSetup() {
  ascension = 0;
  newRun(20261212);
  if (SHOT === 'title') { renderTitle(); return; }
  if (SHOT === 'map') {
    // walk a few floors so the route shows
    let n = G.map[0][0];
    for (let i = 0; i < 5; i++) { n.done = true; G.node = n; G.floor++; n = G.map[n.r + 1][n.next[0]]; }
    G.hp = 58; G.gold = 164; G.relics.push('anchor', 'pearl');
    renderMap(); return;
  }
  if (SHOT === 'codex') { codexTab = 'cards'; renderCodex(); return; }
  // combat scene: mid-fight vs an elite with a built hand and high tide
  G.act = 1; G.floor = 9; G.hp = 54; G.gold = 187;
  G.relics.push('anchor', 'kraken', 'pearl');
  G.deck = ['undertow','wavewall','maelstrom','cinder','thornlash','deepbreath','drainpipe','briar','grapple','foam','eel','surge'].map(id => inst(id));
  G.node = { r: 9, x: 3, type: 'elite', next: [], done: true };
  startCombat(['knight', 'squid']);
  const C = G.combat;
  C.hand = ['maelstrom','undertow','wavewall','cinder','drainpipe'].map(id => inst(id));
  C.energy = 3; setTide(7); C.block = 9; C.str = 1;
  C.foes[0].hp = 84; C.foes[0].burn = 4; C.foes[0].vuln = 2;
  C.foes[1].poison = 6; C.foes[1].weak = 1;
  logLines = ['🃏 Maelstrom', '🌊 The Tide rises to 7…', '💀 Coral Knight braces.'];
  renderCombat();
}
window.__tidebound = () => ({
  screen, act: G ? G.act : -1, hp: G ? G.hp : 0, gold: G ? G.gold : 0,
  deck: G ? G.deck.length : 0, relics: G ? G.relics.length : 0,
  tide: G && G.combat ? G.combat.tide : 0,
  hand: G && G.combat ? G.combat.hand.length : 0,
  foes: G && G.combat ? G.combat.foes.map(f => f.name) : [],
  cards: CARDS.length, enemies: ENEMIES.length, relicPool: RELICS.length, events: EVENTS.length,
});
if (SHOT) shotSetup(); else renderTitle();
