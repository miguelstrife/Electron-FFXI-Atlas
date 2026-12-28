# 🗺️ FFXI Atlas – Interactive Map Viewer for Final Fantasy XI

FFXI Atlas is a cross-platform Electron app that displays zone maps from *Final Fantasy XI* and tracks your character's real-time location using Ashita v4. Whether you're navigating the dunes of Valkurm or the depths of Uleguerand Range, FFXI Atlas helps you find your way—just like a personal Navi-map for Vana'diel.

![FFXI Atlas Screenshot](assets/screenshot.gif)

## ✨ Features

- 🧭 Real-time player position tracking (requires Ashita v4)
- 🌍 High-resolution maps for all FFXI zones, with thumbnails to switch between the maps of multi-map zones
- 🔎 Zone search by name
- 🔄 Automatic zone detection (requires Ashita v4)
- 💡 Lightweight communication bridge via UDP
- 🔍 Zoom, pan and a game-coordinate grid overlay, with click-to-inspect coordinates
- 🎥 Follow-cam that keeps the map centered on your character
- 🌙 Dark mode and a collapsible side panel
- ⬆️ Automatic updates from GitHub Releases
- ⚔️ Designed for adventurers, collectors, and explorers

---

## 📥 Download

Grab the latest release from the [Releases page](https://github.com/miguelstrife/Electron-FFXI-Atlas/releases):

- **Windows:** the `.exe` installer
- **macOS:** the `.zip`
- **Linux:** the `.deb` or `.zip` (on Fedora/RHEL, use the `.zip`; the `.rpm` package is temporarily unavailable, see issue #38)

Once installed, the app updates itself automatically when a new release is published. You still need a map pack and the Ashita addon — see steps 4 and 5 below, which apply to the installed app too.

---

## 🚀 Getting Started (from source)

### Prerequisites

- [Ashita v4](https://github.com/AshitaXI/Ashita-v4beta) installed and configured
- [Node.js](https://nodejs.org/) (v18 or later recommended)
- [FFXI](http://www.playonline.com/ff11us/download/media/install_win.html) installed via Square Enix or Steam.
- A map pack. [Remapster](https://github.com/AkadenTK/remapster_maps/releases) wiki packs 1024 are recommended.
  
### 1. Clone the Repository

```bash
git clone https://github.com/miguelstrife/Electron-FFXI-Atlas.git
cd Electron-FFXI-Atlas
```

### 2. Install dependencies
```bash
npm install
```

### 3. Run application
```bash
npm run start
```
### 4. Add your map pack
- Place your map pack inside ```assets\maps```. Naming should be in snake_case convention. 
  
### 5. Configure Ashita v4 plugin
- Download Ashita v4
- Create a folder named 'ffxiatlas' in your Ashita v4 addon directory, usually ```ashita-v4\addons\ffxiatlas\``` 
- Copy ```ffxiatlas.lua``` from ```scripts\ashita\addon\ffxiatlas\ffxiatlas.lua``` into that folder (so it ends up as ```ashita-v4\addons\ffxiatlas\ffxiatlas.lua```)
- In your Ashita load script, add ```/addon load ffxiatlas``` or type it in the chatbox once you character is loaded in FFXI.

## 📜 License & Credits

FFXI Atlas is free software, licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE). It is a non-commercial hobby project and a tribute to Final Fantasy XI. Final Fantasy XI and all related game data are trademarks of Square Enix.

### Credits

- **[LandSandBoat](https://github.com/LandSandBoat/server)** (GPL-3.0) — the open-source FFXI server project whose game data (treasure coffer/chest spawn points, NM spawn points) this app's marker features are built from.
- **[BG Wiki](https://www.bg-wiki.com/)** and **[FFXIclopedia](https://ffxiclopedia.fandom.com/)** — community wikis used to research and cross-check NM spawn mechanics and treasure key drops.
- **[Remapster map packs](https://github.com/AkadenTK/remapster_maps)** by AkadenTK — the recommended map images.

Any dataset in this repo derived from LandSandBoat is distributed under GPL-3.0, with its attribution kept alongside the data files.
