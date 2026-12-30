# GlobalSearch

Searches messages across all your servers and DMs at once.

> [!IMPORTANT]
> This plugin is updated frequently because Discord updates can break it. If something stops working, check for a [newer release](https://github.com/jebbert/userplugins/releases?q=GlobalSearch) first.

## Installation

See [installation instructions](../README.md#installation)

## Features

- Global Search tab built into Discord's search bar and results.
- Search messages from everyone, or only from the users you choose.
- Warning before a search that covers every server you're in.
- Supports Discord's search filters, sorting and pages.
- Location picker for choosing specific servers, channels and DMs.
- Results from archived threads and closed DMs.
- Automatic waiting when Discord rate limits a search.

## Usage

Open the search bar, select **Global Search**, then enter a search term or filter. Add `from:` to only search messages from specific users. Press the search bar's **X** to return to local search.

| Filter | Description |
| --- | --- |
| `from: user` | Search messages from a user. Can be used more than once. |
| `in: Everywhere` | Search all servers and DMs. Used by default. |
| `in: All Servers` | Search servers only. |
| `in: All DMs` | Search DMs and group DMs only. |
| `in: server` | Search one server. |
| `in: @server` | Search one server, even if it isn't listed as shared with the user. |
| Where to search | Choose multiple servers, channels and DMs from the filter list. |

## Limitations

| Limitation | Reason |
| --- | --- |
| A warning appears before searching every server. | Each server needs its own request, so these searches send the most. Narrow the search with `from:`, `in:` or **Where to search** to avoid it, or turn it off in the plugin's settings. |
| `from:` needs a search term or another filter. | This keeps searches from loading a user's entire message history. |
| Only one `in:` filter can be used at a time. | `in:` sets the overall scope of the search, so only one can apply. Use **Where to search** to choose multiple servers, channels or DMs. |
| Searches covering many servers are slower, especially your own messages. | Discord has no global search, so each server is searched separately and only two at a time to avoid rate limits. |
| Searches may pause, or stop if Discord asks for a wait of over a minute. | Discord limits how often searches can be made. The plugin waits for as long as Discord asks before continuing. |
| Some servers may be skipped. | Discord may still be indexing a server or may reject its search. Results from the others are still shown. |
| With `from:`, only servers shared with the user are searched. | This avoids unnecessary requests. Use `in: @server` to search a server that isn't listed as shared. |
| Some channels may be missing from **Where to search**. | Channels are only listed when you, and any user picked with `from:`, can be confirmed to have access. |

## Compatibility

| Client | Supported | Tested |
| --- | --- | --- |
| Equicord | Yes | Stable |
| Vencord | Yes | PTB |

## Additional Documentation:

- [Installing Equicord Custom Plugins](https://docs.equicord.org/installing/custom-plugin/)
- [Installing Vencord Custom Plugins](https://docs.vencord.dev/installing/custom-plugins/)

## License

Licensed under GPL-3.0-or-later. See [LICENSE](../LICENSE).
