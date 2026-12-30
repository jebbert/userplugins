# Userplugins

![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)
![Vencord](https://img.shields.io/badge/Vencord-supported-ff69b4)
![Equicord](https://img.shields.io/badge/Equicord-supported-purple)

A collection of userplugins for [Vencord](https://github.com/Vendicated/Vencord) and [Equicord](https://github.com/Equicord/Equicord).

## Plugins

| Plugin | Description |
| --- | --- |
| [SaveMyOLED](./saveMyOLED) | Reduces OLED pixel wear while away or idle. |
| [GifNames](./gifNames) | Displays GIF names and/or URLs, and allows you to assign custom searchable names. |
| [GlobalSearch](./globalSearch) | Searches messages from specific users across all your shared servers and DMs at once. |

More plugins will be added over time.

## Latest Releases

| Plugin | Latest version | Releases |
| --- | --- | --- |
| SaveMyOLED | ![Latest](https://img.shields.io/github/v/release/jebbert/userplugins?filter=SaveMyOLED-v*&label=latest&color=brightgreen) | [Download](https://github.com/jebbert/userplugins/releases/tag/SaveMyOLED-v1.1.4) |
| GifNames | ![Latest](https://img.shields.io/github/v/release/jebbert/userplugins?filter=GifNames-v*&label=latest&color=brightgreen) | [Download](https://github.com/jebbert/userplugins/releases/tag/GifNames-v1.0.1) |
| GlobalSearch | ![Latest](https://img.shields.io/github/v/release/jebbert/userplugins?filter=GlobalSearch-v*&label=latest&color=brightgreen) | [Download](https://github.com/jebbert/userplugins/releases/tag/GlobalSearch-v1.0.2) |

## Installation

Requires a source installation of [Vencord](https://docs.vencord.dev/installing) or [Equicord](https://docs.equicord.org/installing).

### After building from source

1. Place the desired plugin folder in `src/userplugins/` (you'll need to create a `userplugins` folder if one isn't there).
2. Run `pnpm build` or `pnpm build --dev` if you wish to use the development build.
3. Restart Discord and enable the plugin.

## License

Licensed under [GPL-3.0-or-later](LICENSE), the same as Vencord and Equicord.
