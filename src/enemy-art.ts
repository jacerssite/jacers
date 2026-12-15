// — Vslxped
// Vector art for the enemies. Each drawing fills its element exactly, so the
// sprite lines up with the hitbox the game already uses (48, 70, 128 wide).
// Colours come from CSS custom properties, so variants (the dark sentries on
// flipped routes) are a CSS change rather than a second drawing.
export type EnemyArtKind = "sentry" | "darkKnight" | "titan" | "voidWarden";

const SENTRY = `<svg class="enemy-art sentry-art" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
<ellipse class="art-thrust" cx="24" cy="46" rx="11" ry="2.6"/>
<path class="art-trim" d="M9 33 2 45l11-5zM39 33l7 12-11-5z"/>
<line class="art-trim-line" x1="24" y1="5" x2="24" y2="-2"/>
<circle class="art-beacon" cx="24" cy="-3.5" r="2.4"/>
<path class="art-hull" d="M6 31C6 13 14 5 24 5s18 8 18 26v5q0 4-4 4H10q-4 0-4-4z"/>
<path class="art-plate" d="M8 31h32v4q0 2-2 2H10q-2 0-2-2z"/>
<path class="art-shine" d="M12 15c4-5 9-7 14-7"/>
<rect class="art-visor" x="10" y="15.5" width="28" height="12" rx="6"/>
<circle class="art-eye" cx="24" cy="21.5" r="4"/>
<circle class="art-bolt" cx="13" cy="34" r="1.5"/><circle class="art-bolt" cx="35" cy="34" r="1.5"/>
</svg>`;

const DARK_KNIGHT = `<svg class="enemy-art knight-art" viewBox="0 0 70 70" aria-hidden="true" focusable="false">
<path class="art-horn" d="M19 19Q6 13 3 0q9 8 20 12zM51 19q13-6 16-19-9 8-20 12z"/>
<path class="art-pauldron knight-pauldron-left" d="M3 42q2-14 16-14l4 17q-12 5-20-3z"/><path class="art-pauldron knight-pauldron-right" d="M67 42q-2-14-16-14l-4 17q12 5 20-3z"/>
<path class="art-hull" d="M35 4c15 0 21 12 21 26v14q0 12-10 18l-11 6-11-6q-10-6-10-18V30c0-14 6-26 21-26z"/>
<path class="art-crest" d="M35 4v17"/>
<path class="art-shine" d="M22 15q6-7 13-7"/>
<path class="art-gem" d="m35 18 3.5 4.5L35 27l-3.5-4.5z"/>
<path class="art-visor" d="M19 30h32v6H39.5v15h-9V36H19z"/>
<path class="art-eye art-eye-line" d="M21.5 33h27"/>
<path class="art-eye art-eye-drop" d="M35 37v11"/>
<path class="art-trim-line" d="M24 56l11 6 11-6"/>
</svg>`;

const TITAN = `<svg class="enemy-art titan-art" viewBox="0 0 128 150" aria-hidden="true" focusable="false">
<ellipse class="art-ring" cx="64" cy="143" rx="40" ry="7"/>
<g class="titan-arm titan-arm-left"><path class="art-limb" d="M32 64Q10 70 8 100l12 4q2-22 16-26z"/><circle class="art-fist" cx="14" cy="107" r="9"/></g>
<g class="titan-arm titan-arm-right"><path class="art-limb" d="M96 64q22 6 24 36l-12 4q-2-22-16-26z"/><circle class="art-fist" cx="114" cy="107" r="9"/></g>
<path class="art-hull" d="M30 60h68l-8 62q-26 12-52 0z"/>
<ellipse class="art-pauldron" cx="31" cy="62" rx="16" ry="11"/><ellipse class="art-pauldron" cx="97" cy="62" rx="16" ry="11"/>
<path class="art-trim-line" d="M44 70l14 6M84 70l-14 6M50 111l14 6 14-6"/>
<g class="titan-head"><path class="art-crown" d="M46 19 42 3l12 10 10-14 10 14 12-10-4 16z"/>
<path class="art-hull art-head" d="M44 18q20-13 40 0l2 28q-22 10-44 0z"/>
<path class="art-shine" d="M50 22q8-6 16-6"/>
<path class="art-eye art-eye-line" d="M50 31l10 3M78 31l-10 3"/></g>
<circle class="art-core" cx="64" cy="89" r="17"/>
<circle class="art-core-heart" cx="64" cy="89" r="7"/>
</svg>`;

const VOID_WARDEN = `<svg class="enemy-art warden-art" viewBox="0 0 128 120" aria-hidden="true" focusable="false">
<path class="art-shard" d="m8 46 6 12-6 12-6-12zM120 46l6 12-6 12-6-12z"/>
<ellipse class="art-halo" cx="64" cy="24" rx="36" ry="9"/>
<path class="art-hull" d="M64 8c27 0 38 26 40 50l12 56q-20-10-32 2-10-11-20 3-10-14-20-3-12-12-32-2l12-56C26 34 37 8 64 8z"/>
<path class="art-trim-line" d="M64 66v38M51 74l13 8 13-8"/>
<path class="art-hood" d="M64 19c15 0 23 13 23 27q-23 14-46 0c0-14 8-27 23-27z"/>
<circle class="art-eye" cx="64" cy="37" r="7"/>
<ellipse class="art-pupil" cx="64" cy="37" rx="2" ry="5"/>
</svg>`;

const ART: Record<EnemyArtKind, string> = { sentry: SENTRY, darkKnight: DARK_KNIGHT, titan: TITAN, voidWarden: VOID_WARDEN };

export function enemyArtMarkup(kind: EnemyArtKind) { return ART[kind]; }

/** Put the drawing inside an enemy element (once). */
export function decorateEnemy(element: HTMLElement, kind: EnemyArtKind) {
    if (element.querySelector(":scope > .enemy-art")) return element;
    element.insertAdjacentHTML("afterbegin", ART[kind]);
    element.classList.add("has-enemy-art");
    return element;
}
