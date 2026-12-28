/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { classNameFactory } from "@utils/css";
import { Checkbox, ComponentDispatch, lodash, useEffect, useLayoutEffect, useRef, useState } from "@webpack/common";
import type { ComponentType, ReactNode } from "react";

import { Context } from "./discord";
import { Location, scopes } from "./engine";
import {
    authorIds,
    contextText,
    headerContext,
    isGlobal,
    parse,
    refresh,
    resolveLocations,
    restoreScroll,
    resultContext,
    resultsOpen,
    saveScroll,
    scopeKey,
    setHeaderMode,
    Submission,
    submit,
    ui,
    useRevision
} from "./search";

export interface SearchProps {
    className?: string;
    searchContext: Context;
    isSearching: boolean;
    hasResults: boolean;
    keyboardModeEnabled: boolean;
    placeholder: string;
    onSearch(payload: Submission): void;
}

export interface ResultsProps {
    channelId: string;
    guildId?: string;
    NativeWrapper: ComponentType<{ channelId: string; guildId?: string }>;
}

export const cl = classNameFactory("vc-global-search-");

let NativeSearch: ComponentType<SearchProps> | undefined;

export function captureSearch(component: ComponentType<SearchProps>) {
    NativeSearch = component;
}

function Advanced({ close, context }: { close(): void; context: Context }) {
    const query = parse(contextText(context));
    const key = scopeKey(query);
    const [locations, setLocations] = useState<Location[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [chosen, setChosen] = useState<Set<string> | null>(null);
    useEffect(() => {
        let cancelled = false;
        const ids = authorIds(query);
        setLocations([]);
        setError(ids.length ? "" : "Select an author first.");
        setLoading(!!ids.length);
        setChosen(ui.selectedAuthorsKey === key ? ui.selection : null);
        if (!ids.length) return;
        resolveLocations(ids, query.channel_id?.find(id => id.startsWith("gs:")) ?? scopes.Everywhere)
            .then(
                resolved => !cancelled && setLocations(resolved),
                e => !cancelled && setError(e.message)
            )
            .finally(() => !cancelled && setLoading(false));
        return () => {
            cancelled = true;
        };
    }, [key]);

    const included = (id: string) => chosen === null || chosen.has(id);
    const toggle = (ids: string[], checked: boolean, partialGuild?: string) =>
        setChosen(old => {
            const next = new Set(old ?? locations.map(location => location.id));
            if (partialGuild) next.delete(`gs:whole:${partialGuild}`);
            for (const id of ids) checked ? next.add(id) : next.delete(id);
            return next;
        });
    const row = ({ id, name, guild }: Location) => (
        <div key={id} className={cl("check")}>
            <Checkbox size={14} value={included(id)} onChange={(_, checked) => toggle([id], checked, guild)}>
                {name}
            </Checkbox>
        </div>
    );
    const [guilds, others] = lodash.partition(locations, location => location.whole);
    const { dms = [], ...channelsByGuild } = lodash.groupBy(others, location => location.guild ?? "dms");

    return (
        <div className={cl("advanced")}>
            {error || (loading ? "Loading locations…" : !locations.length ? "No eligible locations." : null)}
            {guilds.map(({ id, name, guild }) => {
                const channels = channelsByGuild[guild ?? ""] ?? [];
                const checked = included(id);
                const mixed = !checked && channels.some(channel => included(channel.id));
                return (
                    <details key={id}>
                        <summary>
                            <Button
                                variant="none"
                                size="min"
                                role="checkbox"
                                aria-checked={mixed ? "mixed" : checked}
                                aria-label={name}
                                className={cl("guild-toggle", { mixed })}
                                onClick={event => {
                                    event.stopPropagation();
                                    toggle([id, ...channels.map(channel => channel.id)], !checked);
                                }}
                            >
                                <Checkbox size={14} value={checked} displayOnly onChange={() => {}} />
                            </Button>
                            <span className={cl("chevron")} aria-hidden>▸</span>
                            {name}
                        </summary>
                        {channels.map(row)}
                        {!channels.length && (
                            <div className={cl("check", "message")}>
                                Individual channels unavailable. Whole-server search is available.
                            </div>
                        )}
                    </details>
                );
            })}
            {!!dms.length && <strong>DMs and group DMs</strong>}
            {dms.map(row)}
            <div className={cl("actions")}>
                <Button variant="none" size="min" onClick={() => setChosen(null)}>Reset</Button>
                <Button
                    variant="none"
                    size="min"
                    disabled={loading || !!error}
                    onClick={() => {
                        ui.selection = chosen;
                        ui.selectedAuthorsKey = key;
                        close();
                    }}
                >
                    Apply
                </Button>
            </div>
        </div>
    );
}

export const PopoutTabs = ErrorBoundary.wrap(({ context }: { context: Context }) => {
    useRevision();
    const global = isGlobal(context);
    return (
        <div className={cl("tabs")} role="tablist">
            {[false, true].map(value => (
                <Button
                    variant="none"
                    size="min"
                    key={String(value)}
                    role="tab"
                    aria-selected={global === value}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => setHeaderMode(value)}
                >
                    {value ? "Global Search" : "Local Search"}
                </Button>
            ))}
        </div>
    );
}, { noop: true });

export const PopoutAdvanced = ErrorBoundary.wrap(({ context }: { context: Context }) => {
    useRevision();
    if (ui.advancedContext !== context.channelId) return null;
    return (
        <Advanced
            context={context}
            close={() => {
                ui.advancedContext = undefined;
                refresh();
            }}
        />
    );
}, { noop: true });

export const Header = ErrorBoundary.wrap(({ local, className }: { local: ReactNode; className: string }) => {
    useRevision();
    const mode = ui.mode === "active" && !resultsOpen() ? "local" : ui.mode;
    const previous = useRef(mode);
    useLayoutEffect(() => {
        const was = previous.current;
        previous.current = mode;
        if (mode === "draft" || (mode === "local" && was !== "local")) {
            const frame = requestAnimationFrame(() => ComponentDispatch.dispatchToLastSubscribed("FOCUS_SEARCH", {}));
            return () => cancelAnimationFrame(frame);
        }
    }, [mode]);
    if (!NativeSearch || mode === "local") return <div className={cl("header-host")}>{local}</div>;
    const context = mode === "active" ? resultContext : headerContext;
    return (
        <div className={cl("header-host")}>
            <NativeSearch
                key={context.channelId}
                className={className}
                searchContext={context}
                isSearching={ui.searching}
                hasResults={mode === "active"}
                keyboardModeEnabled={false}
                placeholder="Search messages"
                onSearch={payload => void submit(payload, context)}
            />
        </div>
    );
}, {
    fallback: ({ wrappedProps }) => <>{wrappedProps.local}</>
});

function ResultsError() {
    return (
        <div className={cl("message", "error")} role="alert">
            Discord's search results could not be rendered. Close Global Search and try again.
        </div>
    );
}

export const Results = ErrorBoundary.wrap(({ channelId, guildId, NativeWrapper }: ResultsProps) => {
    useRevision();
    useLayoutEffect(restoreScroll, [channelId, ui.resultPage]);
    return (
        <div className={cl("native-results")} onScrollCapture={saveScroll}>
            <div className={cl("result-label")}>Global Search</div>
            <ErrorBoundary key={channelId} fallback={ResultsError}>
                <NativeWrapper guildId={guildId} channelId={channelId} />
            </ErrorBoundary>
        </div>
    );
}, { noop: true });
