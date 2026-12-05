

(function () {
  "use strict";

  const SIZE = 15;

  const I = {
    hen: '<path vector-effect="non-scaling-stroke" transform="translate(-0.8 -0.8) scale(0.05) translate(0 512) scale(0.1 -0.1)" d="M3652 4765 c-16 -21 -22 -42 -22 -81 0 -67 -5 -68 -120 -14 -151 70 -189 47 -178 -110 12 -158 115 -237 229 -177 141 75 309 75 429 1 29 -18 6 -16 -80 6 -281 74 -572 -165 -751 -616 -169 -429 -328 -558 -706 -571 -438 -16 -616 86 -1266 730 -182 179 -164 169 -210 117 -94 -103 -91 -316 8 -541 54 -123 45 -125 -56 -14 -19 22 -54 68 -78 103 -54 81 -68 79 -100 -13 -78 -228 4 -465 238 -692 30 -29 39 -43 28 -43 -9 0 -17 5 -17 10 0 6 -9 10 -19 10 -20 0 -117 52 -169 90 -39 29 -52 20 -52 -38 1 -235 175 -479 442 -617 83 -43 88 -48 98 -88 120 -467 422 -782 833 -868 73 -16 81 -21 143 -104 62 -82 123 -132 206 -169 71 -32 68 -26 131 -217 85 -256 86 -292 9 -335 -118 -67 -162 -109 -162 -156 0 -19 902 -29 914 -10 42 69 -116 159 -323 183 -164 19 -159 12 -251 329 -55 190 -56 181 19 220 84 45 122 80 201 185 90 120 129 153 264 221 820 417 1081 1079 736 1863 -169 385 -65 633 273 649 139 7 116 81 -53 171 -74 40 -72 36 -50 101 45 129 -6 297 -110 368 -50 33 -55 32 -105 -33 -15 -20 -15 -20 -33 4 -93 132 -243 206 -290 146z m-212 -1945 c179 -355 -125 -813 -620 -934 -477 -115 -1150 138 -1066 401 6 18 -5 30 -68 77 -113 86 -182 216 -174 334 4 56 -3 56 153 14 67 -18 149 -33 210 -37 90 -5 133 -2 283 21 58 9 52 -6 -16 -38 -124 -60 -281 -74 -418 -37 -133 36 -148 25 -100 -68 71 -139 203 -202 446 -212 201 -8 94 -72 -163 -97 -208 -21 125 -240 446 -295 647 -111 1207 360 1033 870 -39 115 -4 115 54 1z M4130 3933 c-124 -42 -190 -327 -92 -403 97 -77 232 38 205 173 -20 100 -88 238 -113 230z"/>',
    min: '<path d="M5 12h14"/>',
    max: '<rect width="18" height="18" x="3" y="3" rx="2"/>',
    restore: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/> <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    close: '<path d="M18 6 6 18"/> <path d="m6 6 12 12"/>',
    flask: '<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"/> <path d="M8.5 2h7"/> <path d="M7 16h10"/>',
    x: '<path d="M18 6 6 18"/> <path d="m6 6 12 12"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M5 12h14"/> <path d="M12 5v14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    github: '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/> <path d="M9 18c-4.51 2-5-2-7-2"/>',
    paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    opinion: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/> <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
    headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
    speaker: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/> <path d="M16 9a5 5 0 0 1 0 6"/> <path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
    mic: '<path d="M12 19v3"/> <path d="M19 10v2a7 7 0 0 1-14 0v-2"/> <rect x="9" y="2" width="6" height="13" rx="3"/>',
    atom: '<circle cx="12" cy="12" r="1"/> <path d="M20.2 20.2c2.04-2.03.02-7.36-4.5-11.9-4.54-4.52-9.87-6.54-11.9-4.5-2.04 2.03-.02 7.36 4.5 11.9 4.54 4.52 9.87 6.54 11.9 4.5Z"/> <path d="M15.7 15.7c4.52-4.54 6.54-9.87 4.5-11.9-2.03-2.04-7.36-.02-11.9 4.5-4.52 4.54-6.54 9.87-4.5 11.9 2.03 2.04 7.36.02 11.9-4.5Z"/>',
    sparkles: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/> <path d="M20 3v4"/> <path d="M22 5h-4"/> <path d="M4 17v2"/> <path d="M5 18H3"/>',
    cut: '<circle cx="6" cy="6" r="3"/> <path d="M8.12 8.12 12 12"/> <path d="M20 4 8.12 15.88"/> <circle cx="6" cy="18" r="3"/> <path d="M14.8 14.8 20 20"/>',
    paste: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/> <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
    command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
    split: '<rect x="3" y="4" width="18" height="16" rx="2"/> <path d="M12 4v16"/>',
    "split-rows": '<rect x="3" y="4" width="18" height="16" rx="2"/> <path d="M3 12h18"/>',
    "split-join": '<rect x="3" y="4" width="18" height="16" rx="2"/>',
    broadcast: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/> <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/> <circle cx="12" cy="12" r="2"/> <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/> <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
    bell: '<path d="M10.27 21a2 2 0 0 0 3.46 0"/> <path d="M3.26 15.33A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.67C19.41 13.96 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.41 5.96-2.74 7.33"/>',
    swatch: '<circle cx="13.5" cy="6.5" r="1.5"/> <circle cx="17.5" cy="10.5" r="1.5"/> <circle cx="8.5" cy="7.5" r="1.5"/> <circle cx="6.5" cy="12.5" r="1.5"/> <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2z"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1"/> <rect x="14" y="5" width="4" height="14" rx="1"/>',
    "step-over": '<path d="M4 13a8 8 0 0 1 15.5-2.8"/> <path d="M20 5v5h-5"/> <circle cx="12" cy="19" r="2"/>',
    "step-into": '<path d="M12 3v11"/> <path d="m7 9 5 5 5-5"/> <circle cx="12" cy="20" r="2"/>',
    "step-out": '<path d="M12 15V4"/> <path d="m7 9 5-5 5 5"/> <circle cx="12" cy="20" r="2"/>',
    error: '<circle cx="12" cy="12" r="10"/> <path d="m15 9-6 6"/> <path d="m9 9 6 6"/>',
    warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/> <path d="M12 9v4"/> <path d="M12 17h.01"/>',
    "arrow-up": '<path d="m5 12 7-7 7 7"/> <path d="M12 19V5"/>',
    "arrow-down": '<path d="M12 5v14"/> <path d="m19 12-7 7-7-7"/>',
    ship: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/> <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/> <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/> <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    pull: '<circle cx="18" cy="18" r="3"/> <circle cx="6" cy="6" r="3"/> <path d="M13 6h3a2 2 0 0 1 2 2v7"/> <path d="M6 9v12"/>',
    merge: '<circle cx="18" cy="18" r="3"/> <circle cx="6" cy="6" r="3"/> <path d="M6 21V9a9 9 0 0 0 9 9"/>',
    comment: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    branch: '<path d="M6 3v12"/> <circle cx="18" cy="6" r="3"/> <circle cx="6" cy="18" r="3"/> <path d="M18 9a9 9 0 0 1-9 9"/>',
    "chev-left": '<path d="m15 18-6-6 6-6"/>',
    "chev-right": '<path d="m9 18 6-6-6-6"/>',
    "chev-up": '<path d="m18 15-6-6-6 6"/>',
    "chev-down": '<path d="m6 9 6 6 6-6"/>',
    prompt: '<path d="m9 18 6-6-6-6"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    "folder-open": '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
    "folder-plus": '<path d="M12 10v6"/> <path d="M9 13h6"/> <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    file: '<path d="M6 3h7l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M13 3v4a1 1 0 0 0 1 1h4"/>',
    "file-code": '<g stroke-width="1.6"><path d="m8.6 7.2-4.8 4.8 4.8 4.8"/><path d="m15.4 7.2 4.8 4.8-4.8 4.8"/></g>',
    "file-plus": '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/> <path d="M14 2v5a1 1 0 0 0 1 1h5"/> <path d="M9 15h6"/> <path d="M12 18v-6"/>',
    files: '<path d="M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/> <path d="M16.706 2.706A2.4 2.4 0 0 0 15 2v5a1 1 0 0 0 1 1h5a2.4 2.4 0 0 0-.706-1.706z"/> <path d="M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1"/>',
    sidebar: '<rect width="18" height="18" x="3" y="3" rx="2"/> <path d="M9 3v18"/>',
    save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/> <path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/> <path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
    rotate: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/> <path d="M21 3v5h-5"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/> <path d="M21 3v5h-5"/> <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/> <path d="M8 16H3v5"/>',
    search: '<path d="m21 21-4.34-4.34"/> <circle cx="11" cy="11" r="8"/>',
    filter: '<path d="M2 5h20"/> <path d="M6 12h12"/> <path d="M9 19h6"/>',
    bug: '<path d="M12 20v-9"/> <path d="M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z"/> <path d="M14.12 3.88 16 2"/> <path d="M21 21a4 4 0 0 0-3.81-4"/> <path d="M21 5a4 4 0 0 1-3.55 3.97"/> <path d="M22 13h-4"/> <path d="M3 21a4 4 0 0 1 3.81-4"/> <path d="M3 5a4 4 0 0 0 3.55 3.97"/> <path d="M6 13H2"/> <path d="m8 2 1.88 1.88"/> <path d="M9 7.13V6a3 3 0 1 1 6 0v1.13"/>',
    broom: '<path d="m16 22-1-4"/> <path d="M19 14a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2h-3a1 1 0 0 1-1-1V4a2 2 0 0 0-4 0v5a1 1 0 0 1-1 1H6a2 2 0 0 0-2 2v1a1 1 0 0 0 1 1"/> <path d="M19 14H5l-1.973 6.767A1 1 0 0 0 4 22h16a1 1 0 0 0 .973-1.233z"/> <path d="m8 22 1-4"/>',
    list: '<g stroke-width="2"><path d="M8.4 6h12"/> <path d="M8.4 12h12"/> <path d="M8.4 18h12"/></g><circle cx="4.1" cy="6" r="1.35" fill="currentColor" stroke="none"/><circle cx="4.1" cy="12" r="1.35" fill="currentColor" stroke="none"/><circle cx="4.1" cy="18" r="1.35" fill="currentColor" stroke="none"/>',
    diff: '<circle cx="18" cy="18" r="3"/> <circle cx="6" cy="6" r="3"/> <path d="M13 6h3a2 2 0 0 1 2 2v7"/> <path d="M11 18H8a2 2 0 0 1-2-2V9"/>',
    stop: '<rect width="18" height="18" x="3" y="3" rx="2"/>',
    undo: '<path d="M9 14 4 9l5-5"/> <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/> <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"/>',
    terminal: '<path d="M12 19h8"/> <path d="m4 17 6-6-6-6"/>',
    format: '<path d="M21 5H3"/> <path d="M15 12H3"/> <path d="M17 19H3"/>',
    preview: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/> <circle cx="12" cy="12" r="3"/>',
    settings: '<path d="M10 8h4"/> <path d="M12 21v-9"/> <path d="M12 8V3"/> <path d="M17 16h4"/> <path d="M19 12V3"/> <path d="M19 21v-5"/> <path d="M3 14h4"/> <path d="M5 10V3"/> <path d="M5 21v-7"/>',
    install: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/> <path d="M12 22V12"/> <polyline points="3.29 7 12 12 20.71 7"/> <path d="m7.5 4.27 9 5.15"/>',
    play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" fill="currentColor" transform="translate(13 12) scale(0.76) translate(-13 -12)"/>',
    dev: '<path d="m16 18 6-6-6-6"/> <path d="m8 6-6 6 6 6"/>',
    trash: '<path d="M10 11v6"/> <path d="M14 11v6"/> <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/> <path d="M3 6h18"/> <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    info: '<circle cx="12" cy="12" r="10"/> <path d="M12 16v-4"/> <path d="M12 8h.01"/>',
    replace: '<path d="M14 4a1 1 0 0 1 1-1"/> <path d="M15 10a1 1 0 0 1-1-1"/> <path d="M21 4a1 1 0 0 0-1-1"/> <path d="M21 9a1 1 0 0 1-1 1"/> <path d="m3 7 3 3 3-3"/> <path d="M6 10V5a2 2 0 0 1 2-2h2"/> <rect x="3" y="14" width="7" height="7" rx="1"/>',
    "replace-all": '<path d="M14 14a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1"/> <path d="M14 4a1 1 0 0 1 1-1"/> <path d="M15 10a1 1 0 0 1-1-1"/> <path d="M19 14a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1"/> <path d="M21 4a1 1 0 0 0-1-1"/> <path d="M21 9a1 1 0 0 1-1 1"/> <path d="m3 7 3 3 3-3"/> <path d="M6 10V5a2 2 0 0 1 2-2h2"/> <rect x="3" y="14" width="7" height="7" rx="1"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/> <path d="M3 3v5h5"/> <path d="M12 7v5l4 2"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/> <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/> <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    rename: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/> <path d="m15 5 4 4"/>',
    duplicate: '<line x1="15" x2="15" y1="12" y2="18"/> <line x1="12" x2="18" y1="15" y2="15"/> <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/> <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    js: '<g stroke-width="1.75"><path d="M9.4 6v8.7c0 2.1-1.1 3.3-3 3.3-1.3 0-2.3-.6-2.8-1.6"/><path d="M20.2 7.7c-.6-1-1.8-1.7-3.3-1.7-2 0-3.3 1.1-3.3 2.6 0 3.7 6.9 2.1 6.9 5.9 0 1.7-1.4 2.9-3.6 2.9-1.6 0-2.9-.7-3.6-1.9"/></g>',
    ts: '<g stroke-width="1.75"><path d="M2.8 6.6h8"/><path d="M6.8 6.6V18"/><path d="M20.4 7.7c-.6-1-1.8-1.7-3.3-1.7-2 0-3.3 1.1-3.3 2.6 0 3.7 6.9 2.1 6.9 5.9 0 1.7-1.4 2.9-3.6 2.9-1.6 0-2.9-.7-3.6-1.9"/></g>',
    json: '<g stroke-width="1.6"><path d="M9.2 4.2c-1.8 0-2.7.9-2.7 2.7v2.4c0 1.2-.8 2.1-2.1 2.1 1.3 0 2.1.9 2.1 2.1v2.4c0 1.8.9 2.7 2.7 2.7"/><path d="M14.8 4.2c1.8 0 2.7.9 2.7 2.7v2.4c0 1.2.8 2.1 2.1 2.1-1.3 0-2.1.9-2.1 2.1v2.4c0 1.8-.9 2.7-2.7 2.7"/></g>',
    css: '<path d="M12 3.8a8.2 8.2 0 1 0 0 16.4c.9 0 1.6-.7 1.6-1.6 0-.42-.16-.8-.43-1.08a1.56 1.56 0 0 1 1.1-2.66h1.93A4 4 0 0 0 20.2 10.8C20.2 6.94 16.5 3.8 12 3.8Z"/><circle cx="8.6" cy="9.4" r="1"/><circle cx="12" cy="7.6" r="1"/><circle cx="15.3" cy="9.4" r="1"/><circle cx="7.8" cy="13.4" r="1"/>',
    html: '<g stroke-width="1.6"><path d="m7.6 7.2-4.8 4.8 4.8 4.8"/><path d="m16.4 7.2 4.8 4.8-4.8 4.8"/><path d="m13.6 5.4-3.2 13.2"/></g>',
    text: '<g stroke-width="1.6"><path d="M3.5 6h17"/><path d="M3.5 10h17"/><path d="M3.5 14h17"/><path d="M3.5 18h10"/></g>',
    md: '<g stroke-width="1.6"><path d="M3 17.2V6.8l4.6 5.4 4.6-5.4v10.4"/><path d="M18 6.8v9.8"/><path d="m14.8 13.6 3.2 3.2 3.2-3.2"/></g>',
    rust: '<g stroke-width="1.75"><path d="M3.4 18V6.2h3.9c2 0 3.3 1.2 3.3 3.1s-1.3 3.1-3.3 3.1H3.4"/><path d="m7.4 12.4 3.4 5.6"/><path d="M20.6 7.7c-.6-1-1.8-1.7-3.3-1.7-2 0-3.3 1.1-3.3 2.6 0 3.7 6.9 2.1 6.9 5.9 0 1.7-1.4 2.9-3.6 2.9-1.6 0-2.9-.7-3.6-1.9"/></g>',
    python: '<path d="M12 3.4c-2.6 0-4.3.6-4.3 2.6v2.1h4.5v.9H6.4c-1.9 0-3.1 1.4-3.1 3.9s1 4 2.9 4h1.5v-2.5c0-1.9 1.5-3.2 3.4-3.2h3.6c1.7 0 2.9-1.2 2.9-2.9V6c0-1.8-1.4-2.6-3.3-2.6Z"/><circle cx="9.7" cy="6" r=".95" fill="currentColor" stroke="none"/><path d="M12 20.6c2.6 0 4.3-.6 4.3-2.6v-2.1h-4.5v-.9h5.8c1.9 0 3.1-1.4 3.1-3.9s-1-4-2.9-4h-1.5v2.5c0 1.9-1.5 3.2-3.4 3.2H9.3c-1.7 0-2.9 1.2-2.9 2.9V18c0 1.8 1.4 2.6 3.3 2.6Z"/><circle cx="14.3" cy="18" r=".95" fill="currentColor" stroke="none"/>',
    image: '<rect x="3" y="4.8" width="18" height="14.4" rx="2.4"/><circle cx="8.6" cy="10" r="1.5"/><path d="m3.4 17.4 4.8-4.6a1.6 1.6 0 0 1 2.2 0l3.2 3.1M13.4 15l2.2-2.1a1.6 1.6 0 0 1 2.2 0l2.8 2.7"/>',
    lock: '<rect x="4.6" y="10.6" width="14.8" height="9.6" rx="2.4"/><path d="M8 10.6V7.8a4 4 0 0 1 8 0v2.8"/><circle cx="12" cy="15.4" r="1.15"/>',
    git: '<circle cx="7.4" cy="6.6" r="2.1"/><circle cx="7.4" cy="17.4" r="2.1"/><circle cx="16.6" cy="10.4" r="2.1"/><path d="M7.4 8.7v6.6M14.7 11.7a5 5 0 0 1-5.2 3.6"/>',
    cog: '<path d="M6.4 4.6v4.2M6.4 13.2v6.2M12 4.6v7.6M12 16.6v2.8M17.6 4.6v2.8M17.6 11.2v8.2"/><path d="M4.4 11h4M10 14.4h4M15.6 9h4"/>',
    rs: '<g stroke-width="1.75"><path d="M3.4 18V6.2h3.9c2 0 3.3 1.2 3.3 3.1s-1.3 3.1-3.3 3.1H3.4"/><path d="m7.4 12.4 3.4 5.6"/><path d="M20.6 7.7c-.6-1-1.8-1.7-3.3-1.7-2 0-3.3 1.1-3.3 2.6 0 3.7 6.9 2.1 6.9 5.9 0 1.7-1.4 2.9-3.6 2.9-1.6 0-2.9-.7-3.6-1.9"/></g>',
    py: '<path d="M12 3.4c-2.6 0-4.3.6-4.3 2.6v2.1h4.5v.9H6.4c-1.9 0-3.1 1.4-3.1 3.9s1 4 2.9 4h1.5v-2.5c0-1.9 1.5-3.2 3.4-3.2h3.6c1.7 0 2.9-1.2 2.9-2.9V6c0-1.8-1.4-2.6-3.3-2.6Z"/><circle cx="9.7" cy="6" r=".95" fill="currentColor" stroke="none"/><path d="M12 20.6c2.6 0 4.3-.6 4.3-2.6v-2.1h-4.5v-.9h5.8c1.9 0 3.1-1.4 3.1-3.9s-1-4-2.9-4h-1.5v2.5c0 1.9-1.5 3.2-3.4 3.2H9.3c-1.7 0-2.9 1.2-2.9 2.9V18c0 1.8 1.4 2.6 3.3 2.6Z"/><circle cx="14.3" cy="18" r=".95" fill="currentColor" stroke="none"/>',
    png: '<rect x="3" y="4.8" width="18" height="14.4" rx="2.4"/><circle cx="8.6" cy="10" r="1.5"/><path d="m3.4 17.4 4.8-4.6a1.6 1.6 0 0 1 2.2 0l3.2 3.1M13.4 15l2.2-2.1a1.6 1.6 0 0 1 2.2 0l2.8 2.7"/>',
    webp: '<rect x="3" y="4.8" width="18" height="14.4" rx="2.4"/><circle cx="8.6" cy="10" r="1.5"/><path d="m3.4 17.4 4.8-4.6a1.6 1.6 0 0 1 2.2 0l3.2 3.1M13.4 15l2.2-2.1a1.6 1.6 0 0 1 2.2 0l2.8 2.7"/>',
    yml: '<g stroke-width="1.6"><path d="M3.5 6h9"/><path d="M7.5 12h13"/><path d="M7.5 18h9"/><path d="M3.5 12h.01"/><path d="M3.5 18h.01"/></g>',
  };

  const BY_EXT = {
    js: "js", mjs: "js", cjs: "js", jsx: "js",
    ts: "ts", tsx: "ts",
    json: "json", jsonc: "json",
    css: "css", scss: "css", sass: "css", less: "css",
    html: "html", htm: "html", vue: "html", svelte: "html",
    md: "md", markdown: "md", mdx: "md", txt: "text", log: "text",
    rs: "rust", toml: "cog",
    sh: "terminal", bash: "terminal", zsh: "terminal", fish: "terminal",
    ps1: "terminal", psm1: "terminal", bat: "terminal", cmd: "terminal",
    py: "python", pyw: "python",
    png: "image", jpg: "image", jpeg: "image", gif: "image",
    webp: "image", svg: "image", ico: "image", bmp: "image",
    lock: "lock", env: "lock", key: "lock", pem: "lock",
    yml: "yml", yaml: "yml", ini: "cog", conf: "cog", cfg: "cog"
  };

  const BY_NAME = {
    ".gitignore": "git", ".gitattributes": "git", ".git": "git",
    "package.json": "json", "package-lock.json": "lock", "tsconfig.json": "ts",
    "cargo.toml": "rust", "cargo.lock": "lock",
    "tauri.conf.json": "cog", ".env": "lock", "dockerfile": "cog",
    "readme.md": "md", "license": "md"
  };

  function forFile(name) {
    if (!name) return "file";
    const lower = String(name).toLowerCase();
    if (BY_NAME[lower]) return BY_NAME[lower];
    const dot = lower.lastIndexOf(".");
    if (dot < 0) return "file";
    return BY_EXT[lower.slice(dot + 1)] || "file-code";
  }

  function svg(name, size, cls) {
    const body = I[name];
    if (!body) return "";
    const s = size || SIZE;
    return (
      '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '"' +
      (cls ? ' class="' + cls + '"' : "") +
      ' fill="none" stroke="currentColor" stroke-width="1.4"' +
      ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' +
      ' focusable="false">' + body + "</svg>"
    );
  }

  function render(root) {
    const scope = root || document;
    const nodes = scope.querySelectorAll
      ? scope.querySelectorAll("[data-icon]")
      : [];

    nodes.forEach(function (el) {
      const name = el.getAttribute("data-icon");
      if (!name) return;
      if (el.getAttribute("data-icon-done") === name) return;

      const size = Number(el.getAttribute("data-size")) || SIZE;
      const markup = svg(name, size);
      if (!markup) return;

      el.innerHTML = markup;
      el.setAttribute("data-icon-done", name);
      if (!el.classList.contains("ic")) el.classList.add("ic");
    });
  }

  function set(el, name) {
    if (!el) return;
    el.setAttribute("data-icon", name);
    el.removeAttribute("data-icon-done");
    render(el.parentNode || document);
  }

  window.Icons = { svg: svg, render: render, set: set, forFile: forFile, list: I };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { render(document); });
  } else {
    render(document);
  }

  if (window.MutationObserver) {
    const SKIP = ".monaco-editor, .output-content, #file-tree, #gs-results";
    new MutationObserver(function (records) {
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        const host = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        if (host && host.closest && host.closest(SKIP)) continue;
        if (r.type === "attributes" && r.target.hasAttribute("data-icon")) {
          render(r.target.parentNode || document);
        }
        for (let j = 0; j < r.addedNodes.length; j++) {
          const n = r.addedNodes[j];
          if (n.nodeType !== 1) continue;
          if (n.hasAttribute && n.hasAttribute("data-icon")) render(n.parentNode);
          else render(n);
        }
      }
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-icon"]
    });
  }
})();
