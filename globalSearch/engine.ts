/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export interface Query extends Record<string, unknown> {
    author_id?: string[];
    channel_id?: string[];
    offset?: number;
    cursor?: Record<string, unknown>;
}

interface SearchMessage {
    id: string;
    channel_id: string;
    author: { id: string; };
    hit?: boolean;
}

export interface Reply {
    total_results: number;
    messages: SearchMessage[][];
    channels?: unknown[];
    threads?: unknown[];
    cursor?: Record<string, unknown> | null;
}

export interface Location {
    id: string;
    guild?: string;
    authors: string[];
    name: string;
    whole?: boolean;
}

export interface Source {
    id: string;
    type: "GUILD" | "DMS";
    authors: string[];
    channels?: string[];
}

export class RateLimitError extends Error {
    constructor(public retryAfter: number) {
        super(`Discord is rate limiting searches. Try again in ${Math.ceil(retryAfter)} seconds.`);
    }
}

export const PAGE = 25;
const MAX_CHANNELS = 500;
export const scopes = { Everywhere: "gs:everywhere", "All Servers": "gs:servers", "All DMs": "gs:dms" } as const;
export const guildPrefix = "gs:guild:";
export const overridePrefix = "gs:override:";
export const unique = <T>(values: T[]) => [...new Set(values)];
export const isSnowflake = (id: unknown) => typeof id === "string" && /^\d{17,20}$/.test(id);

export function selectedGuild(scope: string) {
    if (scope.startsWith(guildPrefix)) return scope.slice(guildPrefix.length);
    if (scope.startsWith(overridePrefix)) return scope.slice(overridePrefix.length);
}

export function sourcesFor(locations: Location[], selected: Set<string> | null, ids: string[]): Source[] {
    const explicit = ids.filter(id => !id.startsWith("gs:"));
    const eligible = locations.filter(({ id }) =>
        (!selected || selected.has(id)) && (!explicit.length || explicit.includes(id))
    );

    const covered = new Set(eligible.filter(location => location.whole).map(location => location.guild));
    const sources = new Map<string, Source>();
    for (const { id, guild, authors, whole } of eligible) {
        const place = guild ?? "dms";
        const type = guild ? "GUILD" : "DMS";
        const members = unique(authors).sort();
        if (whole) {
            sources.set(place, { id: place, type, authors: members });
            continue;
        }
        if (covered.has(guild)) continue;

        const key = `${place}:${members.join(",")}`;
        const source = sources.get(key);
        if (source) source.channels?.push(id);
        else sources.set(key, { id: guild ?? key, type, authors: members, channels: [id] });
    }
    return [...sources.values()];
}

interface State {
    source: Source;
    offset: number;
    total: number;
    consumed: number;
    rows: SearchMessage[];
    done: boolean;
    failed: boolean;
    cursor?: Record<string, unknown>;
    seenCursors: Set<string>;
}

const waiting: (() => void)[] = [];
let slots = 2;

export async function schedule<T>(run: () => Promise<T>): Promise<T> {
    if (slots) slots--;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
        return await run();
    } finally {
        const next = waiting.shift();
        if (next) next();
        else slots++;
    }
}

export class SearchSession {
    states: State[];
    failures: Error[] = [];
    channels: unknown[] = [];
    threads: unknown[] = [];
    private pages: SearchMessage[][][] = [];
    private pending: SearchMessage[][] = [];
    private seen = new Set<string>();
    cancelled = false;
    private busy = false;
    private rateLimit?: RateLimitError;

    constructor(
        public query: Query,
        sources: Source[],
        public sort: Query,
        private request: (source: Source, query: Query, stopped: () => boolean) => Promise<Reply>,
        public account: string
    ) {
        this.states = sources.map(source => ({
            source,
            offset: 0,
            total: 0,
            consumed: 0,
            rows: [],
            done: false,
            failed: false,
            seenCursors: new Set()
        }));
    }

    get total() {
        return this.states.every(state => state.done)
            ? this.seen.size
            : Math.max(this.seen.size, this.states.reduce((sum, state) => sum + state.total, 0));
    }

    cancel() {
        this.cancelled = true;
    }

    private async fill(state: State) {
        const { source } = state;
        while (!this.cancelled && !state.done && !state.rows.length) {
            const query: Query = {
                ...this.query,
                ...this.sort,
                author_id: source.authors.length ? source.authors : undefined,
                offset: state.offset,
                cursor: state.cursor
            };
            if (source.channels && source.channels.length <= MAX_CHANNELS) query.channel_id = source.channels;
            else delete query.channel_id;
            if (Array.isArray(query.pinned)) query.pinned = query.pinned.includes(true);

            const data = await this.request(source, query, () => this.cancelled || !!this.rateLimit);
            if (this.cancelled) return;
            state.total = Math.max(state.total, data.total_results);
            this.channels.push(...data.channels ?? []);
            this.threads.push(...data.threads ?? []);
            for (const group of data.messages) {
                const hasHits = group.some(m => m?.hit === true);
                for (const m of group) {
                    if (!m || (hasHits ? m.hit !== true : m.hit === false)) continue;
                    if (!isSnowflake(m.id) || !m.channel_id || this.seen.has(m.id)) continue;
                    if (source.channels && !source.channels.includes(m.channel_id)) continue;
                    if (source.authors.length && !source.authors.includes(m.author?.id)) continue;
                    this.seen.add(m.id);
                    state.rows.push(m);
                }
            }

            state.offset += data.messages.length;
            state.cursor = data.cursor && Object.keys(data.cursor).length ? data.cursor : undefined;
            const key = state.cursor && JSON.stringify(state.cursor);
            state.done = !data.messages.length || state.offset >= state.total || (!!key && state.seenCursors.has(key));
            if (key) state.seenCursors.add(key);
        }
    }

    private async load(state: State) {
        try {
            await this.fill(state);
        } catch (e) {
            if (e instanceof RateLimitError) this.rateLimit = e;
            if (this.cancelled || this.rateLimit) return;
            state.done = true;
            state.failed = true;
            this.failures.push(e as Error);
        }
    }

    private precedes(a: State, b: State) {
        if (this.sort.sort_by === "relevance") return a.consumed < b.consumed;
        const left = BigInt(a.rows[0].id);
        const right = BigInt(b.rows[0].id);
        return this.sort.sort_order === "asc" ? left < right : left > right;
    }

    async page(index: number): Promise<SearchMessage[][]> {
        if (this.cancelled) throw new Error("Search closed.");
        if (this.pages[index]) return this.pages[index];
        if (this.busy) throw new Error("Search in progress.");
        this.busy = true;
        this.rateLimit = undefined;
        try {
            while (this.pages.length <= index) {
                const lastPage = this.pages.at(-1);
                if (lastPage && lastPage.length < PAGE) return [];
                await Promise.all(this.states.map(state => this.load(state)));
                if (!this.seen.size && this.states.every(state => state.failed)) throw this.failures[0];

                while (!this.cancelled && !this.rateLimit && this.pending.length < PAGE) {
                    let best: State | undefined;
                    for (const state of this.states) {
                        if (state.rows.length && (!best || this.precedes(state, best))) best = state;
                    }
                    const message = best?.rows.shift();
                    if (!best || !message) break;
                    this.pending.push([message]);
                    best.consumed++;
                    if (!best.rows.length && this.pending.length < PAGE) await this.load(best);
                }
                if (this.cancelled) throw new Error("Search closed.");
                if (this.rateLimit) throw this.rateLimit;
                this.pages.push(this.pending);
                this.pending = [];
            }
            return this.pages[index];
        } finally {
            this.busy = false;
        }
    }
}
