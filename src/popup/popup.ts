import type {
  ArmoryItem,
  ArmoryView,
  BuyResponse,
  LevelReport,
  PingResponse,
  Request,
  SiegeState,
  SiteStats,
  TargetKind,
} from '../shared/messages';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

const hostEl = $('#target-host');
const statusEl = $('#status');
const reportEl = $('#report');
const totalHpEl = $('#total-hp');
const progressEl = $('#progress');
const siegeBtn = $<HTMLButtonElement>('#siege');
const driftBtn = $<HTMLButtonElement>('#drift');
const tankBtn = $<HTMLButtonElement>('#tank');
const scanBtn = $<HTMLButtonElement>('#scan');
const restoreBtn = $<HTMLButtonElement>('#restore');

let tabId: number | undefined;
let state: SiegeState = { active: false, destroyed: 0, score: 0 };

function send<T>(request: Request): Promise<T> {
  return chrome.tabs.sendMessage(tabId!, request);
}

function setStatus(text: string, kind: 'ok' | 'warn') {
  statusEl.textContent = text;
  statusEl.className = `status status--${kind}`;
}

function renderReport(report: LevelReport) {
  for (const kind of Object.keys(report.counts) as TargetKind[]) {
    $(`#count-${kind}`).textContent = String(report.counts[kind]);
  }
  totalHpEl.textContent = `${report.totalHp.toLocaleString()} HP`;
  reportEl.hidden = false;
}

function renderState() {
  siegeBtn.textContent = state.active ? 'Stop siege' : 'Start siege';
  driftBtn.textContent = state.driftActive ? 'Stop drift' : 'Start drift';
  tankBtn.textContent = state.tankActive ? 'Stop tank' : 'Start tank · Plus';
  restoreBtn.disabled = state.destroyed === 0;
  progressEl.hidden = state.destroyed === 0;
  progressEl.textContent = `Destroyed ${state.destroyed} · Score ${state.score}`;
}

function renderConnection() {
  const status = state.tankActive ? 'Tank in progress.' : state.driftActive ? 'Drift in progress.'
    : state.active ? 'Siege in progress.' : 'Page connected. Ready to siege.';
  setStatus(status, 'ok');
}

async function renderRecord() {
  // An older content script (page not reloaded after an update) doesn't know GET_STATS.
  const stats = await send<SiteStats>({ type: 'GET_STATS' }).catch(() => null);
  if (!stats || stats.sieges === 0) return;
  $('#best-score').textContent = stats.bestScore.toLocaleString();
  $('#total-destroyed').textContent = stats.destroyed.toLocaleString();
  $('#sieges').textContent = String(stats.sieges);
  $('#record').hidden = false;
}

async function scan() {
  renderReport(await send<LevelReport>({ type: 'SCAN' }));
}

function showTab(name: string) {
  for (const tab of document.querySelectorAll<HTMLElement>('.tab')) {
    tab.classList.toggle('tab--active', tab.dataset.tab === name);
  }
  $('#panel-level').hidden = name !== 'level';
  $('#panel-armory').hidden = name !== 'armory';
}

function armoryCard(item: ArmoryItem, coins: number): HTMLLIElement {
  const card = document.createElement('li');
  card.className = 'item';

  const pips = item.consumable
    ? `<span class="item__count">×${item.owned}/${item.max}</span>`
    : `<span class="pips">${'<i class="pip pip--on"></i>'.repeat(item.owned)}${'<i class="pip"></i>'.repeat(item.max - item.owned)}</span>`;

  card.innerHTML = `
    <div class="item__head">
      <span class="item__icon">${item.icon}</span>
      <strong class="item__name">${item.name}</strong>
      ${pips}
    </div>
    <p class="item__desc">${item.description}</p>
    ${item.next ? `<p class="item__next">Next: ${item.next}</p>` : ''}
  `;

  const buyBtn = document.createElement('button');
  buyBtn.type = 'button';
  buyBtn.className = 'buy';
  if (item.price === null) {
    buyBtn.textContent = item.consumable ? 'Full' : 'Maxed';
    buyBtn.disabled = true;
  } else {
    buyBtn.textContent = `Buy · 🪙 ${item.price.toLocaleString()}`;
    buyBtn.disabled = coins < item.price;
    buyBtn.addEventListener('click', () => purchase(item));
  }
  card.append(buyBtn);
  return card;
}

function renderArmory(view: ArmoryView) {
  $('#coins').textContent = `🪙 ${view.coins.toLocaleString()}`;
  $('#tab-coins').textContent = `🪙 ${view.coins.toLocaleString()}`;
  $('#armory-items').replaceChildren(...view.items.map((item) => armoryCard(item, view.coins)));
}

async function loadArmory() {
  const view = await send<ArmoryView>({ type: 'GET_WALLET' }).catch(() => null);
  if (view) renderArmory(view);
}

async function purchase(item: ArmoryItem) {
  const { armory } = await send<BuyResponse>({ type: 'BUY', item: item.id });
  renderArmory(armory);
}

// Tabs opened before the extension was installed or reloaded don't have the content script,
// so add it on the spot instead of asking the player to refresh the page.
async function injectAndPing(id: number): Promise<PingResponse> {
  const files = chrome.runtime.getManifest().content_scripts?.[0]?.js ?? [];
  await chrome.scripting.executeScript({ target: { tabId: id }, files });
  return send<PingResponse>({ type: 'PING' });
}

async function connect() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  if (tabId === undefined) {
    setStatus('No active tab.', 'warn');
    return;
  }
  if (tab.url && !/^https?:/.test(tab.url)) {
    hostEl.textContent = new URL(tab.url).protocol.replace(':', '') + ' page';
    setStatus('Chrome doesn\'t let extensions play here. Open a normal website.', 'warn');
    return;
  }

  try {
    const ping = await send<PingResponse>({ type: 'PING' }).catch(() => injectAndPing(tabId!));
    hostEl.textContent = ping.host;
    state = await send<SiegeState>({ type: 'GET_STATE' });
    await Promise.all([scan(), renderRecord(), loadArmory()]);
  } catch {
    // Content scripts don't run on chrome:// pages, the Web Store, or tabs opened before install.
    setStatus('Can\'t reach this page. Reload it, or try a normal website.', 'warn');
    return;
  }

  renderConnection();
  siegeBtn.disabled = tankBtn.disabled = driftBtn.disabled = scanBtn.disabled = false;
  $('#tabs').hidden = false;
  renderState();
}

for (const tab of document.querySelectorAll<HTMLElement>('.tab')) {
  tab.addEventListener('click', () => showTab(tab.dataset.tab!));
}

siegeBtn.addEventListener('click', async () => {
  if (state.active) {
    state = await send<SiegeState>({ type: 'SIEGE_STOP' });
    renderConnection();
    renderState();
    return;
  }
  await send<SiegeState>({ type: 'SIEGE_START' });
  // Close the popup so the player lands straight on the page.
  window.close();
});

async function toggleVehicle(mode: 'tank' | 'drift') {
  const active = mode === 'tank' ? 'tankActive' : 'driftActive';
  try {
    const stopping = state[active];
    const type = mode === 'tank' ? (stopping ? 'TANK_STOP' : 'TANK_START') : (stopping ? 'DRIFT_STOP' : 'DRIFT_START');
    const updated = await send<SiegeState>({ type });
    if (updated?.[active]) {
      window.close();
      return;
    }
    if (stopping && updated) {
      state = updated;
      renderConnection();
      renderState();
      return;
    }
  } catch {
    // A tab may still be running a content script from an older build.
  }
  setStatus(`Refresh this tab to start ${mode} mode.`, 'warn');
}

tankBtn.addEventListener('click', () => toggleVehicle('tank'));
driftBtn.addEventListener('click', () => toggleVehicle('drift'));

scanBtn.addEventListener('click', scan);

restoreBtn.addEventListener('click', async () => {
  state = await send<SiegeState>({ type: 'RESTORE' });
  renderState();
  await scan();
});

connect();
