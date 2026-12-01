// — Vslxped
import type { OnlinePlayerPresence, OnlineUser, PublicPlayerProfile } from "./types";
import { apiRequest } from "./api";
import { loadFriends, sendFriendRequest } from "./friends";
import { createTitleBadge } from "./title-style";

type PlayerCardContext = {
    getUser: () => OnlineUser | null;
    createShipPreview: (loadout: { shipColor: string; avatar: number; skin: number; trail: number }) => HTMLElement;
    showProfile: (id: string) => void;
    showAccount: () => void;
};

let card: HTMLElement | null = null;
let closeTimer = 0;
let openTimer = 0;
let activeAnchor: HTMLElement | null = null;
const cache = new Map<string, { expires: number; profile: PublicPlayerProfile }>();

function closeCard() {
    if (openTimer) globalThis.clearTimeout(openTimer);
    if (closeTimer) globalThis.clearTimeout(closeTimer);
    openTimer = 0; closeTimer = 0;
    card?.remove(); card = null; activeAnchor = null;
}

function scheduleClose() {
    if (closeTimer) globalThis.clearTimeout(closeTimer);
    closeTimer = globalThis.setTimeout(() => { if (!card?.matches(":hover") && !activeAnchor?.matches(":hover")) closeCard(); }, 150);
}

function positionCard(anchor: HTMLElement) {
    if (!card) return;
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(280, globalThis.innerWidth - 16);
    card.style.width = `${width}px`;
    const left = Math.max(8, Math.min(globalThis.innerWidth - width - 8, rect.left));
    const below = rect.bottom + 8;
    const height = card.getBoundingClientRect().height;
    const top = below + height <= globalThis.innerHeight - 8 ? below : Math.max(8, rect.top - height - 8);
    card.style.left = `${left}px`; card.style.top = `${top}px`;
}

export function attachPlayerCard(anchor: HTMLElement, presence: Pick<OnlinePlayerPresence, "id" | "username" | "role">, context: PlayerCardContext) {
    if (!presence.id) return;
    const open = async () => {
        if (activeAnchor === anchor && card) return;
        closeCard(); activeAnchor = anchor;
        card = document.createElement("aside"); card.className = "player-profile-card"; card.setAttribute("role", "dialog"); card.setAttribute("aria-label", `Profile of ${presence.username}`); card.textContent = "Loading profile…";
        card.addEventListener("mouseenter", () => { if (closeTimer) globalThis.clearTimeout(closeTimer); }); card.addEventListener("mouseleave", scheduleClose);
        document.body.append(card); positionCard(anchor);
        let profile = cache.get(presence.id)?.expires && cache.get(presence.id)!.expires > Date.now() ? cache.get(presence.id)!.profile : null;
        try { if (!profile) { profile = (await apiRequest<{ player: PublicPlayerProfile }>(`/players/${encodeURIComponent(presence.id)}`)).player; cache.set(presence.id, { profile, expires: Date.now() + 60_000 }); } } catch (error) { if (card) card.textContent = error instanceof Error ? error.message : "Profile unavailable."; return; }
        if (!card || activeAnchor !== anchor) return;
        card.replaceChildren();
        const roleBadge = profile.role === "owner" ? " ★" : profile.role === "developer" ? " D" : profile.role === "admin" ? " A" : profile.role === "moderator" ? " M" : profile.role === "level-maker" ? " L" : profile.role === "tester" ? " T" : "";
        const title = document.createElement("h3"); title.textContent = `${profile.username}${roleBadge}`;
        const status = document.createElement("small"); status.textContent = profile.isOnline ? "ONLINE NOW" : "OFFLINE";
        const profileTitle = document.createElement("p");
        if (profile.title) {
            profileTitle.append(document.createTextNode("Title: "), createTitleBadge(profile.title, profile.titleStyle));
        } else profileTitle.textContent = "No title equipped";
        card.append(title, status, profileTitle);
        const stats = document.createElement("p"); stats.textContent = `${profile.routesCleared} routes · prestige ${profile.prestige} · ${profile.asteroids} asteroids · ${profile.enemiesKilled} enemies · ${profile.bossesKilled} bosses`; card.append(stats);
        card.append(context.createShipPreview({ shipColor: profile.shipColor, avatar: profile.avatar, skin: profile.skin, trail: profile.trail }));
        const user = context.getUser();
        if (!user) card.append(createButton("Sign in to add friends", context.showAccount));
        else if (user.username.toLowerCase() !== profile.username.toLowerCase()) {
            const add = createButton("Add friend", async () => {
                add.disabled = true;
                try {
                    const result = await sendFriendRequest(profile!.id);
                    add.textContent = result.status === "accepted" ? "Friends" : "Request sent";
                } catch (requestError) { add.disabled = false; add.textContent = requestError instanceof Error ? requestError.message : "Could not add friend."; }
            });
            try {
                const friends = await loadFriends();
                if (friends.friends.some((friend) => friend.userId === profile.id)) { add.textContent = "Friends"; add.disabled = true; }
                else if (friends.outgoing.some((request) => request.userId === profile.id)) { add.textContent = "Request sent"; add.disabled = true; }
                else if (friends.incoming.some((request) => request.userId === profile.id)) {
                    add.textContent = "Incoming request";
                    add.disabled = true;
                }
            } catch { /* leave the add action available when the friends list is temporarily unavailable */ }
            card.append(add);
        }
        card.append(createButton("View full profile", () => context.showProfile(profile!.id)));
        positionCard(anchor);
    };
    const scheduleOpen = () => { if (openTimer) globalThis.clearTimeout(openTimer); openTimer = globalThis.setTimeout(() => void open(), 250); };
    anchor.addEventListener("mouseenter", scheduleOpen); anchor.addEventListener("mouseleave", scheduleClose); anchor.addEventListener("focus", scheduleOpen); anchor.addEventListener("blur", scheduleClose); anchor.addEventListener("keydown", (event) => { if (event.key === "Escape") closeCard(); });
    anchor.addEventListener("click", (event) => { if (globalThis.matchMedia?.("(hover: none)").matches) { event.preventDefault(); void open(); } });
    globalThis.addEventListener("scroll", closeCard, { passive: true });
}

function createButton(text: string, action: () => void | Promise<void>) { const button = document.createElement("button"); button.type = "button"; button.className = "chat-action-button"; button.textContent = text; button.addEventListener("click", () => void action()); return button; }

