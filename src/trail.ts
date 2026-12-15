// — Vslxped
const SVG_NS = "http://www.w3.org/2000/svg";
let wakeCount = 0;

/**
 * A soft streak drawn through the particles, so a trail reads as one flowing
 * wake rather than separate dots. It sits just before the lead particle, and
 * CSS shows it only while that particle is active.
 */
function getWake(head: HTMLElement) {
    const previous = head.previousElementSibling;
    if (previous?.classList?.contains("trail-wake")) return previous as SVGSVGElement;
    if (!head.parentElement || typeof document === "undefined" || typeof document.createElementNS !== "function" || typeof head.before !== "function") return null;
    const id = `trail-wake-${++wakeCount}`;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "trail-wake");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="var(--trail-color, #ed7657)" stop-opacity=".85"/><stop offset=".55" stop-color="var(--trail-secondary-color, var(--trail-color, #ed7657))" stop-opacity=".35"/><stop offset="1" stop-color="var(--trail-color, #ed7657)" stop-opacity="0"/></linearGradient></defs><path class="trail-wake-glow" stroke="url(#${id})"/><path class="trail-wake-core" stroke="url(#${id})"/>`;
    head.before(svg);
    return svg;
}

function drawWake(head: HTMLElement, points: { x: number; y: number }[]) {
    const wake = getWake(head);
    if (!wake || points.length < 2) return;
    const color = head.style.getPropertyValue("--trail-color");
    const secondary = head.style.getPropertyValue("--trail-secondary-color");
    if (color) wake.style.setProperty("--trail-color", color);
    if (secondary) wake.style.setProperty("--trail-secondary-color", secondary);
    else wake.style.removeProperty("--trail-secondary-color");
    // A smooth curve through the particle positions.
    let d = `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    for (let index = 1; index < points.length; index++) {
        const previous = points[index - 1];
        const point = points[index];
        d += ` Q${previous.x.toFixed(1)} ${previous.y.toFixed(1)} ${((previous.x + point.x) / 2).toFixed(1)} ${((previous.y + point.y) / 2).toFixed(1)}`;
    }
    const tail = points[points.length - 1];
    d += ` L${tail.x.toFixed(1)} ${tail.y.toFixed(1)}`;
    wake.querySelectorAll("path").forEach((path) => path.setAttribute("d", d));
    const gradient = wake.querySelector("linearGradient");
    gradient?.setAttribute("x1", String(points[0].x));
    gradient?.setAttribute("y1", String(points[0].y));
    gradient?.setAttribute("x2", String(tail.x === points[0].x ? tail.x + 1 : tail.x));
    gradient?.setAttribute("y2", String(tail.y));
}

export function drawTrailParticles(
    elements: HTMLElement[],
    positions: { x: number; y: number }[],
    anchor: { x: number; y: number },
    direction: number,
    flipped: boolean,
) {
    const points: { x: number; y: number }[] = [];
    elements.forEach((element, index) => {
        element.classList.add("trail-active");
        const point = positions[Math.min(index * 2, positions.length - 1)] ?? anchor;
        const restingTailX = anchor.x - direction * index * 10;
        const tailX = direction > 0
            ? Math.min(point.x, restingTailX)
            : Math.max(point.x, restingTailX);
        const tailY = index === 0 ? anchor.y : point.y;
        element.classList.toggle("flipped-trail", flipped);
        const x = index === 0 ? anchor.x : tailX;
        const y = index === 0 ? anchor.y : tailY;
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
        points.push({ x, y });
        // The particle at the ship's core is only an anchor for the trail
        // geometry. Keep it invisible so the visible tail starts just behind
        // the ship instead of drawing a spinning shape over the hull.
        element.style.opacity = index === 0 ? "0" : `${Math.max(0.1, 1 - index * 0.2)}`;
        // Taper the tail: each particle a little smaller than the one before.
        element.style.scale = index === 0 ? "" : `${Math.max(0.5, 1 - index * 0.06)}`;
    });
    if (elements[0]) drawWake(elements[0], points);
}
