// — Vslxped
import type { CommunityLevelTheme, FlippedRoute, Level, LevelMakerDraft, PowerupKind } from "./types";
import { levels } from "./levels";
import { apiRequest } from "./api";
import { createMenuButton, createTextButton, showActionDialog } from "./ui";
import { deleteMakerDraft, describeDraftAge, draftHasContent, listMakerDrafts, newMakerDraftId, saveMakerDraft } from "./maker-drafts";

type LevelMakerContext = {
    powerupLabels: Record<PowerupKind, string>;
    configurePortalDistribution: () => void;
    showLevelMenu: () => void;
    showTesterPanel: () => void;
    canEditBuiltInLevels?: () => boolean;
    saveBuiltInLevel?: (index: number, level: Level) => Promise<Level>;
    startPreview: (index: number, returnToEditor: (cleared: boolean) => void) => void;
    /** Present when the maker is opened by a player to build a community level. */
    community?: {
        save: (level: Level, id?: string) => Promise<string>;
        submit: (id: string) => Promise<void>;
        back: () => void;
    };
};

export const COMMUNITY_THEMES: { id: CommunityLevelTheme; label: string }[] = [
    { id: "deep-space", label: "Deep space" },
    { id: "nebula", label: "Nebula" },
    { id: "solar", label: "Solar flare" },
    { id: "frost", label: "Frost" },
    { id: "void", label: "Void" },
];

// Starter layouts only place tiles on columns; the editor collects a level by
// column, so the row is just where the tile is drawn.
const MAKER_TEMPLATES: { name: string; build: (length: number) => [number, string][] }[] = [
    { name: "Warm-up run", build: (length) => {
        const placed: [number, string][] = [];
        for (let column = 5; column <= length - 3; column += 6) placed.push([column, "wall"]);
        for (let column = 9; column <= length - 3; column += 8) placed.push([column, "spike"]);
        for (let column = 13; column <= length - 3; column += 10) placed.push([column, "enemy"]);
        return placed;
    } },
    { name: "Spike gauntlet", build: (length) => {
        const placed: [number, string][] = [[3, "powerupShield"]];
        for (let column = 5; column <= length - 3; column += 3) placed.push([column, column % 2 ? "spike" : "block"]);
        placed.push([Math.floor(length / 2), "gravity"]);
        return placed;
    } },
    { name: "Boss arena", build: (length) => {
        const placed: [number, string][] = [[3, "powerupRapid"], [5, "wall"], [9, "enemy"], [12, "wall"]];
        placed.push([Math.floor(length / 2), "miniBoss"], [Math.max(14, length - 4), "titan"]);
        return placed.filter(([column]) => column <= length - 2);
    } },
];

export function levelToMakerDraft(level: Level, sourceLevelIndex?: number): LevelMakerDraft {
    const columns = Math.max(24, Math.min(100, level.length));
    const tiles = Array<string>(columns * 6).fill("empty");
    const flippedTiles = Array<string>(columns * 6).fill("empty");
    const place = (target: string[], index: number, kind: string) => {
        const column = index - 1;
        if (column < 0 || column >= columns) return;
        let row = 0;
        while (row < 6 && target[row * columns + column] !== "empty") row++;
        if (row < 6) target[row * columns + column] = kind;
    };
    const special = new Set(level.specialAsteroids ?? []);
    level.asteroids.forEach((index) => place(tiles, index, special.has(index) ? "special" : "asteroid"));
    level.walls.forEach((index) => place(tiles, index, "wall"));
    (level.blocks ?? []).forEach((index) => place(tiles, index, "block"));
    level.enemies.forEach((index) => place(tiles, index, "enemy"));
    level.spikes.forEach((index) => place(tiles, index, "spike"));
    level.gravity.forEach((index) => place(tiles, index, "gravity"));
    (level.portals ?? []).forEach((index) => place(tiles, index, "portal"));
    (level.miniBosses ?? []).forEach((index) => place(tiles, index, "miniBoss"));
    if (level.boss && level.bossIndex !== undefined) place(tiles, level.bossIndex, "titan");
    (level.powerups ?? []).forEach(({ index, kind }) => place(tiles, index, `powerup${kind.charAt(0).toUpperCase()}${kind.slice(1)}`));
    const route = level.flippedRoute;
    if (route) {
        route.walls.forEach((index) => place(flippedTiles, index, "wall"));
        route.enemies.forEach((index) => place(flippedTiles, index, "enemy"));
        route.spikes.forEach((index) => place(flippedTiles, index, "spike"));
        route.gravity.forEach((index) => place(flippedTiles, index, "gravity"));
        (route.powerups ?? []).forEach(({ index, kind }) => place(flippedTiles, index, `powerup${kind.charAt(0).toUpperCase()}${kind.slice(1)}`));
        if (route.key !== undefined) place(flippedTiles, route.key, "exitKey");
    }
    return { name: level.name, briefing: level.briefing, prestige: Boolean(level.prestige), prestigeRequirement: level.prestigeRequirement ?? 1, length: level.length, tiles, flippedTiles, customId: level.customId, sourceLevelIndex };
}

export function createLevelMaker(context: LevelMakerContext) {
    const { powerupLabels, configurePortalDistribution, showLevelMenu, showTesterPanel, canEditBuiltInLevels, saveBuiltInLevel, startPreview, community } = context;
    function showLevelMaker(draft?: LevelMakerDraft) {
        const menu = document.createElement("main"); menu.className = `menu-screen maker-screen${community ? " community-maker" : ""}`;
        let communityId = draft?.communityId;
        let theme: CommunityLevelTheme = draft?.theme ?? "deep-space";
        const draftScope = community ? "community" : "workshop";
        const localDraftId = draft?.localDraftId ?? newMakerDraftId();
        const editingBuiltIn = !community && draft?.sourceLevelIndex !== undefined && !draft.customId;
        const sourceLevel = draft?.sourceLevelIndex !== undefined
            ? levels[draft.sourceLevelIndex]
            : draft?.customId ? levels.find((level) => level.customId === draft.customId) : undefined;
        const maxRouteLength = 100;
        let routeLength = Math.max(8, Math.min(maxRouteLength, draft?.length ?? sourceLevel?.length ?? 26));
        // Start with a compact grid, then grow the timeline when the author
        // extends the route so the initial editor stays easy to scan.
        let gridColumns = Math.max(24, routeLength);
        menu.innerHTML = community
            ? `<p class="eyebrow">COMMUNITY LEVELS / LEVEL EDITOR</p><h1>${communityId ? "Edit your" : "Build a"} <em>level</em></h1><p class="menu-copy">Paint tiles by clicking or dragging. Clear your own level in a playtest, then submit it. Staff review every level before other pilots can play it.</p>`
            : `<p class="eyebrow">JACER WORKSHOP / LEVEL EDITOR</p><h1>${editingBuiltIn ? "Edit a" : "Build a"} <em>route</em></h1><p class="menu-copy">Playtest your draft before publishing. Built-in route edits are shared with every player after an authorized admin or owner saves them.</p>`;
        const details = document.createElement("div");
        details.className = "maker-details";
        const nameInput = document.createElement("input");
        nameInput.placeholder = "Level name";
        nameInput.maxLength = 40;
        nameInput.required = true;
        nameInput.value = draft?.name ?? "";
        nameInput.setAttribute("aria-label", "Level name");
        const briefingInput = document.createElement("input");
        briefingInput.placeholder = "Briefing";
        briefingInput.maxLength = 240;
        briefingInput.value = draft?.briefing ?? "";
        briefingInput.setAttribute("aria-label", "Level briefing");
        details.append(nameInput, briefingInput);
        if (community) {
            const themeSelect = document.createElement("select");
            themeSelect.className = "maker-theme-select";
            themeSelect.setAttribute("aria-label", "Level theme");
            COMMUNITY_THEMES.forEach(({ id, label }) => {
                const option = document.createElement("option");
                option.value = id;
                option.textContent = `Theme: ${label}`;
                themeSelect.append(option);
            });
            themeSelect.value = theme;
            themeSelect.addEventListener("change", () => { theme = themeSelect.value as CommunityLevelTheme; menu.dataset.levelTheme = theme; scheduleAutosave(); });
            menu.dataset.levelTheme = theme;
            details.append(themeSelect);
        }
        // Drafts on this device: open one to keep building, or delete it.
        const draftsPanel = document.createElement("details");
        draftsPanel.className = "maker-drafts";
        const renderDraftsPanel = () => {
            const saved = listMakerDrafts(draftScope);
            const summary = document.createElement("summary");
            summary.textContent = `Your drafts (${saved.length})`;
            const list = document.createElement("div");
            list.className = "maker-drafts-list";
            if (!saved.length) {
                const empty = document.createElement("p");
                empty.className = "maker-drafts-empty";
                empty.textContent = "No drafts yet. Everything you build here saves automatically on this device.";
                list.append(empty);
            }
            saved.forEach((entry) => {
                const row = document.createElement("div");
                row.className = `maker-draft-row${entry.id === localDraftId ? " current" : ""}`;
                const info = document.createElement("span");
                const title = document.createElement("b");
                title.textContent = entry.draft.name.trim() || "Untitled level";
                const meta = document.createElement("small");
                const placed = entry.draft.tiles.filter((tile) => tile !== "empty").length;
                meta.textContent = `${entry.id === localDraftId ? "Open now · " : ""}${placed} object${placed === 1 ? "" : "s"} · ${entry.draft.length ?? 26} columns · saved ${describeDraftAge(entry.savedAt)}`;
                info.append(title, meta);
                const open = createTextButton("Open", () => showLevelMaker(entry.draft));
                open.setAttribute("aria-label", `Open draft ${title.textContent}`);
                open.disabled = entry.id === localDraftId;
                const remove = createTextButton("Delete", async () => {
                    const dialog = await showActionDialog({ title: "Delete this draft?", description: `Delete the draft “${title.textContent}” from this device? This cannot be undone.`, confirmLabel: "Delete draft", danger: true });
                    if (!dialog.confirmed) return;
                    deleteMakerDraft(draftScope, entry.id);
                    if (entry.id === localDraftId) { showLevelMaker(); return; }
                    renderDraftsPanel();
                });
                remove.classList.add("danger");
                remove.setAttribute("aria-label", `Delete draft ${title.textContent}`);
                row.append(info, open, remove);
                list.append(row);
            });
            const fresh = createTextButton("+ New empty level", () => showLevelMaker());
            fresh.classList.add("maker-new-draft");
            list.append(fresh);
            draftsPanel.replaceChildren(summary, list);
        };
        renderDraftsPanel();
        draftsPanel.addEventListener("toggle", () => { if (draftsPanel.open) renderDraftsPanel(); });
        const lengthControl = document.createElement("section");
        lengthControl.className = "maker-length-control";
        const lengthHeading = document.createElement("b");
        lengthHeading.textContent = "Timeline length";
        const lengthCopy = document.createElement("span");
        lengthCopy.textContent = "Scroll the timeline with your mouse wheel. Extend the route to make room for more columns.";
        const lengthInputs = document.createElement("div");
        lengthInputs.className = "maker-length-inputs";
        const lengthRange = document.createElement("input");
        lengthRange.type = "range";
        lengthRange.min = "8";
        lengthRange.max = String(maxRouteLength);
        lengthRange.step = "1";
        lengthRange.value = String(routeLength);
        lengthRange.setAttribute("aria-label", "Timeline length");
        const lengthNumber = document.createElement("input");
        lengthNumber.type = "number";
        lengthNumber.min = "8";
        lengthNumber.max = String(maxRouteLength);
        lengthNumber.step = "1";
        lengthNumber.value = String(routeLength);
        lengthNumber.setAttribute("aria-label", "Timeline length in columns");
        const lengthValue = document.createElement("output");
        lengthValue.className = "maker-length-value";
        lengthValue.textContent = `${routeLength} columns`;
        lengthInputs.append(lengthRange, lengthNumber, lengthValue);
        lengthControl.append(lengthHeading, lengthCopy, lengthInputs);
        const existingWorkshopLevels = community ? [] : levels.filter((level) => Boolean(level.customId) && !level.localOnly);
        if (existingWorkshopLevels.length) {
            const editSection = document.createElement("section");
            editSection.className = "maker-existing-levels";
            const heading = document.createElement("p");
            heading.className = "setting-title";
            heading.textContent = "Edit a published level";
            editSection.append(heading);
            existingWorkshopLevels.forEach((level) => {
                const editButton = createTextButton(`Edit ${level.name}`, () => showLevelMaker(levelToMakerDraft(level)));
                editSection.append(editButton);
            });
            menu.append(editSection);
        }
        if (canEditBuiltInLevels?.()) {
            const builtInLevels = levels.map((level, index) => ({ level, index })).filter(({ level }) => !level.customId && !level.localOnly);
            if (builtInLevels.length) {
                const editSection = document.createElement("section");
                editSection.className = "maker-existing-levels maker-built-in-levels";
                const heading = document.createElement("p");
                heading.className = "setting-title";
                heading.textContent = "Edit a built-in route";
                editSection.append(heading);
                const groups = new Map<string, HTMLElement>();
                builtInLevels.forEach(({ level, index }) => {
                    const groupName = level.secret ? "Secret routes" : level.prestige ? "Prestige routes" : "Normal routes";
                    let group = groups.get(groupName);
                    if (!group) {
                        group = document.createElement("div");
                        group.className = "maker-level-edit-group";
                        const label = document.createElement("b");
                        label.textContent = groupName;
                        group.append(label);
                        groups.set(groupName, group);
                        editSection.append(group);
                    }
                    const editButton = createTextButton(`Edit ${level.name}`, () => showLevelMaker(levelToMakerDraft(level, index)));
                    editButton.classList.add("maker-level-edit-button");
                    group.append(editButton);
                });
                menu.append(editSection);
            }
        }
        const toolbar = document.createElement("nav"); toolbar.className = "maker-toolbar";
        const undo = document.createElement("button"); undo.className = "maker-tool-button"; undo.type = "button"; undo.textContent = "Undo"; undo.title = "Undo (Ctrl+Z)";
        const redo = document.createElement("button"); redo.className = "maker-tool-button"; redo.type = "button"; redo.textContent = "Redo"; redo.title = "Redo (Ctrl+Y)";
        const clear = document.createElement("button"); clear.className = "maker-tool-button danger"; clear.type = "button"; clear.textContent = "Clear area";
        const modeLabel = document.createElement("span"); modeLabel.className = "maker-mode-label"; modeLabel.textContent = "BUILD MODE";
        const buildMode = document.createElement("button"); buildMode.className = "maker-tool-button selected"; buildMode.type = "button"; buildMode.textContent = "Build";
        const eraseMode = document.createElement("button"); eraseMode.className = "maker-tool-button"; eraseMode.type = "button"; eraseMode.textContent = "Delete";
        buildMode.title = "Build (B)"; eraseMode.title = "Delete (E)";
        toolbar.append(undo, redo, clear, modeLabel, buildMode, eraseMode);
        const prestigeToggle = document.createElement("label"); prestigeToggle.className = "maker-mode-label"; prestigeToggle.innerHTML = `<input type="checkbox"> ${community ? "Flipped planet route" : "Prestige route"}`;
        const prestigeRouteInput = prestigeToggle.querySelector<HTMLInputElement>("input")!;
        prestigeRouteInput.checked = draft?.prestige ?? false;
        toolbar.append(prestigeToggle);
        const prestigeRequirementLabel = document.createElement("label");
        prestigeRequirementLabel.className = "maker-mode-label maker-prestige-requirement";
        prestigeRequirementLabel.append(document.createTextNode("Prestige needed"));
        const prestigeRequirementInput = document.createElement("input");
        prestigeRequirementInput.type = "number";
        prestigeRequirementInput.min = "1";
        prestigeRequirementInput.max = "100";
        prestigeRequirementInput.step = "1";
        prestigeRequirementInput.value = String(draft?.prestigeRequirement ?? sourceLevel?.prestigeRequirement ?? 1);
        prestigeRequirementInput.setAttribute("aria-label", "Prestige needed");
        prestigeRequirementLabel.append(prestigeRequirementInput);
        prestigeRequirementLabel.hidden = Boolean(community) || !prestigeRouteInput.checked;
        toolbar.append(prestigeRequirementLabel);
        const areaState = document.createElement("span"); areaState.className = "maker-area-state";
        const palette = document.createElement("nav"); palette.className = "maker-palette";
        const paletteHint = document.createElement("p");
        paletteHint.className = "maker-palette-hint";
        paletteHint.textContent = "Empty base plate — add only the platforms, hazards, enemies, collectibles, and power-ups you want.";
        palette.append(paletteHint);
        // Community levels never hold reward asteroids or secret-route portals.
        const communityHiddenTiles = new Set(["portal", "asteroid", "special"]);
        const tiles = ["empty", "wall", "block", "spike", "gravity", "portal", "asteroid", "special", "enemy", "miniBoss", "titan", "exitKey", "powerupShield", "powerupBoost", "powerupRapid", "powerupCannon", "powerupStar"]
            .filter((tile) => !community || !communityHiddenTiles.has(tile));
        const powerupTileKinds: Record<string, PowerupKind> = { powerupShield: "shield", powerupBoost: "boost", powerupRapid: "rapid", powerupCannon: "cannon", powerupStar: "star" };
        const makerCellClass = (kind: string) => `maker-cell ${kind}${powerupTileKinds[kind] ? ` powerup ${powerupTileKinds[kind]}` : ""}`;
        let selectedTile = "empty";
        let deleteMode = false;
        type MakerSnapshot = { tiles: string[]; flippedTiles: string[] };
        const history: MakerSnapshot[] = [];
        const redoHistory: MakerSnapshot[] = [];
        const snapshot = (): MakerSnapshot => ({ tiles: cells.map((item) => item.dataset.kind ?? "empty"), flippedTiles: flippedCells.map((item) => item.dataset.kind ?? "empty") });
        const remember = () => { history.push(snapshot()); if (history.length > 200) history.shift(); redoHistory.length = 0; };
        // Click-and-drag painting: one undo step per stroke.
        let painting = false;
        let suppressNextClick = false;
        const stopPainting = () => { painting = false; };
        globalThis.addEventListener("pointerup", stopPainting);
        globalThis.addEventListener("pointercancel", stopPainting);
        const tileLabels: Record<string, string> = { empty: "Erase", wall: "Platform", block: "Block", spike: "Spike", gravity: "Gravity", portal: "Portal", asteroid: "Asteroid", enemy: "Enemy", miniBoss: "Dark Knight", titan: "Titan", special: "Special asteroid", exitKey: "Exit key" };
        tileLabels.powerupShield = "Shield power-up"; tileLabels.powerupBoost = "Boost power-up"; tileLabels.powerupRapid = "Rapid Fire power-up"; tileLabels.powerupCannon = "Cannon power-up"; tileLabels.powerupStar = "Rainbow Star";
        const tileIcons: Record<string, string> = {
            empty: "\u232b", wall: "\u25ac", block: "\u25c6", spike: "\u25b2", gravity: "\u2195", portal: "\u25c9",
            asteroid: "\u2726", special: "\u2739", enemy: "\u2620", miniBoss: "\u265e", titan: "\u265b", exitKey: "\u26bf",
            powerupShield: "\u25c7", powerupBoost: "\u00bb", powerupRapid: "\u26a1", powerupCannon: "\u2736", powerupStar: "\u2605",
        };
        const tileGroups: Record<string, string> = {
            empty: "Base", wall: "Obstacles", block: "Obstacles", spike: "Obstacles", gravity: "Obstacles", portal: "Obstacles",
            asteroid: "Collectibles", special: "Collectibles", enemy: "Enemies", miniBoss: "Enemies", titan: "Enemies", exitKey: "Collectibles",
            powerupShield: "Power-ups", powerupBoost: "Power-ups", powerupRapid: "Power-ups", powerupCannon: "Power-ups", powerupStar: "Power-ups",
        };
        let activeGroup = "";
        let group: HTMLElement | null = null;
        tiles.forEach((tile) => {
            const label = tileLabels[tile] ?? tile;
            const groupName = tileGroups[tile] ?? "Objects";
            if (groupName !== activeGroup) {
                activeGroup = groupName;
                group = document.createElement("div");
                group.className = "maker-palette-group";
                const groupTitle = document.createElement("span");
                groupTitle.className = "maker-palette-group-title";
                groupTitle.textContent = groupName;
                group.append(groupTitle);
                palette.append(group);
            }
            const button = createTextButton(label, () => {
                selectedTile = tile;
                deleteMode = false;
                modeLabel.textContent = "BUILD MODE";
                buildMode.classList.add("selected");
                eraseMode.classList.remove("selected");
                palette.querySelectorAll("button").forEach((item) => item.classList.toggle("selected", item.dataset.tile === tile));
            });
            button.dataset.tile = tile;
            button.classList.add("maker-palette-button", `maker-palette-${tile.toLowerCase()}`);
            button.classList.toggle("selected", tile === selectedTile);
            button.title = label;
            button.setAttribute("aria-label", `Select ${label} tool`);
            const icon = document.createElement("span");
            icon.className = "maker-palette-icon";
            icon.setAttribute("aria-hidden", "true");
            icon.dataset.icon = tileIcons[tile] ?? tile.slice(0, 1).toUpperCase();
            const text = document.createElement("span");
            text.className = "maker-palette-label";
            text.textContent = label;
            button.replaceChildren(icon, text);
            group?.append(button);
        });
        // Number keys pick the first ten tools, shown as a small badge.
        const shortcutTools = [...palette.querySelectorAll<HTMLButtonElement>("button[data-tile]")].filter((button) => button.dataset.tile !== "exitKey").slice(0, 10);
        shortcutTools.forEach((button, index) => {
            button.dataset.key = String((index + 1) % 10);
            button.title = `${button.title} (${(index + 1) % 10})`;
        });
        const createCells = (target: HTMLElement, initial: string[] = [], prefix: string) => Array.from({ length: gridColumns * 6 }, (_, index) => {
            const cell = document.createElement("button");
            cell.type = "button";
            const initialKind = initial[index] ?? "empty";
            cell.className = makerCellClass(initialKind);
            cell.dataset.kind = initialKind;
            cell.textContent = initialKind === "gravity" ? "" : initialKind === "exitKey" ? "K" : powerupTileKinds[initialKind] ? powerupLabels[powerupTileKinds[initialKind]].slice(0, 1) : "";
            const column = index % gridColumns + 1;
            cell.disabled = column > routeLength - 2;
            if (cell.disabled) cell.classList.add("maker-cell-disabled");
            cell.setAttribute("aria-label", `${prefix} tile ${index + 1}`);
            const paint = () => {
                const next = deleteMode ? "empty" : selectedTile;
                if (cell.disabled || cell.dataset.kind === next) return;
                cell.dataset.kind = next;
                cell.className = makerCellClass(next);
                cell.textContent = next === "empty" || next === "gravity" ? "" : next === "exitKey" ? "K" : powerupTileKinds[next] ? powerupLabels[powerupTileKinds[next]].slice(0, 1) : "";
                updateFlippedTab();
            };
            cell.addEventListener("pointerdown", (event) => {
                if (cell.disabled || event.button !== 0) return;
                event.preventDefault();
                remember();
                painting = true;
                suppressNextClick = true;
                paint();
            });
            cell.addEventListener("pointerenter", () => { if (painting) paint(); });
            cell.addEventListener("click", () => {
                if (suppressNextClick) { suppressNextClick = false; return; }
                if (cell.disabled) return;
                remember();
                paint();
            });
            target.append(cell);
            return cell;
        });
        const grid = document.createElement("div"); grid.className = "maker-grid"; grid.setAttribute("aria-label", "Normal area grid");
        const normalTab = document.createElement("button"); normalTab.className = "maker-tool-button"; normalTab.type = "button"; normalTab.textContent = "Normal area"; normalTab.hidden = true;
        const flippedTab = document.createElement("button"); flippedTab.className = "maker-tool-button"; flippedTab.type = "button"; flippedTab.textContent = "Flipped planet area"; flippedTab.hidden = true;
        const flippedGrid = document.createElement("div"); flippedGrid.className = "maker-grid"; flippedGrid.hidden = true; flippedGrid.setAttribute("aria-label", "Flipped planet area grid");
        grid.style.gridTemplateColumns = `repeat(${gridColumns}, minmax(28px, 1fr))`;
        flippedGrid.style.gridTemplateColumns = `repeat(${gridColumns}, minmax(28px, 1fr))`;
        const gridViewport = document.createElement("div");
        gridViewport.className = "maker-grid-viewport";
        gridViewport.setAttribute("aria-label", "Scrollable level timeline");
        const ruler = document.createElement("div");
        ruler.className = "maker-grid-ruler";
        const renderRuler = () => {
            ruler.replaceChildren();
            ruler.style.gridTemplateColumns = `repeat(${gridColumns}, minmax(28px, 1fr))`;
            for (let column = 1; column <= gridColumns; column++) {
                const marker = document.createElement("span");
                marker.textContent = column === 1 || column % 5 === 0 ? String(column) : "";
                ruler.append(marker);
            }
        };
        renderRuler();
        gridViewport.addEventListener("wheel", (event) => {
            if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
            event.preventDefault();
            gridViewport.scrollLeft += event.deltaY;
        }, { passive: false });
        let cells: HTMLButtonElement[] = [];
        let flippedCells: HTMLButtonElement[] = [];
        cells = createCells(grid, draft?.tiles, "Normal");
        flippedCells = createCells(flippedGrid, draft?.flippedTiles, "Flipped");
        gridViewport.append(ruler, grid, flippedGrid);
        // A whole-route overview under the timeline. Each column shows its most
        // important object; click anywhere to jump the timeline there.
        const overview = document.createElement("div");
        overview.className = "maker-overview";
        overview.setAttribute("role", "img");
        const overviewWindow = document.createElement("span");
        overviewWindow.className = "maker-overview-window";
        const overviewPriority = ["titan", "miniBoss", "enemy", "spike", "gravity", "portal", "wall", "block", "exitKey", "special", "asteroid"];
        function renderOverview() {
            const columns: HTMLElement[] = [];
            for (let column = 0; column < routeLength; column++) {
                const kinds = new Set<string>();
                for (let row = 0; row < 6; row++) kinds.add(cells[row * gridColumns + column]?.dataset.kind ?? "empty");
                const top = overviewPriority.find((kind) => kinds.has(kind)) ?? ([...kinds].find((kind) => kind.startsWith("powerup")) ? "powerup" : "empty");
                const mark = document.createElement("i");
                mark.className = column >= routeLength - 2 ? "finish" : top;
                columns.push(mark);
            }
            overview.replaceChildren(...columns, overviewWindow);
            overview.setAttribute("aria-label", `Route overview, ${routeLength} columns`);
            updateOverviewWindow();
        }
        function updateOverviewWindow() {
            const total = gridViewport.scrollWidth || 1;
            overviewWindow.style.left = `${(gridViewport.scrollLeft / total) * 100}%`;
            overviewWindow.style.width = `${Math.min(100, (gridViewport.clientWidth / total) * 100)}%`;
        }
        gridViewport.addEventListener("scroll", updateOverviewWindow, { passive: true });
        overview.addEventListener("click", (event) => {
            const bounds = overview.getBoundingClientRect();
            if (!bounds.width) return;
            const ratio = (event.clientX - bounds.left) / bounds.width;
            gridViewport.scrollLeft = Math.max(0, ratio * gridViewport.scrollWidth - gridViewport.clientWidth / 2);
        });
        const updateRouteLength = (nextLength: number) => {
            routeLength = Math.max(8, Math.min(maxRouteLength, Math.round(nextLength)));
            if (routeLength > gridColumns) {
                const normalValues = cells.map((cell) => cell.dataset.kind ?? "empty");
                const flippedValues = flippedCells.map((cell) => cell.dataset.kind ?? "empty");
                gridColumns = routeLength;
                grid.style.gridTemplateColumns = `repeat(${gridColumns}, minmax(28px, 1fr))`;
                flippedGrid.style.gridTemplateColumns = `repeat(${gridColumns}, minmax(28px, 1fr))`;
                renderRuler();
                grid.replaceChildren();
                flippedGrid.replaceChildren();
                cells = createCells(grid, normalValues, "Normal");
                flippedCells = createCells(flippedGrid, flippedValues, "Flipped");
            }
            lengthRange.value = String(routeLength);
            lengthNumber.value = String(routeLength);
            lengthValue.textContent = `${routeLength} columns`;
            [...cells, ...flippedCells].forEach((cell, index) => {
                const column = index % gridColumns + 1;
                const disabled = column > routeLength - 2;
                cell.disabled = disabled;
                cell.classList.toggle("maker-cell-disabled", disabled);
                if (disabled) {
                    cell.dataset.kind = "empty";
                    cell.className = makerCellClass("empty");
                    cell.classList.add("maker-cell-disabled");
                    cell.textContent = "";
                }
            });
        };
        lengthRange.addEventListener("input", () => { updateRouteLength(Number(lengthRange.value)); scheduleAutosave(); });
        lengthNumber.addEventListener("change", () => { updateRouteLength(Number(lengthNumber.value)); scheduleAutosave(); });
        lengthNumber.addEventListener("input", () => {
            if (lengthNumber.value) updateRouteLength(Number(lengthNumber.value));
        });
        const applyCellData = (collection: HTMLButtonElement[], values: string[]) => collection.forEach((cell, index) => {
            const kind = values[index] ?? "empty";
            cell.dataset.kind = kind;
            cell.className = makerCellClass(kind);
            cell.textContent = kind === "empty" || kind === "gravity" ? "" : kind === "exitKey" ? "K" : powerupTileKinds[kind] ? powerupLabels[powerupTileKinds[kind]].slice(0, 1) : "";
            const disabled = index % gridColumns + 1 > routeLength - 2;
            cell.disabled = disabled;
            if (disabled) cell.classList.add("maker-cell-disabled");
        });
        const currentDraft = (): LevelMakerDraft => ({
            name: nameInput.value,
            briefing: briefingInput.value,
            prestige: prestigeRouteInput.checked,
            prestigeRequirement: Number(prestigeRequirementInput.value) || 1,
            tiles: cells.map((cell) => cell.dataset.kind ?? "empty"),
            flippedTiles: flippedCells.map((cell) => cell.dataset.kind ?? "empty"),
            length: routeLength,
            customId: draft?.customId,
            sourceLevelIndex: draft?.sourceLevelIndex,
            communityId,
            theme,
            clearedSignature: draft?.clearedSignature,
            localDraftId,
        });
        // Autosave: every change is written to this device shortly after it
        // happens. The first render only loads, so it does not count.
        const draftStatus = document.createElement("small");
        draftStatus.className = "maker-draft-status";
        draftStatus.setAttribute("role", "status");
        let autosaveReady = false;
        let autosaveTimer: ReturnType<typeof setTimeout> | undefined;
        const saveLocalDraft = (announce: boolean) => {
            clearTimeout(autosaveTimer);
            const current = currentDraft();
            if (!draftHasContent(current) && !announce) return;
            const ok = saveMakerDraft(draftScope, localDraftId, current);
            draftStatus.textContent = ok ? (announce ? "Draft saved on this device." : "All changes saved on this device.") : "This device is out of space for drafts. Delete an old draft.";
            if (draftsPanel.open || announce) renderDraftsPanel();
            else draftsPanel.querySelector("summary")!.textContent = `Your drafts (${listMakerDrafts(draftScope).length})`;
        };
        function scheduleAutosave() {
            if (!autosaveReady) return;
            clearTimeout(autosaveTimer);
            draftStatus.textContent = "Saving…";
            autosaveTimer = setTimeout(() => { if (menu.isConnected) saveLocalDraft(false); }, 600);
        }
        const updatePaletteForArea = () => {
            const inFlippedArea = !flippedGrid.hidden;
            const flippedTiles = new Set(["empty", "wall", "spike", "gravity", "enemy", "exitKey", ...Object.keys(powerupTileKinds)]);
            palette.querySelectorAll<HTMLButtonElement>("button[data-tile]").forEach((button) => {
                const tile = button.dataset.tile ?? "";
                button.disabled = inFlippedArea ? !flippedTiles.has(tile) : tile === "exitKey";
                if (button.disabled && selectedTile === tile) selectedTile = "wall";
            });
            palette.querySelectorAll<HTMLButtonElement>("button[data-tile]").forEach((button) => button.classList.toggle("selected", button.dataset.tile === selectedTile));
        };
        const showMainGrid = () => { grid.hidden = false; flippedGrid.hidden = true; normalTab.hidden = true; buildMode.textContent = "Build"; updatePaletteForArea(); };
        normalTab.addEventListener("click", showMainGrid);
        flippedTab.addEventListener("click", () => { grid.hidden = true; flippedGrid.hidden = false; normalTab.hidden = false; buildMode.textContent = "Flipped build"; updatePaletteForArea(); });
        const checklist = document.createElement("ul");
        checklist.className = "maker-checklist";
        checklist.setAttribute("aria-label", "Level checklist");
        const stats = document.createElement("p");
        stats.className = "maker-stats";
        const signature = () => JSON.stringify([routeLength, prestigeRouteInput.checked, cells.map((cell) => cell.dataset.kind ?? "empty").filter((_, index) => index % gridColumns < routeLength), flippedCells.map((cell) => cell.dataset.kind ?? "empty").filter((_, index) => index % gridColumns < routeLength)]);
        const isCleared = () => Boolean(draft?.clearedSignature) && draft?.clearedSignature === signature();
        const countKinds = () => {
            const counts: Record<string, number> = {};
            cells.forEach((cell, index) => {
                if (index % gridColumns + 1 > routeLength - 2) return;
                const kind = cell.dataset.kind ?? "empty";
                counts[kind] = (counts[kind] ?? 0) + 1;
            });
            return counts;
        };
        let submitButton: HTMLButtonElement | null = null;
        const updateChecklist = () => {
            const counts = countKinds();
            const obstacles = (counts.wall ?? 0) + (counts.block ?? 0) + (counts.spike ?? 0) + (counts.gravity ?? 0) + (counts.enemy ?? 0) + (counts.miniBoss ?? 0) + (counts.titan ?? 0);
            const powerups = Object.keys(powerupTileKinds).reduce((total, kind) => total + (counts[kind] ?? 0), 0);
            stats.textContent = `${(counts.wall ?? 0) + (counts.block ?? 0)} platforms · ${(counts.spike ?? 0) + (counts.gravity ?? 0)} hazards · ${(counts.enemy ?? 0) + (counts.miniBoss ?? 0) + (counts.titan ?? 0)} enemies · ${powerups} power-ups · ${routeLength} columns`;
            const items: [boolean, string][] = [
                [Boolean(nameInput.value.trim()), "Give it a name"],
                [obstacles >= 3, `Place at least 3 obstacles or enemies (${Math.min(obstacles, 3)}/3)`],
            ];
            if (community) items.push([isCleared(), "Clear it yourself in a playtest"]);
            checklist.replaceChildren(...items.map(([done, text]) => {
                const item = document.createElement("li");
                item.className = done ? "done" : "";
                item.textContent = `${done ? "\u2713" : "\u25cb"} ${text}`;
                return item;
            }));
            if (submitButton) submitButton.disabled = !items.every(([done]) => done);
        };
        nameInput.addEventListener("input", () => { updateChecklist(); scheduleAutosave(); });
        briefingInput.addEventListener("input", scheduleAutosave);
        const updateFlippedTab = () => {
            updateChecklist();
            prestigeRequirementLabel.hidden = Boolean(community) || !prestigeRouteInput.checked;
            const canBuildFlippedArea = prestigeRouteInput.checked && cells.some((cell) => cell.dataset.kind === "gravity");
            flippedTab.hidden = !canBuildFlippedArea;
            areaState.textContent = prestigeRouteInput.checked ? (canBuildFlippedArea ? "PRESTIGE / main route + flipped route" : "PRESTIGE / place a gravity field to enable the flipped route") : "NORMAL / main route only";
            if (flippedTab.hidden) showMainGrid();
            renderOverview();
            scheduleAutosave();
        };
        prestigeRouteInput.addEventListener("change", updateFlippedTab);
        const activeCells = () => flippedGrid.hidden ? cells : flippedCells;
        const restore = (state: MakerSnapshot) => {
            applyCellData(cells, state.tiles);
            applyCellData(flippedCells, state.flippedTiles);
            updateFlippedTab();
        };
        const undoStep = () => {
            const previous = history.pop();
            if (!previous) return;
            redoHistory.push(snapshot());
            restore(previous);
        };
        const redoStep = () => {
            const next = redoHistory.pop();
            if (!next) return;
            history.push(snapshot());
            restore(next);
        };
        undo.addEventListener("click", undoStep);
        redo.addEventListener("click", redoStep);
        clear.addEventListener("click", () => {
            remember();
            applyCellData(activeCells(), []);
            updateFlippedTab();
        });
        const setBuildMode = () => { deleteMode = false; modeLabel.textContent = "BUILD MODE"; buildMode.classList.add("selected"); eraseMode.classList.remove("selected"); };
        const setDeleteMode = () => { deleteMode = true; modeLabel.textContent = "DELETE MODE"; eraseMode.classList.add("selected"); buildMode.classList.remove("selected"); };
        buildMode.addEventListener("click", setBuildMode);
        eraseMode.addEventListener("click", setDeleteMode);
        const onKeyDown = (event: KeyboardEvent) => {
            if (!menu.isConnected) {
                document.removeEventListener("keydown", onKeyDown);
                globalThis.removeEventListener("pointerup", stopPainting);
                globalThis.removeEventListener("pointercancel", stopPainting);
                return;
            }
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
            if (document.querySelector(".action-dialog-overlay")) return;
            const key = event.key.toLowerCase();
            if ((event.ctrlKey || event.metaKey) && key === "z") { event.preventDefault(); if (event.shiftKey) redoStep(); else undoStep(); }
            else if ((event.ctrlKey || event.metaKey) && key === "y") { event.preventDefault(); redoStep(); }
            else if (!event.ctrlKey && !event.metaKey && !event.altKey && key === "b") setBuildMode();
            else if (!event.ctrlKey && !event.metaKey && !event.altKey && key === "e") setDeleteMode();
            else if (!event.ctrlKey && !event.metaKey && !event.altKey && /^[0-9]$/.test(key)) {
                const tool = shortcutTools[(Number(key) + 9) % 10];
                if (tool && !tool.disabled) { event.preventDefault(); tool.click(); }
            }
            else if (!event.ctrlKey && !event.metaKey && !event.altKey && key === "p") { event.preventDefault(); playtest.click(); }
            else if ((event.ctrlKey || event.metaKey) && key === "s") { event.preventDefault(); saveLocalDraft(true); }
        };
        document.addEventListener("keydown", onKeyDown);
        const templates = document.createElement("section");
        templates.className = "maker-templates";
        const templatesTitle = document.createElement("span");
        templatesTitle.className = "maker-palette-group-title";
        templatesTitle.textContent = "Start from a template";
        templates.append(templatesTitle);
        MAKER_TEMPLATES.forEach((template) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "maker-tool-button";
            button.textContent = template.name;
            button.addEventListener("click", () => {
                remember();
                const values = Array<string>(gridColumns * 6).fill("empty");
                template.build(routeLength).forEach(([column, kind]) => {
                    if (column < 1 || column > routeLength - 2) return;
                    // Stack tiles that share a column instead of overwriting.
                    let row = 0;
                    while (row < 5 && values[row * gridColumns + column - 1] !== "empty") row++;
                    values[row * gridColumns + column - 1] = kind;
                });
                applyCellData(cells, values);
                showMainGrid();
                updateFlippedTab();
            });
            templates.append(button);
        });
        const collectLevel = (): Level | null => {
            const name = nameInput.value.trim();
            if (!name || /[<>]/.test(name)) { saveStatus.textContent = "Enter a level name using plain text."; return null; }
            const briefing = briefingInput.value.trim() || "A route assembled in the Jacer workshop.";
            if (/[<>]/.test(briefing)) { saveStatus.textContent = "Briefing must use plain text."; return null; }
            const level: Level = sourceLevel ? structuredClone(sourceLevel) : { name, briefing, length: routeLength, asteroids: [], walls: [], blocks: [], enemies: [], spikes: [], gravity: [], portals: [], specialAsteroids: [], miniBosses: [], powerups: [], prestige: prestigeRouteInput.checked, customId: draft?.customId };
            level.name = name;
            level.briefing = briefing;
            level.length = routeLength;
            level.prestige = prestigeRouteInput.checked;
            level.prestigeRequirement = prestigeRouteInput.checked ? Math.max(1, Math.min(100, Math.round(Number(prestigeRequirementInput.value) || 1))) : undefined;
            level.customId = draft?.customId;
            level.localOnly = sourceLevel?.localOnly;
            level.asteroids = [];
            level.walls = [];
            level.blocks = [];
            level.enemies = [];
            level.spikes = [];
            level.gravity = [];
            level.portals = [];
            level.specialAsteroids = [];
            level.miniBosses = [];
            level.powerups = [];
            // Some published routes use the default end-of-route boss and have no
            // explicit titan tile. Keep that metadata while still allowing an
            // explicit titan tile to define a custom boss position.
            // Built-in routes may intentionally use their default end boss,
            // but a workshop route should stay empty unless the author adds a
            // Titan tile. This lets an edited custom route remove its boss.
            level.boss = Boolean(editingBuiltIn && sourceLevel?.boss && sourceLevel.bossIndex === undefined);
            delete level.bossIndex;
            delete level.flippedRoute;
            level.flip = level.prestige ? [] : undefined;
            const addTile = (target: number[], index: number) => { if (!target.includes(index)) target.push(index); };
            cells.forEach((cell, cellIndex) => {
                const tile = cell.dataset.kind ?? "empty";
                const column = cellIndex % gridColumns + 1;
                if (tile === "asteroid" || tile === "special") addTile(level.asteroids, column);
                if (tile === "special") addTile(level.specialAsteroids!, column);
                if (tile === "wall") addTile(level.walls, column);
                if (tile === "block") addTile(level.blocks!, column);
                if (tile === "enemy") addTile(level.enemies, column);
                if (tile === "spike") addTile(level.spikes, column);
                if (tile === "gravity") addTile(level.gravity, column);
                if (tile === "gravity" && level.flip) addTile(level.flip, column);
                if (tile === "portal") addTile(level.portals!, column);
                if (tile === "miniBoss") addTile(level.miniBosses!, column);
                if (tile === "titan") { level.boss = true; level.bossIndex = column; }
                if (powerupTileKinds[tile] && !level.powerups!.some((powerup) => powerup.index === column)) level.powerups!.push({ index: column, kind: powerupTileKinds[tile] });
            });
            if (community) level.theme = theme;
            if (level.prestige && level.gravity.length) {
                const route: FlippedRoute = { walls: [], enemies: [], spikes: [], gravity: [], powerups: [], key: Math.min(routeLength - 2, Math.max(1, sourceLevel?.flippedRoute?.key ?? 23)) };
                flippedCells.forEach((cell, cellIndex) => {
                    const tile = cell.dataset.kind ?? "empty";
                    const column = cellIndex % gridColumns + 1;
                    if (tile === "wall") addTile(route.walls, column);
                    if (tile === "enemy") addTile(route.enemies, column);
                    if (tile === "spike") addTile(route.spikes, column);
                    if (tile === "gravity") addTile(route.gravity, column);
                    if (tile === "asteroid" || tile === "special" || tile === "exitKey") route.key = column;
                    if (powerupTileKinds[tile] && !route.powerups!.some((powerup) => powerup.index === column)) route.powerups!.push({ index: column, kind: powerupTileKinds[tile] });
                });
                level.flippedRoute = route;
            }
            return level;
        };
        const saveStatus = document.createElement("small");
        saveStatus.className = "tester-error";
        saveStatus.setAttribute("role", "status");
        const playtest = createMenuButton("Playtest draft", () => {
            const level = collectLevel();
            if (!level) return;
            saveLocalDraft(false);
            const draftSnapshot = currentDraft();
            const playtestSignature = signature();
            // A playtest is an exact preview of the editor grid. Do not carry
            // hidden portal/boss metadata from a built-in source route into it.
            const previewLevel = structuredClone(level);
            delete previewLevel.secretPortals;
            delete previewLevel.secretKey;
            delete previewLevel.secretId;
            delete previewLevel.secret;
            if (previewLevel.bossIndex === undefined) previewLevel.boss = false;
            const previewIndex = levels.push(previewLevel) - 1;
            if (community) previewLevel.asteroids = [];
            startPreview(previewIndex, (cleared) => showLevelMaker(cleared ? { ...draftSnapshot, clearedSignature: playtestSignature } : draftSnapshot));
        });
        const save = createMenuButton(editingBuiltIn ? "Save built-in changes" : draft?.customId ? "Save level changes" : "Publish shared level", async () => {
            const level = collectLevel();
            if (!level) return;
            save.disabled = true;
            saveStatus.textContent = editingBuiltIn ? "Saving built-in route..." : draft?.customId ? "Saving workshop changes..." : "Publishing workshop level...";
            if (editingBuiltIn) {
                if (!saveBuiltInLevel || draft?.sourceLevelIndex === undefined) {
                    saveStatus.textContent = "Built-in route editing is unavailable in this session.";
                    save.disabled = false;
                    return;
                }
                try {
                    await saveBuiltInLevel(draft.sourceLevelIndex, level);
                    deleteMakerDraft(draftScope, localDraftId);
                    configurePortalDistribution();
                    showLevelMenu();
                } catch (error) {
                    saveStatus.textContent = error instanceof Error ? error.message : "Could not save the built-in route.";
                    save.disabled = false;
                }
                return;
            }
            const { customId: _customId, localOnly: _localOnly, ...levelData } = level;
            try {
                const result = await apiRequest<{ level: Level }>(draft?.customId ? `/levels/${encodeURIComponent(draft.customId)}` : "/levels", {
                    method: draft?.customId ? "PUT" : "POST",
                    body: JSON.stringify({ level: levelData }),
                });
                const savedLevel = { ...result.level, localOnly: false };
                if (draft?.customId) {
                    const existingIndex = levels.findIndex((item) => item.customId === draft.customId);
                    if (existingIndex >= 0) levels[existingIndex] = savedLevel;
                    else levels.push(savedLevel);
                } else levels.push(savedLevel);
                localStorage.setItem("orbit-global-level-cache", JSON.stringify(levels.filter((item) => item.customId && !item.localOnly)));
                deleteMakerDraft(draftScope, localDraftId);
                configurePortalDistribution();
                showLevelMenu();
            } catch (error) {
                saveStatus.textContent = error instanceof Error ? error.message : "Could not publish the shared level.";
                save.disabled = false;
            }

        });
        toolbar.append(areaState, normalTab, flippedTab);
        const localSave = createMenuButton("Save draft", () => saveLocalDraft(true));
        localSave.classList.add("maker-save-draft");
        localSave.title = "Save on this device (Ctrl+S). Unfinished levels are fine.";
        playtest.title = "Playtest (P)";
        if (community) {
            const saveCommunityLevel = async (alsoSubmit: boolean) => {
                const level = collectLevel();
                if (!level) return;
                communitySave.disabled = true;
                if (submitButton) submitButton.disabled = true;
                saveStatus.textContent = alsoSubmit ? "Saving and sending for review..." : "Saving draft...";
                try {
                    const { customId: _customId, localOnly: _localOnly, ...levelData } = level;
                    communityId = await community.save(levelData, communityId);
                    if (alsoSubmit) {
                        await community.submit(communityId);
                        deleteMakerDraft(draftScope, localDraftId);
                        community.back();
                        return;
                    }
                    saveLocalDraft(false);
                    saveStatus.textContent = "Saved to your account. Only you can see it until staff approve it.";
                } catch (error) {
                    saveStatus.textContent = error instanceof Error ? error.message : "Could not save your level.";
                }
                communitySave.disabled = false;
                updateChecklist();
            };
            const communitySave = createMenuButton("Save to account", () => void saveCommunityLevel(false));
            communitySave.title = "Upload this level to your account (needs a name and 3 obstacles)";
            submitButton = createMenuButton("Submit for review", () => void saveCommunityLevel(true));
            const actions = document.createElement("div");
            actions.className = "maker-actions";
            actions.append(playtest, localSave, communitySave, submitButton);
            updateFlippedTab();
            menu.append(draftsPanel, details, lengthControl, templates, toolbar, palette, gridViewport, overview, stats, checklist, actions, draftStatus, saveStatus, createTextButton("Back to community levels", () => community.back()));
        } else {
            updateFlippedTab();
            const actions = document.createElement("div");
            actions.className = "maker-actions";
            actions.append(playtest, localSave, save);
            menu.append(draftsPanel, details, lengthControl, templates, toolbar, palette, gridViewport, overview, stats, checklist, actions, draftStatus, saveStatus, createTextButton("Back to control center", () => showTesterPanel()));
        }
        document.body.replaceChildren(menu);
        updateOverviewWindow();
        autosaveReady = true;
        // A draft opened from the list (or after a playtest) is already saved.
        if (draft?.localDraftId) draftStatus.textContent = "All changes saved on this device.";
    }


    return showLevelMaker;
}
