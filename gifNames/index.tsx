/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { findGroupChildrenByChildId } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { CopyIcon } from "@components/Icons";
import { copyWithToast } from "@utils/discord";
import { parseUrl, tryOrElse } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import type { RenderModalProps } from "@vencord/discord-types";
import { Menu, Modal, openModal, React, showToast, TextInput, useMemo, useState } from "@webpack/common";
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
}

interface Gif {
    key: string;
    url: string;
    originalName: string;
}

interface SavedGifs {
    aliases: Record<string, string>;
    searchItems: Record<string, GifItem>;
}

interface RenameModalProps extends RenderModalProps {
    gif: Gif;
    item: GifItem;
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
        default: true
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

const dataStoreKey = "GifNamesData";
const copyLinkIds = ["gif-picker-copy-link", "copy-image-link", "copy-native-link"];
const pagePattern = /^(?:(?:klipy|giphy)\.com\/gifs|tenor\.com\/view)\/([^/]+)\/?$/;
const attachmentPattern = /^(?:cdn\.discordapp\.com|media\.discordapp\.net)\/(?:ephemeral-)?attachments\/(\d+)\/(\d+)\//;
const providerMediaPattern = /(?:^|[./])(?:klipy|tenor|giphy)\.com\/.+\.(?:mp4|webm|webp)$/i;

const listeners = new Set<() => void>();
let savedGifs: SavedGifs = { aliases: {}, searchItems: {} };

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

async function loadSavedGifs() {
    savedGifs = await DataStore.get<SavedGifs>(dataStoreKey) ?? savedGifs;
    listeners.forEach(listener => listener());
}

async function saveName({ key }: Gif, name?: string, item?: GifItem) {
    try {
        await DataStore.update<SavedGifs>(dataStoreKey, (saved = { aliases: {}, searchItems: {} }) => {
            const searchItem = item && toSearchItem(item);
            if (name) {
                saved.aliases[key] = name;
                if (searchItem) saved.searchItems[key] = searchItem;
            } else {
                delete saved.aliases[key];
                delete saved.searchItems[key];
            }
            return saved;
        });
        await loadSavedGifs();
        return true;
    } catch {
        showToast({ text: "Could not save GIF name.", variant: "critical" });
        return false;
    }
}

function parseMediaUrl(value?: string) {
    if (!value) return;
    const url = parseUrl(value.startsWith("//") ? `https:${value}` : value);
    if (url?.protocol === "https:" || url?.protocol === "http:") return url;
}

function getLocation({ hostname, pathname }: URL) {
    return hostname.replace(/^www\./, "") + pathname;
}

function resolveGif(item?: GifItem): Gif | undefined {
    if (!item || item.categoryId != null) return;

    const src = parseMediaUrl(item.src);
    const url = parseMediaUrl(item.url) ?? src;
    if (!url) return;

    const location = getLocation(url);
    const page = pagePattern.exec(location);
    const attachment = attachmentPattern.exec(location);
    const name = page?.[1] ?? (src ?? url).pathname.split("/").findLast(Boolean) ?? "GIF";

    let key = `${url.origin}${url.pathname}${url.search}`;
    if (attachment) key = `attachment:${attachment[1]}/${attachment[2]}`;
    else if (page) key = `https://${location.replace(/\/$/, "")}`;

    return { key, url: url.href, originalName: tryOrElse(() => decodeURIComponent(name), name) };
}

function getAlias({ key }: Gif) {
    return settings.store.customNames ? savedGifs.aliases[key] : undefined;
}

function getName(gif: Gif) {
    return getAlias(gif) ?? gif.originalName;
}

function getLabel(gif: Gif) {
    switch (settings.store.displayFormat) {
        case "url": return gif.url;
        case "both": return `${getName(gif)}\n${gif.url}`;
        default: return getName(gif);
    }
}

function isGif(value?: string) {
    const url = parseMediaUrl(value);
    if (!url) return false;

    const location = getLocation(url);
    return pagePattern.test(location)
        || providerMediaPattern.test(location)
        || /\.gifv?$/i.test(location)
        || (/\.webp$/i.test(location) && url.searchParams.get("animated") === "true");
}

function getChatItem(href?: string, src?: string): GifItem | undefined {
    if (isGif(href)) return { url: href, src };
    if (isGif(src)) return { url: src, src };
}

function toSearchItem(item: GifItem): GifItem | undefined {
    const src = parseMediaUrl(item.src) ?? parseMediaUrl(item.url);
    if (!src || pagePattern.test(getLocation(src))) return;

    return {
        id: item.id,
        url: resolveGif(item)?.url,
        src: src.href,
        gifSrc: item.gifSrc,
        format: item.format ?? (/\.(?:mp4|webm)$/i.test(src.pathname) ? 2 : 1),
        width: item.width || 200,
        height: item.height || 200
    };
}

function normalize(text: string) {
    return text.trim().toLowerCase().replace(/[-_]+/g, " ");
}

function RenameModal({ gif, item, ...props }: RenameModalProps) {
    const [name, setName] = useState(getName(gif));

    async function save() {
        const value = name.trim();
        if (value && await saveName(gif, value === gif.originalName ? undefined : value, item)) props.onClose();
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

function addMenuItems(children: Array<ReactElement<any> | null>, item?: GifItem) {
    const gif = resolveGif(item);
    if (!item || !gif) return;

    const menuItems = [
        <Menu.MenuItem
            id="vc-gif-names-copy-name"
            key="vc-gif-names-copy-name"
            label="Copy GIF Name"
            leadingAccessory={{ type: "icon", icon: CopyIcon }}
            action={() => copyWithToast(getName(gif))}
        />
    ];
    if (settings.store.customNames) {
        menuItems.push(
            <Menu.MenuItem
                id="vc-gif-names-rename"
                key="vc-gif-names-rename"
                label="Rename GIF"
                action={() => openModal(props => <RenameModal {...props} gif={gif} item={item} />)}
            />
        );
    }
    if (getAlias(gif)) {
        menuItems.push(
            <Menu.MenuItem
                id="vc-gif-names-reset"
                key="vc-gif-names-reset"
                label="Reset GIF Name"
                action={() => saveName(gif)}
            />
        );
    }

    const group = findGroupChildrenByChildId(copyLinkIds, children);
    if (group) group.splice(group.findIndex(child => copyLinkIds.includes(child?.props?.id)) + 1, 0, ...menuItems);
    else children.push(<Menu.MenuGroup>{menuItems}</Menu.MenuGroup>);
}

function renderOverlay(gif: Gif) {
    return <span className="vc-gif-names-overlay" aria-hidden="true">{getLabel(gif)}</span>;
}

export default definePlugin({
    name: "GifNames",
    description: "Displays GIF names and/or URLs, and allows you to assign custom searchable names.",
    authors: [{ name: "Jebbert", id: 751276412308291634n }],
    tags: ["Media", "Utility"],
    settings,

    contextMenus: {
        "gif-picker"(children, props) {
            addMenuItems(children, props?.gif);
        },
        "message"(children, props) {
            const sources = [props?.itemVideoSrc, props?.itemSafeSrc, props?.itemSrc].filter(Boolean);
            const item = getChatItem(props?.itemHref, sources.find(isGif) ?? sources[0]);
            if (!item) return;

            const embed = props.message?.embeds?.find((entry: GifItem) => entry.url === item.url);
            const media = embed?.video ?? embed?.image ?? props.mediaItem;
            const src = media?.proxyURL ?? media?.proxy_url ?? media?.url ?? item.src;
            addMenuItems(children, { ...item, src, width: media?.width, height: media?.height });
        },
        "image-context"(children, props) {
            addMenuItems(children, getChatItem(props?.href, props?.src));
        }
    },

    patches: [
        {
            find: 'navId:"gif-picker"',
            replacement: {
                match: /(?<=\blink:)(\i)\.url(?=[,}])/g,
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
                    match: /(?<=favorites:)\i(?=,favoriteCategories:\i,searchOffset:0,searchTotalResults:)/,
                    replace: "$self.useFavorites($&)"
                }
            ]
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
                    match: /\.\.\.\i\}=(\i),\i=\i\.useRef\(null\),\i=\i\.useRef\(null\);(?=if\(1===)/,
                    replace: "$&const vcGifProps=$self.useChatProps($1.original,$1.dataSafeSrc??$1.src);"
                },
                {
                    match: /(?="data-role":"img","data-safe-src":)/,
                    replace: "...vcGifProps,"
                }
            ],
            group: true
        }
    ],

    async start() {
        try {
            await loadSavedGifs();
        } catch {
            showToast({ text: "Could not load GIF names.", variant: "critical" });
        }
    },

    useFavorites(favorites: GifItem[]) {
        const snapshot = React.useSyncExternalStore(subscribe, () => savedGifs);
        return useMemo(() => favorites.slice(), [favorites, snapshot]);
    },

    filterFavorites(favorites: GifItem[], query: string, nativeFilter: (items: GifItem[], query: string) => GifItem[]) {
        const matches = nativeFilter(favorites, query);
        const term = normalize(query);
        if (!term) return matches;

        const nativeMatches = new Set(matches.map(item => item.url ?? item.src));
        return favorites.filter(item => {
            if (nativeMatches.has(item.url ?? item.src)) return true;
            const gif = resolveGif(item);
            return gif && [gif.originalName, getName(gif)].some(name => normalize(name).includes(term));
        });
    },

    mergeSearchResults(results: GifItem[], query: string, favorites: GifItem[]) {
        const term = normalize(query);
        if (!term) return results;

        const seen = new Set(results.map(item => resolveGif(item)?.key));
        const local: GifItem[] = [];
        for (const item of [...favorites, ...Object.values(savedGifs.searchItems)]) {
            const gif = resolveGif(item);
            const searchItem = toSearchItem(item);
            if (!gif || !searchItem || seen.has(gif.key) || !normalize(getAlias(gif) ?? "").includes(term)) continue;
            seen.add(gif.key);
            local.push(searchItem);
        }
        return local.length ? [...local, ...results] : results;
    },

    renderPickerOverlay(item: GifItem) {
        const { displayStyle, showPicker } = settings.store;
        const gif = resolveGif(item);
        return gif && showPicker && displayStyle === "overlay" ? renderOverlay(gif) : null;
    },

    getPickerProps(item: GifItem) {
        const { displayStyle, showPicker } = settings.store;
        const gif = resolveGif(item);
        return gif && showPicker && displayStyle === "tooltip" ? { title: getLabel(gif) } : {};
    },

    useChatProps(url?: string, src?: string) {
        const gif = resolveGif(getChatItem(url, src));
        React.useSyncExternalStore(subscribe, () => gif && savedGifs.aliases[gif.key]);
        if (!gif || !settings.store.showChat) return {};

        return settings.store.displayStyle === "tooltip"
            ? { title: getLabel(gif) }
            : { children: renderOverlay(gif) };
    }
});
