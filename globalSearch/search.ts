/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { sleep, tryOrElse } from "@utils/misc";
import type { Channel } from "@vencord/discord-types";
import { ChannelType } from "@vencord/discord-types/enums";
import {
    ChannelStore,
    Constants,
    FluxDispatcher,
    GuildMemberStore,
    GuildStore,
    NavigationRouter,
    PermissionsBits,
    PermissionStore,
    RestAPI,
    SelectedChannelStore,
    showToast,
    UserStore,
    zustandCreate
} from "@webpack/common";

import {
    autocomplete,
    canView,
    Context,
    controller,
    queryStore,
    search,
    searchActions,
    searchManager,
    SearchMode,
    searchModes,
    searchTabs,
    Token
} from "./discord";
import {
    guildPrefix,
    isSnowflake,
    Location,
    overridePrefix,
    PAGE,
    Query,
    RateLimitError,
    Reply,
    schedule,
    scopes,
    SearchSession,
    selectedGuild,
    Source,
    sourcesFor,
    unique
} from "./engine";
import { confirmMassSearch } from "./warning";

export interface Submission {
    query: Query;
    queryString: string;
}

interface ChannelView {
    props: { channel?: Channel; };
    forceUpdate(): void;
}

interface Scroller {
    getScrollerState(): { scrollTop: number; };
    scrollTo(options: { to: number; animate: boolean; }): void;
}

interface Arrival {
    id: string;
    finish(): void;
    fail(error: Error): void;
}

interface MutualGuilds {
    guilds?: Set<string>;
    pending: Promise<Set<string>>;
}

export const headerContext: Context = { type: "CHANNEL", channelId: "GlobalSearch-header" };
export const resultContext: Context = { type: "CHANNEL", channelId: "GlobalSearch-results" };
export const useRevision = proxyLazy(() => zustandCreate(() => 0));

const logger = new Logger("GlobalSearch");
const searchableTypes = [
    ChannelType.GUILD_TEXT,
    ChannelType.GUILD_VOICE,
    ChannelType.GUILD_ANNOUNCEMENT,
    ChannelType.ANNOUNCEMENT_THREAD,
    ChannelType.PUBLIC_THREAD,
    ChannelType.PRIVATE_THREAD,
    ChannelType.GUILD_STAGE_VOICE,
    ChannelType.GUILD_FORUM,
    ChannelType.GUILD_MEDIA
];
const MAX_WAIT = 60;
const mutualGuilds = new Map<string, MutualGuilds>();
const requests = new Map<string, Promise<Reply>>();

export let ui = initialView();
let channelView: ChannelView | undefined;
let session: SearchSession | undefined;
let pendingArrival: Arrival | undefined;
let scroller: Scroller | null = null;
let restoreFrame = 0;
let generation = 0;
let resumeAt = 0;

function initialView() {
    return {
        mode: "local" as "local" | "draft" | "active",
        resultPage: 0,
        scroll: 0,
        queryString: "",
        searching: false,
        rateLimited: false,
        advancedContext: undefined as string | undefined,
        selection: null as Set<string> | null,
        selectedAuthorsKey: ""
    };
}

const currentUser = () => UserStore.getCurrentUser()?.id;

export const isGlobal = (context: { channelId?: string; } | null) =>
    context?.channelId === headerContext.channelId || context?.channelId === resultContext.channelId;

export const authorIds = (query: Query) => unique((query.author_id ?? []).filter(isSnowflake));

export const scopeKey = (query: Query) =>
    `${authorIds(query).sort().join(",")}|${(query.channel_id ?? []).join(",")}`;

const isOverride = (scope: string) => scope.startsWith(overridePrefix);

export const contextText = (context: Context) => queryStore.getQueryText(context.channelId) ?? "";

export const parse = (text: string) => search.parse(search.tokenize(text));

export const resultsOpen = () => ui.mode === "active" && !!session && session.account === currentUser();

export function validationError(text: string, query: Query) {
    const tokens = search.tokenize(text);
    if (tokens.some((token, index) => !search.complete(token, tokens[index + 1])))
        return "Complete or remove the unfinished search filter.";
    const extra = Object.entries(query).some(([key, value]) => {
        if (key === "author_id") return false;
        if (Array.isArray(value)) return value.length > 0;
        return typeof value === "string" ? !!value.trim() : value != null;
    });
    return extra ? "" : "Add a search term or another filter.";
}

export function notify(text: string, variant: "default" | "critical" = "critical") {
    ui.searching = false;
    showToast({ text, variant, duration: 5000 });
    refresh();
}

export function refresh(updateSidebar = false) {
    useRevision.setState((revision: number) => revision + 1);
    if (!updateSidebar) return;
    try {
        if (channelView?.props.channel && SelectedChannelStore.getChannelId() === channelView.props.channel.id)
            channelView.forceUpdate();
    } catch (e) {
        logger.warn("Conversation refresh failed:", e);
    }
}

export function captureChannel(view: ChannelView) {
    channelView = view;
    arrive(view);
}

export function captureScroller(context: Context, next: Scroller | null) {
    if (context.channelId !== resultContext.channelId) return;
    scroller = next;
    if (next) restoreScroll();
    else cancelRestore();
}

export function saveScroll() {
    if (!restoreFrame && scroller) ui.scroll = scroller.getScrollerState().scrollTop;
}

export function restoreScroll() {
    cancelRestore();
    restoreFrame = requestAnimationFrame(() => {
        scroller?.scrollTo({ to: ui.scroll, animate: false });
        restoreFrame = 0;
    });
}

function cancelRestore() {
    cancelAnimationFrame(restoreFrame);
    restoreFrame = 0;
}

function arrive(view: ChannelView | undefined) {
    const arrival = pendingArrival;
    if (!arrival || view?.props.channel?.id !== arrival.id) return;
    if (SelectedChannelStore.getChannelId() !== arrival.id) return;

    requestAnimationFrame(() => {
        if (pendingArrival === arrival && channelView === view && view.props.channel?.id === arrival.id)
            arrival.finish();
    });
}

function openDestination(channel: Channel, token: number): Promise<void> {
    return new Promise((resolve, reject) => {
        pendingArrival?.fail(new Error("Navigation superseded."));
        const timeout = setTimeout(
            () => arrival.fail(new Error("Discord did not mount the destination conversation.")),
            15000
        );
        const cleanup = () => {
            clearTimeout(timeout);
            if (pendingArrival === arrival) pendingArrival = undefined;
        };
        const arrival: Arrival = {
            id: channel.id,
            finish() {
                cleanup();
                token === generation ? resolve() : reject(new Error("Search closed."));
            },
            fail(error) {
                cleanup();
                reject(error);
            }
        };
        pendingArrival = arrival;
        try {
            if (SelectedChannelStore.getChannelId() !== channel.id)
                NavigationRouter.transitionTo(`/channels/${channel.guild_id || "@me"}/${channel.id}`);
            arrive(channelView);
        } catch (e) {
            arrival.fail(e as Error);
        }
    });
}

export function end() {
    cancelRestore();
    scroller = null;
    generation++;
    pendingArrival?.fail(new Error("Search closed."));
    session?.cancel();
    session = undefined;
    ui = initialView();
    mutualGuilds.clear();
    try {
        controller.cleanUpSearchState(resultContext);
    } catch (e) {
        logger.warn("Discord's search cleanup failed while closing:", e);
    } finally {
        refresh(true);
    }
}

export function setHeaderMode(global: boolean) {
    if (!global) {
        if (ui.mode !== "local") end();
        return;
    }
    if (ui.mode !== "local") return;
    ui.mode = "draft";
    searchActions.updateSearchQueryText(headerContext, "");
    autocomplete.initializeAutocomplete(headerContext);
    refresh();
}

function channelName(channel: Channel) {
    return tryOrElse(() => search.channelName(channel), "") || channel.name || channel.id;
}

function getChannels(guilds: Iterable<string>) {
    return [...guilds].flatMap(guild => [
        ...Object.values(ChannelStore.getMutableGuildChannelsForGuild(guild)),
        ...ChannelStore.getAllThreadsForGuild(guild)
    ]);
}

async function fetchMutualGuilds(id: string) {
    const { body } = await RestAPI.get({
        url: Constants.Endpoints.USER_PROFILE(id),
        query: {
            with_mutual_guilds: true,
            with_mutual_friends: false,
            with_mutual_friends_count: false
        }
    });
    if (!Array.isArray(body?.mutual_guilds)) throw new Error("Could not load shared servers for a selected author.");
    return new Set<string>(body.mutual_guilds.map((guild: { id: string; }) => guild.id));
}

function loadMutualGuilds(id: string): MutualGuilds {
    const me = currentUser();
    if (id === me) {
        const guilds = new Set(Object.keys(GuildStore.getGuilds()));
        return { guilds, pending: Promise.resolve(guilds) };
    }

    const key = `${me}:${id}`;
    const cached = mutualGuilds.get(key);
    if (cached) return cached;

    const entry: MutualGuilds = {
        pending: schedule(() => {
            if (me !== currentUser()) throw new Error("Account changed.");
            return fetchMutualGuilds(id);
        })
    };
    mutualGuilds.set(key, entry);
    entry.pending.then(guilds => {
        if (mutualGuilds.get(key) !== entry) return;
        entry.guilds = guilds;
        if (ui.mode === "local") return;
        autocomplete.initializeAutocomplete(ui.mode === "active" ? resultContext : headerContext);
        refresh();
    }).catch(e => {
        if (mutualGuilds.get(key) === entry && !entry.guilds) mutualGuilds.delete(key);
        logger.warn("Shared servers unavailable:", e);
    });
    return entry;
}

async function resolveGuilds(authors: string[]) {
    const me = currentUser();
    if (!me) throw new Error("Not signed in.");
    const allowed = new Map(
        await Promise.all(authors.map(async id => [id, await loadMutualGuilds(id).pending] as const))
    );
    if (me !== currentUser()) throw new Error("Account changed.");
    return allowed;
}

function dmLocations(authors: string[], includeChannels: boolean): Location[] {
    if (!includeChannels) return [{ id: "gs:whole:dms", whole: true, authors, name: "DMs" }];

    const me = currentUser();
    return Object.values(ChannelStore.getMutablePrivateChannels())
        .filter(channel => channel.isDM() || channel.isGroupDM())
        .map(channel => ({
            id: channel.id,
            name: channelName(channel),
            authors: authors.filter(id => id === me || channel.recipients.includes(id))
        }))
        .filter(location => !authors.length || location.authors.length);
}

export async function resolveLocations(authors: string[], scope: string, includeChannels = true): Promise<Location[]> {
    if (scope === scopes["All DMs"]) return dmLocations(authors, includeChannels);

    const me = currentUser();
    const guild = selectedGuild(scope);
    const override = isOverride(scope);
    const allowed = override ? undefined : await resolveGuilds(authors);
    const locations = scope === scopes["All Servers"] || guild ? [] : dmLocations(authors, includeChannels);
    const eligible = new Map<string, string[]>();
    for (const { id, name } of Object.values(GuildStore.getGuilds())) {
        if (guild && id !== guild) continue;
        const members = allowed ? authors.filter(author => allowed.get(author)?.has(id)) : authors;
        if (authors.length && !members.length) continue;
        eligible.set(id, members);
        locations.push({ id: `gs:whole:${id}`, guild: id, whole: true, authors: members, name });
    }
    if (!includeChannels) return locations;

    const permission = PermissionsBits.VIEW_CHANNEL;
    for (const channel of getChannels(eligible.keys())) {
        const guildId = channel.guild_id;
        const members = eligible.get(guildId);
        if (!members || !searchableTypes.includes(channel.type)) continue;
        if (!PermissionStore.can(permission, channel)) continue;
        const valid = members.filter(id => {
            if (override || id === me) return true;
            const user = UserStore.getUser(id);
            return user && GuildMemberStore.getMember(guildId, id) && canView({ permission, user, context: channel });
        });
        if (!authors.length || valid.length)
            locations.push({ id: channel.id, guild: guildId, authors: valid, name: channelName(channel) });
    }
    return locations;
}

async function attempt(source: Source, query: Query, stopped: () => boolean, retries = 5): Promise<Reply> {
    while (!stopped() && Date.now() < resumeAt) {
        if (!ui.rateLimited) {
            ui.rateLimited = true;
            showToast({ text: "Discord is slowing this search down. It will continue shortly.", duration: 5000 });
        }
        await sleep(Math.min(resumeAt - Date.now(), 500));
    }
    if (stopped()) throw new Error("Search closed.");
    try {
        return await nativeRequest(source, query);
    } catch (e) {
        if (!(e instanceof RateLimitError) || !retries || e.retryAfter > MAX_WAIT) throw e;
        resumeAt = Math.max(resumeAt, Date.now() + e.retryAfter * 1000);
        return attempt(source, query, stopped, retries - 1);
    }
}

function request(source: Source, query: Query, stopped: () => boolean): Promise<Reply> {
    const existing = requests.get(source.id);
    const run = () => schedule(() => attempt(source, query, stopped));
    const next = existing ? existing.then(run, run) : run();
    requests.set(source.id, next);
    const clear = () => {
        if (requests.get(source.id) === next) requests.delete(source.id);
    };
    void next.then(clear, clear);
    return next;
}

function requestFailure(source: Source, error: unknown) {
    const label = source.type === "DMS" ? "DM search" : `Search in ${GuildStore.getGuild(source.id)?.name ?? "server"}`;
    const { status, body, message } = (error ?? {}) as {
        status?: number;
        body?: { code?: number; retry_after?: number; };
        message?: string;
    };
    if (status === 429) return new RateLimitError(body?.retry_after ?? 5);
    logger.warn(`${label} failed:`, error);
    if (!status) return new Error(`${label} failed: ${message ?? "no status supplied by Discord"}.`);
    return new Error(`${label} failed (HTTP ${status}${body?.code ? `, Discord code ${body.code}` : ""}).`);
}

function nativeRequest(source: Source, query: Query): Promise<Reply> {
    return new Promise((resolve, reject) => {
        try {
            const tab = searchTabs.MESSAGES;
            const { offset, cursor, ...searchQuery } = query;
            const searchContext = source.type === "GUILD" ? { type: "GUILD", guildId: source.id } : { type: "DMS" };

            searchQuery.include_nsfw = false;
            if (source.type === "GUILD") search.applyConsent(searchQuery, source.id);
            const nativeSearch = searchManager.create({
                id: source.id,
                searchContext,
                searchQuery,
                searchTabs: [tab],
                getLimit: () => PAGE,
                pagination: cursor ? { cursor } : { offset },
                trackExactTotalHits: true
            });
            nativeSearch.fetch(
                (response: { body?: { tabs?: Record<string, Reply>; }; }) => {
                    const data = response.body?.tabs?.[tab];
                    if (!data || !Array.isArray(data.messages) || !Number.isFinite(data.total_results)) {
                        reject(requestFailure(source, new Error("unexpected response")));
                        return;
                    }
                    resolve({
                        ...data,
                        messages: data.messages.map(group => (Array.isArray(group) ? group : [group]))
                    });
                },
                () => {
                    nativeSearch.cancel();
                    reject(new Error("Discord is still indexing these messages. Try again later."));
                },
                (error: unknown) => reject(requestFailure(source, error))
            );
        } catch (e) {
            reject(requestFailure(source, e));
        }
    });
}

async function publish(index: number, move = false): Promise<void> {
    const activeSession = session;
    if (!activeSession || activeSession.account !== currentUser()) return;
    const isCurrent = () =>
        activeSession === session && !activeSession.cancelled && activeSession.account === currentUser();
    const rows = await activeSession.page(index);
    if (!isCurrent()) return;
    const failures = activeSession.failures.splice(0);
    if (failures.length)
        notify(`Skipped ${failures.length} of ${activeSession.states.length} locations. ${failures[0].message}`);
    if (!rows.length && move && ui.mode !== "active") {
        notify("No matching messages.", "default");
        return;
    }
    if (!rows.length && !move && index > 0)
        return publish(Math.max(0, Math.ceil(activeSession.total / PAGE) - 1));

    const id = resultContext.channelId;
    const success = {
        type: "SEARCH_MESSAGES_SUCCESS",
        guildId: null,
        data: [
            {
                id,
                analyticsId: null,
                totalResults: activeSession.total,
                messages: rows,
                channels: activeSession.channels,
                threads: activeSession.threads,
                members: [],
                cursor: null,
                doingHistoricalIndex: false,
                documentsIndexed: 0
            }
        ]
    };

    if (move && rows.length) {
        const findChannels = () => rows.map(([message]) => ChannelStore.getChannel(message.channel_id));
        if (findChannels().some(channel => !channel)) await FluxDispatcher.dispatch(success);
        if (!isCurrent()) return;
        const channel = findChannels().find(Boolean);
        if (!channel) throw new Error("Result channel is unavailable.");
        await openDestination(channel, generation);
        if (!isCurrent()) return;
    }

    const events = [
        { type: "SEARCH_MESSAGES_CLEAR", id },
        { type: "SEARCH_QUERY_TEXT_CHANGE", id, queryText: ui.queryString },
        {
            type: "SEARCH_RESULTS_QUERY_UPDATE",
            id,
            queryString: ui.queryString,
            query: activeSession.query,
            offset: index * PAGE,
            isNewSearch: move
        },
        success
    ];
    for (const event of events) {
        if (!isCurrent()) return;
        await FluxDispatcher.dispatch(event);
    }
    if (!isCurrent()) return;
    ui.resultPage = index;
    ui.searching = false;
    ui.scroll = 0;
    if (move) {
        autocomplete.initializeAutocomplete(resultContext);
        ui.mode = "active";
        ui.advancedContext = undefined;
    }
    refresh(move);
}

function fail(error: unknown) {
    logger.warn("Search failed:", error);
    notify((error as Error).message || "Search failed.");
}

function startProgress() {
    ui.searching = true;
    ui.rateLimited = false;
    refresh();
}

export async function showPage(index: number) {
    const token = generation;
    startProgress();
    try {
        await publish(index);
    } catch (e) {
        if (token === generation) fail(e);
    }
}

export async function sortResults(mode: SearchMode) {
    const activeSession = session;
    if (!activeSession || activeSession.account !== currentUser()) return;
    generation++;
    activeSession.cancel();
    session = new SearchSession(
        activeSession.query,
        activeSession.states.map(state => state.source),
        search.sort(mode),
        request,
        activeSession.account
    );
    searchActions.updateSearchMode(resultContext, mode);
    await showPage(0);
}

export async function submit({ query, queryString }: Submission, context: Context) {
    const error = validationError(contextText(context) || queryString, query);
    if (error) {
        notify(error);
        return;
    }
    const key = scopeKey(query);
    if (ui.selectedAuthorsKey !== key) {
        ui.selection = null;
        ui.selectedAuthorsKey = key;
    }
    const token = ++generation;
    const account = currentUser();
    if (!account) {
        notify("Not signed in.");
        return;
    }
    startProgress();
    try {
        const inIds = query.channel_id ?? [];
        if (inIds.length > 1) throw new Error("Pick one in: location, or choose several under Where to search.");
        const scope = inIds[0] ?? scopes.Everywhere;
        const guild = selectedGuild(scope);
        if (guild && isOverride(scope) && !GuildStore.getGuild(guild))
            throw new Error("You no longer belong to this server.");
        const includeChannels = ui.selection !== null || !scope.startsWith("gs:");
        const locations = await resolveLocations(authorIds(query), scope, includeChannels);
        if (token !== generation || account !== currentUser()) return;
        const sources = sourcesFor(locations, ui.selection, inIds);
        if (!sources.length) throw new Error("No shared servers or DMs match these filters.");
        const servers = new Set(sources.filter(source => source.type === "GUILD").map(source => source.id));
        const searchesAll = servers.size > 1 && servers.size === Object.keys(GuildStore.getGuilds()).length;
        if (searchesAll) {
            const confirmed = await confirmMassSearch();
            if (token !== generation || account !== currentUser()) return;
            if (!confirmed) {
                ui.searching = false;
                refresh();
                return;
            }
        }
        session?.cancel();
        ui.queryString = queryString;
        session = new SearchSession(query, sources, search.sort(searchModes.NEWEST), request, account);
        searchActions.updateSearchMode(resultContext, searchModes.NEWEST);
        await publish(0, true);
    } catch (e) {
        if (token === generation) fail(e);
    }
}

function guildLabels(override: boolean) {
    const guilds = Object.values(GuildStore.getGuilds());
    const counts = new Map<string, number>();
    for (const { name } of guilds) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
    return guilds.map(({ id, name }) => {
        const collision =
            (counts.get(name.toLowerCase()) ?? 0) > 1 ||
            Object.keys(scopes).some(scope => scope.toLowerCase() === name.toLowerCase()) ||
            name.startsWith("@");
        const display = `${name}${collision ? ` (${id})` : ""}`;
        const label = `${override ? "@" : name.startsWith("@") ? "Server " : ""}${display}`;
        return { id, name, display, label, key: (override ? overridePrefix : guildPrefix) + id };
    });
}

function unquote(text: string) {
    return text.trim().replace(/^"|"$/g, "").replace(/\\(.)/g, "$1");
}

export function choiceList(query: string, limit: number | undefined, context: Context, tokens?: Token[]) {
    const raw = unquote(query).replace(/^#/, "");
    const override = raw.startsWith("@");
    const normalized = (override ? raw.slice(1) : raw).toLowerCase();
    const reserved = override
        ? []
        : Object.entries(scopes)
            .filter(([name]) => name.toLowerCase().includes(normalized))
            .map(([displayText, key]) => ({ text: search.quote(displayText), displayText, key }));
    const ids = authorIds(tokens ? search.parse(tokens) : parse(contextText(context)));
    const mutual = override ? [] : ids.map(loadMutualGuilds);
    const guilds = guildLabels(override)
        .filter(guild => override || !ids.length || mutual.some(entry => entry.guilds?.has(guild.id)))
        .filter(guild => guild.name.toLowerCase().includes(normalized))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(guild => ({ text: search.quote(guild.label), displayText: guild.display, key: guild.key }));

    return [...reserved, ...guilds].slice(0, Math.max(0, limit ?? 10));
}

export function validateIn(token: Token) {
    const raw = unquote(token.getMatch(1)).toLowerCase();
    const key =
        Object.entries(scopes).find(([name]) => name.toLowerCase() === raw)?.[1] ??
        guildLabels(raw.startsWith("@")).find(guild => guild.label.toLowerCase() === raw)?.key;
    if (!key) return false;
    token.setData("channelIds", [key]);
    return true;
}

export function optionText(key: string) {
    const text =
        Object.entries(scopes).find(([, id]) => id === key)?.[0] ??
        guildLabels(isOverride(key)).find(guild => guild.key === key)?.label;
    return text ? search.quote(text) : null;
}
