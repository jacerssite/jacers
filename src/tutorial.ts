// A short "How to play" walkthrough. It opens before a player's first mission
// and from the "How to play" links, and adapts its wording to touch screens.

export const TUTORIAL_SEEN_KEY = "jacer-tutorial-seen";

export type TutorialKeys = { left: string; right: string; jump: string; down: string; shoot: string; restart: string };

type TutorialStep = { icon: string; title: string; text: string };

function buildSteps(touch: boolean, keys: TutorialKeys): TutorialStep[] {
    const move = touch ? "Hold the ← and → buttons" : `Hold ${keys.left} and ${keys.right}`;
    const jump = touch ? "Tap ↑" : `Press ${keys.jump}`;
    const shoot = touch ? "tap ✦" : `press ${keys.shoot}`;
    return [
        { icon: "🚀", title: "Fly the route", text: `${move} to fly your ship along the sector.` },
        { icon: "⤴", title: "Jump and double jump", text: `${jump} to jump, and again in the air for a double jump. Hop over walls and spike belts.` },
        { icon: "☄", title: "Claim asteroids", text: "Fly into asteroids to claim them. They pay for power-ups, skins and trails." },
        { icon: "✦", title: "Stay alive", text: `Spikes, sentries and bosses end your run. Pick up a cannon power-up, then ${shoot} to shoot. Shields take a hit for you.` },
        { icon: "🏁", title: "Reach the beacon", text: `The glowing beacon at the end clears the sector and unlocks the next one. ${touch ? "Tap ↻" : `Press ${keys.restart}`} to restart any time.` },
    ];
}

export function hasSeenTutorial() {
    try { return localStorage.getItem(TUTORIAL_SEEN_KEY) === "1"; } catch { return true; }
}

export function markTutorialSeen() {
    try { localStorage.setItem(TUTORIAL_SEEN_KEY, "1"); } catch { /* storage can be blocked */ }
}

/** Opens the walkthrough over the current screen. `finishLabel` names the last button, e.g. "Start mission". */
export function showTutorial(options: { touch: boolean; keys: TutorialKeys; finishLabel?: string; onClose?: (how: "finished" | "skipped" | "cancelled") => void }) {
    document.querySelector(".tutorial-overlay")?.remove();
    const steps = buildSteps(options.touch, options.keys);
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overlay = document.createElement("div");
    overlay.className = "tutorial-overlay";
    const card = document.createElement("section");
    card.className = "tutorial-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "tutorial-title");
    const eyebrow = document.createElement("p");
    eyebrow.className = "eyebrow";
    const icon = document.createElement("div");
    icon.className = "tutorial-icon";
    icon.setAttribute("aria-hidden", "true");
    const title = document.createElement("h2");
    title.id = "tutorial-title";
    const text = document.createElement("p");
    text.className = "tutorial-text";
    const dots = document.createElement("div");
    dots.className = "tutorial-dots";
    dots.setAttribute("aria-hidden", "true");
    steps.forEach(() => dots.append(document.createElement("span")));
    const actions = document.createElement("div");
    actions.className = "tutorial-actions";
    const skip = document.createElement("button");
    skip.type = "button";
    skip.className = "text-button tutorial-skip";
    skip.textContent = "Skip";
    const back = document.createElement("button");
    back.type = "button";
    back.className = "text-button tutorial-back";
    back.textContent = "Back";
    const next = document.createElement("button");
    next.type = "button";
    next.className = "menu-button tutorial-next";
    actions.append(skip, back, next);
    card.append(eyebrow, icon, title, text, dots, actions);
    overlay.append(card);

    let index = 0;
    const render = () => {
        const step = steps[index];
        eyebrow.textContent = `HOW TO PLAY / ${index + 1} OF ${steps.length}`;
        icon.textContent = step.icon;
        title.textContent = step.title;
        text.textContent = step.text;
        [...dots.children].forEach((dot, dotIndex) => dot.classList.toggle("active", dotIndex === index));
        back.hidden = index === 0;
        next.textContent = index === steps.length - 1 ? options.finishLabel ?? "Got it" : "Next";
        card.classList.remove("tutorial-step-in");
        void card.offsetWidth;
        card.classList.add("tutorial-step-in");
    };
    const close = (how: "finished" | "skipped" | "cancelled") => {
        markTutorialSeen();
        document.removeEventListener("keydown", onKey, true);
        overlay.remove();
        previousFocus?.focus?.();
        options.onClose?.(how);
    };
    const onKey = (event: KeyboardEvent) => {
        if (!overlay.isConnected) return document.removeEventListener("keydown", onKey, true);
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close("cancelled"); }
        else if (event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); next.click(); }
        else if (event.key === "ArrowLeft" && index > 0) { event.preventDefault(); event.stopPropagation(); back.click(); }
    };
    skip.addEventListener("click", () => close("skipped"));
    back.addEventListener("click", () => { if (index > 0) { index--; render(); next.focus(); } });
    next.addEventListener("click", () => {
        if (index < steps.length - 1) { index++; render(); next.focus(); }
        else close("finished");
    });
    overlay.addEventListener("click", (event) => { if (event.target === overlay) close("cancelled"); });
    document.addEventListener("keydown", onKey, true);
    render();
    document.body.append(overlay);
    next.focus();
    return overlay;
}
