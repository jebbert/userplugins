/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { WebsiteIcon } from "@components/Icons";
import { Text } from "@components/Text";
import { tryOrElse } from "@utils/misc";
import definePlugin from "@utils/types";
import type { ReactElement, ReactNode } from "react";

import { captureSearch, cl, Header, PopoutAdvanced, PopoutTabs, Results, ResultsProps } from "./components";
import { Context, Token } from "./discord";
import {
    captureChannel,
    captureScroller,
    choiceList,
    contextText,
    end,
    headerContext,
    isGlobal,
    keepPrefix,
    notify,
    optionText,
    parse,
    refresh,
    requiredPrefix,
    resultContext,
    resultsOpen,
    showPage,
    sortResults,
    ui,
    validateIn,
    validationError
} from "./search";

interface EditorPoint {
    path: number[];
    offset: number;
}

export default definePlugin({
    name: "GlobalSearch",
    description: "Native global message search across servers and DMs.",
    authors: [{ name: "Jebbert", id: 751276412308291634n }],
    patches: [
        {
            find: /searchAutocompleteSelectAction:\i\.\i\.KEY_PRESS/,
            group: true,
            replacement: [
                {
                    match: /function (\i)\((\i)\)\{(?=let\{(?=[^}]{0,150}\bkeyboardModeEnabled:)[^}]{0,150}\bsearchContext:)/,
                    replace: "$self.captureSearch($1);$&const gsContext=$2.searchContext;"
                },
                {
                    match: /let\{queryString:(\i),searchEverywhere:\i,searchQuerySource:\i\}=\i\?\?\{\};\(null==\1\|\|""===\1\)&&\(\1=\i\(\)\);/,
                    replace: "$&if(!$self.acceptEvent(gsContext)||!$self.validateSubmission(gsContext,$1))return!1;"
                },
                {
                    match: /(\i)=\i\.useCallback\(\i=>\{\i\.\i\.withoutNormalizing\((\i),.{0,250}?\},\[\2\]\)/,
                    replace: "$&,gsSetText=$1,gsEditor=$2"
                },
                {
                    match: /let (\i)=\i\(\);(?=\i\(\1\.length>0\),\i\.\i\.updateSearchQueryText\(\i,\1\))/,
                    replace: "$&let gsText=$self.requiredText(gsContext,$1);if(gsText!==$1){gsSetText(gsText);return}"
                },
                {
                    match: /\.useCallback\((\i)=>\{(?=switch\(\1\.key\)\{case"Enter":)/,
                    replace: "$&if($self.protectPrefix(gsContext,$1,gsEditor.selection))return;"
                },
                {
                    match: /(\i)\(""\)(?=,\i\.\i\.toDOMNode\((\i),\2\))/,
                    replace: "($self.onClear(gsContext,!0)||$1($self.clearText(gsContext)))"
                },
                {
                    match: /0===(\i\(\))\.length\?(\i\(\)):\((\i)\(""\),(\i\(!0\))\)/,
                    replace: "$self.onClear(gsContext)?void 0:$&"
                },
                {
                    match: /return (null==(\i)\?null:\(0,\i\.jsx\)\(\i,\{className:(\i),searchContext:\2\}\))/,
                    replace: "return null==$2&&!$self.headerLive()?null:$self.header($3,$1)"
                },
                {
                    match: /\.useCallback\(\i=>\{(?=let\{(?:query:\i,anchor:\i,focus:\i,performSearch:|prefillCurrentChannel:))/g,
                    replace: "$&if(!$self.acceptEvent(gsContext))return;"
                },
                {
                    match: /(?<=\(\{searchContext:\i\}\),)\i\(\)(?=,\i\?\i\(\):\i\(\))/,
                    replace: "$self.isGlobal(gsContext)||$&"
                },
                {
                    match: /(?<=\.relatedTarget.{0,40}?\.getElementById\()\i(?=\))/g,
                    replace: "$self.navId(gsContext,$&)"
                },
                {
                    match: /(?<="aria-activedescendant",\x60\$\{)\i(?=\}-\$\{)/,
                    replace: "$self.navId(gsContext,$&)"
                },
                {
                    match: /(?<=navId:)\i(?=,onSelectedIndexChanged:\i\}\))/,
                    replace: "$self.navId(gsContext,$&)"
                },
                {
                    match: /(?<=\(\i,\{editor:\i,initialValue:\i,placeholder:\i,(?:contextMenuAPIArguments:[^,]{1,80},)?navId:)\i(?=,isShown:)/,
                    replace: "$self.navId(gsContext,$&)"
                },
                {
                    match: /let\{channel:(\i),user:\i,text:(\i)\}=(\i);(?=return null!=\1\?\{label:)/,
                    replace: "$&$2=$3.displayText??$2;"
                },
                {
                    match: /let\{resultsState:(\i),searchContext:(\i),selectedChannel:\i,setSearchQuery:\i\}=\i(?=,\{autocompletes:\i,mode:\i\}=\1,)/,
                    replace: "$&,gsContext=$2"
                },
                {
                    match: /let (\i)=\i\(\{hasOtherSearchFiltersVisible:!0\}\),\i=\[\.\.\.\i,\1(?=\])/g,
                    replace: "$&,...$self.advancedRows(gsContext,$1)"
                },
                {
                    match: /let (\i)=\i\(\{hasOtherSearchFiltersVisible:!1\}\);\i\.push\(\1(?=\))/,
                    replace: "$&,...$self.advancedRows(gsContext,$1)"
                },
                {
                    match: /function \i\((\i)\)\{(?=let\{(?=[^}]{0,150}\bresultsState:)[^}]{0,150}\bonSelectedIndexChanged:)/,
                    replace: "$&const gsPopoutContext=$1.searchContext;"
                },
                {
                    match: /(?<=children:)\(0,\i\.jsx\)\(\i,\{items:\i,(?:contextMenuAPIArguments:[^,]{1,80},)?navId:\i,selectedIndex:\i\}\)/,
                    replace: "[$self.popoutTabs(gsPopoutContext),$&,$self.popoutAdvanced(gsPopoutContext)]"
                },
                {
                    match: /(\.setSearchQuery\(\{query:\i,performSearch:)(\i)(?=,replace:\i,resultsState:(\i),searchQuerySource:\i\.\i\.SEARCH_POPOUT)/,
                    replace: "$1$self.autoSubmit($3.searchContext,$2)"
                }
            ]
        },
        {
            find: 'queryKey:"channel_id"',
            group: true,
            replacement: [
                {
                    match: /function \i\((\i)\)\{(?=let\{(?=[^}]{0,150}\bquery:)(?=[^}]{0,150}\bsearchContext:)(?=[^}]{0,150}\bmaxResults:\i=10)(?=[^}]{0,150}\btokens:)[^}]{0,150}\}=\1)/,
                    replace: "$&if($self.isGlobal($1.searchContext))$1={...$1,searchContext:{type:'DMS'},tokens:[]};"
                },
                {
                    match: /function \i\((\i)\)\{(?=let\{(?=[^}]{0,150}\bquery:)(?=[^}]{0,150}\bsearchContext:)(?=[^}]{0,150}\bmaxResults:\i[,}])(?![^}]{0,150}\btokens:)[^}]{0,150}\}=\1;)/,
                    replace:
                        "$&if($self.isGlobal($1.searchContext))return $self.locations($1.query,$1.maxResults,$1.searchContext,$1.tokens);"
                },
                {
                    match: /function \i\((\i),(\i)\)\{(?=var [^;]{1,40};let \i=\1\.getMatch\(1\);if\(\i\.\i\.test\(\i\)\)return \1\.setData\("channelIds")/,
                    replace: "$&if($self.isGlobal($2))return $self.validateLocation($1);"
                }
            ]
        },
        {
            find: /\.FILTER_FROM\),.{0,50}\.FILTER_IN\),\i\.push\(\i\.\i\.FILTER_HAS\)/,
            replacement: {
                match: /function \i\((\i)\)\{let\[(\i)\]=[^;]{1,110};(?=return!!.{1,70}\.DMS&&!\2\.hidePersonalInformation)/,
                replace: "$&if($self.isGlobal($1))return !$2.hidePersonalInformation;"
            }
        },
        {
            find: "transitionStateToSearchContext:function",
            replacement: [
                {
                    match: /(setSearchQuery:function\(\i\)\{let\{query:\i,performSearch:(\i),replace:\i,resultsState:(\i),searchQuerySource:\i\}.{1,300}?focus:\i,performSearch:)\2/,
                    replace: "$1$self.autoSubmit($3.searchContext,$2)"
                },
                {
                    match: /function \i\((\i)\)\{(?=let \i=\(0,\i\.\i\)\(\1\);\i\.\i\.clearSearchQueryText\(\1\),)/,
                    replace: "$&if($self.onNativeClose($1))return;"
                }
            ]
        },
        {
            find: "useRenderedSearchResults",
            group: true,
            replacement: [
                {
                    match: /(\i)=\(0,\i\.\i\)\(\{guildId:\i,channelId:(\i)\}\)(?=;return null==\1\?null:\(0,\i\.jsx\)\(\i,\{searchContext:\1,selectedChannelId:\2[,}])/,
                    replace: "$&;$1=$self.resultsContext($1)"
                },
                {
                    match: /\.useCallback\((\i)=>\{(?=\i\.current=\1,\i\(\1\?\.getScrollerNode\(\)\?\?null\)\},\[\]\))/,
                    replace: "$&$self.captureScroller(arguments[0].searchContext,$1);"
                },
                {
                    match: /(\.useCallback\((\i)=>\{)(?=if\(\i\.isSearching\)return;\i\.\i\.updateSearchMode\((\i),\2\))/,
                    replace: "$1if($self.isGlobal($3)){void $self.sort($2);return}"
                },
                {
                    match: /(\.useCallback\((\i)=>\{)(?=let (\i)=(\i\.\i)\.getSearchInputText\((\i)\);null!=\3&&\4\.fetchMessages\(\{searchContext:\5,searchQueryString:\3,offset:25\*\2\}\))/,
                    replace: "$1if($self.isGlobal($5)){void $self.page($2);return}"
                }
            ]
        },
        {
            find: "FILTER_IN,queryString:",
            group: true,
            replacement: [
                {
                    match: /(\i)\.forEach\((\i)=>\{let (\i)=\2\.channel,(\i)=(\i)\(\{channel:\3\}\);(\i)\.add\(\3\.id\),(\i)\.push\(\4\)\}\)/,
                    replace:
                        "$1.forEach($2=>{if(!$2.channel){$6.add($2.key);$7.push({value:$2.key,label:$2.displayText,key:$2.key,id:$2.key});return}let $3=$2.channel,$4=$5({channel:$3});$6.add($3.id),$7.push($4)})"
                },
                {
                    match: /(let (\i)=\i\.\i\.getChannel\((\i)\);)if\(null==\2\)return;(?=let \i=\(0,\i\.\i\)\(\2\),\i=\(0,\i\.\i\)\(\i\);return\x60\$\{(\i)\.key\})/,
                    replace:
                        '$1if(null==$2){let gsText=$self.optionText($3);return null==gsText?void 0:$4.key+" "+gsText}'
                }
            ]
        },
        {
            find: "premium channels must exist within a guild",
            group: true,
            replacement: [
                {
                    match: /else if\(\i===(\i\.\i\.SEARCH)(?:&&!this\.isAppChannelSearchInSidebar\(\))?\)return\(0,\i\.jsx\)\((\i),\{guildId:\i\?\.id,channelId:\i\.id\}\);return null\};/,
                    replace:
                        "$&globalSearchSection(){return $1}globalSearchSidebar(){return $self.sidebar(this.props.channel.id,this.props.guild?.id,$2)}"
                },
                {
                    match: /renderSidebar\(\)\{/,
                    replace: "$&if($self.resultsOpen()&&this.props.channel?.id)return this.globalSearchSidebar();"
                },
                {
                    match: /render\(\)\{let(\{[^{};]{0,300}?\bsection:)(\i)(?=[,}])([^{};]{0,300}\}=this\.props)(?=,\{threadSidebarWidth:)/,
                    replace:
                        "render(){$self.captureChannel(this);let$1gsSection$3,$2=$self.resultsOpen()?this.globalSearchSection():gsSection"
                }
            ]
        }
    ],
    isGlobal,
    resultsOpen,
    captureChannel,
    captureScroller,
    captureSearch,
    page: showPage,
    sort: sortResults,
    locations(query: string, limit: number | undefined, context: Context, tokens?: Token[]) {
        return tryOrElse(() => choiceList(query, limit, context, tokens), []);
    },
    validateLocation(token: Token) {
        return tryOrElse(() => validateIn(token), false);
    },
    optionText(key: string) {
        return tryOrElse(() => optionText(key), null);
    },
    requiredText(context: Context, text: string) {
        return isGlobal(context) ? tryOrElse(() => keepPrefix(text, contextText(context)), text) : text;
    },
    validateSubmission(context: Context, text: string) {
        if (!isGlobal(context)) return true;
        return tryOrElse(() => {
            const error = validationError(text, parse(text));
            if (error) notify(error);
            return !error;
        }, false);
    },
    protectPrefix(
        context: Context,
        event: KeyboardEvent,
        selection: { anchor: EditorPoint; focus: EditorPoint } | null
    ) {
        if (!isGlobal(context) || !selection || !["Backspace", "Delete"].includes(event.key)) return false;
        const { anchor, focus } = selection;
        const first = [anchor, focus].filter(point => point.path.every(index => index === 0));
        if (!first.length) return false;
        const start = Math.min(...first.map(point => point.offset));
        const collapsed = first.length === 2 && anchor.offset === focus.offset;
        const prefixLength = requiredPrefix.trimEnd().length;
        const blocked = start < prefixLength || (collapsed && event.key === "Backspace" && start === prefixLength);
        if (blocked) {
            event.preventDefault();
            event.stopPropagation();
        }
        return blocked;
    },
    clearText(context: Context) {
        return isGlobal(context) ? requiredPrefix : "";
    },
    onClear(context: Context, keepEmpty = false) {
        if (!isGlobal(context)) return false;
        if (keepEmpty && contextText(context).trim() === requiredPrefix.trimEnd()) return false;
        end();
        return true;
    },
    onNativeClose(context: Context) {
        if (ui.mode !== "active" || context?.channelId !== resultContext.channelId) return false;
        end();
        return true;
    },
    acceptEvent(context: Context) {
        if (ui.mode === "active") return context?.channelId === resultContext.channelId;
        if (ui.mode === "draft") return context?.channelId === headerContext.channelId;
        return !isGlobal(context);
    },
    autoSubmit(context: Context, original: boolean) {
        return !isGlobal(context) && original;
    },
    navId(context: Context, id: string) {
        return isGlobal(context) ? `${id}-${context.channelId}` : id;
    },
    headerLive() {
        return resultsOpen() || ui.mode === "draft";
    },
    header(className: string, local: ReactNode) {
        return <Header className={className} local={local} />;
    },
    resultsContext(local: Context | null) {
        return resultsOpen() ? resultContext : local;
    },
    popoutTabs(context: Context) {
        return <PopoutTabs context={context} />;
    },
    popoutAdvanced(context: Context) {
        return isGlobal(context) ? <PopoutAdvanced context={context} /> : null;
    },
    advancedRows(context: Context, row: { data: { icon?: ReactElement<{ className?: string }> } }) {
        if (!isGlobal(context)) return [];
        return [
            {
                ...row,
                data: {
                    ...row.data,
                    icon: <WebsiteIcon width={20} height={20} className={row.data.icon?.props?.className} />,
                    label: (
                        <Text size="sm" weight="medium" defaultColor={false} className={cl("row-label")}>
                            Where to search
                        </Text>
                    ),
                    sublabel: (
                        <Text size="sm" weight="medium" defaultColor={false} className={cl("row-sublabel")}>
                            servers, channels, and DMs
                        </Text>
                    ),
                    onSelect() {
                        ui.advancedContext = ui.advancedContext === context.channelId ? undefined : context.channelId;
                        refresh();
                    }
                }
            }
        ];
    },
    sidebar(channelId: string, guildId: string | undefined, NativeWrapper: ResultsProps["NativeWrapper"]) {
        return <Results channelId={channelId} guildId={guildId} NativeWrapper={NativeWrapper} />;
    }
});
