/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { BrowserWindow, IpcMainInvokeEvent } from "electron";

const fullscreenWindows = new WeakMap<BrowserWindow, () => void>();

export function enterFullscreen(event: IpcMainInvokeEvent) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return false;
    if (fullscreenWindows.has(win)) return true;
    if (win.isFullScreen()) return false;

    const { sender } = event;

    function forget() {
        fullscreenWindows.delete(win);
        sender.removeListener("did-start-loading", restore);
        sender.removeListener("render-process-gone", restore);
        win.removeListener("closed", forget);
    }

    function restore() {
        if (!fullscreenWindows.has(win)) return;
        forget();
        if (!win.isDestroyed()) win.setFullScreen(false);
    }

    fullscreenWindows.set(win, restore);
    sender.once("did-start-loading", restore);
    sender.once("render-process-gone", restore);
    win.once("closed", forget);

    try {
        win.setFullScreen(true);
        return true;
    } catch {
        forget();
        return false;
    }
}

export function leaveFullscreen(event: IpcMainInvokeEvent) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) fullscreenWindows.get(win)?.();
}
