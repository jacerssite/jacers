// — Vslxped
import dartShipImage from "./assets/ships/dart.svg";
import dartShipSvg from "./assets/ships/dart.svg?raw";
import ufoShipImage from "./assets/ships/ufo.svg";
import ufoShipSvg from "./assets/ships/ufo.svg?raw";
import swordShipImage from "./assets/ships/sword.svg";
import swordShipSvg from "./assets/ships/sword.svg?raw";
import jackpotCrownImage from "./assets/ships/jackpot-crown.svg";
import jackpotCrownSvg from "./assets/ships/jackpot-crown.svg?raw";
import goldenCrownImage from "./assets/ships/golden-crown.svg";
import goldenCrownSvg from "./assets/ships/golden-crown.svg?raw";
import prestigeCometImage from "./assets/ships/prestige-comet.svg";
import prestigeCometSvg from "./assets/ships/prestige-comet.svg?raw";
import prestigeHaloImage from "./assets/ships/prestige-halo.svg";
import prestigeHaloSvg from "./assets/ships/prestige-halo.svg?raw";
import prestigeNovaImage from "./assets/ships/prestige-nova.svg";
import prestigeNovaSvg from "./assets/ships/prestige-nova.svg?raw";
import type { PrestigeShipArt } from "./types";

// Each drawn ship and the fill that the chosen ship colour replaces. `all`
// recolours every use of that fill (the UFO's hull is drawn in two parts).
const INLINE_SHIPS: { image: string; svg: string; tint: string; all?: boolean; name: string }[] = [
    { image: dartShipImage, svg: dartShipSvg, tint: "#62d6b2", name: "dart" },
    { image: ufoShipImage, svg: ufoShipSvg, tint: "#f6c46e", all: true, name: "ufo" },
    { image: swordShipImage, svg: swordShipSvg, tint: "#b991ff", name: "sword" },
    { image: jackpotCrownImage, svg: jackpotCrownSvg, tint: "#ffe36e", name: "jackpot-crown" },
    { image: goldenCrownImage, svg: goldenCrownSvg, tint: "#ffe36e", name: "golden-crown" },
    { image: prestigeCometImage, svg: prestigeCometSvg, tint: "#fff6a8", name: "prestige-comet" },
    { image: prestigeHaloImage, svg: prestigeHaloSvg, tint: "#b8fff1", name: "prestige-halo" },
    { image: prestigeNovaImage, svg: prestigeNovaSvg, tint: "#ffb6e6", name: "prestige-nova" },
];

export function createShipArtMarkup(image: string, label: string, color = "#f3f5e9") {
    const ship = INLINE_SHIPS.find((candidate) => candidate.image === image);
    if (ship) {
        const fill = `fill="${ship.tint}"`;
        const svg = ship.all ? ship.svg.replaceAll(fill, `fill="${color}"`) : ship.svg.replace(fill, `fill="${color}"`);
        return `<span class="ship-art-inline ship-art-${ship.name}" role="img" aria-label="${label}">${svg}</span>`;
    }
    return `<span class="ship-art-image ship-art-tinted" role="img" aria-label="${label}" style="--ship-color:${color};--ship-art-source:url('${image}')"><img src="${image}" alt="" /></span>`;
}

// Shared pieces: a shadow over the left half and a highlight on the right.
const SHADE = `fill="#06111c" opacity=".18"`;
const SHINE = `fill="none" stroke="#fff" stroke-opacity=".65" stroke-width="3" stroke-linecap="round"`;
const HULL = `fill="var(--ship-color)" stroke-linejoin="round"`;

// Prestige avatars, drawn on a 120×160 canvas like the other ships. The hull
// takes the equipped ship colour; parts with a class name move (see style.css).
const PRESTIGE_AVATARS: Partial<Record<PrestigeShipArt, string>> = {
    "stellar-guard": `<path d="M18 46 2 64l18 8ZM102 46l16 18-18 8Z" fill="#f8ae24" stroke="#fff2a8" stroke-width="2" stroke-linejoin="round"/>
<path d="M60 6 104 30 96 118 60 152 24 118 16 30Z" ${HULL} stroke="#fff2a8" stroke-width="5"/>
<path d="M60 9V150L26 117 19 32Z" ${SHADE}/>
<path d="M66 16 96 34" ${SHINE}/>
<path d="M36 96 60 110 84 96M40 112 60 124 80 112" fill="none" stroke="#f8ae24" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
<ellipse cx="60" cy="58" rx="20" ry="13" fill="#21465f" stroke="#fff2a8" stroke-width="3"/>
<path class="guard-visor" d="M44 58h32" stroke="#bff7ff" stroke-width="4" stroke-linecap="round"/>`,
    "quantum-dancer": `<path d="M60 8 104 80 60 152 16 80Z" ${HULL} stroke="#f0b6ff" stroke-width="5"/>
<path d="M60 11V149L19 80Z" ${SHADE}/>
<path d="M65 22 96 76" ${SHINE}/>
<circle cx="60" cy="80" r="16" fill="#263f75" stroke="#f0b6ff" stroke-width="3"/>
<circle cx="56" cy="76" r="5" fill="#c6f9ff"/>
<g class="quantum-orbit"><ellipse cx="60" cy="80" rx="54" ry="15" fill="none" stroke="#f0b6ff" stroke-width="2" stroke-dasharray="6 6" opacity=".8"/><circle cx="114" cy="80" r="5" fill="#c6f9ff"/><circle cx="6" cy="80" r="4" fill="#f0b6ff"/></g>`,
    "cosmic-queen": `<path class="queen-crown" d="M32 54 38 26 51 42 60 18 69 42 82 26 88 54Z" fill="#e0ffff" stroke="#bffff3" stroke-width="2" stroke-linejoin="round"/>
<circle cx="60" cy="96" r="44" ${HULL} stroke="#e0ffff" stroke-width="5"/>
<path d="M60 52a44 44 0 0 0 0 88Z" ${SHADE}/>
<path d="M76 62c8 5 14 13 16 22" ${SHINE}/>
<circle cx="60" cy="96" r="24" fill="#183047" stroke="#bffff3" stroke-width="3"/>
<circle class="queen-gem" cx="60" cy="96" r="9" fill="#bffff3"/>
<circle cx="60" cy="34" r="4" fill="var(--ship-color)" stroke="#fff" stroke-width="1.5"/>`,
    "void-knight": `<path d="M40 34 26 4l22 20ZM80 34 94 4 72 24Z" fill="#ffd4ee" stroke="#5e144f" stroke-width="2" stroke-linejoin="round"/>
<path d="M60 8 84 34 72 70 104 150 60 124 16 150 48 70 36 34Z" ${HULL} stroke="#ffd4ee" stroke-width="5"/>
<path d="M60 11V122L19 147 50 70 39 34Z" ${SHADE}/>
<path d="M66 20 80 36" ${SHINE}/>
<path d="M46 44h28v8H64v20h-8V52H46Z" fill="#4c1248" stroke="#ffd4ee" stroke-width="2" stroke-linejoin="round"/>
<path class="knight-visor" d="M49 48h22M60 54v15" stroke="#ff7ad0" stroke-width="3" stroke-linecap="round"/>`,
    "eclipse-oracle": `<path d="M60 10c34 0 44 40 44 80 0 38-20 60-44 60s-44-22-44-60c0-40 10-80 44-80Z" ${HULL} stroke="#e0bdff" stroke-width="5"/>
<path d="M60 13c-30 3-41 40-41 77 0 36 19 57 41 57Z" ${SHADE}/>
<path d="M72 22c12 8 18 22 21 38" ${SHINE}/>
<ellipse class="oracle-ring" cx="60" cy="84" rx="38" ry="12" fill="none" stroke="#d9b8ff" stroke-width="3" opacity=".85"/>
<circle cx="60" cy="72" r="20" fill="#162438" stroke="#efe1ff" stroke-width="3"/>
<path class="oracle-eye" d="M48 72c4-7 9-10 12-10s8 3 12 10c-4 7-9 10-12 10s-8-3-12-10Z" fill="#f8e9ff"/>
<circle class="oracle-eye" cx="60" cy="72" r="4" fill="#562281"/>`,
    "infinity-pilot": `<path d="M60 6 112 136 76 118 60 154 44 118 8 136Z" ${HULL} stroke="#d7ffe6" stroke-width="5"/>
<path d="M60 9V151L45 117 11 133Z" ${SHADE}/>
<path d="M66 24 104 128" ${SHINE}/>
<ellipse cx="60" cy="56" rx="11" ry="16" fill="#124e42" stroke="#d7ffe6" stroke-width="2"/>
<path d="M57 46c2-3 5-4 7-3" fill="none" stroke="#d7ffe6" stroke-width="2.5" stroke-linecap="round"/>
<path class="infinity-sign" d="M40 96c0-9 12-9 20 0s20 9 20 0-12-9-20 0-20 9-20 0Z" fill="none" stroke="#d7ffe6" stroke-width="4" stroke-linecap="round" stroke-dasharray="14 6"/>`,
    "stellar-legend": `<g class="legend-rays" fill="#ff7a3b" opacity=".85"><path d="M60 2 66 26H54Z"/><path d="M60 158 54 134h12Z"/><path d="M2 80 26 74v12Z"/><path d="M118 80 94 86V74Z"/><path d="m19 39 21 13-8 8Z"/><path d="m101 121-21-13 8-8Z"/><path d="m101 39-13 21-8-8Z"/><path d="m19 121 13-21 8 8Z"/></g>
<circle cx="60" cy="80" r="38" ${HULL} stroke="#fff0ca" stroke-width="5"/>
<path d="M60 42a38 38 0 0 0 0 76Z" ${SHADE}/>
<path d="M74 50c8 4 14 11 16 20" ${SHINE}/>
<circle cx="60" cy="80" r="23" fill="#17283b" stroke="#ffedc6" stroke-width="3"/>
<circle class="legend-core" cx="60" cy="80" r="11" fill="#fff6bd"/>`,
};

export function createCssShipArtMarkup(art: PrestigeShipArt, label: string, color: string) {
    const drawn = PRESTIGE_AVATARS[art];
    if (drawn) {
        return `<span class="ship-art-inline ship-avatar-${art}" role="img" aria-label="${label}" style="--ship-color:${color}"><svg viewBox="0 0 120 160" aria-hidden="true" focusable="false">${drawn}</svg></span>`;
    }
    if (art === "christmas-morning") {
        return `<span class="ship-art-inline ship-christmas-morning-art" role="img" aria-label="${label}" style="--ship-color:${color}"><svg viewBox="0 0 180 100" aria-hidden="true" focusable="false"><path d="M4 46h12M2 56h14" stroke="#9ee7ff" stroke-linecap="round" stroke-width="3"/><rect x="16" y="40" width="16" height="20" rx="3" fill="#7a4a2a" stroke="#f6c46e" stroke-width="2"/><path d="M30 12 96 50 30 88z" fill="var(--ship-color)" stroke="#f6c46e" stroke-linejoin="round" stroke-width="3"/><path d="M68 22 130 50 68 78z" fill="var(--ship-color)" stroke="#f6c46e" stroke-linejoin="round" stroke-width="3"/><path d="M106 31 152 50 106 69z" fill="var(--ship-color)" stroke="#f6c46e" stroke-linejoin="round" stroke-width="3"/><path d="M40 28c18 10 34 16 50 18M78 34c14 7 28 11 42 13M44 74c16-8 32-12 48-14" fill="none" stroke="#fff0a1" stroke-dasharray="2 5" stroke-linecap="round" stroke-width="2.5"/><circle cx="52" cy="44" r="5" fill="#e63946" stroke="#fff0a1" stroke-width="1.5"/><circle cx="60" cy="66" r="4.5" fill="#6ecbff" stroke="#fff0a1" stroke-width="1.5"/><circle cx="92" cy="58" r="4.5" fill="#f6c46e" stroke="#fff6d8" stroke-width="1.5"/><circle cx="100" cy="40" r="4" fill="#b991ff" stroke="#fff0a1" stroke-width="1.5"/><circle cx="128" cy="55" r="3.5" fill="#e63946" stroke="#fff0a1" stroke-width="1.5"/><path d="m163 38 3.5 7.5 8 .8-6 5.4 1.8 7.9-7.3-4.2-7.3 4.2 1.8-7.9-6-5.4 8-.8z" fill="#ffe36e" stroke="#fff6d8" stroke-linejoin="round" stroke-width="1.5"/></svg></span>`;
    }
    if (art === "sleigh") {
        return `<span class="ship-art-inline ship-sleigh-art" role="img" aria-label="${label}" style="--ship-color:${color}"><svg viewBox="0 0 180 100" aria-hidden="true" focusable="false"><path d="M5 53h18M10 63h13M17 73h12" fill="none" stroke="#9ee7ff" stroke-linecap="round" stroke-width="3"/><path d="M31 68c4 15 19 20 43 17l57-5c20-2 31-10 34-23 2-7-2-11-7-7-3 3-2 10-12 14-7 3-18 4-31 5l-43 4c-20 2-31-1-36-10" fill="none" stroke="#f6c46e" stroke-linecap="round" stroke-linejoin="round" stroke-width="6"/><path d="M27 48c10 6 19 8 34 8h63c17 0 27-9 36-23l10-15c3-5 9-2 7 3l-9 21c-6 15-18 23-38 24H62c-18 0-30-4-38-13z" fill="#9d1830" stroke="#f6c46e" stroke-linejoin="round" stroke-width="3"/><path d="M39 49c9 4 17 5 28 5h53c15 0 23-6 31-17l6-9" fill="none" stroke="var(--ship-color)" stroke-linecap="round" stroke-width="8"/><path d="M75 48V31c0-7 5-12 12-12h25c7 0 12 4 15 11l5 13" fill="#7a2037" stroke="#ffd978" stroke-linejoin="round" stroke-width="3"/><path d="M83 31h32" stroke="#f6c46e" stroke-linecap="round" stroke-width="3"/><path d="M41 43l9-13 13 5 8 13z" fill="#e63946" stroke="#fff0a1" stroke-width="2"/><path d="M52 31l5 18M43 37l22 4" stroke="#f6c46e" stroke-width="3"/><path d="M146 49c4-5 8-11 11-17" fill="none" stroke="#fff0a1" stroke-linecap="round" stroke-width="2"/><circle cx="163" cy="21" r="4" fill="#fff3bd"/><path d="M163 12v-5m-6 7-4-4m16 4 4-4" stroke="#fff3bd" stroke-linecap="round" stroke-width="2"/></svg></span>`;
    }
    return `<span class="ship-css-art ship-css-${art}" role="img" aria-label="${label}" style="--ship-color:${color}"></span>`;
}
