import { HP, targetAt, type Target } from './scanner';
import { removeTargets, restorePage, stopSiege } from './siege';
import { loadStats, recordSiegeStart, updateStats } from './stats';
import { drawTank, type TankPose } from './tank-vehicle';
import tankCss from './tank.css?inline';

type Point = { x: number; y: number };
type Bullet = Point & { vx: number; vy: number; life: number };
type Impact = Point & { life: number; hp: number; target: Element };
type HealthBadge = { element: HTMLElement; expires: number };

type Game = {
  host: HTMLElement;
  field: HTMLElement;
  previousFocus: Element | null;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scoreLabel: HTMLElement;
  hitLabel: HTMLElement;
  healthLayer: HTMLElement;
  abort: AbortController;
  keys: Set<string>;
  tank: TankPose;
  aim: Point | null;
  bullets: Bullet[];
  impacts: Impact[];
  health: WeakMap<Element, number>;
  healthBadges: Map<Element, HealthBadge>;
  firing: boolean;
  cooldown: number;
  scrollRemainder: number;
  score: number;
  best: number;
  dpr: number;
  frame: number;
  lastFrame: number;
};

const DRIVE_SPEED = 245;
const SHOT_SPEED = 780;
const SHOT_DELAY = .18;
const DAMAGE = 10;
const EDGE_ZONE = .20;
const HELP = 'WASD / arrows · Aim and fire with mouse · R restore · Esc exit';
const KEY_CODES: Record<string, string> = { KeyW:'w', KeyA:'a', KeyS:'s', KeyD:'d', KeyR:'r' };
const MOVEMENT = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowleft', 'arrowdown', 'arrowright']);
const clamp = (value: number, lower: number, upper: number) => Math.min(Math.max(value, lower), upper);

let game: Game | null = null;

window.addEventListener('keydown', onKey, true);
window.addEventListener('keyup', onKey, true);

export const isTankMode = () => game !== null;

function button(text: string, action: () => void) {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = text;
  control.addEventListener('click', action);
  return control;
}

export function startTank() {
  if (game) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  stopSiege();

  const host = document.createElement('site-siege-tank');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = tankCss;
  const field = document.createElement('div');
  field.className = 'field';
  field.tabIndex = -1;
  field.setAttribute('aria-label', 'Site Siege Tank controls');
  const hud = document.createElement('div');
  hud.className = 'hud';
  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = 'SIEGE TANK';
  const scoreLabel = document.createElement('span');
  scoreLabel.className = 'score';
  const hitLabel = document.createElement('span');
  hitLabel.className = 'hit';
  hitLabel.setAttribute('role', 'status');
  const healthLayer = document.createElement('div');
  healthLayer.className = 'target-health';
  healthLayer.setAttribute('aria-hidden', 'true');
  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.textContent = HELP;
  hud.append(title, scoreLabel, hitLabel, button('Restore', restoreTank), button('Exit', stopTank));
  root.append(style, field, canvas, healthLayer, hud, hint);
  document.documentElement.append(host);

  const active: Game = {
    host, field, previousFocus: document.activeElement, canvas, ctx, scoreLabel, hitLabel, healthLayer,
    abort: new AbortController(), keys: new Set(),
    tank: { x: innerWidth / 2, y: innerHeight * .56, heading: -Math.PI / 2, aim: -Math.PI / 2, tread: 0, muzzle: 0 },
    aim: null, bullets: [], impacts: [], health: new WeakMap(), healthBadges: new Map(), firing: false, cooldown: 0,
    scrollRemainder: 0, score: 0, best: 0, dpr: 1, frame: 0, lastFrame: 0,
  };
  game = active;
  resize(active);
  field.focus({ preventScroll: true });
  updateHud(active);
  void recordSiegeStart(location.host);
  void loadStats(location.host).then((stats) => {
    if (game !== active) return;
    active.best = Math.max(active.best, stats.bestTankScore ?? 0);
    updateHud(active);
  });

  const options = { signal: active.abort.signal };
  const updateAim = (event: PointerEvent) => { active.aim = { x: event.clientX, y: event.clientY }; };
  field.addEventListener('pointermove', updateAim, options);
  field.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    field.focus({ preventScroll: true });
    field.setPointerCapture(event.pointerId);
    updateAim(event);
    active.firing = true;
    if (active.cooldown <= 0) fire(active);
  }, options);
  const release = () => { active.firing = false; };
  field.addEventListener('pointerup', release, options);
  field.addEventListener('pointercancel', release, options);
  field.addEventListener('lostpointercapture', release, options);
  field.addEventListener('contextmenu', (event) => event.preventDefault(), options);
  window.addEventListener('resize', () => resize(active), options);
  window.addEventListener('focus', () => field.focus({ preventScroll: true }), options);
  window.addEventListener('blur', () => { active.keys.clear(); release(); }, options);
  active.frame = requestAnimationFrame((time) => frame(active, time));
}

export function stopTank() {
  if (!game) return;
  const { host, previousFocus, abort, frame } = game;
  const focused = document.activeElement === host;
  game = null;
  abort.abort();
  cancelAnimationFrame(frame);
  host.remove();
  if (focused && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
}

export function restoreTank() {
  restorePage();
  if (!game) return;
  game.bullets = [];
  game.impacts = [];
  game.health = new WeakMap();
  game.healthBadges.clear();
  game.healthLayer.replaceChildren();
  game.firing = false;
  game.cooldown = game.score = game.tank.muzzle = 0;
  game.keys.clear();
  updateHud(game);
  game.field.focus({ preventScroll: true });
}

function onKey(event: KeyboardEvent) {
  if (!game) return;
  const key = KEY_CODES[event.code] ?? event.key.toLowerCase();
  if (!MOVEMENT.has(key) && key !== 'escape' && key !== 'r') return;
  const released = event.type === 'keyup';
  if (released) game.keys.delete(key);
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (released) return;
  if (key === 'escape') stopTank();
  else if (key === 'r') { if (!event.repeat) restoreTank(); }
  else game.keys.add(key);
}

function resize(active: Game) {
  active.dpr = Math.min(devicePixelRatio || 1, 2);
  active.canvas.width = Math.round(innerWidth * active.dpr);
  active.canvas.height = Math.round(innerHeight * active.dpr);
  keepInView(active.tank);
}

function keepInView(tank: TankPose) {
  tank.x = clamp(tank.x, 25, Math.max(25, innerWidth - 25));
  tank.y = clamp(tank.y, 25, Math.max(25, innerHeight - 25));
}

function updateHud(active: Game, hit?: string) {
  active.scoreLabel.textContent = `Score ${active.score} · Best ${active.best}`;
  active.hitLabel.textContent = hit ?? '';
}

function updateAim(active: Game) {
  if (!active.aim) return;
  const dx = active.aim.x - active.tank.x;
  const dy = active.aim.y - active.tank.y;
  if (dx || dy) active.tank.aim = Math.atan2(dy, dx);
}

function fire(active: Game) {
  updateAim(active);
  const { tank } = active;
  const dx = Math.cos(tank.aim);
  const dy = Math.sin(tank.aim);
  const barrel = active.aim ? Math.min(40, Math.hypot(active.aim.x - tank.x, active.aim.y - tank.y)) : 40;
  active.bullets.push({ x: tank.x + dx * barrel + scrollX, y: tank.y + dy * barrel + scrollY, vx: dx * SHOT_SPEED, vy: dy * SHOT_SPEED, life: 1.65 });
  active.cooldown = SHOT_DELAY;
  tank.muzzle = 1;
}

function move(active: Game, dt: number) {
  const { keys, tank } = active;
  const x = Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
  const y = Number(keys.has('s') || keys.has('arrowdown')) - Number(keys.has('w') || keys.has('arrowup'));
  if (!x && !y) { active.scrollRemainder = 0; return; }
  const step = DRIVE_SPEED * dt / Math.hypot(x, y);
  tank.x += x * step;
  tank.y += y * step;
  keepInView(tank);
  const heading = Math.atan2(y, x);
  const difference = heading - tank.heading;
  tank.heading += Math.atan2(Math.sin(difference), Math.cos(difference)) * (1 - Math.exp(-13 * dt));
  tank.tread = (tank.tread + step * .7) % 100;

  const depth = innerHeight * EDGE_ZONE;
  const edge = y < 0 ? depth - tank.y : tank.y - (innerHeight - depth);
  if (!y || edge <= 0) { active.scrollRemainder = 0; return; }
  active.scrollRemainder += y * (150 + 520 * clamp(edge / depth, 0, 1)) * dt;
  const scroll = Math.trunc(active.scrollRemainder);
  if (!scroll) return;
  window.scrollBy({ top: scroll, behavior: 'instant' });
  active.scrollRemainder -= scroll;
}

function damage(active: Game, target: Target, point: Point) {
  const maxHp = HP[target.kind];
  const hp = Math.max(0, (active.health.get(target.el) ?? maxHp) - DAMAGE);
  active.health.set(target.el, hp);
  active.impacts.push({ ...point, life: .35, hp, target: target.el });
  showHealth(active, target.el, hp, maxHp);
  if (hp > 0) {
    updateHud(active, `${target.kind.toUpperCase()} ${hp}/${maxHp} HP`);
    return;
  }
  if (!removeTargets([target], 'tank')) return;
  active.score += maxHp;
  active.best = Math.max(active.best, active.score);
  const best = active.best;
  void updateStats(location.host, (stats) => ({ ...stats, bestTankScore: Math.max(stats.bestTankScore ?? 0, best) }));
  updateHud(active, `${target.kind.toUpperCase()} DOWN · +${maxHp}`);
}

function showHealth(active: Game, target: Element, hp: number, maxHp: number) {
  let badge = active.healthBadges.get(target);
  if (!badge) {
    const element = document.createElement('div');
    element.className = 'target-hp';
    const label = document.createElement('span');
    const bar = document.createElement('span');
    bar.className = 'target-hp__bar';
    element.append(label, bar);
    active.healthLayer.append(element);
    badge = { element, expires: 0 };
  }
  const fraction = hp / maxHp;
  badge.element.firstElementChild!.textContent = `${hp}/${maxHp} HP`;
  badge.element.style.setProperty('--remaining', String(fraction));
  badge.element.dataset.level = fraction > .5 ? 'high' : fraction > .25 ? 'medium' : 'low';
  badge.expires = performance.now() + (hp === 0 ? 1050 : 3600);
  active.healthBadges.delete(target);
  active.healthBadges.set(target, badge);
  if (active.healthBadges.size > 6) {
    const [oldTarget, oldBadge] = active.healthBadges.entries().next().value!;
    oldBadge.element.remove();
    active.healthBadges.delete(oldTarget);
  }
}

function positionHealthBadges(active: Game, time: number) {
  for (const [target, { element, expires }] of active.healthBadges) {
    if (time >= expires || !target.isConnected) {
      element.remove();
      active.healthBadges.delete(target);
      continue;
    }
    const { left, right, top, bottom, width, height } = target.getBoundingClientRect();
    element.hidden = !width || !height || right <= 0 || left >= innerWidth || bottom <= 0 || top >= innerHeight;
    if (element.hidden) continue;
    const x = clamp((Math.max(0, left) + Math.min(innerWidth, right)) / 2, 45, Math.max(45, innerWidth - 45));
    const y = top > 76 ? top - 7 : clamp(top + 43, 76, Math.max(76, innerHeight - 8));
    element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
  }
}

function updateBullets(active: Game, dt: number) {
  for (let i = active.bullets.length - 1; i >= 0; i--) {
    const bullet = active.bullets[i];
    const dx = bullet.vx * dt;
    const dy = bullet.vy * dt;
    // Sample the whole path, including the first point, so small buttons and links can be hit.
    const samples = Math.ceil(Math.hypot(dx, dy) / 5);
    let hit = false;
    for (let segment = 0; segment <= samples; segment++) {
      const point = { x: bullet.x + dx * segment / samples, y: bullet.y + dy * segment / samples };
      const cx = point.x - scrollX;
      const cy = point.y - scrollY;
      if (cx < 0 || cx >= innerWidth || cy < 0 || cy >= innerHeight) continue;
      const target = targetAt(cx, cy, active.host);
      if (!target) continue;
      damage(active, target, point);
      hit = true;
      break;
    }
    bullet.x += dx;
    bullet.y += dy;
    bullet.life -= dt;
    if (hit || bullet.life <= 0 || bullet.x < scrollX - 40 || bullet.y < scrollY - 40
      || bullet.x > scrollX + innerWidth + 40 || bullet.y > scrollY + innerHeight + 40) active.bullets.splice(i, 1);
  }
}

function draw(active: Game) {
  const { ctx, dpr, canvas, tank, aim } = active;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(dpr, dpr);

  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#ffba56';
  for (const bullet of active.bullets) {
    const x = bullet.x - scrollX;
    const y = bullet.y - scrollY;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - bullet.vx * .021, y - bullet.vy * .021);
    ctx.stroke();
  }
  for (const impact of active.impacts) {
    const x = impact.x - scrollX;
    const y = impact.y - scrollY;
    const age = 1 - impact.life / .35;
    ctx.globalAlpha = 1 - age;
    ctx.strokeStyle = impact.hp ? '#ffc264' : '#ff9960';
    ctx.beginPath();
    ctx.arc(x, y, 4 + age * (impact.hp ? 19 : 44), 0, 2 * Math.PI);
    ctx.stroke();
    if (impact.hp && impact.target.isConnected) {
      const rect = impact.target.getBoundingClientRect();
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rect.left, rect.top, rect.width, rect.height);
    }
  }
  ctx.globalAlpha = 1;
  drawTank(ctx, tank);

  if (!aim) return;
  ctx.beginPath();
  ctx.arc(aim.x, aim.y, 8, 0, Math.PI * 2);
  ctx.moveTo(aim.x - 12, aim.y);
  ctx.lineTo(aim.x - 4, aim.y);
  ctx.moveTo(aim.x + 4, aim.y);
  ctx.lineTo(aim.x + 12, aim.y);
  ctx.moveTo(aim.x, aim.y - 12);
  ctx.lineTo(aim.x, aim.y - 4);
  ctx.moveTo(aim.x, aim.y + 4);
  ctx.lineTo(aim.x, aim.y + 12);
  ctx.strokeStyle = '#2c1c13';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = '#ffe4a3';
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function frame(active: Game, time: number) {
  const dt = active.lastFrame ? Math.min((time - active.lastFrame) / 1000, .04) : 0;
  active.lastFrame = time;
  if (dt > 0) {
    move(active, dt);
    updateAim(active);
    active.cooldown = Math.max(0, active.cooldown - dt);
    active.tank.muzzle = Math.max(0, active.tank.muzzle - dt * 13);
    if (active.firing && active.cooldown <= 0) fire(active);
    updateBullets(active, dt);
    for (const impact of active.impacts) impact.life -= dt;
    active.impacts = active.impacts.filter(({ life }) => life > 0);
  }
  positionHealthBadges(active, time);
  draw(active);
  active.frame = requestAnimationFrame((next) => frame(active, next));
}
