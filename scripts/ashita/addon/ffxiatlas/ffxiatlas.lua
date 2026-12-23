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
addon.version   = '1.0';                                            -- The version of the addon. (No specific format, x.x at least recommended.)
addon.desc      = 'Broadcast data to Electron FFXI Atlas App';      -- (Optional) The description of the addon.
addon.link      = 'https://github.com/miguelstrife/Electron-FFXI-Atlas';      -- (Optional) The link to the addons homepage.

--[[
* event: load
* desc : Event called when the addon is being loaded.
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

-- This function contains the logic to broadcast the player's data.
local function broadcastPlayerData()
    local player = GetPlayerEntity()
    if (player == nil) then
        return
    end

    local zoneId = getPlayerZoneIdFromMemory()

    local msg = string.format('%f,%f,%f,%d', player.Movement.LocalPosition.X, player.Movement.LocalPosition.Y, player.Movement.LocalPosition.Z, zoneId)

    -- Error handling in case the send fails
    if (client) then
        client:send(msg)
    end
end

ashita.events.register('load', 'load_callback1', function ()
    print("[FFXIAtlas] 'load' event was called.");
    client:setpeername("127.0.0.1", 12345)

    -- Creates a task that repeats indefinitely.
    -- Parameters for repeating: delay, repeats, repeatDelay, func
    -- delay: 0.05 (start after 0.05s)
    -- repeats: -1 (repeat forever)
    -- repeatDelay: 0.05 (repeat every 0.05s)
    -- func: broadcastPlayerData (the function to call)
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
