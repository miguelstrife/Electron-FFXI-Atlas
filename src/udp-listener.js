const dgram = require('dgram');
const socket = dgram.createSocket('udp4');
const { BrowserWindow } = require('electron');
const { parsePacket, createCharacterTracker } = require('./udp-protocol');
const UDP_PORT = 12345;

// Latest state per character; the renderer shows the active one (#10).
const tracker = createCharacterTracker();

socket.on('message', (msg) => {
    const packet = parsePacket(msg);
    if (!packet) {
        // Malformed or foreign packet on the port: ignore it silently
        // instead of forwarding NaN values to the renderer.
        return;
    }

    const active = tracker.update(packet);

    //Send to renderer process
    const win = BrowserWindow.getAllWindows()[0];
    if (win && active) {
        win.webContents.send('position', {
            x: active.x,
            y: active.y,
            z: active.z,
            zoneId: active.zoneId,
            name: active.name,
            heading: active.heading,
        });
    }
});

socket.on('error', (err) => {
        console.error(`UDP server error:\n${err.stack}`);
        socket.close();
});

socket.bind(UDP_PORT);
