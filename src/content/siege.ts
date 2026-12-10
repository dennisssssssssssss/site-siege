import type { SiegeState, TargetKind, Wallet } from '../shared/messages';
import { BLAST_RADIUS, CHAIN_CHANCE, coinsFor, loadWallet, updateWallet } from './armory';
import { loadStats, recordSiegeStart, updateStats } from './stats';
import { HP, type Target, allTargets, isVisible, targetAt } from './scanner';
import overlayCss from './overlay.css?inline';

type Styled = Element & ElementCSSInlineStyle;

// What caused a kill. Blast kills don't set off more blasts, or one click would clear the page.
type Source = 'click' | 'blast' | 'chain' | 'drone' | 'drift' | 'tank';
type Point = { x: number; y: number };

const CHAIN_RANGE = 120;
const CHAIN_DELAY = 120;
const MAX_CHAIN_DEPTH = 4;
const CHAIN_COLOR = '#ff8a3d';

const DRONE_DURATION = 15_000;
const DRONE_FIRE_RATE = 400;
const DRONE_ORBIT = 46;

const COLORS: Record<TargetKind, string> = {
  image: '#ffb547',
  media: '#b48cff',
  link: '#4da3ff',
  button: '#3ddc97',
  text: '#c3c9d6',
  ad: '#ff3b5c',
};

// Inline visibility each destroyed element had before, so Restore can put it back exactly.
const destroyed = new Map<Styled, { value: string; priority: string }>();

let active = false;
let score = 0;
let best = 0;
// Local copy of the wallet so the HUD updates instantly; every change is also saved.
let wallet: Wallet = { coins: 0, upgrades: { blastRadius: 0, chainReaction: 0 }, drones: 0 };
let host: HTMLElement | null = null;
let root: ShadowRoot | null = null;
let highlight: HTMLElement | null = null;
let hud: HTMLElement | null = null;
let cursorStyle: HTMLStyleElement | null = null;
let shieldLayer: HTMLElement | null = null;
let shieldTimer: number | undefined;
let hovered: { el: Element; kind: TargetKind } | null = null;
let targetCache: { at: number; targets: Target[] } | null = null;
let mouse: Point = { x: innerWidth / 2, y: innerHeight / 2 };
let drone: { el: HTMLElement; until: number; position: Point; timer: number; frame: number } | null = null;

export function getState(): SiegeState {
  return { active, destroyed: destroyed.size, score };
}

export function startSiege() {
  if (active) return;
  active = true;
  mountOverlay();

  recordSiegeStart(location.host);
  loadStats(location.host).then((stats) => {
    best = Math.max(best, stats.bestScore);
    renderHud();
  });
  reloadWallet();

  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('keydown', onKeyDown, true);
  for (const type of BLOCKED_EVENTS) window.addEventListener(type, onPointer, true);

  refreshShields();
  // Iframes come and go (lazy embeds, live chat), so keep the shields in sync.
  shieldTimer = window.setInterval(refreshShields, 500);
}

export function stopSiege() {
  if (!active) return;
  active = false;
  hovered = null;

  window.removeEventListener('mousemove', onMouseMove, true);
  window.removeEventListener('scroll', onScroll, true);
  window.removeEventListener('keydown', onKeyDown, true);
  for (const type of BLOCKED_EVENTS) window.removeEventListener(type, onPointer, true);
  window.clearInterval(shieldTimer);
  stopDrone();

  host?.remove();
  cursorStyle?.remove();
  host = root = highlight = hud = cursorStyle = shieldLayer = null;
}

// Called after a purchase in the popup, so a running siege sees the new upgrades.
export function reloadWallet() {
  loadWallet().then((saved) => {
    wallet = saved;
    renderHud();
  });
}

export function restorePage(): number {
  const count = destroyed.size;
  for (const [el, previous] of destroyed) {
    if (previous.value) el.style.setProperty('visibility', previous.value, previous.priority);
    else el.style.removeProperty('visibility');
  }
  destroyed.clear();
  score = 0;
  renderHud();
  return count;
}

// Events the page must not see for a target we are shooting, or links would navigate.
const BLOCKED_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick'] as const;

function onPointer(event: Event) {
  const { clientX, clientY } = event as MouseEvent;
  const target = targetAt(clientX, clientY, host);
  if (!target) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'click') destroy(target.el, target.kind);
}

function onMouseMove(event: MouseEvent) {
  mouse = { x: event.clientX, y: event.clientY };
  hovered = targetAt(event.clientX, event.clientY, host);
  updateHighlight();
}

function onScroll() {
  updateHighlight();
  refreshShields();
}

// Mouse events inside an iframe never reach this page, so during a siege each visible
// iframe gets an invisible shield on top that catches the hover and the shot instead.
function refreshShields() {
  if (!shieldLayer) return;
  const shields: HTMLElement[] = [];

  for (const frame of document.querySelectorAll('iframe')) {
    if (!isVisible(frame)) continue;
    const rect = frame.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;

    const shield = document.createElement('div');
    shield.className = 'shield';
    Object.assign(shield.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    shield.addEventListener('wheel', (e) => window.scrollBy(e.deltaX, e.deltaY), { passive: true });
    shields.push(shield);
  }
  shieldLayer.replaceChildren(...shields);
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    stopSiege();
  } else if (event.key.toLowerCase() === 'q') {
    // Swallow it either way, so the page's own Q shortcut doesn't fire mid-siege.
    event.preventDefault();
    event.stopImmediatePropagation();
    launchDrone();
  }
}

function launchDrone() {
  if (drone || wallet.drones === 0 || !root) return;
  wallet = { ...wallet, drones: wallet.drones - 1 };
  updateWallet((saved) => ({ ...saved, drones: Math.max(0, saved.drones - 1) }));

  const el = span('drone', '🤖');
  root.append(el);
  drone = {
    el,
    until: performance.now() + DRONE_DURATION,
    position: { ...mouse },
    timer: window.setInterval(droneShoot, DRONE_FIRE_RATE),
    frame: requestAnimationFrame(droneOrbit),
  };
  renderHud();
}

function droneOrbit(now: number) {
  if (!drone) return;
  const angle = now / 300;
  drone.position = { x: mouse.x + Math.cos(angle) * DRONE_ORBIT, y: mouse.y + Math.sin(angle) * DRONE_ORBIT };
  drone.el.style.left = `${drone.position.x}px`;
  drone.el.style.top = `${drone.position.y}px`;
  drone.frame = requestAnimationFrame(droneOrbit);
}

function droneShoot() {
  if (!drone) return;
  if (performance.now() >= drone.until) {
    stopDrone();
    renderHud();
    return;
  }

  let nearest: { target: Target; center: Point; distance: number } | null = null;
  for (const target of liveTargets()) {
    const center = centerOf(target.el.getBoundingClientRect());
    const d = distance(center, drone.position);
    if (!nearest || d < nearest.distance) nearest = { target, center, distance: d };
  }
  if (nearest) {
    spark(drone.position, nearest.center, 'laser');
    destroy(nearest.target.el, nearest.target.kind, 'drone');
  }
  renderHud();
}

function stopDrone() {
  if (!drone) return;
  window.clearInterval(drone.timer);
  cancelAnimationFrame(drone.frame);
  drone.el.remove();
  drone = null;
}

const centerOf = (rect: DOMRect): Point => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

// Targets still standing on screen. The full page scan is cached for a moment because
// blasts and chains ask for it many times in a row.
function liveTargets(): Target[] {
  if (!targetCache || performance.now() - targetCache.at > 600) {
    targetCache = { at: performance.now(), targets: allTargets() };
  }
  return targetCache.targets.filter(({ el }) => {
    if (destroyed.has(el as Styled) || !el.isConnected || !isVisible(el)) return false;
    const rect = el.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
  });
}

function aftershock(center: Point, source: Source, depth: number) {
  if (source === 'blast') return;
  const radius = BLAST_RADIUS[wallet.upgrades.blastRadius];
  if (radius) blast(center, radius);

  const chance = CHAIN_CHANCE[wallet.upgrades.chainReaction];
  if (depth < MAX_CHAIN_DEPTH && Math.random() < chance) {
    window.setTimeout(() => chain(center, depth + 1), CHAIN_DELAY);
  }
}

function chain(from: Point, depth: number) {
  if (!active) return;
  let nearest: { target: Target; center: Point; distance: number } | null = null;
  for (const target of liveTargets()) {
    const center = centerOf(target.el.getBoundingClientRect());
    const d = distance(center, from);
    if (d <= CHAIN_RANGE && (!nearest || d < nearest.distance)) nearest = { target, center, distance: d };
  }
  if (!nearest) return;

  spark(from, nearest.center);
  destroy(nearest.target.el, nearest.target.kind, 'chain', depth);
}

function blast(center: Point, radius: number) {
  shockwave(center, radius);
  for (const target of liveTargets()) {
    if (distance(centerOf(target.el.getBoundingClientRect()), center) <= radius) {
      destroy(target.el, target.kind, 'blast');
    }
  }
}

function destroy(el: Element, kind: TargetKind, source: Source = 'click', depth = 0) {
  const styled = el as Styled;
  const rect = el.getBoundingClientRect();

  destroyed.set(styled, {
    value: styled.style.getPropertyValue('visibility'),
    priority: styled.style.getPropertyPriority('visibility'),
  });
  styled.style.setProperty('visibility', 'hidden', 'important');

  score += HP[kind];
  best = Math.max(best, score);
  const scoreAfterKill = score;
  updateStats(location.host, (stats) => ({
    ...stats,
    destroyed: stats.destroyed + 1,
    bestScore: Math.max(stats.bestScore, scoreAfterKill),
  }));

  const coins = coinsFor(kind);
  wallet = { ...wallet, coins: wallet.coins + coins };
  updateWallet((saved) => ({ ...saved, coins: saved.coins + coins }));

  if (source === 'drift' || source === 'tank') return;
  hovered = null;
  updateHighlight();
  refreshShields();
  renderHud();
  explode(rect, kind, source === 'chain' ? CHAIN_COLOR : COLORS[kind]);
  aftershock(centerOf(rect), source, depth);
}

export function removeTargets(targets: Target[], mode: 'drift' | 'tank') {
  const before = destroyed.size;
  for (const { el,kind } of targets) {
    if (el.isConnected && !destroyed.has(el as Styled) && isVisible(el)) destroy(el,kind,mode);
  }
  return destroyed.size - before;
}

function mountOverlay() {
  host = document.createElement('site-siege-root');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  root = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = overlayCss;

  highlight = document.createElement('div');
  highlight.className = 'highlight';
  highlight.append(document.createElement('span'));
  highlight.firstElementChild!.className = 'tag';

  hud = document.createElement('div');
  hud.className = 'hud';

  shieldLayer = document.createElement('div');

  root.append(style, shieldLayer, highlight, hud);
  document.documentElement.append(host);

  cursorStyle = document.createElement('style');
  cursorStyle.textContent = '* { cursor: crosshair !important; }';
  document.head.append(cursorStyle);

  renderHud();
}

function updateHighlight() {
  if (!highlight) return;
  if (!hovered || !hovered.el.isConnected) {
    highlight.style.display = 'none';
    return;
  }

  const rect = hovered.el.getBoundingClientRect();
  Object.assign(highlight.style, {
    display: 'block',
    left: `${rect.left - 3}px`,
    top: `${rect.top - 3}px`,
    width: `${rect.width + 6}px`,
    height: `${rect.height + 6}px`,
  });
  highlight.style.setProperty('--color', COLORS[hovered.kind]);
  highlight.firstElementChild!.textContent = `${hovered.kind.toUpperCase()} · ${HP[hovered.kind]} HP`;
}

function renderHud() {
  if (!hud) return;
  hud.replaceChildren(
    span('title', 'SITE SIEGE'),
    span('', `Score ${score}`),
    span(score > 0 && score >= best ? 'record' : '', `Best ${best}`),
    span('', `Destroyed ${destroyed.size}`),
    span('coins', `🪙 ${wallet.coins.toLocaleString()}`),
    drone
      ? span('drone-status', `🤖 ${Math.ceil((drone.until - performance.now()) / 1000)}s`)
      : span(wallet.drones ? 'drone-status' : 'hint', `Q Drone ×${wallet.drones}`),
    span('hint', 'ESC to exit'),
  );
}

function span(className: string, text: string) {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

function explode(rect: DOMRect, kind: TargetKind, color: string) {
  if (!root) return;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  const ring = document.createElement('div');
  ring.className = 'ring';
  Object.assign(ring.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    borderColor: color,
  });
  root.append(ring);
  ring.animate(
    [
      { transform: 'scale(1)', opacity: 1 },
      { transform: 'scale(1.25)', opacity: 0 },
    ],
    { duration: 350, easing: 'ease-out' },
  ).onfinish = () => ring.remove();

  const spread = Math.min(160, 40 + Math.max(rect.width, rect.height) / 2);
  for (let i = 0; i < 16; i++) {
    const particle = document.createElement('div');
    particle.className = 'particle';
    Object.assign(particle.style, { left: `${cx}px`, top: `${cy}px`, background: color });
    root.append(particle);

    const angle = Math.random() * Math.PI * 2;
    const distance = spread * (0.5 + Math.random() * 0.5);
    particle.animate(
      [
        { transform: 'translate(-50%, -50%) scale(1) rotate(0deg)', opacity: 1 },
        {
          transform: `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance}px) scale(0) rotate(${Math.random() * 360}deg)`,
          opacity: 0,
        },
      ],
      { duration: 500 + Math.random() * 300, easing: 'cubic-bezier(.2,.8,.2,1)' },
    ).onfinish = () => particle.remove();
  }

  floatText(`+${HP[kind]}`, cx - 14, cy, '');
  floatText(`+${coinsFor(kind)}🪙`, cx + 22, cy, 'coin');
}

// A bolt from one kill to the next, so you can follow the chain across the page.
function spark(from: Point, to: Point, className = 'spark') {
  if (!root) return;
  const bolt = document.createElement('div');
  bolt.className = className;
  Object.assign(bolt.style, {
    left: `${from.x}px`,
    top: `${from.y}px`,
    width: `${distance(from, to)}px`,
    transform: `rotate(${Math.atan2(to.y - from.y, to.x - from.x)}rad)`,
  });
  root.append(bolt);
  bolt.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-out' }).onfinish = () =>
    bolt.remove();
}

// A circle that grows to the blast radius, so you can see what the blast reached.
function shockwave(center: Point, radius: number) {
  if (!root) return;
  const wave = document.createElement('div');
  wave.className = 'shockwave';
  Object.assign(wave.style, {
    left: `${center.x - radius}px`,
    top: `${center.y - radius}px`,
    width: `${radius * 2}px`,
    height: `${radius * 2}px`,
  });
  root.append(wave);
  wave.animate(
    [
      { transform: 'scale(0.2)', opacity: 0.9 },
      { transform: 'scale(1)', opacity: 0 },
    ],
    { duration: 420, easing: 'ease-out' },
  ).onfinish = () => wave.remove();
}

function floatText(text: string, x: number, y: number, className: string) {
  if (!root) return;
  const el = span(`points ${className}`, text);
  Object.assign(el.style, { left: `${x}px`, top: `${y}px` });
  root.append(el);
  el.animate(
    [
      { transform: 'translate(-50%, -50%)', opacity: 1 },
      { transform: 'translate(-50%, -260%)', opacity: 0 },
    ],
    { duration: 800, easing: 'ease-out' },
  ).onfinish = () => el.remove();
}
