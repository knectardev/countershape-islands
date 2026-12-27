import { BOXES, RULES, groundColor, grounds } from './lib/color.js';
import { renderDrawing } from './lib/drawing.js';
import { SIZE, clamp, curve, dist, length, loops, resample, sample } from './lib/field.js';
import { HABITS } from './lib/habits.js';
import { checkChain, createKeys, playerTurn, publicKey, sign } from './lib/ledger.js';
import { CALLS, CLASSIC, HOUSE, LIMITS, PLAYABLE, PLAYERS, VERSION, add, answered, askers, callFor, callText, cleanHouse, cleanName, describe, drawers, drawnIn, finished, groundFor, groundOf, growAll, growTurn, houseOf, islands, nextSeat, place as placeLine, roomFor, seatIn, turnAt } from './lib/rules.js';
import { renderTerritory, sheet } from './lib/render.js';
import { textureId, textureTurn, texturesIn } from './lib/texture.js';
import { TISSUES } from './lib/tissue.js';
import { bindMaker, openMaker } from './maker.js';
import { frame, makeStage, sleep, still } from './stage.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
const penVar = (seat) => `var(--${['blue', 'red', 'green', 'purple'][seat]})`;
const count = (n) => `${n} ${n === 1 ? 'turn' : 'turns'}`;
const and = (list) => (list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const possessive = (name) => `${name}’${/s$/i.test(name) ? '' : 's'}`;

// Players: a signing key stays in this browser. Only its public half is published.
const db = new Promise((resolve, reject) => {
  const open = indexedDB.open('countershape', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('keys');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
const request = async (mode, act) => {
  const req = act((await db).transaction('keys', mode).objectStore('keys'));
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
};
async function identity(slot) {
  let keys = await request('readonly', (s) => s.get(slot));
  if (!keys) {
    keys = await createKeys();
    await request('readwrite', (s) => s.put(keys, slot));
  }
  return { keys, key: await publicKey(keys), slot };
}
const names = {
  get: (slot) => localStorage.getItem(`name:${slot}`) ?? '',
  set: (slot, name) => localStorage.setItem(`name:${slot}`, name),
};

// Drawings made together on one screen stay in this browser. Nothing of them is sent anywhere.
const saved = (() => {
  let shelf;
  const act = async (mode, run) => {
    shelf ??= new Promise((resolve, reject) => {
      const open = indexedDB.open('countershape-games', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('games', { keyPath: 'id' });
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const work = (await shelf).transaction('games', mode), req = run(work.objectStore('games'));
    return new Promise((resolve, reject) => { work.oncomplete = () => resolve(req.result); work.onabort = work.onerror = () => reject(new Error('This device could not save the drawing. Its storage may be full.')); });
  };
  return {
    get: (id) => act('readonly', (s) => s.get(id)), all: () => act('readonly', (s) => s.getAll()), put: (record) => act('readwrite', (s) => s.put(record)),
    drop: async ({ id, people }) => {
      await act('readwrite', (s) => s.delete(id));
      for (const seat of people.keys()) { await request('readwrite', (s) => s.delete(`here:${id}:${seat}`)); localStorage.removeItem(`texture:${id}:here:${id}:${seat}`); }
    },
  };
})();

async function api(path, body) {
  let response;
  try {
    response = await fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('You appear to be offline. Your line is still here, so try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'The game did not answer. Try again.'), { status: response.status });
  return data;
}

// ---------- home ----------
const stored = (key, or) => { try { return JSON.parse(localStorage.getItem(key)) ?? or; } catch { return or; } };
const houseCode = ({ play, calls, strokes, end }) => [play, calls, strokes, end].join('-');
function readHouse(code, mode, players = 2) {
  const [play, calls, strokes, end] = String(code ?? '').split('-');
  try { return cleanHouse({ play: mode === 'auto' ? 'turns' : play, calls: Number(calls), strokes: Number(strokes), end: Number(end), players }, mode); } catch { return { ...CLASSIC, players }; }
}
const RULE_ROWS = [
  ['play', 'How you play', { turns: 'Players take turns.', open: 'Anyone draws whenever they like, also twice in a row.' }],
  ['calls', 'Prompts', { 1: 'Each turn suggests something to draw. You can ignore it.', 0: 'No suggestions. Draw what you like.' }],
  ['strokes', 'Pen strokes a turn', { 1: 'One line, one shape.', 3: 'Every stroke grows its own shape, all in one pattern, fill and color.', 0: 'Every stroke grows its own shape, up to 12 a turn.' }],
  ['end', 'Ending', { 0: 'Anyone can ask to finish. It ends when everyone who has drawn agrees.' }],
];
const inOrder = (set) => Object.entries(set).sort(([a], [b]) => (a === '0') - (b === '0')); // "no limit" comes last

function startForm() {
  let mode = ['auto', 'here', 'duo'].includes(localStorage.getItem('with')) ? localStorage.getItem('with') : 'auto';
  const house = readHouse(localStorage.getItem('house'), 'here'), people = $('people');
  const person = (name = '') => {
    const n = people.children.length + 2, id = `person-${n}`;
    people.append(el('div', {}, el('label', { htmlFor: id, textContent: `Player ${n}` }), el('input', { id, maxLength: 24, autocomplete: 'off', value: name })));
    $('more-people').hidden = people.children.length >= PLAYERS - 1;
  };
  const others = stored('people', []);
  (Array.isArray(others) && others.length ? others.slice(0, PLAYERS - 1) : ['']).forEach((name) => person(String(name)));
  $('more-people').addEventListener('click', () => { person(); people.lastElementChild.querySelector('input').focus(); });

  const say = () => {
    const { play, calls, strokes, end } = house;
    $('house-line').textContent = [mode === 'auto' || play === 'turns' ? 'Back-and-forth' : 'Open play', calls ? 'prompts on' : 'prompts off', strokes === 1 ? 'one stroke a turn' : strokes ? `up to ${strokes} strokes a turn` : 'any number of strokes', end ? `${end} turns` : 'ends when you agree'].join(', ');
    $('people-step').hidden = mode !== 'here';
    $('rule-play').hidden = mode === 'auto';
    $('name-label').textContent = mode === 'here' ? 'Player 1' : 'Your name';
    $('where').textContent = mode === 'here' ? 'This drawing stays on this device, and nothing is published. Clearing this browser’s data deletes it.' : mode === 'duo' ? 'You get a link to send after your first turn. Names and drawings are public.' : 'Auto is the software player. Names and drawings are public.';
  };
  $('rows').replaceChildren(...RULE_ROWS.map(([key, title, notes]) => {
    const note = el('p', { className: 'fine' }), choice = el('div', { className: 'choice', role: 'group', ariaLabel: title });
    const tell = () => { note.textContent = notes[house[key]] ?? 'You can also finish sooner.'; };
    choice.append(...inOrder(HOUSE[key]).map(([value, label]) => {
      const button = pressable(label, String(house[key]) === value, () => { house[key] = key === 'play' ? value : Number(value); pressOnly(choice, button); tell(); say(); });
      return button;
    }));
    tell();
    return el('div', { id: `rule-${key}` }, el('p', { className: 'rule-name', textContent: title }), choice, note);
  }));
  $('with').querySelectorAll('button').forEach((button) => {
    button.setAttribute('aria-pressed', button.value === mode);
    button.addEventListener('click', () => { mode = button.value; pressOnly($('with'), button); say(); });
  });
  say();

  $('name').value = names.get('me');
  $('start').addEventListener('submit', async (event) => {
    event.preventDefault();
    const wrong = (input, message) => { $('name-error').textContent = message; input.focus(); };
    const inputs = [$('name'), ...(mode === 'here' ? people.querySelectorAll('input') : [])], list = [];
    for (const [i, input] of inputs.entries()) {
      if (i > 1 && !input.value.trim()) continue; // a third or fourth player is optional
      try { list.push(cleanName(input.value)); } catch (error) { return wrong(input, i ? `Player ${i + 1}: ${error.message}` : error.message); }
      if (list.slice(0, -1).some((name) => name.toLowerCase() === list.at(-1).toLowerCase())) return wrong(input, 'Two players have the same name. Change one of them.');
    }
    $('name-error').textContent = '';
    names.set('me', list[0]);
    localStorage.setItem('with', mode);
    localStorage.setItem('house', houseCode(house));
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => 'abcdefghijklmnopqrstuvwxyz234567'[b % 32]).join('');
    if (mode !== 'here') return void (location.href = `/?g=${id}&new=${mode}&house=${houseCode(readHouse(houseCode(house), mode))}`);
    localStorage.setItem('people', JSON.stringify(list.slice(1)));
    try {
      await saved.put({ id, people: list, house: readHouse(houseCode(house), 'here', list.length), turns: [], at: new Date().toISOString() });
      location.href = `/?here=${id}`;
    } catch (error) { wrong($('name'), error.message || 'This browser does not let the game save drawings here.'); }
  });
}

// The drawings on this device, newest first.
async function shelf() {
  const list = (await saved.all().catch(() => [])).sort((a, b) => b.at.localeCompare(a.at));
  const old = list.filter((r) => !r.turns.length);
  for (const r of old) if (Date.now() - Date.parse(r.at) > 86_400_000) saved.drop(r).catch(() => {}); // started, never drawn in
  const kept = list.filter((r) => r.turns.length);
  $('mine').hidden = !kept.length;
  $('mine-thumbs').replaceChildren(...kept.map((r) => {
    const drawn = drawnIn(r.turns).length, img = el('img', { alt: '', width: 1000, height: 1000, src: `data:image/svg+xml,${encodeURIComponent(r.svg ?? '')}` });
    const link = el('a', { href: `/?here=${r.id}` }, el('div', { className: 'sheet' }, img), el('strong', { textContent: and(r.people) }), el('span', { textContent: progress(drawn, r.house.end, finished(r.turns)) }));
    const drop = el('button', { type: 'button', className: 'quiet', textContent: 'Delete', ariaLabel: `Delete the drawing by ${and(r.people)}` });
    drop.addEventListener('blur', () => { drop.textContent = 'Delete'; delete drop.dataset.sure; });
    drop.addEventListener('click', async () => {
      if (!drop.dataset.sure) { drop.dataset.sure = 1; drop.textContent = 'Delete for good?'; return; }
      await saved.drop(r).catch(() => {});
      shelf();
    });
    return el('li', {}, link, drop);
  }));
}
const progress = (drawn, of, done) => (done ? (drawn === of ? 'Finished' : `Finished, ${count(drawn)}`) : of ? `${drawn} of ${of} turns` : `${count(drawn)} so far`);

async function home() {
  $('home').hidden = false;
  startForm();
  shelf();
  const load = (name, or) => fetch(`/data/${name}.json`).then((r) => r.json()).catch(() => or);
  const [games, show] = await Promise.all([load('games', []), load('shows', [])]);
  $('thumbs').replaceChildren(...games.map(({ game, v, turns, of, done, names }) => {
    const link = el('a', { href: `/?g=${game}&watch=1` }, el('div', { className: 'sheet' }, el('img', { src: `/drawings/${game}.svg`, loading: 'lazy', alt: '', width: 1000, height: 1000 })));
    link.append(el('strong', { textContent: and(names) }), el('span', { textContent: v < PLAYABLE && !done ? `${count(turns)}, earlier rules` : progress(turns, of, done) }));
    return el('li', {}, link);
  }));
  if (!games.length) $('thumbs').replaceWith(el('p', { textContent: 'No drawings yet. The first turn you draw will appear here.' }));
  if (location.hash === '#gallery') $('gallery').scrollIntoView();
  if (show.length) hero(show, (id) => load(`shows/${id}`, null)); else $('hero').closest('figure').hidden = true;
}

// The front page plays one drawing after another in a random order, and does not open with the same one twice in a row.
async function hero(ids, load) {
  const order = ids.map((id) => [id, id === localStorage.getItem('hero') ? 2 : Math.random()]).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  for (let i = 0; ; i = (i + 1) % order.length) {
    const turns = await load(order[i]);
    if (!turns) { await sleep(3000); continue; }
    localStorage.setItem('hero', order[i]);
    await perform(turns);
    if (still()) return;
    await sleep(6000);
  }
}

async function perform(turns) {
  $('hero').innerHTML = `<svg viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="A drawing by ${and([...new Set(turns.map((t) => t.author.name))])}, growing turn by turn"><rect width="${SIZE}" height="${SIZE}" fill="${groundColor(turns[0])}"/><g></g></svg>`;
  const stage = makeStage($('hero').querySelector('g'), 'hero');
  const caption = (t) => $('hero-caption').replaceChildren(el('b', { textContent: `${t.n}. ${t.author.name} `, style: `color:${penVar(seatIn(t))}` }), describe(t));
  let state;
  if (still()) { state = growAll(turns); stage.show(turns, state.territories); return caption(turns.at(-1)); }
  for (const turn of turns) {
    while (document.hidden) await sleep(500);
    state = growAll(turns.filter((t) => t.n <= turn.n), state);
    caption(turn);
    await stage.play(turns, state.territories, turn.n);
    await sleep(500);
  }
}

// ---------- game ----------
const game = {
  id: null, mode: 'auto', turns: [], states: [growAll([])], me: null, guest: null, busy: false, commits: new Map(), repo: null, first: null,
  box: 'poster', ground: 0, fill: { tissue: 'contour', rule: 'neighbors', grain: 3, roll: 0 }, habit: 'swell', reach: 95, texture: null, sketch: [],
  house: CLASSIC, // the rules of a drawing that has no turns yet
  people: [], who: 0, // everyone at this screen, and who of them draws now in open play
  strokes: [], steps: [], drawing: false, // the lines of the turn under way, and the shapes they grow
};
let stage;
const state = () => game.states.at(-1);
const ground = () => groundFor(state()); // what the next line grows from: the drawing, or nothing when it starts a new layer
const layered = () => Boolean(game.turns.length && !ground().body);
const setTurns = (turns) => {
  game.turns = turns;
  while (game.states.length <= turns.length) game.states.push(growAll(turns.slice(0, game.states.length), state()));
};
const last = () => game.turns.at(-1);
const here = () => game.mode === 'here';
const house = () => (game.turns.length ? houseOf(game.turns) : game.house);
// Asking to finish is on the record but is not a turn, so it does not count here.
const nth = (n, turns = game.turns) => 1 + turns.filter((t) => t.n < n && !t.end).length;
const turnOf = (n) => `Turn ${nth(n)}${house().end ? ` of ${house().end}` : ''}`;
const everyone = () => (house().players > 2 ? 'Everyone' : 'Both players');

// Drawings from the first editions can be looked at but take no new turns.
const older = () => game.turns[0]?.v < PLAYABLE;
const edition = () => game.turns[0]?.v ?? VERSION; // a drawing keeps the rules it was started under

const nameAt = (seat) => game.turns.find((t) => seatIn(t) === seat)?.author.name;

// Decides who draws next, and whether that person is at this device.
function whoseTurn() {
  const n = game.turns.length + 1, open = house().play === 'open';
  if (finished(game.turns) || older()) return { state: 'done', seat: 0 };
  if (here()) { const seat = open ? game.who : nextSeat(game.turns), player = game.people[seat]; return { state: 'draw', player, name: player.name, seat }; }
  const mine = open && game.turns.find((t) => t.author.key === game.me.key);
  if (mine) return { state: nameAt(1) || localStorage.getItem(`alone:${game.id}`) ? 'draw' : 'invite', player: game.me, name: mine.author.name, seat: seatIn(mine) };
  if (open && nameAt(1)) return { state: 'watch', seat: 0 };
  const seat = open ? Number(n > 1) : nextSeat(game.turns), seated = game.turns.find((t) => seatIn(t) === seat);
  if (seated) {
    const player = [game.me, game.guest].find((p) => p?.key === seated.author.key);
    return player ? { state: 'draw', player, name: seated.author.name, seat } : { state: 'wait', name: seated.author.name, seat };
  }
  const start = (player) => ({ state: names.get(player.slot) ? 'draw' : 'join', player, name: names.get(player.slot), seat });
  if (n === 1 || game.turns[0].author.key !== game.me.key) return start(game.me);
  return game.guest ? start(game.guest) : { state: 'invite', seat };
}

// Everyone at this device who has drawn here can finish the drawing, on any turn. When it takes everyone, those who asked already are done.
function finishers() {
  if (whoseTurn().state === 'done') return [];
  const asked = askers(game.turns), drew = (p) => p && game.turns.find((t) => t.author.key === p.key && !t.end);
  const list = [...game.people, ...(here() ? [] : [game.me, game.guest])].filter((p) => drew(p) && !asked.includes(p.key)).map((player) => ({ player, name: drew(player).author.name, seat: seatIn(drew(player)) }));
  return house().end ? list.slice(0, 1) : list;
}
const pending = () => Boolean(last()?.end) && !finished(game.turns); // someone has asked to finish
// The other people who still have to agree once everyone at this device has.
const others = () => { const asked = askers(game.turns), us = finishers().map((f) => f.player.key); return house().end ? [] : drawers(game.turns).filter((t) => !asked.includes(t.author.key) && !us.includes(t.author.key)).map((t) => t.author.name); };

const canDraw = () => !game.busy && whoseTurn().state === 'draw';

function pressable(label, pressed, onPress, props = {}) {
  const button = el('button', { type: 'button', ...props });
  if (typeof label === 'string') button.textContent = label; else button.append(...label);
  button.setAttribute('aria-pressed', pressed);
  button.addEventListener('click', onPress);
  return button;
}
const pressOnly = (box, button) => box.querySelectorAll('[aria-pressed]').forEach((b) => b.setAttribute('aria-pressed', b === button));


// ---------- your turn ----------
const most = () => roomFor(game.turns, house()); // how many lines this turn may have
// The lines as they will be saved, each with the shape it grows. The rules find every line its place: out of the drawing
// and the lines before it, or on a new layer where there is no room.
function steps() {
  const n = game.turns.length + 1, prev = last()?.hash ?? '';
  let before = state();
  game.steps = game.strokes.map((points, i) => {
    const drawn = { habit: game.habit, reach: game.reach, points }, key = JSON.stringify([n, prev, drawn]), was = game.steps[i];
    const step = was?.key === key && was.before === before ? was : { key, before, ...placeLine(drawn, before, n, prev, edition(), i) };
    if (i < game.strokes.length - 1) before = step.after ??= add(before, step.grown, step.line);
    return step;
  });
  return game.steps;
}
// What the next line grows from. When the turn is full, it takes the place of the last one.
function footing() {
  const step = steps().at(-1);
  return groundFor(!step ? state() : game.strokes.length < most() ? (step.after ??= add(step.before, step.grown, step.line)) : step.before);
}
const any = (list) => list[Math.floor(Math.random() * list.length)];

function tiles(box, set, get, choose, group = box) {
  box.replaceChildren(...Object.entries(set).map(([key, { label, src, title = '' }]) => {
    const button = pressable([el('img', { src: src ?? `/icons/${key}.svg`, alt: '', width: 56, height: 56 }), el('span', { textContent: label })], key === get(), () => { choose(key); pressOnly(group, button); redraw(); }, { title });
    return button;
  }));
}
function slider(box, label, key, [min, max], from) {
  const input = el('input', { type: 'range', min, max, value: from[key] });
  input.addEventListener('input', () => { from[key] = Number(input.value); redraw(); });
  box.replaceChildren(el('label', { className: 'slide' }, el('span', { textContent: label }), input));
}

// ---------- textures drawn by hand ----------
// A texture that has not been played yet waits in this browser. Playing it gives it to both players.
const drafts = {
  at: (slot) => `texture:${game.id}:${slot}`,
  get: (slot) => { try { return JSON.parse(localStorage.getItem(drafts.at(slot))); } catch { return null; } },
  set: (slot, texture) => (texture ? localStorage.setItem(drafts.at(slot), JSON.stringify(texture)) : localStorage.removeItem(drafts.at(slot))),
};
const mineId = () => textureId(game.turns.length + 1);
let blob;
// A texture filling a shape: the line being drawn when there is one, or a plain swell.
function swatch(texture, { grain, rule, roll } = { grain: 3, rule: 'neighbors', roll: 0 }, box = 'ink', own = null) {
  blob ??= growTurn({ body: null }, { habit: 'swell', reach: 130, points: [[400, 400], [600, 600]] }, 1, 'sample');
  const t = { ...(own ?? blob) }, art = renderTerritory(t, { box, scope: 'w', texture, fill: texture ? { tissue: 'drawn', grain, rule, roll } : null, bare: true, opener: null, filler: null });
  const [a, b, c, d] = t.box, size = own ? Math.max(c - a, d - b) + 24 : 190, view = own ? [(a + c - size) / 2, (b + d - size) / 2] : [405, 405];
  return `data:image/svg+xml,${encodeURIComponent(sheet(box, art).replace(/viewBox="[^"]*"/, `viewBox="${view.map(Math.round).join(' ')} ${Math.round(size)} ${Math.round(size)}"`))}`;
}

function buildFills() {
  const get = () => game.fill.tissue, open = edition() > 3;
  tiles($('tissues'), TISSUES, get, (key) => { game.fill.tissue = key; }, $('fills'));
  $('hand').hidden = !open;
  if (!open) {
    $('hand-note').textContent = 'This drawing began before hand-drawn textures. Start a new drawing to make your own.';
    return;
  }
  const shared = Object.entries(texturesIn(game.turns)).map(([key, texture]) => {
    const n = textureTurn(key), by = `Drawn by ${turnAt(game.turns, n).author.name} in turn ${nth(n)}`;
    return [key, { label: `Turn ${nth(n)}`, src: swatch(texture), title: by }];
  });
  const set = Object.fromEntries([...(game.texture ? [[mineId(), { label: 'Yours', src: swatch(game.texture), title: 'Your new texture' }]] : []), ...shared]);
  tiles($('hand'), set, get, (key) => { game.fill.tissue = key; game.fill.roll = 0; }, $('fills')); // starts with one large sketch at the heart
  const pencil = el('button', { type: 'button', className: Object.keys(set).length ? '' : 'wide' }, el('img', { src: '/pencil.svg', alt: '', width: 56, height: 56 }), el('span', { textContent: game.texture ? 'Edit yours' : Object.keys(set).length ? 'Draw one' : 'Draw your own texture' }));
  pencil.addEventListener('click', makeTexture);
  $('hand').prepend(pencil);
  $('hand-note').textContent = game.texture ? `Play yours in a turn and ${everyone().toLowerCase()} can use it from then on.` : shared.length ? `Drawn in this game. ${everyone()} can use them.` : `Once played, ${everyone().toLowerCase()} can use it.`;
}

function addShuffle() {
  const shuffle = el('button', { type: 'button', className: 'shuffle' }, el('b', { textContent: '↻', ariaHidden: true }), 'Shuffle');
  shuffle.addEventListener('click', () => { game.fill.roll = (game.fill.roll + 1 + Math.floor(Math.random() * 98)) % 100; redraw(); });
  $('tissues').append(shuffle);
}

function makeTexture() {
  if (game.busy) return;
  const box = game.turns[0]?.box ?? game.box, { slot } = whoseTurn().player, own = steps().at(-1)?.grown ?? null;
  openMaker({
    start: game.sketch, box: BOXES[box],
    show: (strokes) => swatch(strokes.length ? { grown: 1, strokes } : null, { ...game.fill, roll: 0 }, box, own),
    keep: (strokes) => { game.sketch = strokes; },
    onUse: (strokes) => {
      game.texture = { grown: 1, strokes };
      drafts.set(slot, game.texture);
      Object.assign(game.fill, { tissue: mineId(), roll: 0 });
      buildFills();
      addShuffle();
      redraw();
    },
  });
}

// Everything here changes the line being drawn now, in the order it matters: pattern, fill, color.
function buildControls(keep = false) {
  const own = keep && game.fill.tissue.startsWith('drawn') && !texturesIn(game.turns)[game.fill.tissue]; // filled with a sketch that is not played yet
  tiles($('habits'), HABITS, () => game.habit, (key) => { game.habit = key; });
  slider($('reach'), 'Wider', 'reach', LIMITS.reach, game);

  // Start from any fill, so a new line is alive at once.
  if (!keep) game.fill = { ...game.fill, tissue: any(Object.keys(TISSUES)), rule: any(Object.keys(RULES)), roll: Math.floor(Math.random() * 100) };
  const { slot } = whoseTurn().player;
  const draft = drafts.get(slot);
  game.texture = draft && { ...draft, grown: 1 };
  game.sketch = draft?.strokes ?? [];
  if (own) game.fill.tissue = game.texture ? mineId() : any(Object.keys(TISSUES));
  buildFills();
  addShuffle();
  slider($('grain'), 'Finer', 'grain', LIMITS.grain, game.fill);

  const hint = () => { $('rule-hint').textContent = RULES[game.fill.rule].hint; };
  $('rules').replaceChildren(...Object.entries(RULES).map(([key, { label }]) => {
    const button = pressable(label, key === game.fill.rule, () => { game.fill.rule = key; pressOnly($('rules'), button); hint(); redraw(); });
    return button;
  }));
  hint();
  $('box-step').hidden = game.turns.length > 0;
  $('boxes').replaceChildren(...Object.entries(BOXES).map(([key, { label, colors, dark }]) => {
    const swatch = el('span', { className: 'swatch', ariaHidden: true });
    swatch.append(...[dark, ...colors.slice(0, 6)].map((c) => { const i = el('i'); i.style.background = c; return i; }));
    const button = pressable([swatch, el('span', { textContent: label })], key === game.box, () => { game.box = key; pressOnly($('boxes'), button); buildGrounds(); redraw(); });
    return button;
  }));
  buildGrounds();
}

// The page behind the shapes can be any color in the box. Another box keeps the same place in the row.
const background = () => { const list = grounds(game.box); return list[game.ground] ?? list[0]; };
function buildGrounds() {
  const list = grounds(game.box), now = background();
  $('grounds').replaceChildren(...list.map((color, i) => {
    const name = !i ? 'Plain paper' : i === list.length - 1 ? 'Outline color' : `Marker ${i}`;
    const button = pressable('', color === now, () => { game.ground = i; pressOnly($('grounds'), button); redraw(); }, { title: name, ariaLabel: name });
    button.style.background = color;
    return button;
  }));
}

// The turn as it would be sent, minus the signature.
function draftTurn(who) {
  const n = game.turns.length + 1, [first, ...rest] = steps().map((s) => s.line), more = rest.map(({ habit, reach, ...line }) => line);
  return {
    v: edition(), game: game.id, mode: game.mode, n, prev: last()?.hash ?? '', author: { name: who.name, key: who.player.key },
    box: n === 1 ? game.box : null, fill: { ...game.fill }, line: first ?? null, ...(edition() > 3 ? { texture: game.fill.tissue === textureId(n) ? game.texture : null } : {}),
    ...(edition() > 4 ? { background: n === 1 ? background() : null } : {}),
    ...(edition() > 5 ? { house: n === 1 ? game.house : null, more: more.length ? more : null, seat: who.seat } : {}),
  };
}

let queued = false;
function redraw() { // at most one preview per frame, however fast a slider moves
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; drawDraft(); });
}

function drawDraft() {
  if (game.first || game.busy) return;
  const who = whoseTurn(), live = who.state === 'draw', { body, territories, layer } = ground();
  $('canvas').classList.toggle('live', live);
  $('paper').setAttribute('fill', game.turns.length ? groundColor(game.turns[0]) : background());
  if (!live) { stage.show(game.turns, territories); $('overlay').innerHTML = ''; $('hint').textContent = ''; return; }

  const turn = draftTurn(who), call = callFor(game.turns, ground()), lines = steps().map((s) => s.line), now = lines.at(-1), room = most();
  stage.show([...game.turns, turn], [...territories, ...steps().map((s) => s.grown)]);
  let over = '';
  const guide = call && CALLS[call].guide?.(ground());
  // A white line under each mark keeps it visible on any background.
  if (guide) over += ['#fff" stroke-width="6', '#17203a" stroke-width="2.5'].map((stroke) => `<circle cx="${guide.x}" cy="${guide.y}" r="${guide.r}" fill="none" stroke="${stroke}" stroke-dasharray="1 9" stroke-linecap="round"/>`).join('');
  // Lines now grow from the newest layer only, so its edge is marked until one is drawn.
  if (layer && body && !now) over += edge();
  for (const { points } of lines) {
    const d = `M${curve(points).map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}`;
    over += `<path class="spine" d="${d}" stroke="#fff" stroke-width="7"/><path class="spine" d="${d}" stroke="var(--pen)" stroke-width="3"/><circle cx="${points[0][0]}" cy="${points[0][1]}" r="8" fill="var(--pen)" stroke="#fff" stroke-width="2.5"/>`;
  }
  $('overlay').innerHTML = over;
  const isles = islands(edition()), more = room > 1 && now ? (lines.length < room ? ' Draw another line, or play.' : ' Draw again to replace this line.') : '';
  $('hint').textContent = now ? (now.over ? 'This starts a new layer on top.' : now.apart ? 'This is an island.' : (body || lines.length > 1) && isles ? `This joins the ${layer ? 'newest layer' : 'drawing'}.` : '') + more : layered() ? 'The page is full. Draw anywhere for a new layer.' : !body ? 'Draw a line here' : isles ? `Join the ${layer ? 'newest layer' : 'drawing'}, or stay clear for an island` : 'Draw into blank space, or on top of the drawing';
  $('submit').disabled = !now;
  $('submit').textContent = lines.length > 1 ? `Play ${lines.length} lines` : 'Play this turn';
  $('lines').hidden = room < 2 && lines.length < 2;
  $('line-count').textContent = house().strokes ? `${lines.length} of ${room} lines` : `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`;
  $('undo').disabled = !now;
  const met = now && call && answered(call, lines, ground());
  $('call-state').textContent = !call ? '' : met ? 'Your line answers the call.' : now ? 'Not answered yet. You can still play it.' : 'You choose whether to answer it.';
  $('call-state').className = met ? 'met' : '';
}

const edge = () => { const s = state(); return (s.edge ??= ((d) => `<path fill="none" stroke="#fff" stroke-width="9" d="${d}"/><path fill="none" stroke="var(--pen)" stroke-width="4" stroke-dasharray="14 10" d="${d}"/>`)(loops(s.body, 0, 400).map((l) => `M${l.filter((_, i) => i % 2 === 0).map((p) => p.map(Math.round).join(' ')).join('L')}Z`).join(''))); };
const rim = () => { const s = footing(); return (s.rim ??= loops(s.body, 0, 400).flat().filter((p) => p.every((v) => v > 4 && v < SIZE - 4))); };
// Open spots for an island, for players who draw with the keyboard.
const clear = () => [150, 325, 500, 675, 850].flatMap((x) => [150, 325, 500, 675, 850].map((y) => [x, y])).filter((p) => sample(footing().body, ...p) > 60);
// Turns a freehand stroke into the few whole-number points a turn stores, joined to the drawing.
function place(path) {
  const { body } = footing();
  let pts = path;
  if (body && !islands(edition()) && sample(body, ...pts[0]) > LIMITS.near - 6 && rim().length) pts = [rim().reduce((a, b) => (dist(a, pts[0]) < dist(b, pts[0]) ? a : b)), ...pts];
  const total = length(pts);
  if (total < 14) pts = [pts[0], [pts[0][0] + (pts[0][0] > SIZE / 2 ? -40 : 40), pts[0][1]]];
  return resample(pts, Math.max(total, 14) / clamp(Math.round(total / 32), 1, LIMITS.points - 2)).map((p) => p.map((v) => clamp(Math.round(v), 0, SIZE)));
}
// One more line, or a new last line when the turn has all it may have.
const addStroke = (points) => { game.strokes = [...game.strokes.slice(0, most() - 1), points]; };

function bindCanvas() {
  const svg = $('canvas');
  let stroke = null, pointer = null;
  const point = (e) => { const b = svg.getBoundingClientRect(); return [((e.clientX - b.left) / b.width) * SIZE, ((e.clientY - b.top) / b.height) * SIZE].map((v) => clamp(v, 0, SIZE)); };
  const ghost = () => {
    const d = `M${stroke.map((p) => p.map(Math.round).join(' ')).join('L')}${stroke.length < 2 ? 'h.1' : ''}`;
    $('overlay').innerHTML = `<path class="spine" d="${d}" stroke="var(--pen)" stroke-width="${game.reach * 1.5}" opacity=".16"/><path class="spine" d="${d}" stroke="#fff" stroke-width="8"/><path class="spine" d="${d}" stroke="var(--pen)" stroke-width="4"/>`;
  };
  svg.addEventListener('pointerdown', (e) => {
    showAll();
    if (!canDraw() || e.button || stroke) return;
    stroke = [point(e)];
    pointer = e.pointerId;
    svg.setPointerCapture(pointer);
    game.drawing = true;
    game.strokes = game.strokes.slice(0, most() - 1);
    drawDraft();
    $('hint').textContent = '';
    ghost();
  });
  svg.addEventListener('pointermove', (e) => {
    if (!stroke || e.pointerId !== pointer) return;
    const p = point(e);
    if (dist(p, stroke.at(-1)) < 5) return;
    stroke.push(p);
    ghost();
  });
  const finish = (e) => {
    if (!stroke || e.pointerId !== pointer) return;
    if (canDraw()) addStroke(place(stroke));
    stroke = null;
    game.drawing = false;
    drawDraft();
  };
  for (const type of ['pointerup', 'pointercancel']) svg.addEventListener(type, finish);

  let spot = 0, begun = null; // the line Enter just put down, which another Enter moves elsewhere
  svg.addEventListener('keydown', (e) => {
    if (!canDraw() || e.ctrlKey || e.metaKey || e.altKey) return;
    const by = e.shiftKey ? 80 : 40, move = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key];
    const start = () => {
      const { body } = footing(), free = body && islands(edition()) && spot % 2 ? clear() : [];
      const around = free.length ? free : body ? rim() : [[500, 500], [300, 300], [700, 300], [700, 700], [300, 700]];
      const p = around[Math.floor(((spot++ * 0.382) % 1) * around.length)].map(Math.round);
      return [p, [p[0], clamp(p[1] + 6, 0, SIZE)]];
    };
    const now = game.strokes.at(-1), others = game.strokes.slice(0, -1);
    if (e.key === 'Enter' || e.key === ' ') {
      if (now && now === begun) game.strokes = others;
      addStroke(begun = start());
    } else if (e.key === 'Backspace') game.strokes = now?.length > 2 ? [...others, now.slice(0, -1)] : others;
    else if (move) {
      const points = now ?? start();
      if (points.length >= LIMITS.points) return e.preventDefault();
      const p = points.at(-1), q = [0, 1].map((i) => clamp(p[i] + move[i], 0, SIZE));
      game.strokes = [...others, dist(p, q) > 0 ? [...points, q] : points];
    } else return;
    e.preventDefault();
    showAll();
    redraw();
  });
}

// Ends any "only this hand" or "only this turn" view, so nothing on the canvas stays faded.
function showAll() {
  pressOnly($('hands'), null);
  $('ledger').querySelectorAll('[aria-expanded=true]').forEach((b) => { b.setAttribute('aria-expanded', false); b.nextElementSibling.hidden = true; });
  $('layers').classList.remove('focus');
}

function buildLedger() {
  const open = $('ledger').querySelector('[aria-expanded=true]')?.dataset.n;
  const focus = (match) => {
    $('layers').classList.toggle('focus', Boolean(match));
    $('layers').querySelectorAll('g[data-turn]').forEach((g) => g.classList.toggle('on', Boolean(match?.(Number(g.dataset.turn)))));
  };
  const only = (n) => (n && !game.turns[n - 1]?.end ? (m) => m === Number(n) : null);
  const pinned = () => {
    const hand = $('hands').querySelector('[aria-pressed=true]');
    return hand ? (n) => seatIn(turnAt(game.turns, n)) === Number(hand.value) : only($('ledger').querySelector('[aria-expanded=true]')?.dataset.n);
  };
  const say = (turn, i) => (turn.end && !finished(game.turns.slice(0, i + 1)) ? 'asked to finish' : (game.first?.describe ?? describe)(turn));
  const seats = [...new Set(drawnIn(game.turns).map(seatIn))].sort();
  const pressed = $('hands').querySelector('[aria-pressed=true]')?.value;
  $('hands').replaceChildren(...(seats.length > 1 ? seats : []).map((seat) => {
    const button = pressable(`Only ${nameAt(seat)}`, String(seat) === pressed, () => {
      if (game.busy) return;
      const on = button.getAttribute('aria-pressed') !== 'true';
      pressOnly($('hands'), on ? button : null);
      focus(pinned());
    }, { value: seat });
    button.style.setProperty('--who', penVar(seat));
    return button;
  }));
  const rows = game.turns.map((turn, i) => {
    const button = el('button', { type: 'button' });
    button.dataset.n = turn.n;
    button.append(el('span', { className: 'n', textContent: turn.end ? '' : nth(turn.n) }), el('span', {}, el('b', { textContent: turn.author.name }), ` ${say(turn, i)}`));
    const details = el('dl', { hidden: true });
    const row = (term, value) => details.append(el('dt', { textContent: term }), el('dd', {}, value));
    if (!turn.end && house().calls) row('Call', (game.first ? game.first.call(game.turns, i) : callText(turn.call, turn.n, groundOf(turn, game.states[i]))) + (turn.call ? (turn.answered ? ' Answered.' : ' Not answered.') : ''));
    row('Player ID', turn.author.kind === 'auto' ? 'Software, replayable from the turn before' : turn.author.id);
    row(!turn.end ? 'Drawn' : say(turn, i) === 'asked to finish' ? 'Asked' : 'Finished', new Date(turn.at).toLocaleString());
    row('Turn hash', turn.hash.slice(0, 16));
    if (game.repo && !here()) {
      const sha = game.commits.get(turn.n);
      const file = `games/${game.id}/turns/${String(turn.n).padStart(3, '0')}.json`;
      row('Commit', el('a', { href: `https://github.com/${game.repo}/${sha ? `commit/${sha}` : `commits/main/${file}`}`, textContent: sha ? sha.slice(0, 7) : 'Open on GitHub', target: '_blank', rel: 'noopener' }));
    }
    const set = (state) => { button.setAttribute('aria-expanded', state); details.hidden = !state; };
    set(String(turn.n) === open);
    button.addEventListener('click', () => {
      // A second tap meant for Play can land here while a turn is saved or grows.
      if (game.busy) return;
      const next = button.getAttribute('aria-expanded') !== 'true';
      showAll();
      set(next);
      focus(pinned());
    });
    button.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') focus(only(turn.n)); });
    button.addEventListener('pointerleave', () => focus(pinned()));
    const li = el('li', {}, button, details);
    li.style.setProperty('--who', penVar(seatIn(turn.end ? game.turns.find((t) => t.author.key === turn.author.key) : turn)));
    return li;
  });
  if (!finished(game.turns)) for (let n = rows.length + 1; n <= (house().end || game.turns.length + 1); n++) {
    const li = el('li', { className: 'blank', textContent: n === game.turns.length + 1 ? 'Next' : '\u00a0' });
    li.dataset.n = house().end ? n : nth(n);
    rows.push(li);
  }
  $('ledger').replaceChildren(...rows);
  focus(pinned());
  $('replay').disabled = $('download').disabled = $('animate').disabled = !game.turns.length;
  $('animate').hidden = Boolean(game.first);
}

function buildWait(turn) {
  const box = $('wait');
  box.replaceChildren();
  if (turn.state === 'join') {
    const input = el('input', { id: 'join-name', maxLength: 24, autocomplete: 'off' });
    const form = el('form', {}, el('label', { htmlFor: 'join-name', textContent: 'Your name, shown publicly on every turn you draw' }), input, el('button', { className: 'primary', textContent: 'Start drawing' }));
    form.style.cssText = 'display:grid;gap:.6rem';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const name = cleanName(input.value);
        if (name.toLowerCase() === game.turns[0].author.name.toLowerCase()) throw new Error('The other player already uses that name.');
        names.set(turn.player.slot, name);
        showError('');
        refresh();
      } catch (error) { showError(error.message); }
    });
    box.append(form);
  } else if (turn.state === 'invite') {
    const copy = el('button', { type: 'button', className: 'primary', textContent: 'Copy link' });
    const link = `${location.origin}/?g=${game.id}`;
    const field = el('input', { readOnly: true, value: link, ariaLabel: 'Link for the other player' });
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; } catch { field.select(); }
    });
    const pass = el('button', { type: 'button', textContent: 'They are next to me' });
    pass.addEventListener('click', async () => {
      localStorage.setItem(`guest:${game.id}`, '1');
      game.guest = await identity(`guest:${game.id}`);
      refresh();
    });
    // In open play nobody has to wait for the other one.
    const on = el('button', { type: 'button', textContent: 'Keep drawing' });
    on.addEventListener('click', () => { localStorage.setItem(`alone:${game.id}`, '1'); refresh(true); });
    box.append(el('p', { textContent: 'Send this link. The first person to draw takes the second seat.' }), field, el('div', { className: 'row' }, copy, house().play === 'open' ? on : pass));
  } else if (turn.state === 'wait' || turn.state === 'watch') {
    box.append(el('p', { textContent: 'The new turn appears here by itself.' }));
  } else if (turn.state === 'done') {
    const again = el('a', { href: '/', textContent: 'Start a new drawing' });
    if (!finished(game.turns)) box.append(el('p', { textContent: 'Turns work differently now, so this one stays as it was.' }));
    else box.append(...[0, 1, 2, 3].filter(nameAt).map((seat) => {
      const called = game.turns.filter((t) => seatIn(t) === seat && t.call);
      return !called.length ? '' : el('p', { textContent: `${nameAt(seat)} answered ${called.filter((t) => t.answered).length} of ${called.length} calls.` });
    }));
    if (!game.first) {
      const move = el('button', { type: 'button', className: 'primary', textContent: 'Animate' });
      move.addEventListener('click', animate);
      box.append(move);
    }
    box.append(again);
  }
}

const showError = (message) => { $('error').textContent = message; };

// `keep` leaves the lines and choices of the turn under way as they are.
function refresh(keep = false) {
  const turn = whoseTurn(), n = game.turns.length + 1, drawing = turn.state === 'draw', open = house().play === 'open';
  $('game').style.setProperty('--pen', penVar(turn.seat));
  $('game').dataset.state = turn.state;
  $('turn-line').textContent = {
    draw: `${turnOf(n)}: ${turn.name}`, wait: `${turnOf(n)}: ${turn.name}`, watch: turnOf(n),
    invite: `${turnOf(n)}: second player`, join: `${turnOf(n)}: second player`, done: count(drawnIn(game.turns).length),
  }[turn.state];
  const call = drawing && callFor(game.turns, ground());
  $('call').textContent = {
    draw: n === 1 || call ? callText(call, n, ground()) : open ? 'Draw whenever you like.' : `Your turn, ${turn.name}.`, wait: house().calls ? `Waiting for ${turn.name} to answer.` : `Waiting for ${turn.name} to draw.`,
    watch: `${nameAt(0)} and ${nameAt(1)} are drawing.`, invite: open ? 'Invite someone to draw with you.' : 'Invite someone to answer.',
    join: `${possessive(game.turns[0]?.author.name ?? '')} drawing is waiting for your ${open ? 'lines' : 'answer'}.`, done: !finished(game.turns) ? 'An unfinished drawing from earlier rules.' : game.first ? 'A drawing from the first edition of the game.' : 'The drawing is finished.',
  }[turn.state];
  if (!drawing) $('call-state').textContent = '';
  $('who').hidden = !(here() && open && drawing);
  if (!$('who').hidden) $('turn-line').textContent = turnOf(n); // the names beside it say who
  $('who').replaceChildren(...game.people.map(({ name }, seat) => {
    const chip = pressable(name, seat === game.who, () => { if (game.busy) return; game.who = seat; refresh(true); });
    chip.style.setProperty('--who', penVar(seat));
    return chip;
  }));
  const can = finishers(), left = others(), names = and([...new Set(game.turns.slice(game.turns.findLastIndex((t) => !t.end) + 1).map((t) => t.author.name))]);
  $('asked').textContent = !pending() ? '' : can.length ? `${names} would like to finish. Agree, or draw on.` : `${names} asked to finish. Waiting for ${and(left)} to agree or draw on.`;
  $('controls').hidden = !drawing;
  $('wait').hidden = drawing;
  if (drawing) buildControls(keep); else buildWait(turn);
  $('invite').hidden = !(drawing && open && !here() && turn.seat === 0 && n > 1 && !nameAt(1));
  $('end').hidden = !can.length;
  $('end').disabled = false;
  $('end').replaceChildren(pending() ? 'Agree to finish' : 'Finish', pending() ? '' : el('span', { textContent: ' drawing' }));
  if (!can.length) $('end-ask').close();
  buildLedger();
  drawDraft();
}

// Draws whatever is new, then hands the canvas to the next player. In open play a turn can arrive while
// someone here is drawing, so lines that have not been played stay.
async function receive(turns) {
  const fresh = turns.slice(game.turns.length), keep = !game.optimistic && whoseTurn().state === 'draw' && (game.strokes.length > 0 || house().play === 'open');
  if (!fresh.length) return;
  game.busy = true;
  showAll();
  $('overlay').innerHTML = $('hint').textContent = '';
  $('end').disabled = true;
  $('controls').hidden = !keep;
  $('wait').hidden = keep;
  $('wait').replaceChildren(el('p', { textContent: 'Growing the new turn.' }));
  for (const turn of fresh) {
    const mine = game.optimistic === turn.n;
    if (turn.author.kind === 'auto') {
      $('game').style.setProperty('--pen', penVar(1));
      $('turn-line').textContent = `${turnOf(turn.n)}: Auto`;
      $('call').textContent = turn.call ? callText(turn.call, turn.n, groundOf(turn, state())) : 'Auto is drawing.';
      $('call-state').textContent = '';
      await sleep(still() ? 0 : 500);
    } else if (keep && !turn.end) $('hint').textContent = `${turn.author.name} drew a turn.`;
    setTurns([...game.turns, turn]);
    if (turn.end) continue; // nothing new to draw
    $('paper').setAttribute('fill', groundColor(game.turns[0]));
    buildLedger();
    if (mine) stage.show(game.turns, state().territories); else await stage.play(game.turns, state().territories, turn.n);
  }
  game.optimistic = null;
  if (!keep || whoseTurn().state !== 'draw') { game.strokes = []; game.steps = []; }
  game.busy = false;
  refresh(keep);
  if (here()) await shelve(game.turns, true).catch((error) => showError(error.message));
}

// Saves a drawing that stays on this device, with a picture of it for the front page.
async function shelve(turns, picture = false) {
  if (picture) game.svg = sheet(game.turns[0].box, stage.svg(game.turns, state().territories), groundColor(game.turns[0]));
  await saved.put({ id: game.id, people: game.people.map((p) => p.name), house: house(), turns, at: turns.at(-1).at, svg: game.svg });
  $('publish').textContent = 'Saved on this device only.';
}

// A turn goes to the server, which checks it and saves it. On a shared screen the same check runs here.
async function send(turn, turns) {
  if (!here()) return api('/api/turn', turn);
  const next = [...turns, await playerTurn(turn, turns, new Date().toISOString(), growAll(turns, state()))];
  await shelve(next);
  return { turns: next, commits: [] };
}

let watch = 0;
async function trackPublish(sha, n) {
  const ticket = ++watch;
  const link = game.repo ? el('a', { href: `https://github.com/${game.repo}/commit/${sha}`, textContent: sha.slice(0, 7), target: '_blank', rel: 'noopener' }) : sha.slice(0, 7);
  const say = (text) => $('publish').replaceChildren('Saved as commit ', link, text);
  say('. Republishing the site.');
  for (const start = Date.now(); Date.now() - start < 240_000;) {
    await sleep(4000);
    if (ticket !== watch) return;
    const build = await fetch('/data/build.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
    if (build?.turns[game.id] >= n) return say('. The site now includes it.');
  }
  say('. The site is still queued to republish.');
}

async function submit(event) {
  event.preventDefault();
  const who = whoseTurn();
  if (game.busy || who.state !== 'draw' || $('submit').disabled) return;
  showError('');
  const turn = draftTurn(who), { n } = turn;
  if (!turn.line) return;
  drawDraft(); // show exactly what is being sent, even when a change came in the same frame
  game.busy = $('end').disabled = true;
  game.optimistic = n;
  $('overlay').innerHTML = '';
  $('submit').disabled = true;
  $('submit').textContent = 'Saving your turn';
  try {
    turn.sig = await sign(who.player.keys, turn);
    if (here() && n === 1) navigator.storage?.persist?.().catch(() => {}); // asks the browser not to clear it by itself
    const { turns, commits } = await send(turn, game.turns);
    if (turn.texture) drafts.set(who.player.slot, null);
    commits.forEach((sha, i) => game.commits.set(n + i, sha));
    if (!here()) {
      history.replaceState(null, '', `/?g=${game.id}`);
      trackPublish(commits.at(-1), turns.length);
    }
    await receive(turns);
  } catch (error) {
    game.busy = $('end').disabled = false;
    game.optimistic = null;
    const beaten = error.status === 409 && house().play === 'open';
    showError(beaten ? '' : error.message);
    if (error.status === 409) await sync().catch(() => {});
    drawDraft();
    if (beaten && whoseTurn().state === 'draw') showError('Someone drew at the same moment. Your lines are still here, so play them again.');
  }
}

// ---------- finishing early ----------
function endText() {
  const left = others(), unplayed = game.strokes.length ? ' What you have not played is left out.' : '', stays = `It stays as it is now, with ${count(drawnIn(game.turns).length)}. Nobody can add to it after that.`;
  $('end-title').textContent = left.length ? 'Ask to finish this drawing?' : here() && !house().end ? 'Does everyone want to finish?' : 'Finish this drawing now?';
  $('end-text').textContent = left.length ? `${and(left)} can agree, or draw on to carry on with it.${unplayed}` : stays + unplayed;
  $('end-yes').textContent = left.length ? 'Ask to finish' : 'Finish drawing';
}
function askEnd() {
  if (game.busy || !finishers().length) return;
  endText();
  $('end-error').textContent = '';
  $('end-ask').showModal();
}

async function endDrawing() {
  const list = finishers();
  if (game.busy || !list.length) return;
  let turns = game.turns, answer;
  game.busy = $('end-yes').disabled = $('end-no').disabled = true;
  $('end-error').textContent = '';
  $('end-yes').textContent = 'Saving';
  try {
    for (const { player, name, seat } of list) {
      const v = turns[0].v, turn = { v, game: game.id, mode: game.mode, n: turns.length + 1, prev: turns.at(-1).hash, author: { name, key: player.key }, box: null, fill: null, line: null, ...(v > 5 ? { house: null, more: null, seat } : {}), end: 1 };
      turn.sig = await sign(player.keys, turn);
      answer = await send(turn, turns);
      turns = answer.turns;
      if (!here()) { game.commits.set(turn.n, answer.commits[0]); trackPublish(answer.commits[0], turns.length); }
    }
    $('end-ask').close();
    showError('');
    game.busy = false;
    await receive(turns);
  } catch (error) {
    game.busy = false;
    $('end-error').textContent = error.message;
    if (turns.length > game.turns.length) await receive(turns);
    if (error.status === 409) await sync().catch(() => {});
    if (finishers().length) endText();
  }
  $('end-yes').disabled = $('end-no').disabled = false;
}

async function sync() {
  const { turns } = await api(`/api/game?id=${game.id}`);
  if (!game.busy && !game.drawing) await receive(turns);
}

async function replay() {
  if (game.busy) return;
  game.busy = true;
  $('replay').disabled = true;
  showAll();
  $('overlay').innerHTML = '';
  if (game.first) {
    const parts = [...$('layers').children];
    $('layers').replaceChildren();
    for (const part of parts) { $('layers').append(part); await sleep(350); }
  } else {
    stage.clear();
    for (const { n } of drawnIn(game.turns)) { await stage.play(game.turns, state().territories, n); await sleep(still() ? 350 : 120); }
  }
  game.busy = false;
  buildLedger();
  drawDraft();
}

// The drawing's turns flow around each other. The turn under way waits, exactly as it is, until this is closed.
let motion = null;
async function animate() {
  if (game.busy || game.first || !game.turns.length) return;
  game.busy = true;
  showAll();
  $('overlay').innerHTML = '';
  const call = $('call').textContent, turns = drawnIn(game.turns);
  stage.show(game.turns, state().territories); // without the line that has not been played
  $('replay').disabled = $('download').disabled = $('animate').disabled = true;
  $('game').classList.add('moving');
  $('motion').hidden = false;
  $('call').textContent = 'The drawing in motion';
  let stopped = false;
  const stop = (problem = '') => {
    stopped = true;
    motion?.close();
    motion = null;
    $('motion').hidden = true;
    $('game').classList.remove('moving');
    $('call').textContent = call;
    showError(problem);
    game.busy = false;
    buildLedger();
    $('hint').textContent = '';
    drawDraft();
  };
  $('motion-close').onclick = () => stop();
  $('turn-line').scrollIntoView({ block: 'nearest' });
  try {
    const { setInMotion } = await import('./motion.js');
    if (stopped) return;
    motion = setInMotion({ turns, sheet: $('sheet'), say: (text) => { $('hint').textContent = text; }, onFail: stop });
  } catch { if (!stopped) stop('The motion did not load. Check your connection and try again.'); }
}

function download() {
  const svg = game.first ? game.first.renderSvg(game.turns) : renderDrawing(game.turns, 'c', state());
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  el('a', { href: url, download: `countershape-${game.id}.svg` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A saved drawing appears one territory at a time while it is worked out. From the gallery it is
// played turn by turn, as it was drawn, until it ends or someone skips ahead.
async function open(turns, watch = false) {
  game.mode = turns[0].mode;
  if (turns[0].v === 1) {
    game.first = await import('./first.js');
    game.turns = turns;
    $('paper').setAttribute('fill', '#fdfdfb');
    $('layers').innerHTML = game.first.layers(turns);
  } else {
    $('paper').setAttribute('fill', groundColor(turns[0]));
    let skipped = !watch;
    if (watch) {
      const skip = el('button', { type: 'button', textContent: 'Skip to the end' });
      skip.addEventListener('click', () => { skipped = true; skip.disabled = true; stage.hurry(); });
      $('wait').replaceChildren(el('div', { className: 'row' }, skip));
      $('wait').hidden = false;
      $('call').textContent = 'How this drawing grew';
      game.busy = true;
    }
    for (const turn of turns) {
      while (!skipped && document.hidden) await sleep(500);
      setTurns(turns.slice(0, turn.n));
      if (skipped || turn.end) {
        stage.show(turns, state().territories);
        await frame();
        continue;
      }
      $('game').style.setProperty('--pen', penVar(seatIn(turn)));
      $('turn-line').textContent = `Turn ${nth(turn.n, turns)} of ${drawnIn(turns).length}: ${turn.author.name}`;
      buildLedger();
      $('replay').disabled = $('download').disabled = $('animate').disabled = true;
      await stage.play(turns, state().territories, turn.n);
      if (!skipped) await sleep(still() ? 350 : 300);
    }
    stage.hurry(false);
    game.busy = false;
  }
  (game.first?.audit ?? checkChain)(turns).then((problem) => { if (problem) showError(`This drawing’s record does not check out: ${problem}.`); });
}

// ---------- full screen ----------
// The drawing takes the whole screen and the options move into a drawer. It is a matter of layout only,
// so it also works where a page may not hide the browser's own bars, as on an iPhone.
function bindFull() {
  const box = $('game'), controls = $('controls');
  let native = false;
  const set = (on) => {
    box.classList.toggle('full', on);
    $('full').setAttribute('aria-pressed', on);
    $('full').title = $('full').ariaLabel = on ? 'Leave full screen' : 'Full screen';
    localStorage.setItem('full', on ? '1' : '');
  };
  set(Boolean(localStorage.getItem('full')));
  $('full').addEventListener('click', async () => {
    const on = !box.classList.contains('full');
    set(on);
    if (!on) { native = false; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); return; }
    try { await document.documentElement.requestFullscreen(); native = true; } catch { /* the layout alone will do */ }
  });
  document.addEventListener('fullscreenchange', () => { if (native && !document.fullscreenElement) { native = false; set(false); } });

  const tabs = [...$('tabs').querySelectorAll('[value]')];
  const fold = (shut) => { controls.classList.toggle('shut', shut); $('fold').setAttribute('aria-expanded', !shut); $('fold').ariaLabel = shut ? 'Show options' : 'Hide options'; };
  const pick = (value) => { controls.dataset.tab = value; tabs.forEach((b) => b.setAttribute('aria-pressed', b.value === value)); $('options').scrollTop = 0; };
  let from = null, swiped = false;
  $('tabs').addEventListener('pointerdown', (e) => { from = e.clientY; swiped = false; });
  $('tabs').addEventListener('pointermove', (e) => { if (from !== null && Math.abs(e.clientY - from) > 24) { fold(e.clientY > from); from = null; swiped = true; } });
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { from = null; });
  tabs.forEach((b) => b.addEventListener('click', () => {
    if (swiped) return;
    const same = controls.dataset.tab === b.value, shut = controls.classList.contains('shut');
    pick(b.value);
    fold(same && !shut);
  }));
  $('fold').addEventListener('click', () => { if (!swiped) fold(!controls.classList.contains('shut')); });
  pick('pattern');
}

async function play(params) {
  $('game').hidden = false;
  bindFull();
  stage = makeStage($('layers'), 'game');
  const sorry = (message) => {
    $('call').textContent = message;
    $('controls').hidden = true;
    $('wait').replaceChildren(el('a', { href: '/', textContent: 'Start a new drawing' }));
    $('wait').hidden = false;
  };
  if (params.has('here')) {
    const record = await saved.get(params.get('here')).catch(() => null);
    if (!record) return sorry('This drawing is not on this device. Drawings made on one screen stay where they were made.');
    Object.assign(game, { id: record.id, mode: 'here', house: record.house, svg: record.svg });
    game.people = await Promise.all(record.people.map(async (name, seat) => ({ ...(await identity(`here:${record.id}:${seat}`)), name })));
    if (record.turns.length) await open(record.turns);
    game.who = drawnIn(record.turns).at(-1)?.seat ?? 0;
  } else {
    game.id = params.get('g');
    game.me = await identity('me');
    if (localStorage.getItem(`guest:${game.id}`)) game.guest = await identity(`guest:${game.id}`);
    const fresh = params.get('new');
    if (fresh) {
      if (!names.get('me')) return location.replace('/');
      game.mode = fresh === 'duo' ? 'duo' : 'auto';
      game.house = readHouse(params.get('house'), game.mode);
    }
    try {
      const { turns } = await api(`/api/game?id=${game.id}`);
      const watch = params.has('watch');
      if (watch) history.replaceState(null, '', `/?g=${game.id}`); // a reload or a shared link opens it at once
      await open(turns, watch);
    } catch (error) {
      if (!(fresh && error.status === 404)) return sorry(error.message);
    }
  }
  bindCanvas();
  bindMaker();
  $('controls').addEventListener('submit', submit);
  $('undo').addEventListener('click', () => { if (game.busy) return; game.strokes = game.strokes.slice(0, -1); drawDraft(); });
  $('invite').addEventListener('click', () => { if (game.busy) return; localStorage.removeItem(`alone:${game.id}`); refresh(true); });
  $('end').addEventListener('click', askEnd);
  $('end-yes').addEventListener('click', endDrawing);
  $('end-no').addEventListener('click', () => $('end-ask').close());
  $('replay').addEventListener('click', replay);
  $('animate').addEventListener('click', animate);
  $('download').addEventListener('click', download);
  refresh();
  if (here()) return;
  for (let round = 0; ; round++) {
    await sleep(4000);
    const { state } = whoseTurn();
    if (state === 'done') return;
    // The other player may finish the drawing on your turn, so a shared game is checked then too, less often. In open play they may draw at any time.
    const mine = state === 'draw' && game.mode === 'duo' && !game.guest && game.turns.length && (house().play === 'open' || round % 4 === 0);
    if ((mine || ['wait', 'invite', 'watch'].includes(state)) && !game.busy && !game.drawing && !document.hidden) await sync().catch(() => {});
  }
}

const params = new URLSearchParams(location.search);
fetch('/data/build.json').then((r) => r.json()).then(({ repo }) => {
  if (!repo) return;
  game.repo = repo;
  Object.assign($('repo'), { href: `https://github.com/${repo}/commits/main`, hidden: false });
  if (game.turns.length) buildLedger();
}).catch(() => {});
if (params.has('g') || params.has('here')) play(params); else home();
