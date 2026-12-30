/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { BrowserWindow, IpcMainInvokeEvent, powerMonitor } from "electron";

export function enterFullscreen(event: IpcMainInvokeEvent) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isMinimized() || !win.isVisible() || win.isFullScreen()) return false;

    win.setFullScreen(true);
    return true;
}

export function leaveFullscreen(event: IpcMainInvokeEvent) {
    BrowserWindow.fromWebContents(event.sender)?.setFullScreen(false);
}

export function getSystemIdleTime() {
    return powerMonitor.getSystemIdleTime();
}
