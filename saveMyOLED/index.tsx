/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { findComponentByCodeLazy } from "@webpack";
import { React, ReactDOM, UserStore, useLayoutEffect, useRef, useState } from "@webpack/common";

const cl = classNameFactory("vc-save-my-oled-");
const Native = typeof VencordNative === "undefined"
    ? undefined
    : VencordNative.pluginHelpers?.SaveMyOLED as PluginNative<typeof import("./native")> | undefined;

const HeaderBarIcon = findComponentByCodeLazy(".HEADER_BAR_BADGE_BOTTOM,", 'position:"bottom"');

const settings = definePluginSettings({
    autoActivate: {
        type: OptionType.BOOLEAN,
        description: "Activate after a period of inactivity in Discord.",
        default: false
    },
    inactivityMinutes: {
        type: OptionType.SELECT,
        description: "Time before activating automatically.",
        options: [
            { label: "30 seconds", value: 0.5 },
            { label: "1 minute", value: 1 },
            { label: "2 minutes", value: 2 },
            { label: "5 minutes", value: 5, default: true },
            { label: "10 minutes", value: 10 },
            { label: "15 minutes", value: 15 },
            { label: "30 minutes", value: 30 }
        ]
    },
    activateOnBlur: {
        type: OptionType.BOOLEAN,
        description: "Activate when Discord loses focus.",
        default: false
    },
    wakeOnDirectMention: {
        type: OptionType.BOOLEAN,
        description: "Resume when another user mentions you directly.",
        default: false
    },
    hideCursor: {
        type: OptionType.BOOLEAN,
        description: "Hide the cursor and exit hint after one second of inactivity.",
        default: true
    },
    fullscreen: {
        type: OptionType.BOOLEAN,
        description: "Use native fullscreen when available.",
        target: "DESKTOP",
        default: true
    }
});

const mouseEvents = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "wheel"] as const;
const listeners = new Set<() => void>();

let running = false;
let active = false;
let restoring = false;
let lastActivity: number;
let idleTimer: number | undefined;
let resumeTimer: number | undefined;
let fullscreenRequest: Promise<boolean> | undefined;
let pointer: { x: number; y: number; } | undefined;

function setActive(value: boolean) {
    active = value;
    listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
        queueMicrotask(() => {
            if (!listeners.size) resume();
        });
    };
}

function activate() {
    if (!running || active || !listeners.size) return;
    setActive(true);
}

function finishResume() {
    fullscreenRequest = undefined;
    restoring = false;
    lastActivity = Date.now();
    setActive(false);
}

function resume() {
    if (!active || restoring) return;

    window.clearTimeout(resumeTimer);
    resumeTimer = undefined;

    if (!fullscreenRequest) {
        finishResume();
        return;
    }

    restoring = true;
    void fullscreenRequest.then(async entered => {
        if (entered) await Native?.leaveFullscreen();
    }).catch(() => undefined).finally(finishResume);
}

function recordPointer(event: PointerEvent) {
    if (!event.isTrusted) return;
    pointer = { x: event.clientX, y: event.clientY };
    if (!active) lastActivity = Date.now();
}

function checkIdle() {
    if (!active && settings.store.autoActivate && Date.now() - lastActivity >= settings.store.inactivityMinutes * 60_000) {
        activate();
    }
}

function handleBlur() {
    if (settings.store.activateOnBlur) activate();
}

function handleMouse(event: Event) {
    if (event.type === "pointerdown" && event instanceof PointerEvent) recordPointer(event);
    if (!active) {
        if (event.isTrusted && event.type === "wheel") lastActivity = Date.now();
        return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (event.type === "dblclick" && event instanceof MouseEvent && event.isTrusted
        && event.button === 0 && resumeTimer === undefined && !restoring) {
        // Keep the overlay in place until the exit click finishes.
        resumeTimer = window.setTimeout(resume, 100);
    }
}

function handleKey(event: KeyboardEvent) {
    if (!active) {
        if (event.isTrusted) lastActivity = Date.now();
        return;
    }
    if (event.key === "F5" || event.key === "F11" || (event.altKey && event.key === "F4")
        || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r")) return;

    event.preventDefault();
    event.stopImmediatePropagation();
}

const cursorSettings: "hideCursor"[] = ["hideCursor"];

function ScreenSaver() {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [position, setPosition] = useState(() => pointer ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const [hidden, setHidden] = useState(false);
    const { hideCursor } = settings.use(cursorSettings);

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        try {
            dialog.showModal();
        } catch {
            resume();
            return;
        }

        if (settings.store.fullscreen && Native && !fullscreenRequest) {
            fullscreenRequest = Native.enterFullscreen().catch(() => false);
        }

        return () => {
            if (dialog.open) dialog.close();
        };
    }, []);

    useLayoutEffect(() => {
        setHidden(false);
        if (!hideCursor) return;
        const timer = window.setTimeout(() => setHidden(true), 1000);
        return () => window.clearTimeout(timer);
    }, [hideCursor, position]);

    return ReactDOM.createPortal(
        <dialog
            ref={dialogRef}
            className={cl("screen", { hidden })}
            aria-label="OLED protection active. Double-click to exit."
            onCancel={event => event.preventDefault()}
            onPointerMove={event => {
                if (!event.isTrusted) return;
                const { clientX: x, clientY: y } = event;
                if (position.x !== x || position.y !== y) setPosition({ x, y });
            }}
        >
            <span
                className={cl("hint")}
                style={{
                    left: `clamp(75px, ${position.x}px, calc(100% - 75px))`,
                    top: `clamp(24px, ${position.y - 14}px, calc(100% - 8px))`
                }}
            >
                Double-click to exit
            </span>
        </dialog>,
        document.body
    );
}

function OLEDIcon({ className }: { className?: string; }) {
    return (
        <svg
            className={className}
            width={20}
            height={20}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="M11 4H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1" />
            <path d="M12 16v4M8 20h8" />
            <path d="M18 10.5l-2.4-2.4C12.5 5 16 2.5 18 4.7c2-2.2 5.5.3 2.4 3.4Z" />
        </svg>
    );
}

function TitleBarButton() {
    const isActive = React.useSyncExternalStore(subscribe, () => active);

    return (
        <>
            <HeaderBarIcon
                className={cl("button")}
                tooltip="SaveMyOLED"
                aria-label="SaveMyOLED"
                icon={OLEDIcon}
                onClick={activate}
            />
            {isActive && <ScreenSaver />}
        </>
    );
}

interface IncomingMessage {
    author?: { id: string; };
    mentions: (string | { id: string; })[];
}

export default definePlugin({
    name: "SaveMyOLED",
    description: "Adds a button to open a black screen within Discord to reduce OLED pixel wear while away or idle.",
    authors: [{ name: "Jebbert", id: 751276412308291634n }],
    tags: ["Utility", "Appearance"],
    searchTerms: ["OLED", "screensaver", "burn-in"],
    settings,

    patches: [
        {
            find: '?"BACK_FORWARD_NAVIGATION":',
            replacement: {
                match: /(trailing:.{0,120}?,\{children:\[)/,
                replace: "$1$self.renderTitleBarButton(),"
            }
        }
    ],

    renderTitleBarButton() {
        return (
            <ErrorBoundary key="vc-save-my-oled" noop>
                <TitleBarButton />
            </ErrorBoundary>
        );
    },

    flux: {
        MESSAGE_CREATE({ message }: { message?: IncomingMessage; }) {
            if (!active || !settings.store.wakeOnDirectMention || !message) return;

            const userId = UserStore.getCurrentUser()?.id;
            if (!userId || message.author?.id === userId || !Array.isArray(message.mentions)) return;

            if (message.mentions.some(mention => (typeof mention === "string" ? mention : mention?.id) === userId)) resume();
        }
    },

    start() {
        running = true;
        lastActivity = Date.now();

        window.addEventListener("pointermove", recordPointer, { capture: true, passive: true });
        for (const event of mouseEvents) window.addEventListener(event, handleMouse, { capture: true, passive: false });
        window.addEventListener("keydown", handleKey, true);
        window.addEventListener("blur", handleBlur);
        idleTimer = window.setInterval(checkIdle, 1000);
    },

    stop() {
        running = false;
        window.clearInterval(idleTimer);
        idleTimer = undefined;
        window.removeEventListener("pointermove", recordPointer, true);
        for (const event of mouseEvents) window.removeEventListener(event, handleMouse, true);
        window.removeEventListener("keydown", handleKey, true);
        window.removeEventListener("blur", handleBlur);
        resume();
    }
});
