/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Channel, User } from "@vencord/discord-types";
import { filters, findByCodeLazy, findByPropsLazy, findStoreLazy, mapMangledModuleLazy } from "@webpack";

import { Query } from "./engine";

export interface Context {
    type: string;
    channelId: string;
}

export interface Token {
    getMatch(index: number): string;
    setData(name: string, ids: string[]): void;
}

export type SearchMode = "newest" | "oldest" | "most_relevant";

export const search: {
    tokenize(text: string): Token[];
    parse(tokens: Token[]): Query;
    complete(token: Token, next?: Token): boolean;
    channelName(channel: Channel): string;
    quote(text: string): string;
    applyConsent(query: Query, guild: string): void;
    sort(mode: SearchMode): Query;
} = mapMangledModuleLazy('type:"SEARCH_TOKENS_REFRESHED"', {
    tokenize: filters.byCode(/return \i\.tokenize\(\i\)\}/),
    parse: filters.byCode(".ANSWER_USERNAME_FROM", ".ANSWER_AUTHOR_TYPE", ".getFullMatch()"),
    complete: filters.byCode(/\.test\(\i\.type\);return\(null!=\i\|\|!\i\)/),
    channelName: filters.byCode(
        ".getTextChannelNameDisambiguations(",
        ".isGroupDM()",
        ".getUserTag(",
        /return \i\?\.name\?\?/
    ),
    quote: filters.byCode(".match(", ".replaceAll("),
    applyConsent: filters.byCode(".didAgree(", ".include_nsfw="),
    sort: filters.byCode(".MOST_RELEVANT:", 'sort_by:"relevance"')
});
export const searchModes: { NEWEST: SearchMode; } = findByPropsLazy("NEWEST", "OLDEST", "MOST_RELEVANT");
export const searchActions: {
    updateSearchMode(context: Context, mode: SearchMode): void;
    updateSearchQueryText(context: Context, text: string): void;
} = findByPropsLazy("updateSearchMode", "updateSearchQueryText");
export const controller: { cleanUpSearchState(context: Context): void; } = findByPropsLazy(
    "cleanUpSearchState",
    "setSearchQuery"
);
export const autocomplete: { initializeAutocomplete(context: Context): void; } = findByPropsLazy(
    "initializeAutocomplete",
    "updateAutocompleteQuery"
);
export const queryStore: { getQueryText(id: string): string | null; } = findStoreLazy("SearchQueryStore");
export const canView: (args: { permission: bigint; user: User; context: Channel; }) => boolean = findByCodeLazy(
    "permission:",
    "excludeGuildPermissions:",
    "checkElevated:!0"
);
export const searchManager = findByPropsLazy("createRequestPayload", "createWithPayload", "create");
export const searchTabs: { MESSAGES: string; } = findByPropsLazy("MESSAGES", "GUILD_CHANNELS", "PEOPLE", "PINS");
