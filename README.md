# Site Siege

> Turn any website into a game level.

A Chrome extension where page elements become targets: scan the page, then blast images, links, buttons and ads apart. A restore button always puts the page back.

Built by **Solo Queue** as an [ASSIST Academy](https://learning.assist.ro/course/info.php?id=43) student project.

## Status

- [x] Stage 0: project setup, popup connected to the page
- [x] Base
  - [x] Level report: images, media, links, buttons, text, ads and total HP
  - [x] Siege mode: highlight on hover, destroy on click, score HUD
  - [x] Restore the page
  - [x] Stats saved per website (best score, total destroyed, sieges)
- [x] Armory: coins from every kill, one wallet across all sites
  - [x] 💥 Blast Radius: kills take nearby stuff down too
  - [x] ⛓️ Chain Reaction: kills can jump to their neighbours
  - [x] 🤖 Drone: press Q and it hunts targets for 15s
- [x] Plus: WASD tank, mouse aiming and shooting, page-edge scrolling, target HP and a tank record per website
- [ ] Signature: XP, levels, vehicle classes, power-ups
- [x] Drift prototype: draw a closed skid mark around page targets to lift them off the page

## Try Plus

Click **Start tank · Plus** in the popup. Drive with **WASD** or the arrow keys, aim with the mouse, and click or hold the left button to fire. The page scrolls as you drive into the top or bottom 20% of the viewport. Shots deal 10 HP, so bigger targets take several hits. Destroyed targets award points based on their type, and the tank keeps a separate best score for each site. Press **R** to restore the page and clear the current run, or **Esc** to exit.

## Try drift

Open the extension on a normal web tab such as the YouTube home page and click **Start drift**. Hold **W + D + Space** to try the opening loop around the highlighted target. Use **WASD** or the arrow keys to drive, **Space** or **Shift** to slide, **R** to restore the page and **Esc** to exit. Click the game area to return keyboard focus to Drift. If you have just reloaded the extension, refresh the YouTube tab before starting.

## Run it locally

Requires Node.js 20+.

```bash
npm install
npm run build
```

Then in Chrome open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the `dist` folder.

For development with hot reload, run `npm run dev` instead and load the same `dist` folder.

## Tech

TypeScript · Vite · Chrome Extension Manifest V3 · Canvas 2D
