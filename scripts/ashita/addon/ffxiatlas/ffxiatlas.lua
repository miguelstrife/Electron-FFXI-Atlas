--[[
* Addons - Copyright (c) 2023 Ashita Development Team
* Contact: https://www.ashitaxi.com/
* Contact: https://discord.gg/Ashita
*
* This file is part of Ashita.
*
* Ashita is free software: you can redistribute it and/or modify
* it under the terms of the GNU General Public License as published by
* the Free Software Foundation, either version 3 of the License, or
* (at your option) any later version.
*
* Ashita is distributed in the hope that it will be useful,
* but WITHOUT ANY WARRANTY; without even the implied warranty of
* MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
* GNU General Public License for more details.
*
* You should have received a copy of the GNU General Public License
* along with Ashita.  If not, see <https://www.gnu.org/licenses/>.
--]]

addon.name      = 'FFXI Atlas Broadcaster';                         -- The name of the addon.
addon.author    = 'miguelstrife';                                   -- The name of the addon author.
addon.version   = '2.0';                                            -- The version of the addon. (No specific format, x.x at least recommended.)
addon.desc      = 'Broadcast data to Electron FFXI Atlas App';      -- (Optional) The description of the addon.
addon.link      = 'https://github.com/miguelstrife/Electron-FFXI-Atlas';      -- (Optional) The link to the addons homepage.

--[[
Protocol v2 (issue #10): each update is one JSON object over UDP:
    {"v":2,"name":"Yohf","zone":230,"x":1.0,"y":2.0,"z":3.0,"heading":1.57}
`name` and `heading` are omitted when they cannot be read safely.
Updates are only sent when the player moved more than 0.5 yalms, the
zone changed, or 1 second elapsed (heartbeat). If building the JSON
message fails for any reason, the addon falls back to the legacy v1 CSV
format ("x,y,z,zoneId"), which the app still accepts.
--]]
require('common');
local socket = require("socket")

local client = socket.udp()

local function getPlayerZoneIdFromMemory()
    local memMgr = AshitaCore:GetMemoryManager()
    if not memMgr then
        return 0
    end

    local partyMgr = memMgr:GetParty()
    if not partyMgr then
        return 0
    end

    return partyMgr:GetMemberZone(0) or 0
end

-- Character name: party member 0 first, then the player entity's name.
-- Every memory access is pcall-protected; returns nil when unavailable.
local function getPlayerName(player)
    local ok, name = pcall(function ()
        local memMgr = AshitaCore:GetMemoryManager()
        if not memMgr then
            return nil
        end
        local partyMgr = memMgr:GetParty()
        if partyMgr and partyMgr.GetMemberName then
            local n = partyMgr:GetMemberName(0)
            if n and n ~= '' then
                return n
            end
        end
        return nil
    end)
    if ok and name then
        return name
    end
    if player and player.Name and player.Name ~= '' then
        return player.Name
    end
    return nil
end

-- Facing heading in radians, when the movement struct exposes it.
local function getPlayerHeading(player)
    local ok, heading = pcall(function ()
        if player and player.Movement and player.Movement.Heading then
            return player.Movement.Heading
        end
        return nil
    end)
    if ok and type(heading) == 'number' then
        return heading
    end
    return nil
end

-- Minimal JSON string escaping (character names are plain text, but be safe).
local function jsonEscape(s)
    return (s:gsub('[%z\1-\31\\"]', function (c)
        if c == '"' then return '\\"' end
        if c == '\\' then return '\\\\' end
        return string.format('\\u%04x', c:byte())
    end))
end

local function buildV2Message(player, zoneId)
    local pos = player.Movement.LocalPosition
    local parts = { string.format('{"v":2,"zone":%d,"x":%f,"y":%f,"z":%f',
        zoneId, pos.X, pos.Y, pos.Z) }

    local name = getPlayerName(player)
    if name then
        parts[#parts + 1] = string.format(',"name":"%s"', jsonEscape(name))
    end

    local heading = getPlayerHeading(player)
    if heading then
        parts[#parts + 1] = string.format(',"heading":%f', heading)
    end

    parts[#parts + 1] = '}'
    return table.concat(parts)
end

-- Last state actually sent, for the change/heartbeat gating below.
local lastSent = nil

local function broadcastPlayerData()
    local player = GetPlayerEntity()
    if (player == nil) then
        return
    end

    local pos = player.Movement.LocalPosition
    local zoneId = getPlayerZoneIdFromMemory()
    local now = os.clock()

    if lastSent then
        local dx = pos.X - lastSent.x
        local dy = pos.Y - lastSent.y
        local dz = pos.Z - lastSent.z
        local distSq = dx * dx + dy * dy + dz * dz
        local moved = distSq > 0.25 -- 0.5 yalms, squared
        local zoned = zoneId ~= lastSent.zoneId
        local heartbeat = (now - lastSent.time) >= 1.0
        if not moved and not zoned and not heartbeat then
            return
        end
    end

    -- Prefer the v2 JSON message; fall back to the legacy CSV on error.
    local ok, msg = pcall(buildV2Message, player, zoneId)
    if not ok or not msg then
        msg = string.format('%f,%f,%f,%d', pos.X, pos.Y, pos.Z, zoneId)
    end


    if (client) then
        client:send(msg)
    end

    lastSent = { x = pos.X, y = pos.Y, z = pos.Z, zoneId = zoneId, time = now }
end

ashita.events.register('load', 'load_callback1', function ()
    print("[FFXIAtlas] 'load' event was called.");
    client:setpeername("127.0.0.1", 12345)

    -- Poll every 0.05s; broadcastPlayerData itself decides whether the
    -- update is worth sending (moved > 0.5, zone change, or 1s heartbeat).
    ashita.tasks.repeating(0.05, -1, 0.05, broadcastPlayerData)
    print("[FFXIAtlas] Player position broadcaster task started.")
end);

--[[
* event: unload
* desc : Event called when the addon is being unloaded.
--]]
ashita.events.register('unload', 'unload_callback1', function ()
    print("[FFXIAtlas] 'unload' event was called.");
    -- It's good practice to close the socket on unload
    if (client) then
        client:close()
    end
end);
