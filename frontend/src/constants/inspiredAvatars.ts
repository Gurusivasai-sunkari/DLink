/**
 * Minimalist, copyright-safe inline SVG avatars for the "Inspired" category.
 * Encoded as lightweight data URIs so they render crisply at any size
 * (24px reaction stacks to 64px+ profile views) with zero external network calls.
 */

function toSvgDataUrl(svg: string): string {
  const compact = svg.replace(/\s+/g, ' ').trim();
  return `data:image/svg+xml;utf8,${encodeURIComponent(compact)}`;
}

const INSPIRED_SVGS: Record<string, string> = {
  // Red/blue masked web-hero vibe
  avatar_41: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="50" fill="#1E293B"/>
    <path d="M18 100 C20 78, 32 70, 50 70 C68 70, 80 78, 82 100 Z" fill="#1D4ED8"/>
    <path d="M36 72 L50 86 L64 72 L60 100 L40 100 Z" fill="#DC2626"/>
    <ellipse cx="50" cy="46" rx="22" ry="26" fill="#DC2626"/>
    <path d="M50 20 L50 72 M28 46 L72 46 M34 29 L66 63 M66 29 L34 63" stroke="#991B1B" stroke-width="1.3" opacity="0.55"/>
    <ellipse cx="50" cy="46" rx="13" ry="16" fill="none" stroke="#991B1B" stroke-width="1.1" opacity="0.45"/>
    <path d="M33 44 C36 37, 45 38, 47 46 C43 49, 36 49, 33 44 Z" fill="#FFFFFF" stroke="#0F172A" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M67 44 C64 37, 55 38, 53 46 C57 49, 64 49, 67 44 Z" fill="#FFFFFF" stroke="#0F172A" stroke-width="2.6" stroke-linejoin="round"/>
  </svg>`,

  // Red/gold futuristic armor helmet vibe
  avatar_42: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="50" fill="#27272A"/>
    <path d="M20 100 C22 79, 34 72, 50 72 C66 72, 78 79, 80 100 Z" fill="#B91C1C"/>
    <circle cx="50" cy="86" r="7" fill="#0F172A"/>
    <circle cx="50" cy="86" r="4.5" fill="#67E8F9"/>
    <path d="M28 40 C28 24, 38 16, 50 16 C62 16, 72 24, 72 40 L70 60 C68 68, 60 73, 50 73 C40 73, 32 68, 30 60 Z" fill="#B91C1C"/>
    <path d="M34 33 L42 29 L46 21 L54 21 L58 29 L66 33 L64 56 L58 67 L42 67 L36 56 Z" fill="#F59E0B"/>
    <rect x="37" y="42" width="10" height="4" rx="2" fill="#E0F2FE" transform="rotate(6 42 44)"/>
    <rect x="53" y="42" width="10" height="4" rx="2" fill="#E0F2FE" transform="rotate(-6 58 44)"/>
    <path d="M43 59 L57 59" stroke="#78350F" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`,

  // Green sci-fi watch/alien-hero vibe
  avatar_43: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="50" fill="#ECFDF5"/>
    <path d="M18 100 C20 79, 32 72, 50 72 C68 72, 80 79, 82 100 Z" fill="#18181B"/>
    <path d="M42 72 L58 72 L56 100 L44 100 Z" fill="#FFFFFF"/>
    <circle cx="50" cy="46" r="24" fill="#18181B"/>
    <circle cx="50" cy="46" r="20" fill="#22C55E"/>
    <path d="M34 29 L50 46 L34 63 Z" fill="#18181B"/>
    <path d="M66 29 L50 46 L66 63 Z" fill="#18181B"/>
    <circle cx="50" cy="46" r="20" fill="none" stroke="#18181B" stroke-width="3.5"/>
    <circle cx="50" cy="46" r="4.2" fill="#DCFCE7"/>
  </svg>`,

  // Cute blue/white robotic cat vibe
  avatar_44: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="50" fill="#E0F2FE"/>
    <circle cx="50" cy="48" r="28" fill="#0EA5E9"/>
    <ellipse cx="50" cy="53" rx="22" ry="20" fill="#FFFFFF"/>
    <rect x="26" y="70" width="48" height="7" rx="3.5" fill="#DC2626"/>
    <circle cx="50" cy="77" r="6" fill="#FACC15" stroke="#B45309" stroke-width="1.2"/>
    <line x1="45" y1="77" x2="55" y2="77" stroke="#B45309" stroke-width="1.1"/>
    <ellipse cx="43" cy="39" rx="5.5" ry="7" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.8"/>
    <ellipse cx="57" cy="39" rx="5.5" ry="7" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.8"/>
    <circle cx="44.5" cy="40" r="2.2" fill="#0F172A"/>
    <circle cx="55.5" cy="40" r="2.2" fill="#0F172A"/>
    <circle cx="50" cy="47" r="3.8" fill="#DC2626"/>
    <path d="M50 51 L50 61 M37 57 C41 63, 59 63, 63 57" stroke="#0F172A" stroke-width="1.8" stroke-linecap="round" fill="none"/>
    <path d="M31 50 L40 52 M30 55 L40 55 M69 50 L60 52 M70 55 L60 55" stroke="#334155" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`,

  // Cheerful pink/purple bob-cut anime-inspired vibe
  avatar_45: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="50" fill="#FDF2F8"/>
    <path d="M18 100 C22 79, 34 73, 50 73 C66 73, 78 79, 82 100 Z" fill="#6D28D9"/>
    <path d="M40 73 L50 83 L60 73" fill="#FDE68A" opacity="0.9"/>
    <path d="M22 50 C22 28, 34 18, 50 18 C66 18, 78 28, 78 50 L77 68 C72 64, 68 62, 65 62 L35 62 C32 62, 28 64, 23 68 Z" fill="#EC4899"/>
    <ellipse cx="50" cy="50" rx="19" ry="20" fill="#FDE2CF"/>
    <path d="M31 44 C33 31, 41 26, 50 26 C59 26, 67 31, 69 44 C64 38, 58 37, 50 39 C43 37, 36 38, 31 44 Z" fill="#DB2777"/>
    <circle cx="42" cy="50" r="2.6" fill="#1E1B4B"/>
    <circle cx="58" cy="50" r="2.6" fill="#1E1B4B"/>
    <circle cx="37" cy="55" r="2.8" fill="#F9A8D4" opacity="0.7"/>
    <circle cx="63" cy="55" r="2.8" fill="#F9A8D4" opacity="0.7"/>
    <path d="M45 58 C47.5 61.5, 52.5 61.5, 55 58" stroke="#9D174D" stroke-width="2" stroke-linecap="round" fill="none"/>
  </svg>`,

  // Fun chubby mustache hero vibe
  avatar_46: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="50" fill="#FEF3C7"/>
    <path d="M18 100 C20 79, 32 72, 50 72 C68 72, 80 79, 82 100 Z" fill="#DC2626"/>
    <path d="M32 74 L40 74 L41 100 L30 100 Z M60 74 L68 74 L70 100 L59 100 Z" fill="#1D4ED8"/>
    <circle cx="36" cy="84" r="3" fill="#FACC15"/>
    <circle cx="64" cy="84" r="3" fill="#FACC15"/>
    <ellipse cx="50" cy="51" rx="22" ry="20" fill="#FCD6BC"/>
    <path d="M26 39 C26 23, 37 16, 50 16 C63 16, 74 23, 74 39 Z" fill="#DC2626"/>
    <path d="M24 39 C34 34, 66 34, 76 39 L74 43 C64 39, 36 39, 26 43 Z" fill="#B91C1C"/>
    <circle cx="50" cy="27" r="7" fill="#FFFFFF"/>
    <polygon points="50,22 52,27 50,32 48,27" fill="#DC2626"/>
    <circle cx="42" cy="49" r="2.6" fill="#1E293B"/>
    <circle cx="58" cy="49" r="2.6" fill="#1E293B"/>
    <ellipse cx="50" cy="53.5" rx="5.2" ry="3.8" fill="#F5B796"/>
    <path d="M35 58 C38 62, 44 62, 50 58 C56 62, 62 62, 65 58 C64 65, 55 66, 50 61 C45 66, 36 65, 35 58 Z" fill="#3E2723"/>
  </svg>`,
};

export function getInspiredAvatarUrl(avatarId: string): string | null {
  const svg = INSPIRED_SVGS[avatarId];
  return svg ? toSvgDataUrl(svg) : null;
}
