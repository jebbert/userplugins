/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { ConfirmModal } from "@components/ConfirmModal";
import { OptionType } from "@utils/types";
import type { RenderModalProps } from "@vencord/discord-types";
import { openModal, useState } from "@webpack/common";

export const settings = definePluginSettings({
    warnBeforeMassSearch: {
        type: OptionType.BOOLEAN,
        description: "Show a warning before searching all of your servers.",
        default: true
    }
});

function MassSearchWarning({ resolve, ...props }: RenderModalProps & { resolve(confirmed: boolean): void; }) {
    const [neverShow, setNeverShow] = useState(false);
    return (
        <ConfirmModal
            {...props}
            title="Search all of your servers?"
            notice={{
                type: "critical",
                message:
                    "This search sends requests to every server you're in. That many requests may overload Discord's API, which could be treated as a violation of Discord's Terms of Service. Are you sure you want to continue?"
            }}
            checkboxProps={{ label: "Never show again", checked: neverShow, onChange: setNeverShow }}
            confirmText="Continue"
            onConfirm={() => {
                if (neverShow) settings.store.warnBeforeMassSearch = false;
                resolve(true);
            }}
            onCloseCallback={() => resolve(false)}
        />
    );
}

export async function confirmMassSearch() {
    if (!settings.store.warnBeforeMassSearch) return true;
    return new Promise<boolean>(resolve => {
        openModal(props => <MassSearchWarning {...props} resolve={resolve} />);
    });
}
