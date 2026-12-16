// 키오스크에 쓰는 그림 (직접 그린 SVG). 사진이나 상표 그림은 쓰지 않는다.
const svg = (inner) => `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${inner}</svg>`;
const ice = (x, y, r = -12) => `<rect x="${x}" y="${y}" width="8" height="8" rx="2" fill="#fff" opacity=".55" transform="rotate(${r} ${x + 4} ${y + 4})"/>`;

// 음료 컵
function iceCup(color, whip = false) {
  return svg(`
    <path d="M17 15h30l-4 43H21z" fill="#eef4f7" stroke="#b8c6cc" stroke-width="2" stroke-linejoin="round"/>
    <path d="M18.4 24h27.2l-3.3 34H21.7z" fill="${color}"/>
    ${ice(23, 28)}${ice(33, 31, 18)}${ice(26, 41, 8)}
    <path d="M22 18l3 36" stroke="#fff" stroke-width="2" opacity=".6"/>
    ${whip ? '<path d="M16 15c0-10 32-10 32 0z" fill="#fffdf7" stroke="#e2d8c8" stroke-width="2"/><path d="M38 2l-4 13" stroke="#e85a5a" stroke-width="3"/>'
    : '<rect x="14" y="11" width="36" height="5" rx="2.5" fill="#dfe7ea" stroke="#b8c6cc" stroke-width="1.5"/>'}`);
}
function hotMug(color, foam = null) {
  return svg(`
    <path d="M41 8c2 3-2 4 0 7M33 6c2 3-2 4 0 7M25 8c2 3-2 4 0 7" fill="none" stroke="#c9c3bb" stroke-width="2" stroke-linecap="round"/>
    <path d="M46 27h4a7 7 0 0 1 0 14h-4" fill="none" stroke="#d8ccbb" stroke-width="5"/>
    <path d="M12 21h34v24a12 12 0 0 1-12 12H24a12 12 0 0 1-12-12z" fill="#efe6d8" stroke="#cdbfac" stroke-width="2"/>
    <ellipse cx="29" cy="21" rx="17" ry="4.5" fill="${color}" stroke="#cdbfac" stroke-width="2"/>
    ${foam ? `<ellipse cx="29" cy="21" rx="10" ry="2.6" fill="${foam}"/>` : ''}`);
}
function shotCup() {
  return svg(`
    <path d="M44 34h3a5 5 0 0 1 0 10h-3" fill="none" stroke="#e5ddd2" stroke-width="4"/>
    <path d="M18 30h27v10a9 9 0 0 1-9 9h-9a9 9 0 0 1-9-9z" fill="#fff" stroke="#cfc6ba" stroke-width="2"/>
    <ellipse cx="31.5" cy="30" rx="13.5" ry="3.5" fill="#5a3115"/>
    <ellipse cx="31" cy="53" rx="20" ry="4" fill="#efe9e1" stroke="#d6cdc0" stroke-width="2"/>`);
}

const ICONS = {
  none: () => svg('<circle cx="32" cy="32" r="18" fill="#eee"/>'),
  tumbler: () => svg(`<rect x="21" y="13" width="22" height="44" rx="6" fill="#6e9fc4"/><rect x="20" y="8" width="24" height="9" rx="3" fill="#2f4f6a"/>
    <rect x="25" y="26" width="14" height="14" rx="7" fill="#fff" opacity=".85"/><path d="M29 33l2.5 2.5L36 30" stroke="#6e9fc4" stroke-width="2.5" fill="none"/>`),
  light: () => svg(`<path d="M12 23h30v22a11 11 0 0 1-11 11h-8a11 11 0 0 1-11-11z" fill="#efe6d8" stroke="#cdbfac" stroke-width="2"/>
    <ellipse cx="27" cy="23" rx="15" ry="4" fill="#a7774f"/><path d="M50 8c-6 8-9 12-9 16a9 9 0 0 0 18 0c0-4-3-8-9-16z" fill="#6ab7f0"/>`),
  shot1: () => svg(`<path d="M21 18h20l-3 36H24z" fill="#fff" stroke="#b8b0a6" stroke-width="2"/><path d="M22.7 32h16.6l-1.8 22H24.5z" fill="#5a3115"/>
    <circle cx="48" cy="16" r="9" fill="#ff9f00"/><path d="M48 11v10M43 16h10" stroke="#fff" stroke-width="3"/>`),
  shot2: () => svg(`<path d="M8 20h17l-2.5 34h-12z" fill="#fff" stroke="#b8b0a6" stroke-width="2"/><path d="M9.5 32h14l-1.6 22H11z" fill="#5a3115"/>
    <path d="M30 20h17l-2.5 34h-12z" fill="#fff" stroke="#b8b0a6" stroke-width="2"/><path d="M31.5 32h14l-1.6 22H33z" fill="#5a3115"/>
    <circle cx="52" cy="14" r="9" fill="#ff9f00"/><path d="M52 9v10M47 14h10" stroke="#fff" stroke-width="3"/>`),
  stevia: () => svg(`<rect x="14" y="16" width="26" height="38" rx="3" fill="#e9f6e4" stroke="#7cb36b" stroke-width="2"/><path d="M14 22h26" stroke="#7cb36b" stroke-width="2" stroke-dasharray="3 2"/>
    <path d="M27 44c-8-1-9-11-2-15 6 4 8 12 2 15z" fill="#5fae4b"/><path d="M27 44l-2-13" stroke="#3e7d30" stroke-width="1.5"/>
    <path d="M46 20c8 0 10 9 4 13-7-2-8-9-4-13z" fill="#5fae4b"/>`),
  condensed: () => svg(`<rect x="15" y="18" width="34" height="36" rx="4" fill="#d8dde2" stroke="#9aa3ab" stroke-width="2"/><ellipse cx="32" cy="18" rx="17" ry="4" fill="#eef1f3" stroke="#9aa3ab" stroke-width="2"/>
    <rect x="15" y="28" width="34" height="16" fill="#2f7ec2"/><path d="M22 36c4-5 8 5 12 0s8 5 10 0" stroke="#fff" stroke-width="3" fill="none"/>
    <path d="M30 14c0-6 4-8 4-8s4 2 4 8a4 4 0 0 1-8 0z" fill="#fffdf2" stroke="#e8dfc4" stroke-width="1.5"/>`),
  vanilla: () => svg(`<path d="M28 6h8v6h7v4H28z" fill="#555"/><rect x="29" y="15" width="6" height="7" fill="#777"/>
    <path d="M22 22h20v30a4 4 0 0 1-4 4H26a4 4 0 0 1-4-4z" fill="#f6e7b9" stroke="#c9b16f" stroke-width="2"/><rect x="22" y="32" width="20" height="12" fill="#fff"/>
    <path d="M27 38c2-3 3 3 5 0s3 3 5 0" stroke="#c9a23f" stroke-width="2" fill="none"/>`),
  lesssweet: () => svg(`<rect x="12" y="26" width="16" height="16" rx="2" fill="#fff" stroke="#c7c7c7" stroke-width="2"/><rect x="26" y="34" width="16" height="16" rx="2" fill="#fff" stroke="#c7c7c7" stroke-width="2"/>
    <circle cx="48" cy="18" r="9" fill="#3d7fd9"/><path d="M43 18h10" stroke="#fff" stroke-width="3"/>`),
  oat: () => svg(`<path d="M20 18l6-8h12l6 8v38H20z" fill="#f1e3c6" stroke="#bfa274" stroke-width="2"/><path d="M20 18h24" stroke="#bfa274" stroke-width="2"/>
    <path d="M32 50V30M32 34c-5-2-5-6-5-6s5 0 5 6M32 34c5-2 5-6 5-6s-5 0-5 6M32 42c-5-2-5-6-5-6s5 0 5 6M32 42c5-2 5-6 5-6s-5 0-5 6" stroke="#b2873c" stroke-width="2" fill="#d9b46a"/>`),
  soy: () => svg(`<path d="M20 18l6-8h12l6 8v38H20z" fill="#eef5df" stroke="#8fae5a" stroke-width="2"/><path d="M20 18h24" stroke="#8fae5a" stroke-width="2"/>
    <ellipse cx="28" cy="38" rx="5" ry="6" fill="#d4c06b"/><ellipse cx="37" cy="40" rx="5" ry="6" fill="#d4c06b"/><path d="M26 30c6-6 12-2 14 2" stroke="#6f9a3a" stroke-width="2" fill="none"/>`),
  ice_less: () => svg(`<rect x="22" y="22" width="20" height="20" rx="4" fill="#d9f0fb" stroke="#8cc7e3" stroke-width="2"/><path d="M27 27l5 2" stroke="#fff" stroke-width="2.5"/>
    <circle cx="50" cy="14" r="9" fill="#3d7fd9"/><path d="M45 14h10" stroke="#fff" stroke-width="3"/>`),
  ice_more: () => svg(`<rect x="8" y="30" width="16" height="16" rx="3" fill="#d9f0fb" stroke="#8cc7e3" stroke-width="2"/><rect x="24" y="22" width="16" height="16" rx="3" fill="#d9f0fb" stroke="#8cc7e3" stroke-width="2"/>
    <rect x="28" y="38" width="16" height="16" rx="3" fill="#d9f0fb" stroke="#8cc7e3" stroke-width="2"/><circle cx="52" cy="14" r="9" fill="#ff9f00"/><path d="M52 9v10M47 14h10" stroke="#fff" stroke-width="3"/>`),
  whip: () => svg(`<path d="M14 36h36l-4 20H18z" fill="#eef4f7" stroke="#b8c6cc" stroke-width="2"/>
    <path d="M14 36c-2-8 6-10 8-8 0-8 10-10 12-4 4-6 14-2 10 4 6 0 8 8 4 8z" fill="#fffdf7" stroke="#e2d8c8" stroke-width="2"/>`),
  drizzle: () => svg(`<path d="M14 36h36l-4 20H18z" fill="#eef4f7" stroke="#b8c6cc" stroke-width="2"/><path d="M14 36c-2-8 6-10 8-8 0-8 10-10 12-4 4-6 14-2 10 4 6 0 8 8 4 8z" fill="#fffdf7" stroke="#e2d8c8" stroke-width="2"/>
    <path d="M18 30c6 4 8-6 14-2s8-4 14 0" stroke="#6b3e26" stroke-width="3" fill="none"/>`),
  honey: () => svg(`<path d="M18 26h28v24a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6z" fill="#f6b72c" stroke="#c98a10" stroke-width="2"/><rect x="16" y="20" width="32" height="7" rx="2" fill="#c98a10"/>
    <path d="M40 8l-6 22" stroke="#8a5a2b" stroke-width="3"/><ellipse cx="33" cy="32" rx="4" ry="5" fill="#8a5a2b"/><path d="M24 36c2 3 0 6 0 6" stroke="#fff" stroke-width="2" opacity=".7"/>`),
  straw: () => svg(`<path d="M18 58L44 6" stroke="#e85a5a" stroke-width="7" stroke-linecap="round"/><path d="M22 50l4 2M27 40l4 2M32 30l4 2M37 20l4 2" stroke="#fff" stroke-width="3"/>
    <path d="M46 30l10 26" stroke="#c9a46b" stroke-width="4" stroke-linecap="round"/>`),
  carrier: () => svg(`<path d="M8 40h48l-4 16H12z" fill="#c79a63" stroke="#9b7240" stroke-width="2"/><path d="M14 40c0-6 6-6 6 0M44 40c0-6 6-6 6 0" stroke="#9b7240" stroke-width="2" fill="none"/>
    <path d="M17 18h14l-2 22H19z" fill="#eef4f7" stroke="#b8c6cc" stroke-width="2"/><path d="M33 18h14l-2 22H35z" fill="#eef4f7" stroke="#b8c6cc" stroke-width="2"/>
    <path d="M18 26h12l-1.5 14h-9zM34 26h12l-1.5 14h-9z" fill="#7b4a2c"/>`),
  self: () => svg(`<path d="M14 24h36l-3 32H17z" fill="#7cb36b" stroke="#4f8a40" stroke-width="2"/><path d="M24 24c0-12 16-12 16 0" stroke="#4f8a40" stroke-width="3" fill="none"/>
    <path d="M32 46c-8-5-8-12-3-12 2 0 3 2 3 2s1-2 3-2c5 0 5 7-3 12z" fill="#fff"/>`),
  discount: (color = '#e8424f') => svg(`<rect x="6" y="14" width="52" height="36" rx="6" fill="${color}"/><rect x="6" y="22" width="52" height="7" fill="#000" opacity=".2"/>
    <circle cx="44" cy="40" r="8" fill="#fff"/><text x="44" y="44.5" text-anchor="middle" font-size="12" font-weight="900" fill="${color}" font-family="sans-serif">%</text>`),
  card: () => svg(`<rect x="6" y="14" width="52" height="36" rx="6" fill="#2f6fd0"/><rect x="13" y="22" width="11" height="9" rx="2" fill="#f2cf5b"/>
    <path d="M13 40h20M13 44h12" stroke="#fff" stroke-width="2.5" opacity=".8"/><path d="M44 26c3 2 3 8 0 10M48 23c5 4 5 12 0 16" stroke="#fff" stroke-width="2" fill="none"/>`),
  appcard: () => svg(`<rect x="16" y="4" width="32" height="56" rx="6" fill="#333"/><rect x="19" y="10" width="26" height="42" fill="#fff"/>
    <path d="M23 15h7v7h-7zM34 15h7v7h-7zM23 26h7v7h-7z" fill="#222"/><path d="M34 27h3v3h-3zM38 31h3v3h-3zM34 35h7M23 40h18M23 45h12" stroke="#222" stroke-width="2.5"/>`),
  pay: (color = '#3d7fd9') => svg(`<rect x="12" y="6" width="28" height="50" rx="6" fill="#333"/><rect x="15" y="12" width="22" height="36" rx="2" fill="${color}"/>
    <circle cx="46" cy="44" r="12" fill="#f6c343" stroke="#c99a1a" stroke-width="2"/><text x="46" y="49" text-anchor="middle" font-size="14" font-weight="900" fill="#8a6000" font-family="sans-serif">₩</text>`),
  giftcon: () => svg(`<path d="M6 18h52v10a4 4 0 0 0 0 8v10H6V36a4 4 0 0 0 0-8z" fill="#ff8a00"/><path d="M22 18v28" stroke="#fff" stroke-width="2" stroke-dasharray="3 3"/>
    <path d="M30 26v12M33 26v12M37 26v12M40 26v12M44 26v12M47 26v12" stroke="#fff" stroke-width="2"/>`),
  prepaid: (color = '#6b4226') => svg(`<rect x="6" y="14" width="52" height="36" rx="6" fill="${color}"/><circle cx="20" cy="32" r="9" fill="#f6c343"/>
    <text x="20" y="36.5" text-anchor="middle" font-size="12" font-weight="900" fill="#8a6000" font-family="sans-serif">₩</text><path d="M34 28h16M34 36h10" stroke="#fff" stroke-width="3" opacity=".8"/>`),
  cup_ice: (c = '#4a2a1a') => iceCup(c),
  cup_frappe: (c = '#f3b6c6') => iceCup(c, true),
  cup_hot: (c = '#4a2a1a') => hotMug(c),
  cup_latte: (c = '#c89a6a') => hotMug(c, '#f6eadb'),
  cup_shot: () => shotCup(),
};

export function art(key, color) { return (ICONS[key] || ICONS.none)(color); }
