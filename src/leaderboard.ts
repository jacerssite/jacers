// — Vslxped
import type { OnlineLeaderboardEntry, OnlinePlayerPresence, OnlineSettings, OnlineUser, PlayerLevelPlacement, PublicPlayerProfile } from "./types";
import { apiRequest } from "./api";
import { levels } from "./levels";
import { createTextButton, showActionDialog } from "./ui";
import { acceptFriendRequest, blockUser, declineFriendRequest, loadBlockedUsers, loadFriends, removeFriend, sendFriendRequest, unblockUser } from "./friends";
import { attachPlayerCard } from "./player-card";
import { createTitleBadge } from "./title-style";

type LeaderboardContext = {
    getCurrentUser: () => OnlineUser | null;
    showAccount: () => void;
    showLevelMenu: () => void;
    showMenu: () => void;
    sendPresenceHeartbeat: () => Promise<void>;
    setCurrentOnlineUser: (user: OnlineUser | null) => void;
    setGoldenTimeLimit: (limit: number) => void;
    createShipPreview: (loadout: { shipColor: string; avatar: number; skin: number; trail: number }) => HTMLElement;
    formatTime: (milliseconds: number) => string;
};

export function createLeaderboard(context: LeaderboardContext) {
    const { getCurrentUser, showAccount, showLevelMenu, showMenu, sendPresenceHeartbeat, setCurrentOnlineUser, setGoldenTimeLimit, createShipPreview, formatTime } = context;
    let loadedUser: OnlineUser | null = null;
    const currentUserName = () => getCurrentUser()?.username ?? loadedUser?.username ?? null;

    function showLeaderboard() {
        const menu = document.createElement("main");
        menu.className = "menu-screen leaderboard-screen";
        menu.innerHTML = `<p class="eyebrow">FLIGHT DATA / FASTEST RUNS</p><h1>Online <em>leaderboard</em></h1><p class="menu-copy">Best submitted account entry per level, with the abilities used on that run.</p>`;
        const accountSummary = document.createElement("p");
        accountSummary.className = "online-account-summary";
        accountSummary.setAttribute("role", "status");
        const accountButton = createTextButton("Sign in / Create account", () => showAccount());
        const levelPicker = document.createElement("select");
        levelPicker.className = "leaderboard-level-picker";
        const publicLevels = levels.filter((level) => !level.localOnly);
        publicLevels.forEach((level, index) => {
            const option = document.createElement("option");
            option.value = level.name;
            option.textContent = level.name;
            levelPicker.append(option);
            if (index === 0) levelPicker.value = level.name;
        });
        const list = document.createElement("section");
        list.className = "leaderboard-list";
        const adminPanel = document.createElement("section");
        adminPanel.className = "leaderboard-admin";
        const serviceStatus = document.createElement("p");
        serviceStatus.className = "online-service-status";
        serviceStatus.setAttribute("role", "status");
        const onlinePresence = document.createElement("section");
        onlinePresence.className = "online-presence";
        const presenceHeading = document.createElement("h2");
        presenceHeading.textContent = "Players online now";
        const presenceStatus = document.createElement("p");
        presenceStatus.className = "online-presence-status";
        presenceStatus.setAttribute("role", "status");
        presenceStatus.textContent = "Checking online players...";
        const onlinePlayers = document.createElement("div");
        onlinePlayers.className = "online-player-list";
        onlinePresence.append(presenceHeading, presenceStatus, onlinePlayers);
        levelPicker.setAttribute("aria-label", "Leaderboard level");
        const levelField = document.createElement("label");
        levelField.className = "leaderboard-level-field";
        const levelFieldText = document.createElement("span");
        levelFieldText.textContent = "Level";
        levelField.append(levelFieldText, levelPicker);
        const accountBox = document.createElement("div");
        accountBox.className = "leaderboard-account";
        accountBox.append(accountSummary, accountButton);
        const toolbar = document.createElement("div");
        toolbar.className = "leaderboard-toolbar";
        toolbar.append(levelField, accountBox);
        const footer = document.createElement("div");
        footer.className = "leaderboard-footer";
        footer.append(createTextButton("Mission select", showLevelMenu), createTextButton("Back", showMenu));
        menu.append(toolbar, onlinePresence, serviceStatus, list, adminPanel, footer);
        document.body.replaceChildren(menu);

        const refreshOnlinePlayers = async () => {
            try {
                const response = await apiRequest<{ users: OnlinePlayerPresence[]; truncated: boolean }>("/presence");
                if (!onlinePresence.isConnected) return;
                if (document.querySelector(".player-profile-card")) return;
                const existing = new Map(Array.from(onlinePlayers.querySelectorAll<HTMLButtonElement>("button[data-player-id]")).map((item) => [item.dataset.playerId!, item]));
                onlinePlayers.replaceChildren();
                response.users.forEach((player) => {
                    let name = existing.get(player.id);
                    if (!name) {
                        name = document.createElement("button");
                        name.type = "button";
                        name.dataset.playerId = player.id;
                        name.addEventListener("click", () => void showLeaderboardPlayerProfile(player.id, showLeaderboard));
                        attachPlayerCard(name, player, { getUser: () => loadedUser, createShipPreview, showProfile: (id) => void showLeaderboardPlayerProfile(id, showLeaderboard), showAccount });
                    }
                    name.className = `online-player-name ${player.role === "owner" ? "online-owner" : player.role === "admin" ? "online-admin" : player.role === "moderator" ? "online-moderator" : player.role === "level-maker" ? "online-level-maker" : player.role === "tester" ? "online-tester" : ""}`;
                    const badge = getRoleBadge(player.role ?? "player");
                    name.textContent = `${player.username}${badge ? ` ${badge}` : ""}`;
                    if (player.title) name.append(createTitleBadge(player.title, player.titleStyle));
                    onlinePlayers.append(name);
                });
                presenceStatus.textContent = response.truncated
                    ? "200+ players online now."
                    : `${response.users.length} player${response.users.length === 1 ? "" : "s"} online now.`;
                if (!response.users.length) onlinePlayers.textContent = "No one is online right now.";
            } catch (error) {
                if (!onlinePresence.isConnected) return;
                onlinePlayers.replaceChildren();
                presenceStatus.textContent = `Online player status unavailable: ${error instanceof Error ? error.message : "unknown service error"}`;
                console.error("Could not load online player status:", error);
            }
        };
        void refreshOnlinePlayers();
        const onlinePlayerRefreshTimer = globalThis.setInterval(() => {
            if (!onlinePresence.isConnected) {
                globalThis.clearInterval(onlinePlayerRefreshTimer);
                return;
            }
            void refreshOnlinePlayers();
        }, 5_000);

        let latestLoad = 0;
        const loadEntries = async () => {
            const requestNumber = ++latestLoad;
            try {
                const [session, settings, response] = await Promise.all([
                    apiRequest<{ user: OnlineUser | null }>("/auth/session"),
                    apiRequest<OnlineSettings>("/settings"),
                    apiRequest<{ entries: OnlineLeaderboardEntry[] }>(`/leaderboard${levelPicker.value ? `?level=${encodeURIComponent(levelPicker.value)}` : ""}`),
                ]);
                if (!menu.isConnected || requestNumber !== latestLoad) return;
                setCurrentOnlineUser(session.user);
                loadedUser = session.user;
                void sendPresenceHeartbeat();
                setGoldenTimeLimit(settings.goldenTimeLimitMs);
                accountSummary.textContent = session.user
                    ? `Signed in as ${session.user.username}${getRoleBadge(session.user.role) ? ` / ${getRoleBadge(session.user.role)}` : ""}`
                    : "Sign in or create a username account to submit a time.";
                accountButton.textContent = session.user ? "Account / Sign out" : "Sign in / Create account";
                list.dataset.level = levelPicker.value;
                renderLeaderboardEntries(list, response.entries, session.user);
                serviceStatus.textContent = response.entries.length ? `${response.entries.length} online best runs` : "No online runs have been submitted yet.";
                if (session.user?.role === "owner" || session.user?.role === "developer") renderOwnerControls(adminPanel, settings, () => showLeaderboard());
                else adminPanel.replaceChildren();
            } catch (error) {
                if (!menu.isConnected || requestNumber !== latestLoad) return;
                serviceStatus.textContent = `Online leaderboard unavailable: ${error instanceof Error ? error.message : "unknown service error"}`;
                list.textContent = "Leaderboard data could not be loaded.";
            }
        };
        levelPicker.addEventListener("change", () => void loadEntries());
        void loadEntries();
    }

    function renderLeaderboardEntries(container: HTMLElement, entries: OnlineLeaderboardEntry[], user: OnlineUser | null) {
        container.replaceChildren();
        if (!entries.length) {
            const empty = document.createElement("p");
            empty.className = "menu-copy";
            empty.textContent = "No completed runs yet.";
            container.append(empty);
            return;
        }
        entries.forEach((entry, index) => {
            const row = document.createElement("div");
            row.className = `leaderboard-entry${index < 3 ? ` leaderboard-top leaderboard-rank-${index + 1}` : ""}${user && user.username.toLowerCase() === entry.username.toLowerCase() ? " is-you" : ""}`;
            row.style.setProperty("--row-index", String(Math.min(index, 12)));
            const rank = document.createElement("b");
            rank.textContent = String(index + 1).padStart(2, "0");
            const username = createTextButton(entry.username, () => showLeaderboardPlayerProfile(entry.userId, showLeaderboard));
            username.classList.add("leaderboard-player-button");
            const badge = getRoleBadge((entry as OnlineLeaderboardEntry & { role?: OnlineUser["role"] }).role ?? "player");
            if (badge) username.append(document.createTextNode(` ${badge}`));
            if (entry.title) username.append(createTitleBadge(entry.title, entry.titleStyle));
            const playerLevel = document.createElement("span");
            playerLevel.className = "leaderboard-player-level";
            playerLevel.textContent = entry.level;
            const abilities = document.createElement("small");
            abilities.className = "leaderboard-abilities";
            abilities.textContent = entry.abilities.length ? entry.abilities.map(formatAbilityName).join(" · ") : "No abilities";
            const time = document.createElement("strong");
            time.textContent = formatTime(entry.timeMs);
            // Every row on this list is for the selected level, so the level
            // name only shows when it differs (an owner-edited entry).
            row.append(rank, username, time, abilities);
            if (entry.level !== container.dataset.level) row.append(playerLevel);
            if (user && entry.userId) {
                const add = document.createElement("button");
                add.type = "button";
                add.className = "leaderboard-add-friend";
                add.textContent = "+";
                add.title = `Add ${entry.username} as a friend`;
                add.hidden = user.username.toLowerCase() === entry.username.toLowerCase();
                add.addEventListener("click", async () => {
                    add.disabled = true;
                    try { const result = await sendFriendRequest(entry.userId); add.textContent = result.status === "accepted" ? "✓" : "…"; }
                    catch (error) { add.disabled = false; add.title = error instanceof Error ? error.message : "Could not send friend request."; }
                });
                row.append(add);
            }
            if (user?.role === "owner" || user?.role === "developer") row.append(createOwnerEntryControls(entry, () => showLeaderboard()));
            container.append(row);
        });
    }

    function getRoleBadge(role: OnlineUser["role"]) {
        return role === "owner" ? "★" : role === "developer" ? "D" : role === "admin" ? "A" : role === "moderator" ? "M" : role === "level-maker" ? "L" : role === "tester" ? "T" : "";
    }

    async function showLeaderboardPlayerProfile(playerId: string, returnTo: () => void, backLabel = "Back to leaderboard") {
        const menu = document.createElement("main");
        menu.className = "menu-screen account-screen";
        menu.innerHTML = `<p class="eyebrow">FLIGHT DATA / PILOT PROFILE</p><h1>Player <em>profile</em></h1>`;
        const status = document.createElement("p");
        status.className = "online-service-status";
        status.setAttribute("role", "status");
        status.textContent = "Loading pilot profile...";
        const back = createTextButton(backLabel, returnTo);
        menu.append(status, back);
        document.body.replaceChildren(menu);
        try {
            const response = await apiRequest<{ player: PublicPlayerProfile }>(`/players/${encodeURIComponent(playerId)}`);
            if (!menu.isConnected) return;
            const { player } = response;
            const badge = getRoleBadge(player.role);
            const title = document.createElement("h2");
            title.textContent = `${player.username}${badge ? ` ${badge}` : ""}`;
            if (player.title) {
                title.append(createTitleBadge(player.title, player.titleStyle));
            }
            const presence = document.createElement("p");
            presence.className = `profile-presence${player.isOnline ? " is-online" : ""}`;
            presence.setAttribute("role", "status");
            presence.textContent = player.isOnline ? "ONLINE NOW" : "OFFLINE";
            const dashboard = document.createElement("section");
            dashboard.className = "account-dashboard";
            const stats = document.createElement("div");
            stats.className = "account-stats";
            [
                ["Asteroids", String(player.asteroids)],
                ["Special asteroids", String(player.specialAsteroids)],
                ["Enemies defeated", String(player.enemiesKilled)],
                ["Bosses defeated", String(player.bossesKilled)],
                ["Prestige", String(player.prestige)],
                ["Routes cleared", String(player.routesCleared)],
            ].forEach(([label, value]) => {
                const item = document.createElement("article");
                item.innerHTML = "<small></small><b></b>";
                item.querySelector("small")!.textContent = label;
                item.querySelector("b")!.textContent = value;
                stats.append(item);
            });
            const character = createShipPreview({
                shipColor: player.shipColor!,
                avatar: player.avatar!,
                skin: player.skin!,
                trail: player.trail!,
            });
            character.classList.add("profile-character-card");
            const placements = document.createElement("section");
            placements.className = "profile-level-placements";
            const placementLabel = document.createElement("label");
            placementLabel.textContent = "Leaderboard placement by route";
            const placementSelect = document.createElement("select");
            placementSelect.disabled = true;
            placementSelect.setAttribute("aria-label", "Leaderboard placement by route");
            const loadingPlacement = document.createElement("option");
            loadingPlacement.textContent = "Loading completed-route placements…";
            placementSelect.append(loadingPlacement);
            const placementNote = document.createElement("small");
            placementNote.textContent = "Rankings only include public submitted runs.";
            placementLabel.append(placementSelect);
            placements.append(placementLabel, placementNote);
            const friendAction = document.createElement("div");
            friendAction.className = "profile-friend-action";
            if (!currentUserName()) {
                friendAction.append(createTextButton("Sign in to add friends", showAccount));
            } else {
                const friendButton = createTextButton("Add friend", async () => {
                    friendButton.disabled = true;
                    try {
                        const result = await sendFriendRequest(player.id);
                        friendButton.textContent = result.status === "accepted" ? "Friends" : "Request sent";
                        void refreshRelationship();
                    } catch (error) { friendButton.disabled = false; friendButton.textContent = error instanceof Error ? error.message : "Could not add friend."; }
                });
                const extras = document.createElement("span");
                extras.className = "profile-friend-extra";
                // Extra actions (unfriend, accept, block...) share one handler so the
                // page always redraws from the server's view of the relationship.
                const extraButton = (label: string, work: () => Promise<unknown>) => {
                    const button = createTextButton(label, async () => {
                        button.disabled = true;
                        try { await work(); }
                        catch (error) { friendButton.textContent = error instanceof Error ? error.message : "Something went wrong."; }
                        await refreshRelationship();
                    });
                    return button;
                };
                const blockButton = () => extraButton("Block", async () => {
                    const answer = await showActionDialog({ title: `Block ${player.username}?`, description: "You will no longer receive messages or friend requests from this player, and any friendship is removed.", confirmLabel: "Block player", danger: true });
                    if (answer.confirmed) await blockUser(player.id);
                });
                const refreshRelationship = async () => {
                    try {
                        const [friends, blocked] = await Promise.all([loadFriends(), loadBlockedUsers().catch(() => ({ blocked: [] }))]);
                        if (!menu.isConnected) return;
                        const incoming = friends.incoming.find((request) => request.userId === player.id);
                        extras.replaceChildren();
                        friendButton.disabled = true;
                        if (blocked.blocked.some((entry) => entry.id === player.id)) {
                            friendButton.textContent = "Blocked";
                            extras.append(extraButton("Unblock", () => unblockUser(player.id)));
                        } else if (friends.friends.some((friend) => friend.userId === player.id)) {
                            friendButton.textContent = "Friends";
                            extras.append(extraButton("Unfriend", async () => {
                                const answer = await showActionDialog({ title: `Unfriend ${player.username}?`, description: "You will be removed from each other's friends lists. You can send a new request later.", confirmLabel: "Unfriend", danger: true });
                                if (answer.confirmed) await removeFriend(player.id);
                            }), blockButton());
                        } else if (friends.outgoing.some((request) => request.userId === player.id)) {
                            friendButton.textContent = "Request sent";
                            extras.append(extraButton("Cancel request", () => removeFriend(player.id)), blockButton());
                        } else if (incoming) {
                            friendButton.textContent = "Incoming request";
                            extras.append(extraButton("Accept", () => acceptFriendRequest(incoming.id)), extraButton("Decline", () => declineFriendRequest(incoming.id)), blockButton());
                        } else {
                            friendButton.textContent = "Add friend";
                            friendButton.disabled = false;
                            extras.append(blockButton());
                        }
                    } catch { /* keep the add action available when relationship data is temporarily unavailable */ }
                };
                if (player.username.toLowerCase() !== currentUserName()?.toLowerCase()) {
                    friendAction.append(friendButton, extras);
                    void refreshRelationship();
                }
            }
            dashboard.append(title, presence, friendAction, stats, character, placements);
            menu.replaceChildren(menu.firstElementChild!, menu.children[1]!, dashboard, back);
            void apiRequest<{ placements: PlayerLevelPlacement[] }>(`/players/${encodeURIComponent(playerId)}/placements`)
                .then((result) => {
                    if (!menu.isConnected) return;
                    placementSelect.replaceChildren();
                    if (!result.placements.length) {
                        const option = document.createElement("option");
                        option.textContent = "No public leaderboard placements yet";
                        placementSelect.append(option);
                        return;
                    }
                    result.placements
                        .sort((first, second) => first.level.localeCompare(second.level))
                        .forEach((placement) => {
                            const option = document.createElement("option");
                            option.value = placement.level;
                            option.textContent = `${placement.level} — #${placement.rank} of ${placement.total} · ${formatTime(placement.timeMs)}`;
                            placementSelect.append(option);
                        });
                    placementSelect.disabled = false;
                })
                .catch(() => {
                    if (!menu.isConnected) return;
                    placementSelect.replaceChildren();
                    const option = document.createElement("option");
                    option.textContent = "Placements are unavailable right now";
                    placementSelect.append(option);
                    placementNote.textContent = "Try opening the profile again when the online service is available.";
                });
            const presenceTimer = globalThis.setInterval(() => {
                if (!menu.isConnected) {
                    globalThis.clearInterval(presenceTimer);
                    return;
                }
                void apiRequest<{ player: PublicPlayerProfile }>(`/players/${encodeURIComponent(playerId)}`).then((updated) => {
                    const isOnline = updated.player.isOnline;
                    presence.classList.toggle("is-online", isOnline);
                    presence.textContent = isOnline ? "ONLINE NOW" : "OFFLINE";
                }).catch((error: unknown) => {
                    console.error("Could not refresh player profile presence:", error);
                    if (menu.isConnected) {
                        presence.classList.remove("is-online");
                        presence.textContent = "Online status could not be refreshed.";
                    }
                });
            }, 5_000);
        } catch (error) {
            status.textContent = error instanceof Error && error.message.includes("404")
                ? "That player profile could not be found."
                : error instanceof Error ? error.message : "That player profile could not be loaded.";
        }
    }

    function formatAbilityName(ability: string) {
        return ability.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
    }

    function createOwnerEntryControls(entry: OnlineLeaderboardEntry, refresh: () => void) {
        const controls = document.createElement("details");
        controls.className = "leaderboard-entry-controls";
        const summary = document.createElement("summary");
        summary.textContent = "Edit entry";
        const form = document.createElement("form");
        const level = document.createElement("input");
        level.value = entry.level;
        level.maxLength = 80;
        level.setAttribute("aria-label", "Leaderboard level name");
        const seconds = document.createElement("input");
        seconds.type = "number";
        seconds.min = "1";
        seconds.max = "1800";
        seconds.step = "0.001";
        seconds.value = (entry.timeMs / 1000).toString();
        seconds.setAttribute("aria-label", "Leaderboard time in seconds");
        const abilities = document.createElement("input");
        abilities.value = entry.abilities.join(", ");
        abilities.setAttribute("aria-label", "Leaderboard abilities, comma separated");
        const error = document.createElement("small");
        error.className = "tester-error";
        const save = document.createElement("button");
        save.type = "submit";
        save.textContent = "Save";
        form.append(level, seconds, abilities, save, error);
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const parsedAbilities = abilities.value.split(",").map((ability) => ability.trim().toLowerCase()).filter(Boolean);
            try {
                await apiRequest(`/leaderboard/${encodeURIComponent(entry.id)}`, {
                    method: "PATCH",
                    body: JSON.stringify({ level: level.value, timeMs: Math.round(Number(seconds.value) * 1000), abilities: parsedAbilities }),
                });
                refresh();
            } catch (requestError) {
                error.textContent = requestError instanceof Error ? requestError.message : "Could not update leaderboard entry.";
            }
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Delete";
        remove.addEventListener("click", async () => {
            const dialog = await showActionDialog({ title: "Delete leaderboard record?", description: `Delete ${entry.username}'s ${entry.level} record permanently?`, confirmLabel: "Delete record", danger: true });
            if (!dialog.confirmed) return;
            try {
                await apiRequest(`/leaderboard/${encodeURIComponent(entry.id)}`, { method: "DELETE" });
                refresh();
            } catch (requestError) {
                error.textContent = requestError instanceof Error ? requestError.message : "Could not delete leaderboard entry.";
            }
        });
        form.append(remove);
        controls.append(summary, form);
        return controls;
    }

    function renderOwnerControls(container: HTMLElement, settings: OnlineSettings, refresh: () => void) {
        container.replaceChildren();
        const title = document.createElement("h2");
        title.textContent = "Owner controls";
        const description = document.createElement("p");
        description.textContent = "Set the maximum clear time that counts toward Golden Body progress.";
        const form = document.createElement("form");
        const label = document.createElement("label");
        label.textContent = "Golden clear limit (seconds)";
        const input = document.createElement("input");
        input.type = "number";
        input.min = "1";
        input.max = "3600";
        input.step = "1";
        input.value = String(Math.ceil(settings.goldenTimeLimitMs / 1000));
        label.append(input);
        const save = document.createElement("button");
        save.type = "submit";
        save.textContent = "Save golden time limit";
        const status = document.createElement("small");
        status.setAttribute("role", "status");
        form.append(label, save, status);
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            try {
                const updated = await apiRequest<OnlineSettings>("/settings/golden-time-limit", {
                    method: "PUT",
                    body: JSON.stringify({ timeLimitMs: Math.round(Number(input.value) * 1000) }),
                });
                setGoldenTimeLimit(updated.goldenTimeLimitMs);
                status.textContent = "Golden progress time limit saved.";
                refresh();
            } catch (error) {
                status.textContent = error instanceof Error ? error.message : "Could not update the golden progress threshold.";
            }
        });
        const wipe = createTextButton("Wipe leaderboard scores and personal best times", async () => {
            const confirmation = await showActionDialog({
                title: "Wipe all leaderboard data?",
                description: "This permanently deletes every online leaderboard entry and personal best time. Completed levels, collectible history, asteroid balances, prestige, unlocks, power-ups, and earned titles stay saved. All players will receive a message.",
                confirmLabel: "Wipe leaderboard",
                danger: true,
                input: { label: "Type WIPE to confirm", requiredValue: "WIPE" },
            });
            if (!confirmation.confirmed) return;
            wipe.disabled = true;
            try {
                const result = await apiRequest<{ deletedEntries: number; clearedPersonalBestAccounts: number }>("/leaderboard/wipe", {
                    method: "POST",
                    body: "{}",
                });
                await showActionDialog({
                    title: "Leaderboard wipe complete",
                    description: `Deleted ${result.deletedEntries} online score${result.deletedEntries === 1 ? "" : "s"} and cleared personal best times for ${result.clearedPersonalBestAccounts} account${result.clearedPersonalBestAccounts === 1 ? "" : "s"}. Players have been notified. Level completions and all other progress were preserved.`,
                    confirmLabel: "Done",
                });
                refresh();
            } catch (error) {
                await showActionDialog({
                    title: "Leaderboard wipe failed",
                    description: error instanceof Error ? error.message : "Could not wipe leaderboard data.",
                    confirmLabel: "Close",
                    danger: true,
                });
            } finally { wipe.disabled = false; }
        });
        container.append(title, description, form, wipe);
    }


    return { showLeaderboard, showLeaderboardPlayerProfile, getRoleBadge, formatAbilityName };
}
