/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { addGlobalContextMenuPatch, findGroupChildrenByChildId, GlobalContextMenuPatchCallback, removeGlobalContextMenuPatch } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { CopyIcon } from "@components/Icons";
import { copyWithToast } from "@utils/discord";
import { parseUrl } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import type { RenderModalProps } from "@vencord/discord-types";
import { Menu, Modal, openModal, React, showToast, TextInput } from "@webpack/common";
import type { ReactElement } from "react";

interface GifItem {
    url?: string;
    src?: string;
    categoryId?: string;
    id?: string;
    gifSrc?: string;
    format?: number;
    width?: number;
    height?: number;
    vcGifNamesLocal?: boolean;
}

interface SearchItem extends GifItem {
    url: string;
    src: string;
    format: number;
    width: number;
    height: number;
}

interface GifName {
    name: string;
    url: string;
}

const settings = definePluginSettings({
    showPicker: {
        type: OptionType.BOOLEAN,
        displayName: "Show in picker",
        description: "Display GIF names or URLs when hovering over GIFs in the picker.",
        default: true
    },
    showChat: {
        type: OptionType.BOOLEAN,
        displayName: "Show in chat",
        description: "Display GIF names or URLs when hovering over GIFs in chat.",
        default: true
    },
    customNames: {
        type: OptionType.BOOLEAN,
        description: "Allow renaming GIFs and searching for them by their custom names.",
        default: true,
        restartNeeded: true
    },
    displayFormat: {
        type: OptionType.SELECT,
        description: "Choose what to display when hovering over GIFs.",
        options: [
            { label: "Name", value: "name", default: true },
            { label: "Full URL", value: "url" },
            { label: "Name and URL", value: "both" }
        ] as const
    },
    displayStyle: {
        type: OptionType.SELECT,
        description: "Choose how GIF names and URLs are displayed.",
        options: [
            { label: "Bottom overlay", value: "overlay", default: true },
            { label: "Tooltip", value: "tooltip" }
        ] as const
    }
});

function parseMediaUrl(value?: string) {
    if (typeof value !== "string" || !value) return;
    const url = parseUrl(value.startsWith("//") ? `https:${value}` : value);
    if (url && (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url;
}

function getItemUrl(item?: GifItem) {
    if (item?.categoryId != null) return;
    return parseMediaUrl(item?.url)?.href ?? parseMediaUrl(item?.src)?.href;
}

function resolveOriginalGif(item: GifItem | undefined, fallback = false): GifName | undefined {
    const url = parseMediaUrl(getItemUrl(item));
    if (!url) return;

    const host = url.hostname.replace(/^www\./, "");
    const match = host === "klipy.com" || host === "giphy.com"
        ? /^\/gifs\/([^/]+)\/?$/.exec(url.pathname)
        : host === "tenor.com" ? /^\/view\/([^/]+)\/?$/.exec(url.pathname) : null;

    if (match) return { name: decodeName(match[1]), url: url.href };

    if (fallback) {
        const media = parseMediaUrl(item?.src) ?? url;
        const name = media.pathname.split("/").filter(Boolean).pop();
        return { name: name ? decodeName(name) : "GIF", url: url.href };
    }
}

function decodeName(name: string) {
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

const aliasStoreKey = "GifNamesAliases";
const searchStoreKey = "GifNamesSearchItems";
const dataStoreKey = "GifNamesData";
interface SavedGifs {
    aliases: Record<string, string>;
    searchItems: Record<string, SearchItem>;
}

let searchItems: SavedGifs["searchItems"] = {};
let aliases: Record<string, string> = {};
let aliasesReady = false;
const aliasListeners = new Set<() => void>();

function subscribeAliases(listener: () => void) {
    aliasListeners.add(listener);
    return () => { aliasListeners.delete(listener); };
}

function publishAliases(value: Record<string, string>) {
    aliases = value;
    aliasListeners.forEach(listener => listener());
}

function getAliasKey(value: string | undefined) {
    if (!value) return;
    const url = parseMediaUrl(value);
    if (!url) return;

    const host = url.hostname.replace(/^www\./, "");
    const attachment = /^(?:\/attachments|\/ephemeral-attachments)\/(\d+)\/(\d+)\//.exec(url.pathname);
    if (attachment && ["cdn.discordapp.com", "media.discordapp.net"].includes(host)) {
        return `attachment:${attachment[1]}/${attachment[2]}`;
    }

    if (resolveOriginalGif({ url: value })?.url) return `https://${host}${url.pathname.replace(/\/$/, "")}`;
    return `${url.origin}${url.pathname}${url.search}`;
}

function attachmentExpiry(value?: string) {
    if (!getAliasKey(value)?.startsWith("attachment:")) return 0;
    const expiry = parseMediaUrl(value)?.searchParams.get("ex");
    return expiry && /^[\da-f]+$/i.test(expiry) ? parseInt(expiry, 16) : 0;
}

function resolveGif(item: GifItem | undefined): GifName | undefined {
    const original = resolveOriginalGif(item, true);
    return original && withAlias(original);
}

function withAlias(original: GifName): GifName {
    if (!settings.store.customNames) return original;
    const key = getAliasKey(original.url);
    const name = key && aliases[key];
    return name ? { ...original, name } : original;
}

function toSearchItem(item?: GifItem): SearchItem | undefined {
    const url = getItemUrl(item);
    const src = parseMediaUrl(item?.src)?.href ?? (isGifMedia(url) ? url : undefined);
    if (!url || !src || resolveOriginalGif({ url: src })?.url) return;

    return {
        url,
        src,
        id: item?.id,
        gifSrc: parseMediaUrl(item?.gifSrc)?.href,
        format: item?.format === 1 || item?.format === 2
            ? item.format
            : /\.(mp4|webm)$/i.test(parseMediaUrl(src)?.pathname ?? "") ? 2 : 1,
        width: item?.width && Number.isFinite(item.width) && item.width > 0 ? item.width : 200,
        height: item?.height && Number.isFinite(item.height) && item.height > 0 ? item.height : 200
    };
}

async function saveAlias(key: string, name?: string, item?: GifItem) {
    if (!settings.store.customNames) return false;
    try {
        const searchItem = name ? toSearchItem(item) : undefined;
        let updated: SavedGifs = { aliases, searchItems };
        await DataStore.update<SavedGifs>(dataStoreKey, previous => {
            updated = {
                aliases: { ...(previous?.aliases ?? aliases) },
                searchItems: { ...(previous?.searchItems ?? searchItems) }
            };
            if (name) {
                updated.aliases[key] = name;
                if (searchItem) updated.searchItems[key] = searchItem;
            } else {
                delete updated.aliases[key];
                delete updated.searchItems[key];
            }
            return updated;
        });
        searchItems = updated.searchItems;
        publishAliases(updated.aliases);
        return true;
    } catch {
        showToast({ text: "Could not save GIF name.", variant: "critical" });
        return false;
    }
}

interface RenameModalProps extends RenderModalProps {
    item: GifItem;
}

function RenameModal({ item, ...props }: RenameModalProps) {
    const key = getAliasKey(getItemUrl(item));
    const original = resolveOriginalGif(item, true)?.name ?? "";
    const [name, setName] = React.useState((key && aliases[key]) || original);
    const [saving, setSaving] = React.useState(false);

    async function save() {
        const value = name.trim();
        if (!key || !value || saving) return;
        setSaving(true);
        if (await saveAlias(key, value === original ? undefined : value, item)) props.onClose();
        else setSaving(false);
    }

    return (
        <Modal
            {...props}
            size="sm"
            title="Rename GIF"
            actions={[
                { text: "Save", variant: "primary", onClick: save },
                { text: "Cancel", variant: "secondary", onClick: props.onClose }
            ]}
        >
            <TextInput value={name} onChange={setName} placeholder="GIF name" autoFocus />
        </Modal>
    );
}

function getLabel({ name, url }: GifName) {
    switch (settings.store.displayFormat) {
        case "url": return url;
        case "both": return `${name}\n${url}`;
        default: return name;
    }
}

function isGifMedia(value?: string) {
    const url = parseMediaUrl(value);
    if (!url) return false;
    if (/\.(gif|gifv)$/i.test(url.pathname)) return true;
    if (/\.webp$/i.test(url.pathname) && url.searchParams.get("animated") === "true") return true;

    const proxied = /^\/external\/[^/]+\/(https?)\/(.+)$/.exec(url.pathname);
    const media = proxied ? parseMediaUrl(`${proxied[1]}://${proxied[2]}`) ?? url : url;
    return /(?:^|\.)(klipy|tenor|giphy)\.com$/i.test(media.hostname)
        && /\.(mp4|webm|webp)$/i.test(media.pathname);
}

function getChatItem(href?: string, src?: string): GifItem | undefined {
    const url = parseMediaUrl(href)?.href;
    if (resolveOriginalGif({ url }) || isGifMedia(url)) return { url, src };
    if (isGifMedia(src)) return { url: src, src };
}

function getMenuGif(href?: string, sources: Array<string | undefined> = []) {
    for (const src of sources) {
        const item = getChatItem(href, src);
        if (item && parseMediaUrl(src) && !resolveOriginalGif({ url: src })) return item;
    }
    return getChatItem(href);
}

const copyLinkIds = ["copy-image-link", "copy-native-link", "gif-picker-copy-link", "copy-gif-link", "copy-gif-url", "copy-url", "copy-gif", "copy-link", "copy"];

const patchContextMenu: GlobalContextMenuPatchCallback = (navId, children, props) => {
    const picker = navId === "gif-picker";
    let item: GifItem | undefined;
    if (picker) {
        item = props?.gif;
    } else if (navId === "message") {
        item = getMenuGif(props?.itemHref, [props?.itemVideoSrc, props?.itemSafeSrc, props?.itemSrc]);
        if (item) {
            const embed = props?.message?.embeds?.find((entry: GifItem) => entry.url === item?.url);
            const media = embed?.video ?? embed?.image ?? props?.mediaItem;
            const preview = parseMediaUrl(media?.proxyURL ?? media?.proxy_url ?? media?.url);
            item = { ...item, src: preview?.href ?? item.src, width: media?.width, height: media?.height };
        }
    } else if (navId === "image-context") {
        item = getMenuGif(props?.href, [props?.src]);
    }
    const name = resolveGif(item)?.name;
    const key = getAliasKey(getItemUrl(item));
    if (!name && (!key || !aliasesReady)) return;
    if (findGroupChildrenByChildId("vc-gif-names-copy-name", children) || findGroupChildrenByChildId("vc-gif-names-rename", children)) return;

    let group: ReturnType<typeof findGroupChildrenByChildId> = null;
    let index = -1;
    for (const id of picker ? copyLinkIds : copyLinkIds.slice(0, 2)) {
        group = findGroupChildrenByChildId(id, children);
        if (group) {
            index = group.findIndex(child => child?.props?.id === id);
            break;
        }
    }

    const actions: ReactElement[] = [];
    if (name) {
        const gifName = name;
        actions.push(
            <Menu.MenuItem
                id="vc-gif-names-copy-name"
                key="vc-gif-names-copy-name"
                label="Copy GIF Name"
                leadingAccessory={{ type: "icon", icon: CopyIcon }}
                action={() => copyWithToast(gifName)}
            />
        );
    }
    if (item && key && aliasesReady && settings.store.customNames) {
        const gif = item;
        actions.push(
            <Menu.MenuItem
                id="vc-gif-names-rename"
                key="vc-gif-names-rename"
                label="Rename GIF"
                action={() => openModal(props => <RenameModal {...props} item={gif} />)}
            />
        );
        if (aliases[key]) {
            actions.push(
                <Menu.MenuItem
                    id="vc-gif-names-reset"
                    key="vc-gif-names-reset"
                    label="Reset GIF Name"
                    action={() => { void saveAlias(key); }}
                />
            );
        }
    }
    if (!actions.length) return;
    if (group && index !== -1) group.splice(index + 1, 0, ...actions);
    else if (item && key) children.push(<Menu.MenuGroup>{actions}</Menu.MenuGroup>);
};

interface GifOverlayProps {
    text: string;
}

const GifOverlay = ErrorBoundary.wrap(({ text }: GifOverlayProps) => (
    <span className="vc-gifNames-overlay" aria-hidden="true">{text}</span>
), { noop: true });

export default definePlugin({
    name: "GifNames",
    description: "Displays GIF names and/or URLs, and allows you to assign custom searchable names.",
    authors: [{ name: "Jebbert", id: 751276412308291634n }],
    tags: ["Media", "Utility"],
    dependencies: ["ContextMenuAPI"],
    settings,

    async start() {
        addGlobalContextMenuPatch(patchContextMenu);
        try {
            const data = await DataStore.get<SavedGifs>(dataStoreKey);
            const storedItems = data?.searchItems ?? await DataStore.get<SavedGifs["searchItems"]>(searchStoreKey);
            const storedAliases = data?.aliases ?? await DataStore.get<SavedGifs["aliases"]>(aliasStoreKey);
            searchItems = storedItems ?? {};
            aliasesReady = true;
            publishAliases(storedAliases ?? {});
        } catch {
            showToast({ text: "Could not load GIF names.", variant: "critical" });
        }
    },

    stop() {
        removeGlobalContextMenuPatch(patchContextMenu);
        aliasesReady = false;
    },

    patches: [
        {
            find: 'navId:"gif-picker"',
            replacement: {
                match: /(?<=\{link:)(\i)\.url(?=[,}])/g,
                replace: "$&,gif:$1"
            }
        },
        {
            find: /favorites:\i,categoryId:\i,onSelectCategory:\i,\.\.\.\i\}=\i;/,
            replacement: {
                match: /(favorites:(\i),categoryId:\i,onSelectCategory:\i,\.\.\.\i\}=\i;)(.{0,600}?data:)(\(0,\i\.\i\))\(\2,(\i\.query)\)/,
                replace: "$1$2=$self.useFavorites($2);$3$self.filterFavorites($2,$5,$4)"
            }
        },
        {
            find: "renderHeaderContent()",
            replacement: [
                {
                    match: /(data:(\i)===((?:\i\.)+\i)\.FAVORITES\?\(0,\i\.\i\)\((\i),(\i)\):)(\i)(?=\}\))/,
                    replace: "$1$2===$3.SEARCH?$self.mergeSearchResults($6,$5,$4):$6"
                },
                {
                    match: /(?<=favorites:)(\i)(?=,favoriteCategories:\i,searchOffset:0,searchTotalResults:)/,
                    replace: "$self.useFavorites($1)"
                }
            ]
        },
        {
            find: "getRelatedSearchesSection()",
            replacement: {
                match: /(selectItem\((\i),\i,\i\)\{.{0,300}?),((?:\(0,\i\.\i\))\(\{type:\i,index:)/,
                replace: "$1,!$2.vcGifNamesLocal&&$3"
            }
        },
        {
            find: "renderGIF(){",
            replacement: [
                {
                    match: /(?=children:\[(?:(?!children:\[).){0,500}?this\.renderGIF\(\))/,
                    replace: "...$self.getPickerProps(this.props.item),"
                },
                {
                    match: /this\.renderGIF\(\)/,
                    replace: "$&,$self.renderPickerOverlay(this.props.item)"
                }
            ]
        },
        {
            find: ".RESPONSIVE?",
            replacement: [
                {
                    match: /(\.\.\.\i\}=(\i),\i=\i\.useRef\(null\),\i=\i\.useRef\(null\);)(?=if\(1===)/,
                    replace: "$1const vcGifProps=$self.useChatProps($2.original,$2.dataSafeSrc??$2.src);"
                },
                {
                    match: /(?="data-role":"img","data-safe-src":)/,
                    replace: "...vcGifProps,"
                }
            ],
            group: true
        }
    ],

    useFavorites<T extends GifItem>(favorites: T[]) {
        const snapshot = React.useSyncExternalStore(subscribeAliases, () => aliases);
        return React.useMemo(() => favorites.slice(), [favorites, snapshot]);
    },

    filterFavorites<T extends GifItem>(favorites: T[], query: string, nativeFilter: (items: T[], query: string) => T[]) {
        const matches = nativeFilter(favorites, query);
        const term = query.trim().toLowerCase().replace(/[-_]+/g, " ");
        if (!term) return matches;

        const nativeMatches = new Set(matches.map(item => item.url ?? item.src));
        return favorites.filter(item => {
            if (nativeMatches.has(item.url ?? item.src)) return true;
            const key = getAliasKey(getItemUrl(item));
            const original = resolveOriginalGif(item, true)?.name;
            const alias = settings.store.customNames && key ? aliases[key] : undefined;
            return [alias, original].some(name => name?.toLowerCase().replace(/[-_]+/g, " ").includes(term));
        });
    },

    mergeSearchResults(results: GifItem[], query: string, favorites: GifItem[]) {
        if (!settings.store.customNames) return results;

        const term = query.trim().toLowerCase().replace(/[-_]+/g, " ");
        if (!term) return results;

        const seen = new Set(results.map(item => getAliasKey(getItemUrl(item))));
        const local: GifItem[] = [];
        for (const item of [...favorites, ...Object.values(searchItems)]) {
            const key = getAliasKey(getItemUrl(item));
            if (!key || seen.has(key) || !aliases[key]?.toLowerCase().replace(/[-_]+/g, " ").includes(term)) continue;
            const saved = searchItems[key];
            const preview = toSearchItem(item);
            const savedExpiry = attachmentExpiry(saved?.src);
            if (saved && (!preview || savedExpiry > attachmentExpiry(preview.src))) {
                local.push({ ...saved, vcGifNamesLocal: true });
                seen.add(key);
                continue;
            }
            if (!preview) continue;
            local.push({ ...preview, vcGifNamesLocal: true });
            seen.add(key);
        }
        return local.length ? [...local, ...results] : results;
    },

    renderPickerOverlay(item: GifItem) {
        if (!settings.store.showPicker || settings.store.displayStyle !== "overlay") return null;
        const gif = resolveGif(item);
        return gif ? <GifOverlay text={getLabel(gif)} /> : null;
    },

    getPickerProps(item: GifItem) {
        if (!settings.store.showPicker || settings.store.displayStyle !== "tooltip") return {};
        const gif = resolveGif(item);
        return gif ? { title: getLabel(gif) } : {};
    },

    useChatProps(url?: string, src?: string) {
        const original = resolveOriginalGif(getChatItem(url, src), true);
        const key = getAliasKey(original?.url);
        React.useSyncExternalStore(subscribeAliases, () => key && aliases[key]);
        if (!settings.store.showChat) return {};

        if (!original) return {};
        return settings.store.displayStyle === "tooltip"
            ? { title: getLabel(withAlias(original)) }
            : { children: <GifOverlay text={getLabel(withAlias(original))} /> };
    }
});
