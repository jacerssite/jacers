// — Vslxped
import type { FriendEntry, FriendRequest, OnlineUser } from "./types";
import { apiRequest } from "./api";

/** How the signed-in player is connected to a searched player. */
export type PlayerRelation = "none" | "friends" | "outgoing" | "incoming" | "blocked";
export type PlayerSearchResult = { id: string; username: string; role: OnlineUser["role"]; relation: PlayerRelation; canRequest: boolean };

/** Prefix search over usernames (2-20 letters, numbers, or underscores). */
export function searchPlayers(query: string) {
    return apiRequest<{ players: PlayerSearchResult[] }>(`/players/search?q=${encodeURIComponent(query)}`);
}

export type FriendsSnapshot = { friends: FriendEntry[]; incoming: FriendRequest[]; outgoing: FriendRequest[] };

export function loadFriends() {
    return apiRequest<FriendsSnapshot>("/friends");
}

export function sendFriendRequest(userId: string) {
    return apiRequest<{ status: "pending" | "accepted" }>("/friends/requests", { method: "POST", body: JSON.stringify({ userId }) });
}

export function acceptFriendRequest(id: string) {
    return apiRequest<{ status: "accepted" }>(`/friends/requests/${encodeURIComponent(id)}/accept`, { method: "POST", body: "{}" });
}

export function declineFriendRequest(id: string) {
    return apiRequest<{ status: "declined" }>(`/friends/requests/${encodeURIComponent(id)}/decline`, { method: "POST", body: "{}" });
}

export function removeFriend(userId: string) {
    return apiRequest<void>(`/friends/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

export function blockUser(userId: string) {
    return apiRequest<{ blocked: true }>("/blocks", { method: "POST", body: JSON.stringify({ userId }) });
}

export type BlockedPlayer = { id: string; username: string; role: string; createdAt: string | null };
export function loadBlockedUsers() {
    return apiRequest<{ blocked: BlockedPlayer[] }>("/blocks");
}
export function unblockUser(userId: string) {
    return apiRequest<void>(`/blocks/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

