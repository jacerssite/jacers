// — Vslxped
// Friends tab for the account screen: search pilots by username, then add them,
// check their profile, unadd them, or block them. Also lists current friends.
import type { OnlineUser, ProfileTitleStyle } from "./types";
import { createTitleBadge } from "./title-style";
import {
    acceptFriendRequest,
    blockUser,
    declineFriendRequest,
    loadFriends,
    removeFriend,
    searchPlayers,
    sendFriendRequest,
    unblockUser,
    type FriendsSnapshot,
    type PlayerRelation,
    type PlayerSearchResult,
} from "./friends";
import { showActionDialog } from "./ui";

type FriendsPanelContext = {
    roleLabel: (role: OnlineUser["role"]) => string;
    showProfile: (userId: string) => void;
    /** Called whenever the number of incoming friend requests is known. */
    onPendingChange?: (pending: number) => void;
};

type RowPlayer = { id: string; username: string; role: OnlineUser["role"]; title?: string; titleStyle?: ProfileTitleStyle | null };
type ActionVariant = "primary" | "danger" | "";

const RELATION_LABELS: Record<PlayerRelation, string> = {
    none: "",
    friends: "Friends",
    outgoing: "Request sent",
    incoming: "Wants to be friends",
    blocked: "Blocked",
};

export function createFriendsPanel(context: FriendsPanelContext) {
    let snapshot: FriendsSnapshot = { friends: [], incoming: [], outgoing: [] };
    let searchToken = 0;
    let debounceTimer = 0;

    const root = document.createElement("div");
    root.className = "friends-panel";

    const notice = document.createElement("small");
    notice.className = "friends-status friends-notice";
    notice.setAttribute("role", "status");

    // Search
    const searchSection = document.createElement("section");
    searchSection.className = "friends-card";
    const searchHeading = document.createElement("h3");
    searchHeading.textContent = "Find a pilot";
    const searchForm = document.createElement("form");
    searchForm.className = "friends-search";
    searchForm.setAttribute("role", "search");
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.placeholder = "Search usernames…";
    searchInput.maxLength = 20;
    searchInput.autocomplete = "off";
    searchInput.spellcheck = false;
    searchInput.setAttribute("aria-label", "Search players by username");
    const searchButton = document.createElement("button");
    searchButton.type = "submit";
    searchButton.className = "menu-button";
    searchButton.textContent = "Search";
    searchForm.append(searchInput, searchButton);
    const searchStatus = document.createElement("small");
    searchStatus.className = "friends-status";
    searchStatus.setAttribute("role", "status");
    const results = document.createElement("div");
    results.className = "friends-list friends-results";
    searchSection.append(searchHeading, searchForm, searchStatus, results);

    // Current friends
    const friendsSection = document.createElement("section");
    friendsSection.className = "friends-card";
    const friendsHeading = document.createElement("h3");
    friendsHeading.textContent = "Your friends";
    const friendsStatus = document.createElement("small");
    friendsStatus.className = "friends-status";
    friendsStatus.setAttribute("role", "status");
    const friendsList = document.createElement("div");
    friendsList.className = "friends-list";
    friendsSection.append(friendsHeading, friendsStatus, friendsList);

    root.append(notice, searchSection, friendsSection);

    function button(label: string, variant: ActionVariant, work: () => Promise<unknown>) {
        const element = document.createElement("button");
        element.type = "button";
        element.className = `friends-action${variant ? ` ${variant}` : ""}`;
        element.textContent = label;
        element.addEventListener("click", async () => {
            element.disabled = true;
            try {
                notice.textContent = "";
                await work();
            } catch (error) {
                notice.textContent = error instanceof Error ? error.message : "Something went wrong. Try again.";
            }
            await refreshAll();
        });
        return element;
    }

    function profileButton(player: RowPlayer) {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "friends-action";
        element.textContent = "Profile";
        element.setAttribute("aria-label", `View ${player.username}'s profile`);
        element.addEventListener("click", () => context.showProfile(player.id));
        return element;
    }

    function confirmUnadd(player: RowPlayer, label: string) {
        return button(label, "danger", async () => {
            const answer = await showActionDialog({
                title: `${label} ${player.username}?`,
                description: label === "Cancel request"
                    ? "Your friend request will be withdrawn."
                    : "You will be removed from each other's friends lists. You can send a new request later.",
                confirmLabel: label,
                danger: true,
            });
            if (answer.confirmed) await removeFriend(player.id);
        });
    }

    function confirmBlock(player: RowPlayer) {
        return button("Block", "danger", async () => {
            const answer = await showActionDialog({
                title: `Block ${player.username}?`,
                description: "You will no longer receive messages or friend requests from this player, and any friendship is removed.",
                confirmLabel: "Block player",
                danger: true,
            });
            if (answer.confirmed) await blockUser(player.id);
        });
    }

    function playerRow(player: RowPlayer, chips: string[], actions: HTMLElement[], online?: boolean) {
        const row = document.createElement("article");
        row.className = "friends-row";
        row.dataset.userId = player.id;
        const avatar = document.createElement("span");
        avatar.className = "friends-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = player.username.slice(0, 1).toUpperCase();
        if (online !== undefined) {
            const dot = document.createElement("i");
            dot.className = `friends-presence${online ? " online" : ""}`;
            dot.setAttribute("aria-label", online ? "Online" : "Offline");
            dot.setAttribute("role", "img");
            avatar.append(dot);
        }
        const info = document.createElement("div");
        info.className = "friends-info";
        const name = document.createElement("b");
        name.textContent = player.username;
        info.append(name);
        if (player.title) {
            const titleBadge = createTitleBadge(player.title, player.titleStyle);
            titleBadge.classList.add("friends-title");
            info.append(titleBadge);
        }
        if (online !== undefined) {
            // A spelled-out status next to the name, matching the dots in DMs.
            const status = document.createElement("span");
            status.className = `friends-presence-label${online ? " online" : ""}`;
            const statusDot = document.createElement("i");
            statusDot.className = `chat-online-dot${online ? " online" : ""}`;
            statusDot.setAttribute("aria-hidden", "true");
            status.append(statusDot, online ? "Online" : "Offline");
            info.append(status);
        }
        const role = context.roleLabel(player.role);
        const badges = [...(player.role !== "player" && role ? [role] : []), ...chips.filter(Boolean)];
        if (badges.length) {
            const meta = document.createElement("span");
            meta.className = "friends-chips";
            badges.forEach((text) => {
                const chip = document.createElement("small");
                chip.className = "friends-chip";
                chip.textContent = text;
                meta.append(chip);
            });
            info.append(meta);
        }
        const buttons = document.createElement("div");
        buttons.className = "friends-actions";
        buttons.append(...actions);
        row.append(avatar, info, buttons);
        return row;
    }

    function searchActions(player: PlayerSearchResult): HTMLElement[] {
        const profile = profileButton(player);
        switch (player.relation) {
            case "friends":
                return [profile, confirmUnadd(player, "Unfriend"), confirmBlock(player)];
            case "outgoing":
                return [profile, confirmUnadd(player, "Cancel request"), confirmBlock(player)];
            case "incoming": {
                const request = snapshot.incoming.find((item) => item.userId === player.id);
                return [
                    ...(request ? [
                        button("Accept", "primary", () => acceptFriendRequest(request.id)),
                        button("Decline", "", () => declineFriendRequest(request.id)),
                    ] : []),
                    profile,
                    confirmBlock(player),
                ];
            }
            case "blocked":
                return [button("Unblock", "primary", () => unblockUser(player.id))];
            default: {
                const add = button(player.canRequest ? "Add friend" : "Not accepting requests", "primary", async () => { await sendFriendRequest(player.id); });
                if (!player.canRequest) add.disabled = true;
                return [add, profile, confirmBlock(player)];
            }
        }
    }

    function renderResults(players: PlayerSearchResult[]) {
        results.replaceChildren(...players.map((player) => playerRow(player, [RELATION_LABELS[player.relation]], searchActions(player))));
    }

    let renderedPresenceKey = "";
    const presenceKey = () => snapshot.friends.map((friend) => `${friend.userId}:${friend.isOnline ? 1 : 0}:${friend.username}:${friend.role}:${friend.title}`).join("|");

    function renderFriends() {
        renderedPresenceKey = presenceKey();
        friendsList.replaceChildren();
        if (!snapshot.friends.length) {
            friendsStatus.textContent = "No friends yet. Search for a username above to add someone.";
            return;
        }
        const onlineCount = snapshot.friends.filter((friend) => friend.isOnline).length;
        friendsStatus.textContent = `${snapshot.friends.length} friend${snapshot.friends.length === 1 ? "" : "s"} · ${onlineCount} online.`;
        // Online friends first; otherwise keep the server's order.
        const ordered = [...snapshot.friends.filter((friend) => friend.isOnline), ...snapshot.friends.filter((friend) => !friend.isOnline)];
        ordered.forEach((friend) => {
            const player: RowPlayer = { id: friend.userId, username: friend.username, role: friend.role, title: friend.title, titleStyle: friend.titleStyle };
            friendsList.append(playerRow(player, [], [profileButton(player), confirmUnadd(player, "Unfriend"), confirmBlock(player)], friend.isOnline));
        });
    }

    async function runSearch() {
        const query = searchInput.value.trim().toLowerCase();
        const token = ++searchToken;
        if (!query) {
            results.replaceChildren();
            searchStatus.textContent = "";
            return;
        }
        if (!/^[a-z0-9_]{2,20}$/.test(query)) {
            results.replaceChildren();
            searchStatus.textContent = "Usernames use letters, numbers, and underscores. Type at least 2.";
            return;
        }
        searchStatus.textContent = "Searching…";
        try {
            const { players } = await searchPlayers(query);
            if (token !== searchToken) return;
            renderResults(players);
            searchStatus.textContent = players.length
                ? `${players.length} pilot${players.length === 1 ? "" : "s"} found.`
                : `No pilots found starting with “${query}”.`;
        } catch (error) {
            if (token !== searchToken) return;
            results.replaceChildren();
            searchStatus.textContent = error instanceof Error ? error.message : "Search failed. Try again.";
        }
    }

    // While the Friends tab is open, refresh online status every 10 seconds. The list is only
    // redrawn when something actually changed.
    let presenceTimer = 0;
    const isShowing = () => root.isConnected && !root.closest("[hidden]") && !document.hidden;
    function startPresencePolling() {
        if (presenceTimer) return;
        presenceTimer = globalThis.setInterval(async () => {
            if (!root.isConnected) { globalThis.clearInterval(presenceTimer); presenceTimer = 0; return; }
            if (!isShowing()) return;
            try {
                const next = await loadFriends();
                if (!root.isConnected) return;
                snapshot = next;
                context.onPendingChange?.(snapshot.incoming.length);
                if (presenceKey() !== renderedPresenceKey) renderFriends();
            } catch {
                // Keep the last known list; the next tick tries again.
            }
        }, 10_000);
    }

    async function loadSnapshot() {
        try {
            snapshot = await loadFriends();
            context.onPendingChange?.(snapshot.incoming.length);
            renderFriends();
            startPresencePolling();
        } catch (error) {
            friendsList.replaceChildren();
            friendsStatus.textContent = error instanceof Error ? error.message : "Could not load your friends.";
        }
    }

    async function refreshAll() {
        await loadSnapshot();
        await runSearch();
    }

    searchForm.addEventListener("submit", (event) => {
        event.preventDefault();
        globalThis.clearTimeout(debounceTimer);
        void runSearch();
    });
    searchInput.addEventListener("input", () => {
        globalThis.clearTimeout(debounceTimer);
        debounceTimer = globalThis.setTimeout(() => void runSearch(), 300);
    });

    return {
        element: root,
        /** Reload friends and rerun the current search. Call when the tab opens. */
        refresh: refreshAll,
    };
}
