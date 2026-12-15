// Community levels: player-made routes that staff approve before anyone else
// can play them. They are played in the sandbox, so they never grant rewards.
import type { Level, LevelMakerDraft, ProfileTitleStyle } from "./types";
import { createTitleBadge } from "./title-style";
import { apiRequest } from "./api";
import { levelToMakerDraft, COMMUNITY_THEMES } from "./level-maker";
import { createMenuButton, createTextButton, showActionDialog } from "./ui";

export type CommunityLevelStatus = "draft" | "pending" | "approved" | "rejected";
export type CommunityLevel = {
    id: string;
    authorName: string;
    authorTitle?: string;
    authorTitleStyle?: ProfileTitleStyle | null;
    level: Level;
    status: CommunityLevelStatus;
    plays: number;
    likes: number;
    likedByMe: boolean;
    reviewNote: string;
    updatedAt: string;
};

type CommunityContext = {
    tab: "browse" | "mine";
    isLoggedIn: () => boolean;
    openMaker: (draft?: LevelMakerDraft) => void;
    play: (level: Level, onReturn: (cleared: boolean) => void) => void;
    back: () => void;
    showAccount: () => void;
};

const STATUS_LABELS: Record<CommunityLevelStatus, string> = {
    draft: "Draft",
    pending: "Waiting for review",
    approved: "Published",
    rejected: "Changes requested",
};

function themeLabel(level: Level) {
    return COMMUNITY_THEMES.find((theme) => theme.id === level.theme)?.label ?? "Deep space";
}

function difficultyOf(level: Level) {
    const danger = level.spikes.length + level.enemies.length * 1.5 + (level.miniBosses?.length ?? 0) * 3 + (level.boss ? 4 : 0) + level.gravity.length;
    const perColumn = danger / Math.max(8, level.length);
    return perColumn < 0.18 ? "Easy" : perColumn < 0.35 ? "Medium" : perColumn < 0.55 ? "Hard" : "Expert";
}

/** A small strip that shows where the hazards sit along the route. */
function createRoutePreview(level: Level) {
    const strip = document.createElement("div");
    strip.className = "community-route-preview";
    strip.setAttribute("aria-hidden", "true");
    const kinds = new Map<number, string>();
    level.walls.forEach((index) => kinds.set(index, "wall"));
    (level.blocks ?? []).forEach((index) => kinds.set(index, "wall"));
    level.gravity.forEach((index) => kinds.set(index, "gravity"));
    level.spikes.forEach((index) => kinds.set(index, "spike"));
    level.enemies.forEach((index) => kinds.set(index, "enemy"));
    (level.powerups ?? []).forEach(({ index }) => kinds.set(index, "powerup"));
    (level.miniBosses ?? []).forEach((index) => kinds.set(index, "boss"));
    if (level.boss && level.bossIndex !== undefined) kinds.set(level.bossIndex, "boss");
    for (let column = 1; column <= level.length; column++) {
        const cell = document.createElement("i");
        const kind = kinds.get(column);
        cell.className = kind ? `route-${kind}` : "";
        strip.append(cell);
    }
    return strip;
}

function fillLevelMeta(meta: HTMLElement, entry: CommunityLevel) {
    const chips = [
        `${entry.level.length} columns`,
        themeLabel(entry.level),
        `▶ ${entry.plays} play${entry.plays === 1 ? "" : "s"}`,
        `♥ ${entry.likes} like${entry.likes === 1 ? "" : "s"}`,
    ];
    meta.replaceChildren(...chips.map((text) => {
        const chip = document.createElement("span");
        chip.textContent = text;
        return chip;
    }));
}

function createLevelCard(entry: CommunityLevel) {
    const card = document.createElement("article");
    card.className = `community-level-card theme-${entry.level.theme ?? "deep-space"}`;
    const heading = document.createElement("div");
    heading.className = "community-level-heading";
    const title = document.createElement("h2");
    title.textContent = entry.level.name;
    const difficulty = difficultyOf(entry.level);
    const difficultyBadge = document.createElement("span");
    difficultyBadge.className = `community-difficulty ${difficulty.toLowerCase()}`;
    difficultyBadge.textContent = difficulty;
    heading.append(title, difficultyBadge);
    const byline = document.createElement("p");
    byline.className = "community-level-byline";
    byline.textContent = `by ${entry.authorName}`;
    if (entry.authorTitle) byline.append(" ", createTitleBadge(entry.authorTitle, entry.authorTitleStyle));
    const briefing = document.createElement("p");
    briefing.className = "community-level-briefing";
    briefing.textContent = entry.level.briefing;
    const meta = document.createElement("p");
    meta.className = "community-level-meta";
    fillLevelMeta(meta, entry);
    card.append(heading, byline, createRoutePreview(entry.level), briefing, meta);
    return card;
}

export function renderCommunityLevels(context: CommunityContext) {
    const menu = document.createElement("main");
    menu.className = "menu-screen community-screen";
    menu.innerHTML = `<p class="eyebrow">ONLINE / COMMUNITY LEVELS</p><h1>Community <em>levels</em></h1><p class="menu-copy">Play levels built by other pilots, or build your own. Staff review every level before it goes public. Community levels are just for fun and do not give rewards.</p>`;
    const tabs = document.createElement("nav");
    tabs.className = "community-tabs";
    const browseTab = createTextButton("Browse levels", () => renderCommunityLevels({ ...context, tab: "browse" }));
    const mineTab = createTextButton("My levels", () => renderCommunityLevels({ ...context, tab: "mine" }));
    browseTab.classList.toggle("selected", context.tab === "browse");
    mineTab.classList.toggle("selected", context.tab === "mine");
    browseTab.setAttribute("aria-pressed", String(context.tab === "browse"));
    mineTab.setAttribute("aria-pressed", String(context.tab === "mine"));
    tabs.append(browseTab, mineTab);
    const status = document.createElement("p");
    status.className = "menu-copy online-service-status";
    status.setAttribute("role", "status");
    const list = document.createElement("div");
    list.className = "community-level-list";
    const create = createMenuButton("Build a new level", () => context.openMaker());
    create.classList.add("community-create-button");
    const topBack = createTextButton("← Back", context.back);
    topBack.classList.add("community-back");
    topBack.setAttribute("aria-label", "Back");
    const toolbar = document.createElement("div");
    toolbar.className = "community-toolbar";
    toolbar.append(tabs);
    menu.prepend(topBack);
    menu.append(toolbar, create, status, list, createTextButton("Back", context.back));
    document.body.replaceChildren(menu);
    const returnHere = (tab: "browse" | "mine") => () => renderCommunityLevels({ ...context, tab });

    if (!context.isLoggedIn()) {
        create.disabled = true;
        create.textContent = "Log in to build levels";
        const login = createTextButton("Log in or create an account", context.showAccount);
        login.classList.add("community-login-link");
        create.after(login);
    }

    if (context.tab === "browse") {
        let sort: "new" | "popular" = "new";
        const sortControl = document.createElement("label");
        sortControl.className = "community-sort";
        sortControl.textContent = "Sort ";
        const sortSelect = document.createElement("select");
        sortSelect.setAttribute("aria-label", "Sort community levels");
        [["new", "Newest"], ["popular", "Most played"]].forEach(([value, label]) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            sortSelect.append(option);
        });
        sortControl.append(sortSelect);
        toolbar.append(sortControl);
        const load = async () => {
            status.textContent = "Loading levels...";
            try {
                const { levels } = await apiRequest<{ levels: CommunityLevel[] }>(`/community-levels${sort === "popular" ? "?sort=popular" : ""}`);
                if (!menu.isConnected) return;
                status.textContent = levels.length ? "" : "No community levels yet. Build the first one!";
                list.replaceChildren(...levels.map((entry) => {
                    const card = createLevelCard(entry);
                    const actions = document.createElement("div");
                    actions.className = "community-level-actions";
                    const play = createMenuButton("Play", () => {
                        void apiRequest(`/community-levels/${encodeURIComponent(entry.id)}/play`, { method: "POST", body: "{}" }).catch(() => undefined);
                        context.play(entry.level, returnHere("browse"));
                    });
                    play.setAttribute("aria-label", `Play ${entry.level.name}`);
                    actions.append(play);
                    if (context.isLoggedIn()) {
                        const like = createTextButton(entry.likedByMe ? "Liked" : "Like", async () => {
                            like.disabled = true;
                            try {
                                const result = await apiRequest<{ level: CommunityLevel }>(`/community-levels/${encodeURIComponent(entry.id)}/like`, { method: "POST", body: JSON.stringify({ liked: !entry.likedByMe }) });
                                Object.assign(entry, result.level);
                                like.textContent = entry.likedByMe ? "Liked" : "Like";
                                like.classList.toggle("selected", entry.likedByMe);
                                like.setAttribute("aria-label", `${entry.likedByMe ? "Unlike" : "Like"} ${entry.level.name}`);
                                fillLevelMeta(card.querySelector<HTMLElement>(".community-level-meta")!, entry);
                            } catch (error) {
                                status.textContent = error instanceof Error ? error.message : "Could not save your like.";
                            }
                            like.disabled = false;
                        });
                        like.classList.add("community-like-button");
                        like.classList.toggle("selected", entry.likedByMe);
                        like.setAttribute("aria-label", `${entry.likedByMe ? "Unlike" : "Like"} ${entry.level.name}`);
                        actions.append(like);
                    }
                    card.append(actions);
                    return card;
                }));
            } catch (error) {
                if (!menu.isConnected) return;
                status.textContent = error instanceof Error ? error.message : "Community levels are unavailable right now.";
            }
        };
        sortSelect.addEventListener("change", () => { sort = sortSelect.value === "popular" ? "popular" : "new"; void load(); });
        void load();
        return;
    }

    if (!context.isLoggedIn()) {
        status.textContent = "Log in to see the levels you have built.";
        return;
    }
    const loadMine = async () => {
        status.textContent = "Loading your levels...";
        try {
            const { levels, limit } = await apiRequest<{ levels: CommunityLevel[]; limit: number }>("/community-levels/mine");
            if (!menu.isConnected) return;
            status.textContent = levels.length ? `${levels.length} of ${limit} level slots used.` : "You have not built a level yet.";
            list.replaceChildren(...levels.map((entry) => {
                const card = createLevelCard(entry);
                const badge = document.createElement("span");
                badge.className = `community-status ${entry.status}`;
                badge.textContent = STATUS_LABELS[entry.status];
                card.prepend(badge);
                if (entry.reviewNote) {
                    const note = document.createElement("p");
                    note.className = "community-review-note";
                    note.textContent = `Staff note: ${entry.reviewNote}`;
                    card.append(note);
                }
                const actions = document.createElement("div");
                actions.className = "community-level-actions";
                const run = async (button: HTMLButtonElement, action: () => Promise<unknown>) => {
                    button.disabled = true;
                    try {
                        await action();
                        await loadMine();
                    } catch (error) {
                        status.textContent = error instanceof Error ? error.message : "That did not work. Try again.";
                        button.disabled = false;
                    }
                };
                const play = createTextButton("Play", () => context.play(entry.level, returnHere("mine")));
                play.setAttribute("aria-label", `Play ${entry.level.name}`);
                actions.append(play);
                if (entry.status !== "pending") {
                    const edit = createTextButton("Edit", () => context.openMaker({ ...levelToMakerDraft(entry.level), communityId: entry.id, theme: entry.level.theme }));
                    edit.setAttribute("aria-label", `Edit ${entry.level.name}`);
                    actions.append(edit);
                }
                if (entry.status === "pending" || entry.status === "approved") {
                    const withdraw = createTextButton(entry.status === "pending" ? "Withdraw" : "Unpublish", () => void run(withdraw, () => apiRequest(`/community-levels/${encodeURIComponent(entry.id)}/withdraw`, { method: "POST", body: "{}" })));
                    actions.append(withdraw);
                }
                const remove = createTextButton("Delete", async () => {
                    const dialog = await showActionDialog({ title: "Delete this level?", description: `Delete “${entry.level.name}”? This cannot be undone.`, confirmLabel: "Delete level", danger: true });
                    if (!dialog.confirmed) return;
                    void run(remove, () => apiRequest(`/community-levels/${encodeURIComponent(entry.id)}`, { method: "DELETE" }));
                });
                remove.classList.add("danger");
                actions.append(remove);
                card.append(actions);
                return card;
            }));
        } catch (error) {
            if (!menu.isConnected) return;
            status.textContent = error instanceof Error ? error.message : "Your levels are unavailable right now.";
        }
    };
    void loadMine();
}

/** Control Center queue where staff playtest, approve, or reject submissions. */
export async function renderAdminCommunityLevelReviews(container: HTMLElement, play: (level: Level) => void) {
    const { levels } = await apiRequest<{ levels: CommunityLevel[] }>("/admin/community-levels?status=pending");
    const status = document.createElement("p");
    status.className = "tester-error";
    status.setAttribute("role", "status");
    const list = document.createElement("div");
    list.className = "community-level-list community-review-list";
    const empty = () => {
        const message = document.createElement("p");
        message.className = "menu-copy";
        message.textContent = "No levels are waiting for review.";
        return message;
    };
    if (!levels.length) list.append(empty());
    levels.forEach((entry) => {
        const card = createLevelCard(entry);
        const actions = document.createElement("div");
        actions.className = "community-level-actions";
        const playtest = createTextButton("Playtest", () => play(entry.level));
        playtest.setAttribute("aria-label", `Playtest ${entry.level.name}`);
        const decide = async (decision: "approve" | "reject") => {
            const dialog = await showActionDialog(decision === "approve"
                ? { title: "Approve this level?", description: `“${entry.level.name}” by ${entry.authorName} will be playable by everyone.`, confirmLabel: "Approve", input: { label: "Note to the builder (optional)", optional: true } }
                : { title: "Request changes?", description: `Tell ${entry.authorName} what to change in “${entry.level.name}”.`, confirmLabel: "Send back", danger: true, input: { label: "What should they change?" } });
            if (!dialog.confirmed) return;
            if (decision === "reject" && !dialog.value) { status.textContent = "Add a note so the builder knows what to change."; return; }
            approve.disabled = true; reject.disabled = true;
            try {
                await apiRequest(`/admin/community-levels/${encodeURIComponent(entry.id)}/review`, { method: "POST", body: JSON.stringify({ decision, note: dialog.value }) });
                card.remove();
                status.textContent = decision === "approve" ? `Approved “${entry.level.name}”.` : `Sent “${entry.level.name}” back to ${entry.authorName}.`;
                if (!list.querySelector(".community-level-card")) list.replaceChildren(empty());
            } catch (error) {
                status.textContent = error instanceof Error ? error.message : "Could not save the review.";
                approve.disabled = false; reject.disabled = false;
            }
        };
        const approve = createTextButton("Approve", () => void decide("approve"));
        approve.setAttribute("aria-label", `Approve ${entry.level.name}`);
        const reject = createTextButton("Request changes", () => void decide("reject"));
        reject.setAttribute("aria-label", `Request changes to ${entry.level.name}`);
        reject.classList.add("danger");
        actions.append(playtest, approve, reject);
        card.append(actions);
        list.append(card);
    });
    container.replaceChildren(list, status);
}
