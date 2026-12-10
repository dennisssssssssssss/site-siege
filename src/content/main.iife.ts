import type { BuyResponse, PingResponse, Request } from '../shared/messages';
import { armoryView, buy, loadWallet } from './armory';
import { isDriftingMode, restoreDrift, startDrift, stopDrift } from './drift';
import { scanPage } from './scanner';
import { getState, reloadWallet, startSiege, stopSiege } from './siege';
import { loadStats } from './stats';
import { isTankMode, restoreTank, startTank, stopTank } from './tank';

const state = () => ({ ...getState(), driftActive: isDriftingMode(), tankActive: isTankMode() });

chrome.runtime.onMessage.addListener((message: Request, _sender, sendResponse) => {
  switch (message.type) {
    case 'PING': {
      const response: PingResponse = { ok: true, title: document.title, host: location.host };
      sendResponse(response);
      break;
    }
    case 'SCAN':
      sendResponse(scanPage());
      break;
    case 'GET_STATE':
      sendResponse(state());
      break;
    case 'GET_STATS':
      loadStats(location.host).then(sendResponse);
      // Keeps the channel open until the async response is sent.
      return true;
    case 'GET_WALLET':
      loadWallet().then((wallet) => sendResponse(armoryView(wallet)));
      return true;
    case 'BUY':
      buy(message.item).then(({ ok, wallet }) => {
        reloadWallet();
        const response: BuyResponse = { ok, armory: armoryView(wallet) };
        sendResponse(response);
      });
      return true;
    case 'SIEGE_START':
      stopDrift();
      stopTank();
      startSiege();
      sendResponse(state());
      break;
    case 'SIEGE_STOP':
      stopSiege();
      sendResponse(state());
      break;
    case 'DRIFT_START':
      stopTank();
      startDrift();
      sendResponse(state());
      break;
    case 'DRIFT_STOP':
      stopDrift();
      sendResponse(state());
      break;
    case 'TANK_START':
      stopDrift();
      startTank();
      sendResponse(state());
      break;
    case 'TANK_STOP':
      stopTank();
      sendResponse(state());
      break;
    case 'RESTORE':
      if (isTankMode()) restoreTank();
      else restoreDrift();
      sendResponse(state());
      break;
  }
});
