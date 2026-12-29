// --- Constants and State ---
const PlayerNavigatorInit = { X: 512, Y: 512 };
// Resolved asynchronously in initialize(): resource paths are validated
// and built by the main process now (issue #12).
let No_Map = '';
let isTrackingEnabled = true;
let zones = {}; // Will be loaded from file
let playerState = { lastX: 0, lastY: 0, isMoving: false };
let currentZoneId = -1;
let currentMapId = -1;
let currentMap = null; // Map object of the currently displayed map
let currentTextureWidth = 2048; // Width of the loaded map texture (issue #11)

// --- View transform state (issue #8) ---
// The container transform is: base fit (computed in resizeAndCenterMap)
// multiplied by the user's zoom, plus the user's pan offset. Tracking
// updates never touch this state; only loadMap and resize reset/recompute
// the base fit, and resetView() clears zoom/pan.
let baseScale = 1;
let baseX = 0;
let baseY = 0;
let zoomFactor = 1;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 8;
let panX = 0;
let panY = 0;
let gridEnabled = false;
let gridGraphics = null;

// Panel legend icons for the treasure markers (issue #44): inline
// SVG twins of the PIXI glyphs drawn by drawTreasureMarker — a square
// wooden chest and a purple-gold diamond coffer.
const TREASURE_ICON_CHEST = '<svg width="15" height="15" viewBox="-10 -10 20 20" style="vertical-align:-2px" aria-hidden="true"><rect x="-9" y="-9" width="18" height="18" rx="3" fill="#a05a2c" stroke="#ffffff" stroke-width="1.6"/><line x1="-9" y1="-3" x2="9" y2="-3" stroke="#5b3a1a" stroke-width="1.4"/><rect x="-2" y="-9" width="4" height="18" fill="#f1c40f"/><circle cx="0" cy="0" r="2.6" fill="#f1c40f" stroke="#5b3a1a"/></svg>';
const TREASURE_ICON_COFFER = '<svg width="15" height="15" viewBox="-11 -11 22 22" style="vertical-align:-2px" aria-hidden="true"><polygon points="0,-10 10,0 0,10 -10,0" fill="#8e44ad" stroke="#f1c40f" stroke-width="2.2"/><circle cx="0" cy="0" r="3.2" fill="#f5e9ff" stroke="#5e3370"/></svg>';

// --- Treasure markers state (issue #44) ---
// The store wraps data/treasure.json (see src/treasure.js); when the
// data is unavailable the feature disables itself instead of failing.
// The hunt tracker holds the session-only "checked" marks.
let treasureStore = null;
let treasureHunt = null;
let treasureLayer = null;
// Chest and coffer hunts are independent: each type has its own
// toolbar switch, counter and resets (issue #44 feedback — you
// rarely hunt both at the same time).
const treasureTypeEnabled = { chest: true, coffer: true };
let currentMapTreasure = []; // Visible point records on the current map

/** The treasure types whose switch is currently on. */
function enabledTreasureTypes() {
    return ['chest', 'coffer'].filter((type) => treasureTypeEnabled[type]);
}

// Panel icon for NM rows (issue #45): an SVG twin of the crimson
// starburst drawn on the map by drawNmMarker.
const NM_ICON = '<svg width="15" height="15" viewBox="-12 -12 24 24" style="vertical-align:-2px" aria-hidden="true"><polygon points="0,-11 2.6,-4.3 7.8,-7.8 4.3,-2.6 11,0 4.3,2.6 7.8,7.8 2.6,4.3 0,11 -2.6,4.3 -7.8,7.8 -4.3,2.6 -11,0 -4.3,-2.6 -7.8,-7.8 -2.6,-4.3" fill="#dc3545" stroke="#ffffff" stroke-width="1.2"/><circle cx="0" cy="0" r="2.4" fill="#212529"/></svg>';

// Spawn-kind chip labels/colours for the NM panel (issue #45).
const NM_KIND_STYLES = {
    lottery: ['LOTTERY', '#b8860b'],
    timed: ['TIMED', '#0d6efd'],
    quest: ['QUEST', '#6f42c1'],
    mission: ['MISSION', '#6f42c1'],
    unity: ['UNITY', '#0f766e'],
    voidwatch: ['VOIDWATCH', '#0f766e'],
    battlefield: ['BATTLEFIELD', '#6c757d'],
    other: ['OTHER', '#6c757d'],
};

// --- Notorious Monster state (issue #45) ---
// Same fail-safe contract as treasure: an unavailable store disables
// the layer and the panel shows a friendly notice. Focus mode shows
// a single NM (set from the panel, a marker click, or the search).
let nmStore = null;
let nmLayer = null;
let nmEnabled = true;
let focusedNm = null; // { zoneId, name } | null
// Back/Forward navigation history (issue #60): user navigations
// push, tracking-driven map changes replace the current entry.
const navHistory = window.AtlasHistory.createHistory(50);
let currentMapNms = []; // NM records with a spawn on the current map

// --- TOD tracker state (issue #46) ---
// todStore maps "<zoneId>:<name>" -> TOD epoch ms and persists via
// the main process (atlas-tods.json). todLineRefs points at the
// live panel row elements the 1-second tick refreshes in place;
// todPrevStates remembers each tracked NM's last window state so
// the tick can fire a notification when a window opens.
let todStore = null;
let chainStore = null; // pop chains (issue #58), fail-safe like the rest
let worldMapStore = null; // world-map home screen (issue #61), fail-safe
let homeVisible = false;
const todLineRefs = new Map(); // key -> { text, chip, clearBtn, nm }
const todPrevStates = new Map(); // key -> window state string

// --- Follow-cam state (issue #7, requested by @TeldinStarstorm) ---
// While follow is on, every position update re-centers the view on the
// player, keeping the user's zoom. Any manual drag turns it off.
let followEnabled = false;
let lastPlayerLocal = null; // Last player position, container-local px

// --- PIXI App Setup ---
const app = new PIXI.Application();
const mapContainer = new PIXI.Container();
const playerContainer = new PIXI.Container();
let mapSprite;
let playerNavigator;

// --- UI Element References ---
const trackingSwitch = document.getElementById('tracking-mode-switch');
const zoneSearchInput = document.getElementById('zone-search-input');
const zoneDatalist = document.getElementById('zone-datalist-options');
const playerDataZoneName = document.getElementById('player-data-zone-name');
const playerDataMapId = document.getElementById('player-data-map-id');
const playerDataCoords = document.getElementById('player-data-coords');
const playerDataClickCoords = document.getElementById('player-data-click-coords');
const gridToggle = document.getElementById('grid-toggle');
const followToggle = document.getElementById('follow-toggle');
const themeToggle = document.getElementById('theme-toggle');
const navBackBtn = document.getElementById('nav-back-btn');
const navForwardBtn = document.getElementById('nav-forward-btn');
const homeBtn = document.getElementById('home-btn');
const homeView = document.getElementById('home-view');
const homeHotspots = document.getElementById('home-hotspots');
const homeRegions = document.getElementById('home-regions');
const regionsToggle = document.getElementById('regions-toggle');
const regionsSwitchWrap = document.getElementById('regions-switch-wrap');
const worldMapImg = document.getElementById('world-map-img');
const zoomInBtn = document.getElementById('zoom-in-btn');
const zoomOutBtn = document.getElementById('zoom-out-btn');
const zoomResetBtn = document.getElementById('zoom-reset-btn');
const fullscreenBtn = document.getElementById('fullscreen-btn');
// UI references for the related maps feature
const relatedMapsContainer = document.getElementById('related-maps-container');
const relatedMapsLoader = document.getElementById('related-maps-loader');
const relatedMapsCard = document.getElementById('related-maps-card');
// UI references for the treasure feature (issue #44)
const chestsToggle = document.getElementById('chests-toggle');
const coffersToggle = document.getElementById('coffers-toggle');
const treasureStatus = document.getElementById('treasure-status');
const treasureKeysList = document.getElementById('treasure-keys');
const treasureCount = document.getElementById('treasure-count');
const treasureResetBtn = document.getElementById('treasure-reset-btn');
const treasureFoundBtn = document.getElementById('treasure-found-btn');
const nmsToggle = document.getElementById('nms-toggle');
const nmSearchInput = document.getElementById('nm-search');
const nmResults = document.getElementById('nm-results');
const nmFocusBanner = document.getElementById('nm-focus-banner');
const nmFocusName = document.getElementById('nm-focus-name');
const nmShowAllBtn = document.getElementById('nm-show-all-btn');
const nmStatus = document.getElementById('nm-status');
const nmList = document.getElementById('nm-list');

// --- Functions ---

/**
 * Creates the correct asset URL for a given map.
 * @param {string} mapName - The base name of the map file.
 * @param {number} mapId - The ID of the specific map.
 * @param {object} zone - The zone object containing all its maps.
 * @returns {string} The formatted asset URL.
 */
async function getMapAssetUrl(mapName, mapId, zone) {
    const hasMultipleMaps = Object.keys(zone.maps).length > 1;
    const mapFileName = `${mapName}${hasMultipleMaps ? `_${mapId}` : ''}.png`;
    return window.ffxiAtlas.resolveMap(mapFileName);
}

/**
 * Loads a map texture through an <img> + 2D canvas conversion
 * (issue #70). PIXI.Assets.load (the createImageBitmap path)
 * yields an unusable texture for PNGs without an alpha channel —
 * palette and plain-RGB files, which is most of the maps.rar set
 * and even the bundled no_map.png — leaving the canvas blank.
 * An <img> decodes those files fine (the Related Maps thumbnails
 * prove it) and a canvas is always RGBA, so the texture uploaded
 * from it renders. Textures are cached per URL, like the Assets
 * cache was.
 */
const mapTextureCache = new Map();
async function loadMapTexture(url) {
    if (mapTextureCache.has(url)) return mapTextureCache.get(url);
    const promise = (async () => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        return PIXI.Texture.from(canvas);
    })();
    mapTextureCache.set(url, promise);
    try {
        return await promise;
    } catch (error) {
        mapTextureCache.delete(url);
        throw error;
    }
}

/**
 * Starts a blinking (alpha pulse) animation for the player navigator sprite.
 * The animation only runs when the player is stationary.
 */
function startPlayerNavigatorAnimation() {
    let elapsed = 0.0;
    app.ticker.add((ticker) => {
        // Check the player's movement state
        if (playerState.isMoving) {
            // If moving, make the navigator solid and reset the animation timer
            playerNavigator.alpha = 1.0;
            elapsed = 0.0;
        } else {
            // If stationary, apply the blinking animation
            elapsed += ticker.deltaTime;
            playerNavigator.alpha = 0.75 + Math.sin(elapsed / 20.0) * 0.25;
        }
    });
}

/**
 * Applies the current view transform (base fit * user zoom + user pan)
 * to the map container. Player and grid live inside the same container,
 * so they follow the same transform.
 */
function applyViewTransform() {
    mapContainer.scale.set(baseScale * zoomFactor);
    mapContainer.x = baseX + panX;
    mapContainer.y = baseY + panY;
}

/**
 * Computes the base fit (scale and centering that fit the whole map in
 * the canvas, preserving aspect ratio) and reapplies the view transform.
 * The user's zoom/pan are preserved; only loadMap resets them.
 */
function resizeAndCenterMap() {
    const { width, height } = app.renderer.screen;
    if (mapContainer && mapSprite && mapSprite.texture.valid) {
        const mapWidth = mapSprite.texture.width;
        const mapHeight = mapSprite.texture.height;
        baseScale = Math.min(width / mapWidth, height / mapHeight);
        baseX = (width - mapWidth * baseScale) / 2;
        baseY = (height - mapHeight * baseScale) / 2;
        applyViewTransform();
    }
}

/**
 * Clears the user's zoom and pan, returning to the fitted view.
 */
function resetView() {
    zoomFactor = 1;
    panX = 0;
    panY = 0;
    resizeAndCenterMap();
}

/**
 * Turns follow-cam on or off, keeping the switch in sync. Follow needs
 * live tracking; without it the flag is forced off (issue #7).
 */
function setFollowEnabled(enabled) {
    followEnabled = Boolean(enabled) && isTrackingEnabled;
    if (followToggle) {
        followToggle.checked = followEnabled;
    }
}

/**
 * Keeps the follow switch usable only while tracking is on, and forces
 * follow off when tracking stops. Call after any tracking state change.
 */
function refreshFollowAvailability() {
    if (followToggle) {
        followToggle.disabled = !isTrackingEnabled;
    }
    if (!isTrackingEnabled && followEnabled) {
        setFollowEnabled(false);
    }
}

/**
 * Re-centers the view on the last known player position, preserving the
 * user's zoom (only the pan changes). No-op before the first position
 * update has arrived.
 */
function centerOnPlayer() {
    if (!lastPlayerLocal) {
        return;
    }
    const pan = window.AtlasCoords.panToCenter(
        lastPlayerLocal,
        { x: baseX, y: baseY },
        baseScale * zoomFactor,
        app.renderer.screen
    );
    if (pan) {
        panX = pan.x;
        panY = pan.y;
        applyViewTransform();
    }
}

/**
 * Zooms around a canvas point (e.g. the cursor), keeping the world
 * point under it stationary. factor > 1 zooms in, < 1 zooms out.
 */
function zoomAt(canvasPoint, factor) {
    const newZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomFactor * factor));
    if (newZoom === zoomFactor) {
        return;
    }
    // World (container-local) point currently under the canvas point.
    const worldX = (canvasPoint.x - mapContainer.x) / mapContainer.scale.x;
    const worldY = (canvasPoint.y - mapContainer.y) / mapContainer.scale.y;
    zoomFactor = newZoom;
    applyViewTransform();
    // Re-anchor so the same world point stays under the canvas point.
    panX += canvasPoint.x - (mapContainer.x + worldX * mapContainer.scale.x);
    panY += canvasPoint.y - (mapContainer.y + worldY * mapContainer.scale.y);
    applyViewTransform();
}

/**
 * Draws the game-coordinate grid over the current map (issue #8).
 * Lines are spaced in game units; the step grows for very large maps so
 * the line count stays readable.
 */
function redrawGrid() {
    // The grid Graphics is rebuilt from scratch on every redraw
    // and each line is stroked individually. The previous version
    // reused one Graphics, cleared it, and stroked all ~250 lines
    // as a single path — which rendered nothing at all, while the
    // NM dashed outlines (fresh Graphics, per-segment stroke) work
    // fine in the same build. This follows the working pattern.
    if (gridGraphics) {
        if (gridGraphics.parent) {
            gridGraphics.parent.removeChild(gridGraphics);
        }
        gridGraphics.destroy();
        gridGraphics = null;
    }
    if (!gridEnabled || !currentMap || !mapSprite || !mapSprite.texture.valid) {
        return;
    }
    const textureWidth = mapSprite.texture.width;
    const textureHeight = mapSprite.texture.height;
    const origin = window.AtlasCoords.pixelsToGame(0, 0, currentMap, textureWidth);
    const corner = window.AtlasCoords.pixelsToGame(textureWidth, textureHeight, currentMap, textureWidth);
    if (!origin || !corner) {
        return;
    }
    let step = 10;
    while (Math.abs(corner.x - origin.x) / step > 128) {
        step *= 2;
    }
    const grid = window.AtlasCoords.gridLinePositions(currentMap, textureWidth, textureHeight, step);
    if (!grid) {
        return;
    }
    gridGraphics = new PIXI.Graphics();
    gridGraphics.zIndex = 1;
    mapContainer.addChildAt(gridGraphics, mapContainer.getChildIndex(mapSprite) + 1);
    // Two passes so the grid reads on light parchment and dark
    // cave maps alike: a soft dark halo under a brighter core. A
    // single white pass at low alpha (the old style) was
    // practically invisible on the light Remapster maps.
    const strokeAll = (style) => {
        gridGraphics.setStrokeStyle(style);
        for (const line of grid.vertical) {
            gridGraphics.moveTo(line.px, 0);
            gridGraphics.lineTo(line.px, textureHeight);
            gridGraphics.stroke();
        }
        for (const line of grid.horizontal) {
            gridGraphics.moveTo(0, line.py);
            gridGraphics.lineTo(textureWidth, line.py);
            gridGraphics.stroke();
        }
    };
    strokeAll({ width: 3, color: 0x000000, alpha: 0.3 });
    strokeAll({ width: 1, color: 0xffffff, alpha: 0.45 });
}

/**
 * Hover tooltip for map markers (PIXI objects have no native
 * tooltips): a fixed-position div that follows the cursor and
 * explains the glyph under it — chest vs coffer, NM kind, event
 * and pop-chain marks.
 */
const mapTooltipEl = document.getElementById('map-tooltip');
function showMapTooltip(event, text) {
    if (!mapTooltipEl) return;
    mapTooltipEl.textContent = text;
    mapTooltipEl.classList.remove('d-none');
    if (event && typeof event.clientX === 'number' && typeof event.clientY === 'number') {
        mapTooltipEl.style.left = `${event.clientX + 14}px`;
        mapTooltipEl.style.top = `${event.clientY + 18}px`;
    }
}
function hideMapTooltip() {
    if (mapTooltipEl) mapTooltipEl.classList.add('d-none');
}

/**
 * Draws one treasure marker glyph (issue #44): an amber chest or a
 * purple-and-gold coffer, in texture pixels so it scales with the
 * map. A checked marker is dimmed and stamped with a green check.
 * Clicking (a tap that does not turn into a pan drag) toggles the
 * point's checked state for the current hunt.
 */
function drawTreasureMarker(record, checked) {
    const g = new PIXI.Graphics();
    const s = 18;
    if (record.type === 'chest') {
        // A wooden chest seen from the front: domed lid, body, a gold
        // centre strap and a lock. Square silhouette.
        g.roundRect(-s / 2, -s / 2, s, s, 3);
        g.fill({ color: 0xa05a2c, alpha: 0.97 });
        g.setStrokeStyle({ width: 2, color: 0xffffff, alpha: 0.9 });
        g.stroke();
        g.moveTo(-s / 2, -s / 6);
        g.lineTo(s / 2, -s / 6);
        g.setStrokeStyle({ width: 1.5, color: 0x5b3a1a, alpha: 0.9 });
        g.stroke();
        g.rect(-2, -s / 2, 4, s);
        g.fill({ color: 0xf1c40f, alpha: 0.95 });
        g.circle(0, 0, 2.6);
        g.fill({ color: 0xf1c40f, alpha: 1 });
        g.setStrokeStyle({ width: 1.2, color: 0x5b3a1a, alpha: 1 });
        g.stroke();
    } else {
        // A coffer is a diamond (rotated square) in purple and gold
        // with a bright gem — a silhouette that cannot be confused
        // with the square chest at map scale.
        const r = s / 2 + 2;
        g.poly([0, -r, r, 0, 0, r, -r, 0]);
        g.fill({ color: 0x8e44ad, alpha: 0.97 });
        g.setStrokeStyle({ width: 2.5, color: 0xf1c40f, alpha: 0.98 });
        g.stroke();
        g.circle(0, 0, 3.4);
        g.fill({ color: 0xf5e9ff, alpha: 1 });
        g.setStrokeStyle({ width: 1.2, color: 0x5e3370, alpha: 1 });
        g.stroke();
    }
    if (checked) {
        g.setStrokeStyle({ width: 3.5, color: 0x2ecc71, alpha: 1 });
        g.moveTo(-s / 2, 0);
        g.lineTo(-s / 6, s / 3);
        g.lineTo(s / 2, -s / 3);
        g.stroke();
        g.alpha = 0.45;
    }
    g.eventMode = 'static';
    g.cursor = 'pointer';
    g.hitArea = new PIXI.Rectangle(-s, -s, s * 2, s * 2);
    g.on('pointerover', (event) => {
        const what = record.type === 'chest' ? 'Treasure Chest' : 'Treasure Coffer';
        showMapTooltip(event, checked
            ? `${what} point — already checked (click to unmark)`
            : `${what} point — click to mark it checked`);
    });
    g.on('pointerout', hideMapTooltip);
    let downAt = null;
    g.on('pointerdown', (event) => {
        downAt = { x: event.global.x, y: event.global.y };
    });
    g.on('pointertap', (event) => {
        // A press that became a pan drag must not toggle the point.
        if (downAt && Math.hypot(event.global.x - downAt.x, event.global.y - downAt.y) > 8) {
            return;
        }
        treasureHunt.toggle(currentZoneId, currentMapId, record.type, record.index);
        redrawTreasureMarkers();
    });
    return g;
}

/**
 * Rebuilds the treasure marker layer for the current zone/map and
 * refreshes the Treasure panel. Points are assigned to maps with the
 * same range logic as the player position (a point's stored
 * [x, height, z] is converted by AtlasTreasure.toPosition).
 */
function redrawTreasureMarkers() {
    hideMapTooltip();
    if (!treasureLayer) {
        return;
    }
    for (const child of treasureLayer.removeChildren()) {
        child.destroy();
    }
    currentMapTreasure = [];
    if (enabledTreasureTypes().length > 0 && treasureStore && treasureStore.available && treasureHunt && currentMap && currentZoneId >= 0) {
        const zone = zones[currentZoneId];
        if (zone) {
            for (const record of treasureStore.pointsForZone(currentZoneId)) {
                if (!treasureTypeEnabled[record.type]) {
                    continue;
                }
                const map = getMapIdFromPlayerPosition(window.AtlasTreasure.toPosition(record.point), zone);
                if (!map || map.mapId !== currentMapId) {
                    continue;
                }
                currentMapTreasure.push(record);
                const px = gameToPixels(record.point[0], record.point[2], currentMap);
                const marker = drawTreasureMarker(
                    record,
                    treasureHunt.isChecked(currentZoneId, currentMapId, record.type, record.index)
                );
                marker.position.set(px.x, px.y);
                treasureLayer.addChild(marker);
            }
        }
    }
    updateTreasurePanel();
}

/**
 * Fills the Treasure panel: availability/zone status, the zone's key
 * items (with lockpick levels), the per-map checked counter and the
 * hunt buttons' enabled state. Never throws — a problem here must
 * not take the app down (issue #44 fail-safe requirement).
 */
function updateTreasurePanel() {
    if (!treasureStatus) {
        return;
    }
    const buttons = [treasureResetBtn, treasureFoundBtn];
    const setButtons = (enabled) => buttons.forEach((b) => { if (b) b.disabled = !enabled; });
    try {
        if (!treasureStore || !treasureStore.available) {
            treasureStatus.textContent = 'Treasure data is unavailable (data/treasure.json could not be loaded), so coffer and chest markers are disabled. Everything else works as usual.';
            if (treasureKeysList) treasureKeysList.innerHTML = '';
            if (treasureCount) treasureCount.textContent = '';
            setButtons(false);
            return;
        }
        const zoneTreasure = treasureStore.forZone(currentZoneId);
        if (!zoneTreasure) {
            treasureStatus.textContent = currentZoneId < 0
                ? 'Pick a zone or start tracking to see its treasure data.'
                : 'No treasure chests or coffers in this zone.';
            if (treasureKeysList) treasureKeysList.innerHTML = '';
            if (treasureCount) treasureCount.textContent = '';
            setButtons(false);
            return;
        }
        const parts = [];
        if (zoneTreasure.chest.length) parts.push(`${zoneTreasure.chest.length} chest points`);
        if (zoneTreasure.coffer.length) parts.push(`${zoneTreasure.coffer.length} coffer points`);
        treasureStatus.textContent = `This zone has ${parts.join(' and ')}. Exactly one box is up at a time — click a marker to mark it checked while you hunt.`;
        if (treasureKeysList) {
            treasureKeysList.innerHTML = '';
            for (const type of ['chest', 'coffer']) {
                const key = zoneTreasure.keys[type];
                if (!key) continue;
                const li = document.createElement('li');
                // The same glyph as the map marker, so the key list
                // doubles as the legend (issue #44 feedback).
                const icon = document.createElement('span');
                icon.innerHTML = type === 'chest' ? TREASURE_ICON_CHEST : TREASURE_ICON_COFFER;
                icon.style.marginRight = '5px';
                icon.title = type === 'chest'
                    ? 'Treasure Chest — the wooden chest: gil and items, opened with the chest key'
                    : 'Treasure Coffer — the purple diamond: artifact armor and maps, opened with the coffer key';
                const label = document.createElement('span');
                const level = zoneTreasure.levels[type];
                label.textContent = `${type === 'chest' ? 'Chest' : 'Coffer'} key: ${key.name}${level ? ` · lock level ${level} (THF tools)` : ''}`;
                li.appendChild(icon);
                li.appendChild(label);
                treasureKeysList.appendChild(li);
            }
        }
        if (treasureCount) {
            const enabled = enabledTreasureTypes();
            if (enabled.length === 0) {
                treasureCount.textContent = 'Chest and coffer markers are both hidden — turn one on in the toolbar.';
            } else {
                // One counter per visible type: the two hunts are
                // tracked separately.
                const segments = [];
                for (const type of enabled) {
                    const records = currentMapTreasure.filter((r) => r.type === type);
                    if (records.length === 0) continue;
                    const checked = treasureHunt.countForMap(currentZoneId, currentMapId, records);
                    segments.push(`${type === 'chest' ? 'Chests' : 'Coffers'} ${checked}/${records.length}`);
                }
                treasureCount.textContent = segments.length
                    ? `${segments.join(' · ')} checked on this map`
                    : 'No spawn points on this map.';
            }
        }
        setButtons(enabledTreasureTypes().length > 0);
    } catch (error) {
        console.warn('Treasure panel update failed; feature disabled in the panel only.', error);
        treasureStatus.textContent = 'Treasure data could not be displayed. The rest of the app is unaffected.';
        setButtons(false);
    }
}

/**
 * Draws one NM starburst marker (issue #45): an 8-point crimson star
 * with a white outline and dark centre — a third silhouette next to
 * the chest square and the coffer diamond. Tapping it focuses the
 * NM (drag-safe, same pattern as the treasure markers).
 *
 * The NM's name is printed next to the star, always visible
 * (Miguel's feedback — with several NMs on one map you could not
 * tell which star was which; the panel alone was not enough).
 */
function drawNmMarker(nm) {
    const container = new PIXI.Container();
    const g = new PIXI.Graphics();
    const points = [];
    for (let i = 0; i < 16; i++) {
        const angle = (Math.PI * i) / 8 - Math.PI / 2;
        const r = i % 2 === 0 ? 11 : 5;
        points.push(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    g.poly(points);
    g.fill({ color: 0xdc3545, alpha: 0.97 });
    g.setStrokeStyle({ width: 2, color: 0xffffff, alpha: 0.9 });
    g.stroke();
    g.circle(0, 0, 2.4);
    g.fill({ color: 0x212529, alpha: 1 });
    container.addChild(g);

    const label = new PIXI.Text({
        text: nm.name,
        style: {
            fontFamily: 'Arial, sans-serif',
            fontSize: 15,
            fontWeight: 'bold',
            fill: 0xffffff,
            stroke: { color: 0x000000, width: 4 },
        },
    });
    label.position.set(14, -9);
    label.eventMode = 'none';
    container.addChild(label);

    container.eventMode = 'static';
    container.hitArea = new PIXI.Circle(0, 0, 16);
    let downPos = null;
    container.on('pointerdown', (event) => {
        downPos = { x: event.global.x, y: event.global.y };
    });
    container.on('pointertap', (event) => {
        if (downPos) {
            const dx = event.global.x - downPos.x;
            const dy = event.global.y - downPos.y;
            if (dx * dx + dy * dy > 64) return; // it was a map drag
        }
        setNmFocus(currentZoneId, focusedNm && focusedNm.name === nm.name ? null : nm.name);
    });
    container.on('pointerover', (event) => {
        let text = nm.name;
        if (nm.kind && NM_KIND_STYLES[nm.kind]) text += ` · ${NM_KIND_STYLES[nm.kind][0].toLowerCase()} spawn`;
        if (nm.event) text += ` · ✦ Event NM (${nm.event})`;
        if (chainStore && chainStore.forNm(currentZoneId, nm.name)) text += ' · ⛓ has a pop chain';
        showMapTooltip(event, text);
    });
    container.on('pointerout', hideMapTooltip);
    return container;
}

/** Draws a dashed closed outline through pixel points (spawn areas). */
function drawDashedPolygon(g, points) {
    const dash = 9;
    const gap = 6;
    g.setStrokeStyle({ width: 2.5, color: 0xdc3545, alpha: 0.9 });
    for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        if (length === 0) continue;
        let t = 0;
        while (t < length) {
            const t2 = Math.min(t + dash, length);
            g.moveTo(a.x + (dx * t) / length, a.y + (dy * t) / length);
            g.lineTo(a.x + (dx * t2) / length, a.y + (dy * t2) / length);
            g.stroke();
            t += dash + gap;
        }
    }
}

/**
 * Rebuilds the NM marker layer for the current zone/map and
 * refreshes the NM panel. Spawn→map assignment reuses the player
 * range lookup (anchors are converted with AtlasNm.toPosition), so
 * multi-floor zones resolve by height exactly like treasure.
 */
function redrawNmMarkers() {
    hideMapTooltip();
    if (!nmLayer) {
        return;
    }
    for (const child of nmLayer.removeChildren()) {
        child.destroy();
    }
    currentMapNms = [];
    if (nmEnabled && nmStore && nmStore.available && currentMap && currentZoneId >= 0) {
        const zone = zones[currentZoneId];
        if (zone) {
            for (const nm of nmStore.forZone(currentZoneId)) {
                if (focusedNm && focusedNm.zoneId === currentZoneId && nm.name !== focusedNm.name) {
                    continue;
                }
                let onThisMap = false;
                for (const spawn of nm.spawns) {
                    const anchor = window.AtlasNm.spawnAnchor(spawn);
                    if (!anchor) continue;
                    const map = getMapIdFromPlayerPosition(window.AtlasNm.toPosition(anchor), zone);
                    if (!map || map.mapId !== currentMapId) continue;
                    onThisMap = true;
                    if (spawn.area) {
                        const outline = new PIXI.Graphics();
                        const pixels = spawn.area.poly.map(([px, pz]) => gameToPixels(px, pz, currentMap));
                        drawDashedPolygon(outline, pixels);
                        nmLayer.addChild(outline);
                        const c = gameToPixels(anchor[0], anchor[2], currentMap);
                        const star = drawNmMarker(nm);
                        star.position.set(c.x, c.y);
                        nmLayer.addChild(star);
                    } else {
                        const p = gameToPixels(anchor[0], anchor[2], currentMap);
                        const star = drawNmMarker(nm);
                        star.position.set(p.x, p.y);
                        nmLayer.addChild(star);
                    }
                }
                if (onThisMap) currentMapNms.push(nm);
            }
        }
    }
    updateNmPanel();
}

/** Focuses a single NM (or clears the focus with name = null). */
function setNmFocus(zoneId, name) {
    focusedNm = name ? { zoneId, name } : null;
    redrawNmMarkers();
}

/**
 * Builds one NM panel row: icon, name, level/species, kind chip,
 * placeholder/drops/grid lines, and the live TOD line (issue #46).
 * Clicking the row toggles focus.
 */
function buildNmRow(nm, state, opts = {}) {
    const row = document.createElement('div');
    row.className = 'border rounded p-2 mb-2' + (state === 'focused' ? ' border-danger' : '');
    if (state === 'dimmed') row.classList.add('opacity-50');
    row.style.cursor = 'pointer';
    row.title = opts.mapId ? "Click to go to this NM's map" : 'Click to focus this NM';

    const head = document.createElement('div');
    const icon = document.createElement('span');
    icon.innerHTML = NM_ICON;
    icon.style.marginRight = '5px';
    icon.title = 'Notorious Monster';
    const nameEl = document.createElement('strong');
    nameEl.className = 'small';
    nameEl.textContent = nm.name;
    head.appendChild(icon);
    head.appendChild(nameEl);
    if (nm.event) {
        const glyph = document.createElement('span');
        glyph.textContent = ' ✦';
        glyph.title = `Event NM — spawned by the ${nm.event} event, not popped`;
        head.appendChild(glyph);
    }
    if (state === 'dimmed') {
        const tag = document.createElement('span');
        tag.className = 'small text-muted float-end';
        tag.textContent = 'hidden';
        head.appendChild(tag);
    } else if (opts.mapId) {
        const tag = document.createElement('span');
        tag.className = 'small text-muted float-end';
        tag.textContent = `Map ${opts.mapId}`;
        head.appendChild(tag);
    }
    row.appendChild(head);

    const meta = [];
    if (nm.level) meta.push(nm.level[0] === nm.level[1] ? `Lv ${nm.level[0]}` : `Lv ${nm.level[0]}–${nm.level[1]}`);
    if (nm.species) meta.push(nm.species);
    if (nm.event) meta.push(`Event: ${nm.event}`);
    if (meta.length) {
        const metaEl = document.createElement('div');
        metaEl.className = 'small text-muted';
        metaEl.textContent = meta.join(' · ');
        row.appendChild(metaEl);
    }

    if (nm.kind && NM_KIND_STYLES[nm.kind]) {
        const [label, color] = NM_KIND_STYLES[nm.kind];
        const chip = document.createElement('span');
        chip.className = 'badge mt-1';
        chip.style.backgroundColor = color;
        chip.textContent = label;
        row.appendChild(chip);
    }

    const lines = [];
    if (nm.placeholders.length) lines.push(`Placeholder: ${nm.placeholders.join(', ')}`);
    if (nm.drops.length) lines.push(`Drops: ${nm.drops.join(', ')}`);
    if (nm.spawns.length === 0 && nm.grid) lines.push(`Grid ${nm.grid} (wiki position, no exact spawn)`);
    if (nm.spawns.length === 0 && !nm.grid) lines.push('No exact spawn position in the data yet.');
    for (const line of lines) {
        const el = document.createElement('div');
        el.className = 'small';
        el.textContent = line;
        row.appendChild(el);
    }

    // TOD line (issue #46): live text + window chip, refreshed in
    // place by the 1-second tick (see updateTodLine). Set TOD stamps
    // the current time; the ✕ clears it. Both stop propagation so
    // they don't toggle the row's focus.
    const todKey = window.AtlasTod.keyFor(currentZoneId, nm.name);
    const tod = document.createElement('div');
    tod.className = 'small mt-1 d-flex align-items-center flex-wrap gap-2';
    const todText = document.createElement('span');
    todText.className = 'text-muted';
    tod.appendChild(todText);
    const todChip = document.createElement('span');
    todChip.className = 'badge d-none';
    tod.appendChild(todChip);
    const todBtn = document.createElement('button');
    todBtn.type = 'button';
    todBtn.className = 'btn btn-outline-secondary btn-sm py-0';
    todBtn.textContent = 'Set TOD';
    todBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        stampTod(todKey);
    });
    tod.appendChild(todBtn);
    const todClear = document.createElement('button');
    todClear.type = 'button';
    todClear.className = 'btn btn-outline-danger btn-sm py-0 px-1 d-none';
    todClear.textContent = '✕';
    todClear.title = 'Clear TOD';
    todClear.addEventListener('click', (event) => {
        event.stopPropagation();
        clearTod(todKey);
    });
    tod.appendChild(todClear);
    row.appendChild(tod);
    todLineRefs.set(todKey, { text: todText, chip: todChip, clearBtn: todClear, nm });
    updateTodLine(todKey);

    // Pop chain (issue #58): a collapsible stepper of the items
    // this NM takes and where each comes from. Steps sourced from
    // another NM are links that jump to it (same machinery as the
    // NM search), so the route is navigable, not just readable.
    const chain = chainStore ? chainStore.forNm(currentZoneId, nm.name) : null;
    if (chain) {
        const chainBox = document.createElement('div');
        chainBox.className = 'mt-1';
        const chainToggle = document.createElement('button');
        chainToggle.type = 'button';
        chainToggle.className = 'btn btn-link btn-sm p-0 text-decoration-none';
        chainToggle.textContent = `⛓ Pop chain · ${chain.steps.length} step${chain.steps.length === 1 ? '' : 's'}`;
        chainToggle.title = 'Pop chain — the items traded to a ??? to spawn this NM, step by step';
        const chainSteps = document.createElement('div');
        chainSteps.className = 'd-none mt-1';
        chainToggle.addEventListener('click', (event) => {
            event.stopPropagation();
            chainSteps.classList.toggle('d-none');
        });
        const chainHeader = document.createElement('div');
        chainHeader.className = 'd-flex justify-content-between align-items-baseline';
        chainHeader.appendChild(chainToggle);
        const viewAllBtn = document.createElement('button');
        viewAllBtn.type = 'button';
        viewAllBtn.className = 'btn btn-sm btn-outline-secondary py-0';
        viewAllBtn.textContent = 'View all';
        viewAllBtn.title = 'Show the full route, stage by stage';
        viewAllBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            openChainModal(currentZoneId, nm.name);
        });
        chainHeader.appendChild(viewAllBtn);
        chainBox.appendChild(chainHeader);
        for (const step of chain.steps) {
            const stepEl = document.createElement('div');
            stepEl.className = 'small';
            const itemEl = document.createElement('strong');
            itemEl.textContent = step.qty > 1 ? `${step.item} ×${step.qty}` : step.item;
            stepEl.appendChild(itemEl);
            if (step.from.name) {
                stepEl.appendChild(document.createTextNode(' — drops: '));
                const link = document.createElement('button');
                link.type = 'button';
                link.className = 'btn btn-link btn-sm p-0 text-decoration-none align-baseline';
                const hasOwnChain = chainStore.forNm(step.from.zoneId, step.from.name);
                link.textContent = step.from.name + (hasOwnChain ? ' ⛓' : '');
                link.title = hasOwnChain
                    ? `${step.from.name} is itself force-popped — jump to it`
                    : `Jump to ${step.from.name}`;
                link.addEventListener('click', (event) => {
                    event.stopPropagation();
                    goToChainSource(step.from);
                });
                stepEl.appendChild(link);
            } else {
                const src = document.createElement('span');
                src.className = 'text-muted';
                src.textContent = ` — ${step.from.text}`;
                stepEl.appendChild(src);
            }
            chainSteps.appendChild(stepEl);
        }
        const tradeNote = document.createElement('div');
        tradeNote.className = 'small text-muted';
        tradeNote.textContent = 'Trade to the ??? to spawn it.';
        chainSteps.appendChild(tradeNote);
        chainBox.appendChild(chainSteps);
        row.appendChild(chainBox);
    }

    row.addEventListener('click', () => {
        // A row from another map of the zone jumps there instead
        // of focusing (its marker is not on the current map).
        if (opts.mapId && state !== 'focused') {
            jumpToNm(currentZoneId, nm);
            return;
        }
        const isFocused = focusedNm && focusedNm.zoneId === currentZoneId && focusedNm.name === nm.name;
        setNmFocus(currentZoneId, isFocused ? null : nm.name);
    });
    return row;
}

let chainModalInstance = null;
/** Session-only farm checklist for the route modal (issue #58). */
const chainChecklist = new Set();

/**
 * Opens the full-route modal (issue #58): every mob in the
 * NM's pop chain assembled into one plan, grouped in stages
 * by dependency — farm the base drops first, the target last —
 * instead of expanding a single level and clicking through.
 */
function openChainModal(zoneId, name) {
    if (!chainStore || !window.AtlasChains.routePlan) return;
    const plan = window.AtlasChains.routePlan(chainStore, zoneId, name);
    const title = document.getElementById('chain-modal-title');
    const body = document.getElementById('chain-modal-body');
    const modalEl = document.getElementById('chain-modal');
    if (!plan || !title || !body || !modalEl || !window.bootstrap) return;
    title.textContent = `Pop chain — ${name}`;
    body.innerHTML = '';
    const summary = document.createElement('div');
    summary.className = 'small text-muted mb-2';
    summary.textContent = `Full route · ${plan.totalMobs} mob${plan.totalMobs === 1 ? '' : 's'} · ${plan.zoneCount} zone${plan.zoneCount === 1 ? '' : 's'} · in the order you do them. Click any NM to jump to its map.`;
    body.appendChild(summary);
    plan.stages.forEach((stageNodes, index) => {
        const header = document.createElement('div');
        header.className = `fw-bold text-uppercase mt-3`;
        if (index === 0) header.classList.remove('mt-3');
        let suffix = '';
        if (plan.stages.length === 1 || index === plan.stages.length - 1) suffix = ' — target';
        else if (index === 0) suffix = ' — no prerequisites';
        header.textContent = `Stage ${index + 1}${suffix}`;
        body.appendChild(header);
        const grid = document.createElement('div');
        grid.className = 'row row-cols-1 row-cols-md-2 g-2 mt-1';
        for (const node of stageNodes) grid.appendChild(renderRouteCard(node));
        body.appendChild(grid);
    });
    const note = document.createElement('div');
    note.className = 'small text-muted mt-3';
    note.textContent = "Trade each NM's items to its ??? to spawn it. The checklist is a session scratchpad — it clears when the app closes.";
    body.appendChild(note);
    if (!chainModalInstance) chainModalInstance = new window.bootstrap.Modal(modalEl);
    chainModalInstance.show();
}

function closeChainModal() {
    if (chainModalInstance) chainModalInstance.hide();
}

/** One mob's card in the staged route plan. */
function renderRouteCard(node) {
    const col = document.createElement('div');
    col.className = 'col';
    const card = document.createElement('div');
    card.className = 'card h-100';
    const cardBody = document.createElement('div');
    cardBody.className = 'card-body py-2 px-3';
    const applyChecked = () => {
        const done = chainChecklist.has(node.key);
        card.classList.toggle('opacity-50', done);
        nameEl.classList.toggle('text-decoration-line-through', done);
    };
    const header = document.createElement('div');
    header.className = 'd-flex align-items-baseline gap-2';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'form-check-input mt-0 flex-shrink-0';
    check.checked = chainChecklist.has(node.key);
    check.title = 'Mark as farmed';
    check.addEventListener('change', () => {
        if (check.checked) chainChecklist.add(node.key);
        else chainChecklist.delete(node.key);
        applyChecked();
    });
    header.appendChild(check);
    const nameEl = document.createElement('strong');
    nameEl.textContent = node.name;
    header.appendChild(nameEl);
    const zone = zones[node.zoneId];
    const whereEl = document.createElement('span');
    whereEl.className = 'small text-muted';
    whereEl.textContent = (node.zoneLabel || (zone ? zone.mapName.replace(/_/g, ' ') : `Zone ${node.zoneId}`))
        + (node.isMob ? ' · regular mob' : '');
    header.appendChild(whereEl);
    cardBody.appendChild(header);
    if (node.needs.length > 0) {
        const needsEl = document.createElement('div');
        needsEl.className = 'small';
        const label = document.createElement('span');
        label.className = 'text-muted';
        label.textContent = 'needs ';
        needsEl.appendChild(label);
        const items = document.createElement('strong');
        items.textContent = node.needs.join(' + ');
        needsEl.appendChild(items);
        cardBody.appendChild(needsEl);
    }
    if (node.drops.length > 0 && !node.isTarget) {
        const dropsEl = document.createElement('div');
        dropsEl.className = 'small';
        const label = document.createElement('span');
        label.className = 'text-muted';
        label.textContent = 'drops ';
        dropsEl.appendChild(label);
        const items = document.createElement('span');
        items.className = 'text-warning';
        items.textContent = node.drops.join(', ');
        dropsEl.appendChild(items);
        cardBody.appendChild(dropsEl);
    }
    card.appendChild(cardBody);
    col.appendChild(card);
    applyChecked();
    if (!node.isMob) {
        card.style.cursor = 'pointer';
        card.title = `Jump to ${node.name}`;
        card.addEventListener('click', (event) => {
            if (event.target === check) return;
            closeChainModal();
            goToChainSource({ zoneId: node.zoneId, name: node.name });
        });
    }
    return col;
}

/**
 * Navigates to a pop-chain step's source NM (issue #58): reuses
 * the search jump, which loads the NM's zone and map and focuses
 * it (with the usual cross-zone tracking semantics).
 */
function goToChainSource(from) {
    if (!nmStore || !nmStore.available) return;
    const target = nmStore.forZone(from.zoneId).find((n) => n.name === from.name);
    if (target) {
        jumpToNm(from.zoneId, target);
    } else if (from.zoneId === currentZoneId) {
        setNmFocus(from.zoneId, from.name);
    }
}

/** Persists the TOD map through the main process (fire-and-forget). */
function persistTods() {
    if (!todStore || !window.ffxiAtlas.saveTods) return;
    window.ffxiAtlas.saveTods(todStore.toJSON()).catch(() => {});
}

/** Stamps an NM's TOD to now (issue #46) and persists it. */
function stampTod(key) {
    if (!todStore) return;
    todStore.set(key, Date.now());
    todPrevStates.delete(key); // re-seeded by the next tick
    persistTods();
    updateTodLine(key);
}

/** Clears an NM's TOD (issue #46) and persists the removal. */
function clearTod(key) {
    if (!todStore) return;
    todStore.clear(key);
    todPrevStates.delete(key);
    persistTods();
    updateTodLine(key);
}

/**
 * Refreshes one visible TOD line in place: "Last TOD 13:02 ·
 * ⏱ 02:41:07 ago" plus the window chip (waiting / OPEN / passed)
 * for NMs with a documented respawn window. Windowless and
 * lottery NMs show elapsed time only — they have no clock
 * (issue #46 design, after DWTod).
 */
function updateTodLine(key) {
    const refs = todLineRefs.get(key);
    if (!refs || !todStore) return;
    const status = window.AtlasTod.windowStatus(refs.nm, todStore.get(key), Date.now());
    const { text, chip, clearBtn } = refs;
    if (!status) {
        text.textContent = 'Last TOD: —';
        chip.classList.add('d-none');
        clearBtn.classList.add('d-none');
        return;
    }
    text.textContent =
        `Last TOD ${window.AtlasTod.formatClock(status.tod)} · ⏱ ${window.AtlasTod.formatDuration(status.elapsedMs)} ago`;
    clearBtn.classList.remove('d-none');
    chip.classList.remove('d-none', 'bg-warning', 'text-dark', 'bg-success', 'bg-secondary');
    if (status.state === 'waiting') {
        chip.classList.add('bg-warning', 'text-dark');
        chip.textContent = status.openEnded && refs.nm.kind === 'lottery'
            ? `Lottery in ${window.AtlasTod.formatDuration(status.opensInMs)}`
            : `Window in ${window.AtlasTod.formatDuration(status.opensInMs)}`;
    } else if (status.state === 'open') {
        chip.classList.add('bg-success');
        chip.textContent = status.openEnded
            ? (refs.nm.kind === 'lottery' ? 'LOTTERY OPEN' : 'WINDOW OPEN')
            : status.windowIndex
                ? `WINDOW OPEN ${status.windowIndex}/${status.windowCount}`
                : 'WINDOW OPEN';
    } else if (status.state === 'passed') {
        chip.classList.add('bg-secondary');
        chip.textContent = 'Window passed';
    } else {
        chip.classList.add('d-none');
    }
}

/**
 * The 1-second TOD tick (issue #46): refreshes the visible lines
 * and watches every tracked NM — in any zone — for the
 * waiting -> open transition, which fires a desktop notification.
 */
function todTick() {
    if (!todStore || !nmStore || !nmStore.available) return;
    const now = Date.now();
    for (const key of todStore.keys()) {
        const sep = key.indexOf(':');
        if (sep < 0) continue;
        const zoneId = Number(key.slice(0, sep));
        const name = key.slice(sep + 1);
        const nm = nmStore.forZone(zoneId).find((n) => n.name === name);
        if (!nm) continue;
        const status = window.AtlasTod.windowStatus(nm, todStore.get(key), now);
        if (!status) continue;
        const prev = todPrevStates.get(key);
        if (prev === 'waiting' && status.state === 'open') {
            try {
                new Notification(`Window open: ${name}`, {
                    body: `The respawn window for ${name} is open.`,
                });
            } catch {
                // Notifications are best-effort; the panel chip still turns green.
            }
        }
        todPrevStates.set(key, status.state);
    }
    for (const key of todLineRefs.keys()) updateTodLine(key);
}

/**
 * Fills the NM panel: focus banner, status line and the NM rows for
 * the current map (spawned NMs first, then position-less ones).
 * Never throws (issue #45 fail-safe, same as the treasure panel).
 */
function updateNmPanel() {
    if (!nmStatus || !nmList) return;
    try {
        nmList.innerHTML = '';
        todLineRefs.clear();
        const focusing = focusedNm && focusedNm.zoneId === currentZoneId;
        if (nmFocusBanner) {
            nmFocusBanner.classList.toggle('d-none', !focusing);
            nmFocusBanner.classList.toggle('d-flex', Boolean(focusing));
            if (focusing && nmFocusName) nmFocusName.textContent = focusedNm.name;
        }
        if (!nmStore || !nmStore.available) {
            nmStatus.textContent = 'NM data is unavailable (data/nms.json could not be loaded). The rest of the app is unaffected.';
            return;
        }
        const zoneNms = nmStore.forZone(currentZoneId);
        if (zoneNms.length === 0) {
            nmStatus.textContent = 'No Notorious Monsters recorded for this zone.';
            return;
        }
        const onMapNames = new Set(currentMapNms.map((n) => n.name));
        const noSpawn = zoneNms.filter((n) => n.spawns.length === 0);
        const elsewhere = zoneNms.filter((n) => n.spawns.length > 0 && !onMapNames.has(n.name));
        nmStatus.textContent =
            `${currentMapNms.length} NM${currentMapNms.length === 1 ? '' : 's'} on this map` +
            (elsewhere.length ? ` · ${elsewhere.length} on other maps of this zone` : '') +
            (noSpawn.length ? ` · ${noSpawn.length} without an exact position` : '');
        const renderRow = (nm) => {
            let state = 'normal';
            if (focusing) state = nm.name === focusedNm.name ? 'focused' : 'dimmed';
            nmList.appendChild(buildNmRow(nm, state));
        };
        currentMapNms.forEach(renderRow);
        if (elsewhere.length) {
            const divider = document.createElement('div');
            divider.className = 'small text-muted mt-2 mb-1';
            divider.textContent = 'Other maps in this zone';
            nmList.appendChild(divider);
            for (const nm of elsewhere) {
                const anchor = window.AtlasNm.nmAnchor(nm);
                let mapId = null;
                if (anchor) {
                    const map = getMapIdFromPlayerPosition(window.AtlasNm.toPosition(anchor), zones[currentZoneId]);
                    if (map) mapId = map.mapId;
                }
                const isFocusedNm = focusing && nm.name === focusedNm.name;
                nmList.appendChild(buildNmRow(nm, isFocusedNm ? 'focused' : 'elsewhere', { mapId }));
            }
        }
        noSpawn.forEach(renderRow);
    } catch (error) {
        console.warn('NM panel update failed; feature disabled in the panel only.', error);
        nmStatus.textContent = 'NM data could not be displayed. The rest of the app is unaffected.';
    }
}

/**
 * Navigation history plumbing (issue #60). noteNavigation is the
 * single funnel: user moves push, tracking moves replace. The
 * buttons' disabled state always mirrors the stack ends.
 */
function updateHistoryButtons() {
    if (navBackBtn) navBackBtn.disabled = !navHistory.canBack();
    if (navForwardBtn) navForwardBtn.disabled = !navHistory.canForward();
}

function noteNavigation(zoneId, mapId, mode) {
    if (zoneId === null || zoneId === undefined || zoneId < 0) return;
    if (mode === 'replace') navHistory.replace({ zoneId, mapId });
    else navHistory.push({ zoneId, mapId });
    updateHistoryButtons();
}

/**
 * Back/Forward: a manual navigation, so it mirrors the zone
 * search's side effects — tracking turns off and the search box
 * syncs to the restored zone. v1 restores zone+map only; NM
 * focus is cleared, not restored.
 */
async function goBack() {
    const entry = navHistory.back();
    if (!entry) return;
    await applyHistoryEntry(entry);
}

async function goForward() {
    const entry = navHistory.forward();
    if (!entry) return;
    await applyHistoryEntry(entry);
}

async function applyHistoryEntry(entry) {
    if (entry.home) {
        // Back/Forward can land on the world map (issue #61): the
        // same manual-navigation side effects, then show home.
        trackingSwitch.checked = false;
        isTrackingEnabled = false;
        playerNavigator.visible = false;
        refreshFollowAvailability();
        resetZoneSelection();
        setHomeVisible(true);
        updateHistoryButtons();
        return;
    }
    const zone = zones[entry.zoneId];
    trackingSwitch.checked = false;
    isTrackingEnabled = false;
    playerNavigator.visible = false;
    refreshFollowAvailability();
    if (focusedNm) setNmFocus(entry.zoneId, null);
    if (zoneSearchInput && zone) {
        zoneSearchInput.value = zone.mapName.replace(/_/g, ' ');
    }
    await loadMap(entry.zoneId, entry.mapId);
    updatePlayerDataUI({ mapId: entry.zoneId, zoneId: entry.zoneId });
    updateHistoryButtons();
}

/**
 * World-map home screen (issue #61). The home view and the PIXI
 * map container are mutually exclusive; loadMap always leaves
 * home, and a live tracking packet does too.
 */
function setHomeVisible(visible) {
    homeVisible = visible;
    if (homeView) homeView.classList.toggle('d-none', !visible);
    const mc = document.getElementById('map-container');
    if (mc) mc.classList.toggle('d-none', visible);
}

/**
 * Clears the current zone selection back to the just-launched
 * state (issue #61): no zone, no map, no NM focus, panels at their
 * "pick a zone" texts, Player Data back to N/A and the marker
 * layers emptied. Going home means starting over — leaving the
 * previous zone's NMs and panels behind reads as a bug. Tracking
 * is NOT touched here: if packets are flowing, the next one exits
 * home onto the player's zone as designed.
 */
function resetZoneSelection() {
    currentZoneId = -1;
    currentMapId = -1;
    currentMap = null;
    if (zoneSearchInput) zoneSearchInput.value = '';
    if (nmSearchInput) nmSearchInput.value = '';
    if (focusedNm) focusedNm = null;
    if (playerDataZoneName) playerDataZoneName.textContent = 'N/A';
    if (playerDataMapId) playerDataMapId.textContent = 'N/A';
    if (playerDataCoords) playerDataCoords.textContent = 'N/A';
    if (playerDataClickCoords) playerDataClickCoords.textContent = 'N/A';
    if (mapSprite) mapSprite.texture = PIXI.Texture.EMPTY;
    if (playerNavigator) playerNavigator.visible = false;
    updateRelatedMapsUI(-1);
    redrawTreasureMarkers();
    redrawNmMarkers();
}

/** Shows the world map and records it in the history (issue #60). */
function goHome() {
    if (!worldMapStore || !worldMapStore.available) return;
    resetZoneSelection();
    setHomeVisible(true);
    navHistory.push({ home: true });
    updateHistoryButtons();
}

/** Builds the clickable zone hotspots over the world-map artwork. */
function buildHotspots() {
    if (!homeHotspots || !worldMapStore || !worldMapStore.available) return;
    homeHotspots.innerHTML = '';
    for (const spot of worldMapStore.hotspots) {
        const zone = zones[spot.zoneId];
        const label = zone ? zone.mapName.replace(/_/g, ' ') : spot.name;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'home-hotspot';
        btn.style.left = `${spot.x}%`;
        btn.style.top = `${spot.y}%`;
        btn.style.width = `${spot.w}%`;
        btn.style.height = `${spot.h}%`;
        const regionColor = spot.region ? worldMapStore.regionColor(spot.region) : null;
        if (regionColor) btn.style.setProperty('--region-color', regionColor);
        btn.title = spot.region ? `${label} (${spot.region})` : label;
        const dot = document.createElement('span');
        dot.className = 'hotspot-dot';
        btn.appendChild(dot);
        const chip = document.createElement('span');
        chip.className = 'hotspot-label badge bg-primary';
        chip.textContent = label;
        btn.appendChild(chip);
        btn.addEventListener('click', () => {
            // Mirrors a manual zone selection (like the zone
            // search): tracking turns off, the search box syncs,
            // and the move pushes a history entry.
            trackingSwitch.checked = false;
            isTrackingEnabled = false;
            playerNavigator.visible = false;
            refreshFollowAvailability();
            if (zoneSearchInput && zone) {
                zoneSearchInput.value = zone.mapName.replace(/_/g, ' ');
            }
            loadMap(spot.zoneId, 1);
            updatePlayerDataUI({ mapId: spot.zoneId, zoneId: spot.zoneId });
            noteNavigation(spot.zoneId, 1, 'push');
        });
        homeHotspots.appendChild(btn);
    }
}

/**
 * Prints the conquest region names over the world-map artwork
 * (issue #61 follow-up), where the game puts its region icons.
 * The regions' colors live on the borders of the zones' square
 * markers (see buildHotspots); this SVG layer is text only. The
 * Regions switch toggles the labels here and the colored borders
 * via a class on the home view.
 */
function buildRegions() {
    if (!homeRegions || !worldMapStore || !worldMapStore.available) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    homeRegions.innerHTML = '';
    for (const region of worldMapStore.regions) {
        const label = document.createElementNS(SVG_NS, 'text');
        label.setAttribute('x', region.label[0]);
        label.setAttribute('y', region.label[1]);
        label.setAttribute('class', 'region-label');
        label.textContent = region.name;
        homeRegions.appendChild(label);
    }
    applyRegionsVisibility();
}

/**
 * Plants each nation's original flag at its capital's point
 * (issue #61 follow-up), drawn as an SVG <image> inside the
 * regions layer so the size lives in viewBox units. `flagUrls`
 * maps the data's flag paths to the file URLs the main process
 * resolved; a nation whose flag file is not shipped is skipped.
 */
function buildNations(flagUrls) {
    if (!homeRegions || !worldMapStore || !worldMapStore.available) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    for (const nation of worldMapStore.nations) {
        const url = flagUrls ? flagUrls[nation.flag] : null;
        if (!url) continue;
        const [cx, cy] = nation.capital;
        const frame = document.createElementNS(SVG_NS, 'rect');
        frame.setAttribute('x', cx + 1.1);
        frame.setAttribute('y', cy - 5.5);
        frame.setAttribute('width', 4.6);
        frame.setAttribute('height', 4.6);
        frame.setAttribute('fill', 'none');
        frame.setAttribute('stroke', '#46371e');
        frame.setAttribute('stroke-width', 0.18);
        const img = document.createElementNS(SVG_NS, 'image');
        img.setAttribute('x', cx + 1.1);
        img.setAttribute('y', cy - 5.5);
        img.setAttribute('width', 4.6);
        img.setAttribute('height', 4.6);
        img.setAttribute('href', url);
        img.setAttribute('preserveAspectRatio', 'xMidYMid slice');
        const title = document.createElementNS(SVG_NS, 'title');
        title.textContent = nation.name;
        img.appendChild(title);
        homeRegions.appendChild(img);
        homeRegions.appendChild(frame);
    }
    applyRegionsVisibility();
}

/** Shows or hides the region names + colored marker borders + nation flags. */
function applyRegionsVisibility() {
    const on = Boolean(!regionsToggle || regionsToggle.checked);
    if (homeRegions) homeRegions.classList.toggle('d-none', !on);
    if (homeView) homeView.classList.toggle('regions-off', !on);
}

/**
 * Jumps to an NM chosen in the search (issue #45): loads its zone
 * and its own map and focuses it. A cross-zone jump mirrors manual
 * zone selection — live tracking turns off (and follow with it);
 * in the same zone, tracking stays untouched.
 */
async function jumpToNm(zoneId, nm) {
    const zone = zones[zoneId];
    if (!zone) return;
    let targetMapId = 1;
    const anchor = window.AtlasNm.nmAnchor(nm);
    if (anchor) {
        const map = getMapIdFromPlayerPosition(window.AtlasNm.toPosition(anchor), zone);
        if (map) targetMapId = map.mapId;
    }
    focusedNm = { zoneId, name: nm.name };
    if (zoneId !== currentZoneId) {
        trackingSwitch.checked = false;
        isTrackingEnabled = false;
        playerNavigator.visible = false;
        refreshFollowAvailability();
        if (zoneSearchInput) {
            zoneSearchInput.value = zone.mapName.replace(/_/g, ' ');
        }
        await loadMap(zoneId, targetMapId);
        updatePlayerDataUI({ mapId: zoneId, zoneId: zoneId });
    } else if (targetMapId !== currentMapId) {
        await loadMap(zoneId, targetMapId);
    } else {
        redrawNmMarkers();
    }
    noteNavigation(zoneId, targetMapId, 'push');
}

/** Renders the NM search autocomplete dropdown. */
function renderNmResults() {
    if (!nmResults || !nmSearchInput) return;
    const query = nmSearchInput.value;
    const hits = nmStore && nmStore.available ? nmStore.search(query, 8) : [];
    nmResults.innerHTML = '';
    if (hits.length === 0) {
        nmResults.classList.add('d-none');
        return;
    }
    for (const { zoneId, nm } of hits) {
        const zone = zones[zoneId];
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'list-group-item list-group-item-action py-1 px-2';
        const nameEl = document.createElement('span');
        nameEl.className = 'small fw-semibold';
        // Same-name NMs in different zones are different encounters
        // (Kirin: Sky's in the Shrine vs the Strange Happenings one
        // in Ru'Aun) — flag the ones with a pop chain so the right
        // record is recognizable at a glance.
        const hasChain = chainStore && chainStore.forNm(zoneId, nm.name);
        nameEl.textContent = nm.name + (hasChain ? ' ⛓' : '') + (nm.event ? ' ✦' : '');
        const titles = [];
        if (hasChain) titles.push('Has a pop chain');
        if (nm.event) titles.push(`Event NM — ${nm.event}`);
        if (titles.length) nameEl.title = titles.join(' · ');
        const whereEl = document.createElement('span');
        whereEl.className = 'small text-muted float-end';
        let where = zone ? zone.mapName.replace(/_/g, ' ') : `Zone ${zoneId}`;
        const anchor = window.AtlasNm.nmAnchor(nm);
        if (anchor && zone) {
            const map = getMapIdFromPlayerPosition(window.AtlasNm.toPosition(anchor), zone);
            if (map) where += ` · Map ${map.mapId}`;
        } else {
            where += ' · no exact position';
        }
        whereEl.textContent = where;
        item.appendChild(nameEl);
        item.appendChild(whereEl);
        item.addEventListener('mousedown', (event) => {
            event.preventDefault();
            nmResults.classList.add('d-none');
            nmSearchInput.value = '';
            jumpToNm(zoneId, nm);
        });
        nmResults.appendChild(item);
    }
    nmResults.classList.remove('d-none');
}

/**
 * Converts FFXI game coordinates to pixel coordinates for the map.
 * @param {number} x - The player's X coordinate.
 * @param {number} y - The player's Y coordinate.
 * @param {object} zone - The zone object containing scale and offset data.
 * @returns {{x: number, y: number}} Pixel coordinates.
 */
function gameToPixels(x, y, map) {
    if (map === undefined || map.scale === undefined || map.offsetX === undefined || map.offsetY === undefined) {
        console.warn('Invalid map data for conversion:', map);
        return { x: 0, y: 0 };
    }
    // The conversion factor is derived from the loaded texture's width
    // (see src/coords.js, issue #11) instead of the old fixed x4.
    return window.AtlasCoords.gameToPixels(x, y, map, currentTextureWidth);
}

/**
 * Loads a map texture and displays it on the canvas.
 * @param {number} zoneId - The ID of the zone to load.
 * @param {number} mapId - The ID of the map to load.
 */
async function loadMap(zoneId, mapId) {
    // Loading any zone map leaves the world-map home screen (#61).
    if (homeVisible) setHomeVisible(false);
    currentZoneId = zoneId;
    currentMapId = mapId;
    
    const zone = zones[zoneId];
    let mapPath = No_Map;
    currentMap = null;

    if (zone) {
        const map = zone.maps[mapId - 1];
        if (map) {
            currentMap = map;
            // Use helper function to get the map path
            mapPath = await getMapAssetUrl(zone.mapName, mapId, zone);
        }
    }

    try {
        mapSprite.texture = await loadMapTexture(mapPath);
    } catch (error) {
        console.error(`Failed to load map: ${mapPath}`, error);
        try {
            mapSprite.texture = await loadMapTexture(No_Map);
        } catch (fallbackError) {
            // Even the placeholder failed: keep whatever texture the
            // sprite already has instead of aborting the map change
            // halfway through (issue #70).
            console.error(`Failed to load the no-map placeholder: ${No_Map}`, fallbackError);
        }
    }

    // Remember the real texture size for coordinate conversion (#11) and
    // start each map from the fitted view: manual zoom/pan reset here,
    // and only here (tracking updates must not fight the user, #8).
    if (mapSprite.texture && mapSprite.texture.width) {
        currentTextureWidth = mapSprite.texture.width;
    }
    zoomFactor = 1;
    panX = 0;
    panY = 0;
    resizeAndCenterMap();
    redrawGrid();
    redrawTreasureMarkers();
    redrawNmMarkers();
    updateRelatedMapsUI(zoneId); // Refresh related maps to show active one
}

/**
 * Finds all maps for a given zone and displays them as thumbnails.
 * @param {number | null} zoneId - The ID of the zone to display maps for.
 */
function updateRelatedMapsUI(zoneId) {
    relatedMapsContainer.innerHTML = ''; // Clear previous maps
    const zone = zones[zoneId];
    const maps = zone && zone.maps ? Object.values(zone.maps) : [];

    // Related Maps only makes sense when the zone has another map to
    // relate to; a single-map zone hides the whole panel (issue #26).
    if (relatedMapsCard) {
        relatedMapsCard.classList.toggle('d-none', maps.length <= 1);
    }

    if (!zone || !zone.maps) {
        relatedMapsLoader.classList.add('d-none');
        return;
    }

    relatedMapsLoader.classList.remove('d-none'); // Show loader

    setTimeout(async () => {
        for (const map of maps) {
            const mapId = map.mapId;
            const mapName = zone.mapName;
            const mapPath = await getMapAssetUrl(mapName, mapId, zone);

            const col = document.createElement('div');
            col.className = 'col';

            // Create a wrapper for positioning the badge
            const wrapper = document.createElement('div');
            wrapper.className = 'map-thumb-wrapper';

             // Create the badge for the Map ID
            const badge = document.createElement('span');
            badge.className = 'map-id-badge badge bg-success rounded-pill';
            badge.textContent = `Map ${mapId}`;

            // Create the image thumbnail
            const img = document.createElement('img');
            img.src = mapPath;
            // Add an onerror handler to load the fallback image if the primary one fails
            img.onerror = () => {
                console.warn(`Could not load thumbnail: ${mapPath}. Using fallback.`);
                img.src = No_Map;
            };
            img.className = 'img-fluid rounded related-map-thumb';
            if (mapId === currentMapId) {
                img.classList.add('active');
            }
            img.title = `${mapName.replace(/_/g, ' ')} (Map ${mapId})`;
            
            img.addEventListener('click', () => {
                loadMap(zoneId, mapId);
                updatePlayerDataUI({ mapId: mapId, zoneId: zoneId });
                trackingSwitch.checked = false;
                isTrackingEnabled = false;
                playerNavigator.visible = false;
                refreshFollowAvailability();
                noteNavigation(zoneId, mapId, 'push');
            });

            // Append badge and image to the wrapper
            wrapper.appendChild(badge);
            wrapper.appendChild(img);
            
            // Append the wrapper to the column
            col.appendChild(wrapper);
            relatedMapsContainer.appendChild(col);
        }
        relatedMapsLoader.classList.add('d-none'); // Hide loader
    }, 10);
}

/**
 * Updates the player data display on the UI.
 * @param {object} data - The player data object {x, y, z, zoneId, mapId}.
 */
function updatePlayerDataUI(data) {
    const zone = zones[data.zoneId];
    const zoneLabel = zone ? zone.mapName.replace(/_/g, ' ') : 'Unknown';
    // With protocol v2 the character name travels in the packet (#10).
    playerDataZoneName.textContent = data.name ? `${data.name} · ${zoneLabel}` : zoneLabel;
    playerDataMapId.textContent = data.mapId || 'N/A';
    playerDataCoords.textContent = data.x ? `${data.x.toFixed(2)}, ${data.y.toFixed(2)}, ${data.z.toFixed(2)}` : 'N/A';
}

/**
 * Updates the player rotation (heading position) on the UI.
 * @param {object} position2d - The player position object {x, y}
 * @param {object} playerNavigator - The player navigator sprite.
 */
function calculateHeadingRotation(position2d, playerNavigator) {
    const dx = position2d.x - playerState.lastX;
    const dy = position2d.y - playerState.lastY;

    // Only update heading if the player has moved a meaningful amount
    if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
        // Calculate the angle of movement and rotate the navigator
        // The PI/2 offset aligns the "up" pointing sprite with the direction of movement
        playerNavigator.rotation = Math.atan2(dy, dx) + (Math.PI / 2);
        playerState.isMoving = true;
    } else {
        playerState.isMoving = false;
    }
    
    // Update the last known position for the next frame's calculation
    playerState.lastX = position2d.x;
    playerState.lastY = position2d.y;
}

/**
 * Converts a game heading (radians, protocol v2) to the navigator
 * sprite's rotation. Isolated in one place on purpose: the exact zero
 * point and sign of FFXI's heading against this sprite (drawn pointing
 * up) must be calibrated in game; until then this is a first
 * approximation and the delta-based inference remains the fallback when
 * no heading arrives.
 */
function headingToNavigatorRotation(heading) {
    return heading;
}

/**
 * Applies a protocol-v2 heading to the navigator, keeping the movement
 * bookkeeping (for the blink animation) from the position delta.
 */
function applyHeading(heading, position2d, playerNavigator) {
    const dx = position2d.x - playerState.lastX;
    const dy = position2d.y - playerState.lastY;
    playerState.isMoving = Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1;
    playerState.lastX = position2d.x;
    playerState.lastY = position2d.y;
    playerNavigator.rotation = headingToNavigatorRotation(heading);
}

/**
 * checks if the player is within a specified range.
 * @param {object} playerPosition - The player position object {x, y}   
 * @param {object} range - Ranges object containing x1, x2, y1, y2.
 * @returns {boolean} True if the player is within the range, false otherwise.
 */
function isPlayerInRange(playerPosition, range) {
    if (playerPosition.x < range.x1 || playerPosition.x > range.x2 || 
        playerPosition.y < range.y1 || playerPosition.y > range.y2 || 
        playerPosition.z < range.z1 || playerPosition.z > range.z2) {
        return false; // Player is outside the range
    }
    return true; // Player is within the range
}

/**
 * checks in which map the player is based on their position.
 * This is necessary for zones with multiple maps.
 * @param {object} playerPosition - The player position object {x, y}
 * @param {object} zone - the zone object containing map data.
 * @returns {object} The map ID if found, null if not found.
 */
function getMapIdFromPlayerPosition(playerPosition, zone) {
    const maps = Object.values(zone?.maps ?? {});
    for (const map of maps) {
        for (const range of Object.values(map.ranges)) {
            if (isPlayerInRange(playerPosition, range)) {
                return map;
            }
        }
    }
    return maps.length > 0 ? maps[0] : null; // Default to first map if no range matches
}

/**
 * Wires the view controls (issue #8): wheel zoom centered on the cursor,
 * drag to pan, zoom buttons, grid toggle and click-to-inspect game
 * coordinates. Attached to the canvas DOM element; coordinates are
 * converted through the container transform so they stay correct at any
 * zoom/pan.
 */
function setupViewControls() {
    const canvas = app.canvas;
    const canvasPoint = (event) => {
        const rect = canvas.getBoundingClientRect();
        // The canvas CSS size can differ from its pixel size; normalize.
        return {
            x: (event.clientX - rect.left) * (canvas.width / rect.width),
            y: (event.clientY - rect.top) * (canvas.height / rect.height),
        };
    };

    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        zoomAt(canvasPoint(event), event.deltaY < 0 ? 1.1 : 1 / 1.1);
    }, { passive: false });

    // Drag to pan; a press that barely moves counts as a click.
    let dragState = null;
    canvas.addEventListener('pointerdown', (event) => {
        dragState = { startX: event.clientX, startY: event.clientY, panX, panY, moved: false };
        canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
        if (!dragState) {
            return;
        }
        const rect = canvas.getBoundingClientRect();
        const dx = (event.clientX - dragState.startX) * (canvas.width / rect.width);
        const dy = (event.clientY - dragState.startY) * (canvas.height / rect.height);
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
            dragState.moved = true;
        }
        if (dragState.moved) {
            // A manual drag takes over the view: follow-cam turns off
            // (and its switch unchecks) instead of fighting the user.
            if (followEnabled) {
                setFollowEnabled(false);
            }
            panX = dragState.panX + dx;
            panY = dragState.panY + dy;
            applyViewTransform();
        }
    });
    canvas.addEventListener('pointerup', (event) => {
        const wasDrag = dragState && dragState.moved;
        dragState = null;
        if (wasDrag || !currentMap) {
            return;
        }
        // Click: canvas point -> container-local (texture) pixels -> game.
        const point = canvasPoint(event);
        const local = {
            x: (point.x - mapContainer.x) / mapContainer.scale.x,
            y: (point.y - mapContainer.y) / mapContainer.scale.y,
        };
        const game = window.AtlasCoords.pixelsToGame(local.x, local.y, currentMap, currentTextureWidth);
        if (game && playerDataClickCoords) {
            playerDataClickCoords.textContent = `${game.x.toFixed(2)}, ${game.y.toFixed(2)}`;
        }
    });

    if (zoomInBtn) {
        zoomInBtn.addEventListener('click', () => zoomAt({ x: app.renderer.screen.width / 2, y: app.renderer.screen.height / 2 }, 1.25));
    }
    if (zoomOutBtn) {
        zoomOutBtn.addEventListener('click', () => zoomAt({ x: app.renderer.screen.width / 2, y: app.renderer.screen.height / 2 }, 1 / 1.25));
    }
    if (zoomResetBtn) {
        zoomResetBtn.addEventListener('click', () => {
            resetView();
            // Reset also re-centers on the player and re-enables follow
            // (when tracking is on): "fitted view + following me" is the
            // fastest way back to a known-good view (issue #7).
            if (isTrackingEnabled) {
                setFollowEnabled(true);
                centerOnPlayer();
            }
        });
    }
    if (followToggle) {
        followToggle.addEventListener('change', (event) => {
            // Re-centering happens on the next position update (they
            // stream in continuously while playing).
            setFollowEnabled(event.target.checked);
        });
    }
    if (themeToggle) {
        // Dark mode (issue #7, requested by @TeldinStarstorm). The saved
        // theme is applied before first paint by the inline script in
        // renderer.html; here we only sync the switch and persist
        // changes. Bootstrap 5.3 does the rest via data-bs-theme.
        themeToggle.checked = document.documentElement.getAttribute('data-bs-theme') === 'dark';
        themeToggle.addEventListener('change', (event) => {
            const theme = event.target.checked ? 'dark' : 'light';
            document.documentElement.setAttribute('data-bs-theme', theme);
            try {
                localStorage.setItem('ffxi-atlas-theme', theme);
            } catch (e) { /* persistence is best-effort */ }
        });
    }
    // Dockable panels (issues #26 + #27): panels live in dock zones
    // (left / right / bottom of the map), can be reordered and dragged
    // between zones by their card headers, and collapse from those
    // same headers. The arrangement persists as layout.json in
    // userData through the main process; a localStorage mirror under
    // 'ffxi-atlas-layout' lets the inline script in renderer.html
    // restore it before first paint. If the AtlasLayout module failed
    // to load, panels stay where the HTML puts them and only
    // collapsing works (against the mirror alone).
    const Layout = window.AtlasLayout || null;
    const panelCards = new Map();
    document.querySelectorAll('[data-panel-card]').forEach((card) => {
        panelCards.set(card.getAttribute('data-panel-card'), card);
    });
    const dockZones = new Map();
    document.querySelectorAll('.dock-zone').forEach((zoneEl) => {
        dockZones.set(zoneEl.getAttribute('data-zone'), zoneEl);
    });

    let panelLayout = Layout ? Layout.defaultLayout() : { zones: {}, collapsed: {} };
    // Seed from the mirror (it is what the pre-paint script applied);
    // without one, migrate the pre-#27 collapse states.
    try {
        const mirror = JSON.parse(localStorage.getItem('ffxi-atlas-layout') || 'null');
        if (mirror && Layout) {
            panelLayout = Layout.sanitizeLayout(mirror);
        } else {
            const legacy = JSON.parse(localStorage.getItem('ffxi-atlas-panels') || '{}');
            for (const [panel, expanded] of Object.entries(legacy)) {
                if (panelCards.has(panel)) {
                    panelLayout.collapsed[panel] = !expanded;
                }
            }
        }
    } catch (e) { /* no seed available: defaults */ }

    function persistLayout() {
        try {
            localStorage.setItem('ffxi-atlas-layout', JSON.stringify(panelLayout));
        } catch (e) { /* persistence is best-effort */ }
        if (window.ffxiAtlas && window.ffxiAtlas.saveLayout) {
            window.ffxiAtlas.saveLayout(panelLayout);
        }
    }

    function applyCollapsedStates() {
        for (const [panel, card] of panelCards) {
            const body = document.getElementById('panel-body-' + panel);
            const toggle = card.querySelector('.panel-toggle');
            if (!body || !toggle) {
                continue;
            }
            const collapsed = panelLayout.collapsed[panel] === true;
            body.classList.toggle('d-none', collapsed);
            toggle.setAttribute('aria-expanded', String(!collapsed));
        }
    }

    function applyLayout() {
        if (Layout) {
            for (const zone of Layout.ZONES) {
                const dock = dockZones.get(zone);
                if (!dock) {
                    continue;
                }
                for (const panel of panelLayout.zones[zone]) {
                    const card = panelCards.get(panel);
                    if (card) {
                        dock.appendChild(card);
                    }
                }
            }
        }
        for (const dock of dockZones.values()) {
            const hasCards = dock.querySelectorAll('[data-panel-card]').length > 0;
            dock.classList.toggle('dock-zone-empty', !hasCards);
        }
        // Toolbar group order (top bar only): groups are inserted
        // in the saved order ahead of the version badge, which
        // always stays last.
        if (Layout && Array.isArray(panelLayout.toolbar)) {
            const bar = document.getElementById('toolbar-body');
            const versionEl = document.getElementById('app-version');
            if (bar && versionEl) {
                for (const id of panelLayout.toolbar) {
                    const group = bar.querySelector(`[data-toolbar-group="${id}"]`);
                    if (group) {
                        bar.insertBefore(group, versionEl);
                    }
                }
            }
        }
        applyCollapsedStates();
    }

    // The layout.json in userData is authoritative once it arrives;
    // the mirror only covers the first paint.
    if (Layout && window.ffxiAtlas && window.ffxiAtlas.loadLayout) {
        window.ffxiAtlas.loadLayout().then((saved) => {
            if (saved) {
                panelLayout = Layout.sanitizeLayout(saved);
                applyLayout();
                try {
                    localStorage.setItem('ffxi-atlas-layout', JSON.stringify(panelLayout));
                } catch (e) { /* persistence is best-effort */ }
            }
        }).catch(() => { /* keep the mirrored layout */ });
    }

    // Always-visible app version (issue #66): support reports kept
    // arriving without it, and the About panels are clicks away (on
    // macOS the system one even showed Electron's version).
    const appVersionEl = document.getElementById('app-version');
    if (appVersionEl && window.ffxiAtlas && window.ffxiAtlas.getVersion) {
        window.ffxiAtlas.getVersion().then((version) => {
            if (version) {
                appVersionEl.textContent = `v${version}`;
            }
        }).catch(() => { /* the label just stays empty */ });
    }

    document.querySelectorAll('.panel-toggle').forEach((toggle) => {
        toggle.addEventListener('click', () => {
            const panel = toggle.getAttribute('data-panel');
            const body = panel && document.getElementById('panel-body-' + panel);
            if (!panel || !body) {
                return;
            }
            const expanded = !body.classList.toggle('d-none');
            toggle.setAttribute('aria-expanded', String(expanded));
            panelLayout.collapsed[panel] = !expanded;
            persistLayout();
        });
    });

    // Drag & drop between dock zones, header as the handle. While
    // dragging, the card is re-inserted live so the user sees where
    // it will land; the model is rebuilt from the DOM on drop, and
    // restored from the model if the drag ends without a drop.
    let draggedPanel = null;
    function zoneInsertionPoint(zoneEl, event) {
        const horizontal = zoneEl.getAttribute('data-zone') === 'bottom';
        const cards = [...zoneEl.querySelectorAll('[data-panel-card]')]
            .filter((card) => !card.classList.contains('panel-card-dragging') && !card.classList.contains('d-none'));
        for (const card of cards) {
            const rect = card.getBoundingClientRect();
            const past = horizontal
                ? event.clientX < rect.left + rect.width / 2
                : event.clientY < rect.top + rect.height / 2;
            if (past) {
                return card;
            }
        }
        return null;
    }
    if (Layout) {
        for (const [panel, card] of panelCards) {
            const header = card.querySelector('.card-header');
            if (!header) {
                continue;
            }
            header.setAttribute('draggable', 'true');
            header.addEventListener('dragstart', (event) => {
                draggedPanel = panel;
                card.classList.add('panel-card-dragging');
                document.body.classList.add('atlas-dragging');
                if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = 'move';
                    try {
                        event.dataTransfer.setData('text/plain', panel);
                    } catch (e) { /* older engines */ }
                }
            });
            header.addEventListener('dragend', () => {
                card.classList.remove('panel-card-dragging');
                document.body.classList.remove('atlas-dragging');
                dockZones.forEach((dock) => dock.classList.remove('drop-hover'));
                if (draggedPanel) {
                    // No drop rebuilt the model: revert the DOM to
                    // the saved arrangement.
                    applyLayout();
                }
                draggedPanel = null;
            });
        }
        for (const [zone, dock] of dockZones) {
            dock.addEventListener('dragover', (event) => {
                if (!draggedPanel) {
                    return;
                }
                event.preventDefault();
                if (event.dataTransfer) {
                    event.dataTransfer.dropEffect = 'move';
                }
                dockZones.forEach((d) => d.classList.toggle('drop-hover', d === dock));
                const draggedCard = panelCards.get(draggedPanel);
                const before = zoneInsertionPoint(dock, event);
                if (before) {
                    if (before !== draggedCard) {
                        dock.insertBefore(draggedCard, before);
                    }
                } else {
                    dock.appendChild(draggedCard);
                }
            });
            dock.addEventListener('drop', (event) => {
                if (!draggedPanel) {
                    return;
                }
                event.preventDefault();
                const zones = {};
                for (const [z, d] of dockZones) {
                    zones[z] = [...d.querySelectorAll('[data-panel-card]')]
                        .map((card) => card.getAttribute('data-panel-card'));
                }
                panelLayout = Layout.sanitizeLayout({ zones, collapsed: panelLayout.collapsed, toolbar: panelLayout.toolbar });
                draggedPanel = null;
                document.body.classList.remove('atlas-dragging');
                dockZones.forEach((d) => d.classList.remove('drop-hover'));
                applyLayout();
                persistLayout();
            });
        }
        // Toolbar groups reorder along the top bar only, dragged by
        // their caption — the groups themselves hold switches and
        // buttons, so the caption is the handle, like the panels'
        // headers are. Same live-insert behaviour as the docks: the
        // model is rebuilt from the DOM on drop and restored if the
        // drag ends without one.
        const toolbarBody = document.getElementById('toolbar-body');
        const toolbarGroups = new Map();
        document.querySelectorAll('[data-toolbar-group]').forEach((group) => {
            toolbarGroups.set(group.getAttribute('data-toolbar-group'), group);
        });
        let draggedGroup = null;
        if (toolbarBody) {
            for (const [groupId, group] of toolbarGroups) {
                const label = group.querySelector('.toolbar-group-label');
                if (!label) {
                    continue;
                }
                label.setAttribute('draggable', 'true');
                label.title = 'Drag to reorder the toolbar';
                label.addEventListener('dragstart', (event) => {
                    draggedGroup = groupId;
                    group.classList.add('toolbar-group-dragging');
                    if (event.dataTransfer) {
                        event.dataTransfer.effectAllowed = 'move';
                        try {
                            event.dataTransfer.setData('text/plain', groupId);
                        } catch (e) { /* older engines */ }
                    }
                });
                label.addEventListener('dragend', () => {
                    group.classList.remove('toolbar-group-dragging');
                    if (draggedGroup) {
                        // No drop rebuilt the model: revert the DOM
                        // to the saved order.
                        applyLayout();
                    }
                    draggedGroup = null;
                });
            }
            toolbarBody.addEventListener('dragover', (event) => {
                if (!draggedGroup) {
                    return;
                }
                event.preventDefault();
                if (event.dataTransfer) {
                    event.dataTransfer.dropEffect = 'move';
                }
                const draggedEl = toolbarGroups.get(draggedGroup);
                const versionEl = document.getElementById('app-version');
                let before = null;
                for (const el of toolbarBody.querySelectorAll('[data-toolbar-group]')) {
                    if (el === draggedEl) {
                        continue;
                    }
                    const rect = el.getBoundingClientRect();
                    if (event.clientX < rect.left + rect.width / 2) {
                        before = el;
                        break;
                    }
                }
                if (before) {
                    toolbarBody.insertBefore(draggedEl, before);
                } else if (versionEl) {
                    toolbarBody.insertBefore(draggedEl, versionEl);
                }
            });
            toolbarBody.addEventListener('drop', (event) => {
                if (!draggedGroup) {
                    return;
                }
                event.preventDefault();
                const order = [...toolbarBody.querySelectorAll('[data-toolbar-group]')]
                    .map((el) => el.getAttribute('data-toolbar-group'));
                panelLayout = Layout.sanitizeLayout({
                    zones: panelLayout.zones,
                    collapsed: panelLayout.collapsed,
                    toolbar: order,
                });
                draggedGroup = null;
                applyLayout();
                persistLayout();
            });
        }
        const layoutResetBtn = document.getElementById('layout-reset-btn');
        if (layoutResetBtn) {
            layoutResetBtn.addEventListener('click', () => {
                panelLayout = Layout.defaultLayout();
                applyLayout();
                persistLayout();
            });
        }
    }
    if (gridToggle) {
        gridToggle.addEventListener('change', (event) => {
            gridEnabled = event.target.checked;
            redrawGrid();
        });
    }
    if (chestsToggle) {
        chestsToggle.addEventListener('change', (event) => {
            treasureTypeEnabled.chest = event.target.checked;
            redrawTreasureMarkers();
        });
    }
    if (coffersToggle) {
        coffersToggle.addEventListener('change', (event) => {
            treasureTypeEnabled.coffer = event.target.checked;
            redrawTreasureMarkers();
        });
    }
    if (nmsToggle) {
        nmsToggle.addEventListener('change', (event) => {
            nmEnabled = event.target.checked;
            redrawNmMarkers();
        });
    }
    // Back/Forward controls (issue #60): toolbar buttons, the
    // browser shortcuts and the mouse side buttons.
    if (navBackBtn) navBackBtn.addEventListener('click', () => { goBack(); });
    if (navForwardBtn) navForwardBtn.addEventListener('click', () => { goForward(); });
    window.addEventListener('keydown', (event) => {
        if (!event.altKey) return;
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            goBack();
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            goForward();
        }
    });
    window.addEventListener('pointerdown', (event) => {
        if (event.button === 3) {
            event.preventDefault();
            goBack();
        } else if (event.button === 4) {
            event.preventDefault();
            goForward();
        }
    });
    if (nmSearchInput) {
        nmSearchInput.addEventListener('input', renderNmResults);
        nmSearchInput.addEventListener('focus', renderNmResults);
        nmSearchInput.addEventListener('blur', () => {
            // Let a result's mousedown land before the list hides.
            setTimeout(() => { if (nmResults) nmResults.classList.add('d-none'); }, 150);
        });
        nmSearchInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && nmResults && nmResults.firstChild) {
                event.preventDefault();
                nmResults.firstChild.dispatchEvent(new MouseEvent('mousedown'));
            }
        });
    }
    if (nmShowAllBtn) {
        nmShowAllBtn.addEventListener('click', () => setNmFocus(currentZoneId, null));
    }
    if (treasureResetBtn) {
        // Start a fresh round on this map for the visible type(s):
        // each hunt resets independently.
        treasureResetBtn.addEventListener('click', () => {
            if (treasureHunt) {
                for (const type of enabledTreasureTypes()) {
                    treasureHunt.resetMap(currentZoneId, currentMapId, type);
                }
                redrawTreasureMarkers();
            }
        });
    }
    if (treasureFoundBtn) {
        // The box was found: end the hunt for the visible type(s).
        treasureFoundBtn.addEventListener('click', () => {
            if (treasureHunt) {
                for (const type of enabledTreasureTypes()) {
                    treasureHunt.resetZone(currentZoneId, type);
                }
                redrawTreasureMarkers();
            }
        });
    }
    if (fullscreenBtn) {
        // Fullscreen toggle (issue #7, requested by @Xahtrog). Uses the
        // standard Fullscreen API on the renderer document only; the main
        // process and preload are not involved.
        fullscreenBtn.addEventListener('click', () => {
            if (document.fullscreenElement) {
                document.exitFullscreen();
            } else {
                const request = document.documentElement.requestFullscreen();
                if (request && typeof request.catch === 'function') {
                    request.catch(() => { /* fullscreen denied: stay windowed */ });
                }
            }
        });
        document.addEventListener('fullscreenchange', () => {
            fullscreenBtn.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
            // The canvas CSS tracks its container (width/height: 100%), and
            // PIXI's own 'resize' hook also recomputes the base fit; call it
            // here as well so the fitted view is correct immediately after
            // the layout change.
            resizeAndCenterMap();
        });
    }
}

/**
 * Initializes the entire application.
 */
async function initialize() {
    // Init PIXI. The renderer tracks #map-container's real size via
    // resizeTo (issue #29): with a fixed size the CSS stretched the
    // canvas to fill the layout and the map lost its aspect ratio
    // whenever the window was resized. With resizeTo, renderer.screen
    // is the true container size, the 'resize' event below actually
    // fires, and resizeAndCenterMap's uniform fit works as designed.
    await app.init({
        background: '#343a40',
        resizeTo: document.getElementById('map-container'),
    });
    document.getElementById('map-container').appendChild(app.canvas);
    app.stage.addChild(mapContainer);
    mapContainer.x = 0;
    mapContainer.y = 0;

    // Enable sorting on the container to respect zIndex.
    mapContainer.sortableChildren = true;

    // Resolve the fallback map path and load zone data (both async now,
    // served by the main process, issue #12)
    No_Map = await window.ffxiAtlas.resolveMap('no_map.png');

    // When the maps folder changes from the application menu (issue
    // #51), refresh the fallback path and reload the map on screen so
    // the new folder takes effect without restarting the app.
    window.ffxiAtlas.onMapsDirChanged(async () => {
        No_Map = await window.ffxiAtlas.resolveMap('no_map.png');
        if (currentZoneId !== -1) {
            await loadMap(currentZoneId, currentMapId);
        }
    });
    zones = await window.ffxiAtlas.loadZones();

    // Treasure data (issue #44), fail-safe: any problem leaves the
    // store unavailable, the switch disabled and a friendly notice in
    // the panel — the app itself runs on untouched.
    try {
        treasureStore = window.AtlasTreasure.createStore(await window.ffxiAtlas.loadTreasure());
    } catch (error) {
        console.warn('Treasure data failed to load; markers disabled.', error);
        treasureStore = window.AtlasTreasure.createStore(null);
    }
    treasureHunt = window.AtlasTreasure.createHunt();
    if (!treasureStore.available) {
        treasureTypeEnabled.chest = false;
        treasureTypeEnabled.coffer = false;
        for (const toggle of [chestsToggle, coffersToggle]) {
            if (toggle) {
                toggle.checked = false;
                toggle.disabled = true;
            }
        }
    }
    updateTreasurePanel();

    // NM data (issue #45), same fail-safe pattern as treasure.
    try {
        nmStore = window.AtlasNm.createStore(await window.ffxiAtlas.loadNms());
    } catch (error) {
        console.warn('NM data failed to load; markers disabled.', error);
        nmStore = window.AtlasNm.createStore(null);
    }

    // TOD state (issue #46): persisted TODs, restored at startup;
    // the tick starts once and runs for the app's lifetime.
    try {
        todStore = window.AtlasTod.createTodStore(await window.ffxiAtlas.loadTods());
    } catch (error) {
        console.warn('TOD state failed to load; tracker starts empty.', error);
        todStore = window.AtlasTod.createTodStore(null);
    }
    setInterval(todTick, 1000);

    // Pop chains (issue #58), same fail-safe pattern.
    try {
        chainStore = window.AtlasChains.createStore(await window.ffxiAtlas.loadChains());
    } catch (error) {
        console.warn('Chain data failed to load; pop chains hidden.', error);
        chainStore = window.AtlasChains.createStore(null);
    }
    if (!nmStore.available) {
        nmEnabled = false;
        if (nmsToggle) {
            nmsToggle.checked = false;
            nmsToggle.disabled = true;
        }
        if (nmSearchInput) {
            nmSearchInput.disabled = true;
        }
    }
    updateNmPanel();

    Object.entries(zones).forEach(([zoneId, zone]) => {
        const option = document.createElement('option');
        // Use a more readable format for the display value
        option.value = zone.mapName.replace(/_/g, ' ');
        // Store the mapId in a data attribute for easy retrieval
        option.dataset.zoneId = zoneId;
        zoneDatalist.appendChild(option);
    });

    // Load map and player assets. The sprite starts EMPTY (issue
    // #70): starting it on the no-map placeholder made the first
    // zone selection flash a bogus NO MAP until the real texture
    // landed. The placeholder is still preloaded into the texture
    // cache so a genuinely missing map falls back instantly.
    loadMapTexture(No_Map).catch(() => {});
    mapSprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
    mapSprite.zIndex = 0; // Set map to be at the bottom layer
    mapContainer.addChild(mapSprite);

    // Grid overlay lives between the map sprite (zIndex 0) and the player.
    gridGraphics = new PIXI.Graphics();
    gridGraphics.zIndex = 1;
    mapContainer.addChild(gridGraphics);

    // Treasure marker layer (issue #44): same band as the grid, under
    // the player (zIndex 2). The generic marker-layer slot — NM spawn
    // markers (issue #45) will get their own layer alongside this one.
    treasureLayer = new PIXI.Container();
    treasureLayer.zIndex = 1;
    mapContainer.addChild(treasureLayer);

    // NM marker layer (issue #45): same band, added after treasure so
    // NM stars draw above chest/coffer markers where they overlap.
    nmLayer = new PIXI.Container();
    nmLayer.zIndex = 1;
    mapContainer.addChild(nmLayer);

    const navigatorTexture = await PIXI.Assets.load(await window.ffxiAtlas.getPath('assets/compass/playerNavigator_3.png'));
    playerNavigator = new PIXI.Sprite(navigatorTexture);
    playerContainer.zIndex = 2;
    mapContainer.addChild(playerContainer);
    playerContainer.x = 0;
    playerContainer.y = 0;
    playerContainer.addChild(playerNavigator);
    playerNavigator.anchor.set(0.5, 0.5);
    playerNavigator.position.set(PlayerNavigatorInit.X, PlayerNavigatorInit.Y);
    playerNavigator.scale.set(0.5, 0.5);
    playerNavigator.visible = true; // Initially visible
    playerNavigator.zIndex = 1;

    // Call the new encapsulated animation function
    startPlayerNavigatorAnimation();

    // Setup resize listener
    app.renderer.on('resize', resizeAndCenterMap);
    resizeAndCenterMap(); // Call once for initial sizing

    // The vendored PixiJS 8.1.5 resizeTo only reacts to *window*
    // resizes: a container-only resize — a panel docked left or below
    // the map shrinking it (issue #27) — leaves the renderer at the
    // old size while the canvas CSS (#map-container canvas is 100% x
    // 100%) stretches the stale buffer into the new box, distorting
    // the map's aspect ratio. Observe the container ourselves and
    // resize the renderer to match; its 'resize' event then refits
    // the map uniformly.
    const mapContainerEl = document.getElementById('map-container');
    if (mapContainerEl && typeof ResizeObserver !== 'undefined') {
        let lastContainerW = 0;
        let lastContainerH = 0;
        const containerObserver = new ResizeObserver(() => {
            const w = mapContainerEl.clientWidth;
            const h = mapContainerEl.clientHeight;
            if (w > 0 && h > 0 && (w !== lastContainerW || h !== lastContainerH)) {
                lastContainerW = w;
                lastContainerH = h;
                app.renderer.resize(w, h);
            }
        });
        containerObserver.observe(mapContainerEl);
    }

    setupViewControls();
    refreshFollowAvailability(); // Tracking starts on: follow is available

    // World-map home screen (issue #61), fail-safe like the other
    // datasets: without the data file or the artwork there is no
    // home screen (and no Home button) and the app starts on the
    // zone map exactly as before.
    try {
        const worldMap = await window.ffxiAtlas.loadWorldMap();
        worldMapStore = window.AtlasWorldMap.createStore(worldMap ? worldMap.data : null);
        if (worldMapStore.available && worldMap && worldMap.imageUrl) {
            worldMapImg.src = worldMap.imageUrl;
            buildHotspots();
            buildRegions();
            buildNations(worldMap.flagUrls || {});
            if (homeBtn) {
                homeBtn.classList.remove('d-none');
                homeBtn.addEventListener('click', goHome);
            }
            if (worldMapStore.regions.length > 0 && regionsSwitchWrap && regionsToggle) {
                regionsSwitchWrap.classList.remove('d-none');
                regionsToggle.addEventListener('change', applyRegionsVisibility);
            }
            // The app opens on the world map; it is the bottom
            // entry of the navigation history (issue #60).
            setHomeVisible(true);
            navHistory.push({ home: true });
            updateHistoryButtons();
        }
    } catch (error) {
        console.warn('World map failed to load; home screen disabled.', error);
        worldMapStore = window.AtlasWorldMap.createStore(null);
    }

    // --- Event Listeners ---

    // Listener for the tracking mode switch
    trackingSwitch.addEventListener('change', (event) => {
        isTrackingEnabled = event.target.checked;
        playerNavigator.visible = isTrackingEnabled;
        refreshFollowAvailability();
        if (!isTrackingEnabled) {
            // Clear player data when tracking is off
            updatePlayerDataUI({});
        }
    });

    // Listener for the zone search input
    zoneSearchInput.addEventListener('input', (event) => {
        const selectedValue = event.target.value;
        const selectedOption = Array.from(zoneDatalist.options).find(opt => opt.value === selectedValue);
        
        if (selectedOption) {
            const zoneId = parseInt(selectedOption.dataset.zoneId, 10);
            
            // Manually load the selected map and disable tracking
            trackingSwitch.checked = false;
            isTrackingEnabled = false;
            playerNavigator.visible = false;
            refreshFollowAvailability();
            loadMap(zoneId, 1);
            updatePlayerDataUI({ mapId: zoneId, zoneId: zoneId});
            noteNavigation(zoneId, 1, 'push');
            // currentZoneId = zoneId;
        }
    });

    // Listener for position updates from the main process
    window.ffxiAtlas.onPositionUpdate(async ({ x, y, z, zoneId, name, heading }) => {
        if (!isTrackingEnabled) {
            return; // Do nothing if tracking is disabled
        }

        const zone = zones[zoneId];
        if (!zone) {
            console.warn(`Unknown zone ID: ${zoneId}`);
            if (currentZoneId !== -1) {
                await loadMap(null, null);
            }
            return;
        }
        // A live packet always leaves the home screen (issue #61):
        // the player is somewhere real — show their map.
        if (homeVisible) setHomeVisible(false);
        // Zones with multiple maps should handle mapId differently
        let map = getMapIdFromPlayerPosition({x: x, y: y, z: z}, zone);
        if (!map) return;
        // If the map has changed, update the map texture
        if (zoneId !== currentZoneId || map.mapId !== currentMapId) {
            await loadMap(zoneId, map.mapId);
            // Following the player is not a user navigation: it
            // rewrites the current history entry instead of
            // pushing a new one (issue #60).
            noteNavigation(zoneId, map.mapId, 'replace');
        }
        currentMap = map;

        // Update UI and player navigator position
        updatePlayerDataUI({ x, y, z, zoneId, mapId: map.mapId, name });
        const position2d = gameToPixels(x, y, map);
        // Protocol v2 sends the real heading (#10); legacy CSV packets
        // keep the delta-based inference.
        if (typeof heading === 'number' && Number.isFinite(heading)) {
            applyHeading(heading, position2d, playerNavigator);
        } else {
            calculateHeadingRotation(position2d, playerNavigator);
        }
        playerNavigator.position.set(position2d.x, position2d.y);

        // Follow-cam (issue #7): keep the player centered at the user's
        // current zoom by adjusting only the pan.
        lastPlayerLocal = position2d;
        if (followEnabled) {
            centerOnPlayer();
        }
    });
}

// --- Start the App ---
initialize();

// TEMPORARY debug bridge for the coordinate-grid investigation:
// exposes the module-scoped grid state to DevTools (renderer.js is
// a module, so its bindings are not reachable from the console
// directly). Remove once the grid issue is resolved.
window.__atlasDebug = {
    gridState() {
        return {
            gridEnabled,
            hasMap: !!currentMap,
            texValid: !!(mapSprite && mapSprite.texture && mapSprite.texture.valid),
            texW: mapSprite && mapSprite.texture ? mapSprite.texture.width : null,
            gridExists: !!gridGraphics,
            gridParentIsMapContainer: gridGraphics ? gridGraphics.parent === mapContainer : false,
            gridVisible: gridGraphics ? gridGraphics.visible : null,
            gridZ: gridGraphics ? gridGraphics.zIndex : null,
            spriteZ: mapSprite ? mapSprite.zIndex : null,
            mapChildren: mapContainer ? mapContainer.children.length : null,
            rendererType: app ? app.renderer.type : null,
        };
    },
    gridForce() {
        gridEnabled = true;
        redrawGrid();
        return this.gridState();
    },
    gridTestLine() {
        if (!gridGraphics) {
            return 'no gridGraphics';
        }
        gridGraphics.setStrokeStyle({ width: 16, color: 0xff0000, alpha: 1 });
        gridGraphics.moveTo(0, 0);
        gridGraphics.lineTo(1024, 1024);
        gridGraphics.stroke();
        return 'drawn';
    },
};
