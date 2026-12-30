/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { classNameFactory } from "@utils/css";
import { useFluxSubscription } from "@utils/react";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import type { User } from "@vencord/discord-types";
import { findComponentByCodeLazy } from "@webpack";
import { ReactDOM, useEffect, useRef, UserStore, useState } from "@webpack/common";

const cl = classNameFactory("vc-save-my-oled-");
const Native = VencordNative.pluginHelpers.SaveMyOLED as PluginNative<typeof import("./native")> | undefined;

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

const activityEvents = ["pointermove", "pointerdown", "wheel", "keydown"] as const;

interface Position {
    x: number;
    y: number;
}

interface ScreenSaverProps {
    initialPosition: Position;
    onExit(): void;
}

function ScreenSaver({ initialPosition, onExit }: ScreenSaverProps) {
    const [position, setPosition] = useState(initialPosition);
    const [hidden, setHidden] = useState(false);

    useEffect(() => {
        if (!Native || !settings.store.fullscreen) return;

        const request = Native.enterFullscreen();
        return () => {
            request.then(entered => entered && Native.leaveFullscreen());
        };
    }, []);

    useEffect(() => {
        function handleKeyDown(event: KeyboardEvent) {
            const { altKey, ctrlKey, key, metaKey } = event;
            if (key === "F5" || key === "F11" || (altKey && key === "F4") || ((ctrlKey || metaKey) && key.toLowerCase() === "r")) return;

            event.preventDefault();
            event.stopImmediatePropagation();
        }

        window.addEventListener("keydown", handleKeyDown, true);
        return () => window.removeEventListener("keydown", handleKeyDown, true);
    }, []);

    useFluxSubscription("MESSAGE_CREATE", ({ message }: { message: { author: User; mentions: User[]; }; }) => {
        if (!settings.store.wakeOnDirectMention) return;

        const { id } = UserStore.getCurrentUser();
        if (message.author.id !== id && message.mentions.some(user => user.id === id)) onExit();
    });

    useEffect(() => {
        if (!settings.store.hideCursor) return;

        setHidden(false);
        const timer = setTimeout(() => setHidden(true), 1000);
        return () => clearTimeout(timer);
    }, [position]);

    return ReactDOM.createPortal(
        <div
            className={cl("screen", { hidden })}
            role="dialog"
            aria-label="OLED protection active. Double-click to exit."
            onMouseDown={event => event.preventDefault()}
            onPointerMove={({ clientX: x, clientY: y }) => {
                if (position.x !== x || position.y !== y) setPosition({ x, y });
            }}
            onDoubleClick={event => {
                event.stopPropagation();
                onExit();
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
        </div>,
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
    const [active, setActive] = useState(false);
    const pointer = useRef<Position>({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const embed = useRef({ focused: false, hovered: false });

    useEffect(() => {
        if (active) return;

        let lastActivity = Date.now();
        let focused = document.hasFocus();

        function handleActivity(event: Event) {
            lastActivity = Date.now();
            if (event instanceof MouseEvent) pointer.current = { x: event.clientX, y: event.clientY };
        }

        function handleHover(event: PointerEvent) {
            embed.current.hovered = event.type === "pointerover" && event.target instanceof HTMLIFrameElement;
        }

        function updateFocus(event?: FocusEvent) {
            const wasFocused = focused;
            focused = document.hasFocus();
            if (event) embed.current.focused = event.type === "blur" && focused;
            if (wasFocused && !focused && settings.store.activateOnBlur) setActive(true);
        }

        const timer = setInterval(() => {
            updateFocus();

            const { autoActivate, inactivityMinutes } = settings.store;
            if (!autoActivate) return;
            if (Date.now() - lastActivity >= inactivityMinutes * 60_000) setActive(true);

            if (Native && focused && (embed.current.focused || embed.current.hovered)) {
                Native.getSystemIdleTime().then(seconds => {
                    lastActivity = Math.max(lastActivity, Date.now() - seconds * 1000);
                });
            }
        }, 1000);

        for (const type of activityEvents) window.addEventListener(type, handleActivity, true);
        window.addEventListener("pointerover", handleHover);
        window.addEventListener("pointerout", handleHover);
        window.addEventListener("blur", updateFocus);
        window.addEventListener("focus", updateFocus);

        return () => {
            clearInterval(timer);
            for (const type of activityEvents) window.removeEventListener(type, handleActivity, true);
            window.removeEventListener("pointerover", handleHover);
            window.removeEventListener("pointerout", handleHover);
            window.removeEventListener("blur", updateFocus);
            window.removeEventListener("focus", updateFocus);
        };
    }, [active]);

    return (
        <>
            <HeaderBarIcon
                className={cl("button")}
                tooltip="SaveMyOLED"
                aria-label="SaveMyOLED"
                icon={OLEDIcon}
                onClick={() => setActive(true)}
            />
            {active && <ScreenSaver initialPosition={pointer.current} onExit={() => setActive(false)} />}
        </>
    );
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
                match: /trailing:.{0,120}?,\{children:\[/,
                replace: "$&$self.renderTitleBarButton(),"
            }
        }
    ],

    renderTitleBarButton() {
        return (
            <ErrorBoundary key="vc-save-my-oled" noop>
                <TitleBarButton />
            </ErrorBoundary>
        );
    }
});
