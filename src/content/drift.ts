import { drawCar } from './drift-car';
import { clamp, closedLoop, containsPoint, distance, drive, newCar, type Car, type Point, type TrailPoint } from './drift-physics';
import { allTargets, isVisible, type Target } from './scanner';
import { getState, removeTargets, restorePage, stopSiege } from './siege';
import { recordSiegeStart } from './stats';
import driftCss from './drift.css?inline';

const STEP = 1 / 120;
const DRIVING = new Set(['w','a','s','d','arrowup','arrowleft','arrowdown','arrowright',' ','shiftleft','shiftright','shift']);
const KEY_CODES: Record<string, string> = { KeyW:'w',KeyA:'a',KeyS:'s',KeyD:'d',KeyR:'r',Space:' ' };
const HELP = 'WASD / arrows · Space or Shift to drift · R to restore · Esc to exit';
const FIRST_LOOP = 'Hold W + D + Space together to circle the highlighted target.';

type VisibleTarget = Target & { rect: DOMRect; center: Point };
type Cut = { element: HTMLElement; outline: Point[]; activeUntil: number };

type Session = {
  host: HTMLElement; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; cuts: HTMLElement;
  shield: HTMLElement; previousFocus: Element | null;
  speed: HTMLElement; points: HTMLElement; hint: HTMLElement; abort: AbortController;
  car: Car; keys: Set<string>; trail: TrailPoint[]; holes: Cut[]; guide: Point | null;
  scale: number; dpr: number; frame: number; lastTime: number; accumulator: number;
  quiet: number; cooldown: number; statusUntil: number; moving: boolean; speedLabel: string;
};

let session: Session | null = null;

// Register before the page installs its shortcuts. The listeners only take over while Drift is open.
window.addEventListener('keydown', onKey, true);
window.addEventListener('keyup', onKey, true);

export const isDriftingMode = () => session !== null;

function visibleTargets(): VisibleTarget[] {
  return allTargets().flatMap((target) => {
    const rect = target.el.getBoundingClientRect();
    const center = { x: rect.x + rect.width/2, y: rect.y + rect.height/2 };
    if (rect.width < 18 || rect.height < 12 || rect.width*rect.height > innerWidth*innerHeight*.72
      || center.x < 0 || center.x > innerWidth || center.y < 0 || center.y > innerHeight) return [];
    return [{ ...target, rect, center }];
  });
}

function placeCar(game: Session) {
  const { scale } = game;
  const middle = { x: innerWidth*.54, y: innerHeight*.54 };
  const pad = 131*scale;
  const choices = visibleTargets().filter(({ center }) => center.x >= pad && center.x <= innerWidth-pad
    && center.y >= pad && center.y <= innerHeight-pad);
  const preferred = choices.filter(({ kind }) => kind === 'image' || kind === 'media');
  const candidate = (preferred.length ? preferred : choices).sort((a,b) => distance(a.center,middle)-distance(b.center,middle))[0];
  game.guide = candidate?.center ?? null;
  const point = game.guide ?? middle;
  game.car = newCar(point.x/scale - 106, point.y/scale + 44);
  game.trail = [];
  game.moving = false;
  game.quiet = 0;
  game.cooldown = 0;
  game.statusUntil = 0;
  game.hint.textContent = game.guide ? FIRST_LOOP : HELP;
}

function makeButton(text: string, action: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  button.addEventListener('click',action);
  return button;
}

export function startDrift() {
  if (session) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  stopSiege();
  const host = document.createElement('site-siege-drift');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = driftCss;
  const shield = document.createElement('div');
  shield.className = 'shield';
  shield.tabIndex = -1;
  shield.setAttribute('aria-label','Site Siege Drift controls');
  shield.addEventListener('contextmenu',(event) => event.preventDefault());
  const cuts = document.createElement('div');
  cuts.className = 'cuts';
  const hud = document.createElement('div');
  hud.className = 'hud';
  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = 'SIEGE DRIFT';
  const speed = document.createElement('span');
  speed.className = 'readout';
  const points = document.createElement('span');
  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.setAttribute('role','status');
  hud.append(title,speed,points,makeButton('Restore',restoreDrift),makeButton('Exit',stopDrift));
  root.append(style,shield,cuts,canvas,hud,hint);
  document.documentElement.append(host);
  const game: Session = {
    host,canvas,ctx,cuts,shield,previousFocus:document.activeElement,speed,points,hint,abort: new AbortController(),car: newCar(22,22),keys:new Set(),trail:[],holes:[],
    guide:null,scale:1,dpr:1,frame:0,lastTime:0,accumulator:0,quiet:0,cooldown:0,statusUntil:0,moving:false,speedLabel:'',
  };
  session = game;
  recordSiegeStart(location.host);
  resize(game);
  placeCar(game);
  updatePoints(game);
  focusDrive(game);

  const options = { capture: true, signal: game.abort.signal };
  window.addEventListener('focus', () => focusDrive(game), { signal:game.abort.signal });
  window.addEventListener('blur', () => game.keys.clear(), options);
  shield.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    focusDrive(game);
  }, options);
  window.addEventListener('resize', () => {
    resize(game);
    clearCuts(game);
    placeCar(game);
  }, options);
  window.addEventListener('scroll', () => {
    if (!game.moving && !game.holes.length) { game.guide = null; game.hint.textContent = HELP; }
    game.trail = [];
    clearCuts(game);
  }, options);
  game.frame = requestAnimationFrame((time) => drawFrame(game,time));
}

export function stopDrift() {
  if (!session) return;
  const { abort,frame,host,previousFocus } = session;
  const hadFocus = document.activeElement === host;
  abort.abort();
  cancelAnimationFrame(frame);
  host.remove();
  session = null;
  if (hadFocus && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll:true });
}

export function restoreDrift() {
  restorePage();
  if (!session) return;
  session.keys.clear();
  clearCuts(session);
  placeCar(session);
  updatePoints(session);
  focusDrive(session);
}

function focusDrive(game: Session) {
  if (session === game) game.shield.focus({ preventScroll:true });
}

function clearCuts(game: Session) {
  game.cuts.replaceChildren();
  game.holes = [];
}

function resize(game: Session) {
  game.dpr = Math.min(devicePixelRatio || 1, 2);
  game.scale = clamp(Math.min(innerWidth,innerHeight)/710,.5,1.35);
  game.canvas.width = Math.round(innerWidth*game.dpr);
  game.canvas.height = Math.round(innerHeight*game.dpr);
}

function onKey(event: KeyboardEvent) {
  if (!session) return;
  const key = KEY_CODES[event.code] ?? (event.key === 'Shift' ? event.code.toLowerCase() || 'shift' : event.key.toLowerCase());
  if (key !== 'escape' && key !== 'r' && !DRIVING.has(key)) return;
  if (event.altKey || event.ctrlKey || event.metaKey) {
    if (event.type === 'keyup') session.keys.delete(key);
    return;
  }
  if (key === ' ' && event.composedPath()[0] instanceof HTMLButtonElement) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'keyup') { session.keys.delete(key); return; }
  if (key === 'escape') { stopDrift(); return; }
  if (key === 'r') { if (!event.repeat) restoreDrift(); return; }
  session.keys.add(key);
}

function updatePoints(game: Session) {
  const { score, destroyed } = getState();
  game.points.textContent = `${score} pts · ${destroyed} cut`;
}

function simulate(game: Session, time: number) {
  const { car,keys,scale } = game;
  const gas = keys.has('w') || keys.has('arrowup');
  const brake = keys.has('s') || keys.has('arrowdown');
  const steering = Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
  const handbrake = keys.has(' ') || keys.has('shiftleft') || keys.has('shiftright') || keys.has('shift');
  drive(car,{ gas,brake,steering,handbrake },STEP,innerWidth/scale,innerHeight/scale);
  const speed = Math.hypot(car.vx,car.vy);
  if (speed > 23) game.moving = true;
  const sliding = speed > 57 && Math.abs(car.slip) > .12 && (handbrake || game.trail.length > 0);
  const label = `${Math.round(speed*.57)} km/h${sliding ? ' · drift' : ''}`;
  if (label !== game.speedLabel) { game.speed.textContent = label; game.speedLabel = label; }
  if (game.cooldown > 0) { game.cooldown -= STEP; return; }
  if (!sliding) {
    game.quiet += STEP;
    if (game.quiet > .33) game.trail = [];
    return;
  }
  game.quiet = 0;
  const rear = { x: car.x - Math.cos(car.angle)*17, y: car.y - Math.sin(car.angle)*17 };
  const last = game.trail.at(-1);
  const segment = last ? distance(rear,last) : 0;
  if (last && segment < 4.5) return;
  const next = { ...rear, angle:car.angle, length:(last?.length ?? 0)+segment };
  const outline = last && closedLoop(game.trail,next);
  if (outline) {
    detach(game,outline.map((point) => ({ x: point.x*scale, y: point.y*scale })),time);
    game.guide = null;
    game.trail = [];
    game.cooldown = .45;
    return;
  }
  game.trail.push(next);
  while (game.trail.length > 360 || next.length-game.trail[0].length > 1500) game.trail.shift();
}

function pixelClip(points: Point[]) {
  return `polygon(${points.map(({ x,y }) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(',')})`;
}

// Render a harmless visual copy inside the lifted piece. The site's real nodes stay in place for Restore.
function sample(target: VisibleTarget) {
  const original = target.el instanceof HTMLImageElement ? target.el : target.el.querySelector('img');
  const url = original?.currentSrc;
  let node: HTMLElement;
  if (url && /^(https?:|data:image\/|blob:)/.test(url)) {
    const image = document.createElement('img');
    image.src = url;
    image.alt = '';
    image.style.objectFit = getComputedStyle(original!).objectFit;
    node = image;
  } else {
    node = document.createElement('div');
    node.textContent = target.el.textContent?.trim().slice(0,84) || target.kind;
  }
  const { x,y,width,height } = target.rect;
  node.className = 'sample';
  node.style.cssText += `;left:${x}px;top:${y}px;width:${width}px;height:${height}px;`;
  return node;
}

function detach(game: Session, outline: Point[], time: number) {
  const byType = { image:0, media:1, ad:2, button:3, link:4, text:5 };
  const candidates = visibleTargets().filter(({ center }) => containsPoint(outline,center)).sort((a,b) =>
    byType[a.kind] - byType[b.kind] || a.rect.width*a.rect.height - b.rect.width*b.rect.height,
  );
  const targets: VisibleTarget[] = [];
  for (const candidate of candidates) {
    if (targets.some(({ el }) => el.contains(candidate.el) || candidate.el.contains(el))) continue;
    if (candidate.el.isConnected && isVisible(candidate.el)) targets.push(candidate);
  }
  game.statusUntil = time + 3200;
  if (!targets.length) {
    game.hint.textContent = 'Loop closed. Circle the center of a page target.';
    return;
  }

  const clip = pixelClip(outline);
  const hole = document.createElement('div');
  hole.className = 'hole';
  hole.style.clipPath = clip;
  const shard = document.createElement('div');
  shard.className = 'shard';
  shard.style.clipPath = clip;
  shard.append(...targets.map(sample));
  const center = outline.reduce((sum, point) => ({ x:sum.x+point.x/outline.length, y:sum.y+point.y/outline.length }),{ x:0,y:0 });
  shard.style.transformOrigin = `${center.x}px ${center.y}px`;
  const previous = getState().score;
  const count = removeTargets(targets, 'drift');
  const earned = getState().score-previous;
  game.cuts.append(hole,shard);
  game.holes.push({ element:hole, outline, activeUntil: time+710 });
  const flight = shard.animate([
    { transform:'translate(0,0) perspective(480px) rotateX(0) rotateZ(0)', opacity:1 },
    { transform:'translate(14px,-58px) perspective(480px) rotateX(27deg) rotateZ(-9deg) scale(1.09)', opacity:1, offset:.39 },
    { transform:'translate(49px,-112px) perspective(480px) rotateX(55deg) rotateZ(-15deg) scale(.87)', opacity:0 },
  ],{ duration:matchMedia('(prefers-reduced-motion: reduce)').matches ? 180 : 1080, easing:'ease-out' });
  flight.onfinish = () => shard.remove();
  updatePoints(game);
  game.hint.textContent = `${count} ${count === 1 ? 'target' : 'targets'} cut · +${earned} pts`;
  if (game.holes.length > 18) game.holes.shift()!.element.remove();
}

function drawFrame(game: Session, time: number) {
  if (game.lastTime) game.accumulator += Math.min(.05,(time-game.lastTime)/1000);
  game.lastTime = time;
  while (game.accumulator >= STEP) {
    simulate(game,time);
    game.accumulator -= STEP;
  }
  if (game.statusUntil && time > game.statusUntil) { game.hint.textContent = HELP; game.statusUntil = 0; }
  const { ctx,dpr,canvas,scale,guide } = game;
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.scale(dpr,dpr);
  for (const { outline, activeUntil } of game.holes) {
    ctx.beginPath();
    outline.forEach(({x,y},i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.closePath();
    ctx.strokeStyle = time < activeUntil ? '#eaffae' : '#bad27c85';
    ctx.lineWidth = time < activeUntil ? 2.4 : 1.2;
    ctx.stroke();
  }
  if (guide && game.trail.length < 20) {
    ctx.beginPath();
    ctx.ellipse(guide.x,guide.y,109*scale,104*scale,0,0,Math.PI*2);
    ctx.setLineDash([6,8]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#bdf048ad';
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.scale(scale,scale);
  if (game.trail.length > 1) {
    ctx.save();
    ctx.globalAlpha = clamp(1-game.quiet/.42,0,1);
    ctx.beginPath();
    game.trail.forEach(({ x,y },i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#c9f96f56';
    ctx.stroke();
    ctx.lineWidth = 2.3;
    ctx.strokeStyle = '#e5ffa5';
    ctx.stroke();
    const { x,y } = game.trail[0];
    ctx.beginPath();
    ctx.arc(x,y,7,0,Math.PI*2);
    ctx.stroke();
    ctx.restore();
  }
  drawCar(ctx,game.car);
  game.frame = requestAnimationFrame((next) => drawFrame(game,next));
}
