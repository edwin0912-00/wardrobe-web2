/* WARDROBE — 4D Rack Garment Catalog & User Sync Normalization (ESM)
 * Single source of truth for studio garments, material physics/PBR profiles,
 * hardened URL allowlisting, and rail distribution across Tier-0 & Tier-1.
 */

export const RAIL_MIN_X = 0.435;
export const RAIL_MAX_X = 0.672;
export const MAX_USER_GARMENTS = 3;
export const MAX_RACK_GARMENTS = 6;

export const MATERIAL_PROFILES = Object.freeze({
  wool: Object.freeze({
    physics: Object.freeze({ bendCompliance: 0.0045, massKg: 1.25, drag: 1.65 }),
    pbr: Object.freeze({
      sheen: 0.55,
      sheenColor: '#d9cfc2',
      sheenRoughness: 0.78,
      roughness: 0.84,
      clearcoat: 0.0,
      clearcoatRoughness: 0.5
    })
  }),
  silk: Object.freeze({
    physics: Object.freeze({ bendCompliance: 0.032, massKg: 0.45, drag: 2.85 }),
    pbr: Object.freeze({
      sheen: 0.78,
      sheenColor: '#6d7382',
      sheenRoughness: 0.38,
      roughness: 0.34,
      clearcoat: 0.22,
      clearcoatRoughness: 0.35
    })
  }),
  cotton: Object.freeze({
    physics: Object.freeze({ bendCompliance: 0.0095, massKg: 0.72, drag: 1.95 }),
    pbr: Object.freeze({
      sheen: 0.28,
      sheenColor: '#faf6ee',
      sheenRoughness: 0.82,
      roughness: 0.78,
      clearcoat: 0.0,
      clearcoatRoughness: 0.6
    })
  }),
  leather: Object.freeze({
    physics: Object.freeze({ bendCompliance: 0.0008, massKg: 1.65, drag: 1.20 }),
    pbr: Object.freeze({
      sheen: 0.18,
      sheenColor: '#6b5347',
      sheenRoughness: 0.52,
      roughness: 0.48,
      clearcoat: 0.26,
      clearcoatRoughness: 0.42
    })
  }),
  cashmere: Object.freeze({
    physics: Object.freeze({ bendCompliance: 0.0055, massKg: 1.05, drag: 1.80 }),
    pbr: Object.freeze({
      sheen: 0.85,
      sheenColor: '#8e9299',
      sheenRoughness: 0.88,
      roughness: 0.92,
      clearcoat: 0.0,
      clearcoatRoughness: 0.7
    })
  })
});

export const STUDIO_GARMENTS = Object.freeze([
  Object.freeze({
    id: 'blazer',
    title: 'Double-Breasted Wool Coat',
    subtitle: 'Taupe brushed wool · tailored drape',
    material: 'wool',
    cutoutUrl: './assets/studio-blazer.png',
    demoUrl: '../demo/garment-blazer.jpg',
    glbUrl: null,
    railNormX: 0.440,
    widthRatio: 0.102,
    heightRatio: 0.430,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.wool.physics,
    pbr: MATERIAL_PROFILES.wool.pbr
  }),
  Object.freeze({
    id: 'dress',
    title: 'Obsidian Silk Slip Dress',
    subtitle: 'Liquid bias-cut silk · soft sheen',
    material: 'silk',
    cutoutUrl: './assets/studio-dress.png',
    demoUrl: '../demo/garment-dress.jpg',
    glbUrl: null,
    railNormX: 0.502,
    widthRatio: 0.072,
    heightRatio: 0.515,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.silk.physics,
    pbr: MATERIAL_PROFILES.silk.pbr
  }),
  Object.freeze({
    id: 'overshirt',
    title: 'Raw-Milk Poplin Overshirt',
    subtitle: 'Crisp organic cotton · clean fold',
    material: 'cotton',
    cutoutUrl: './assets/studio-overshirt.png',
    demoUrl: '../demo/garment-overshirt.jpg',
    glbUrl: null,
    railNormX: 0.558,
    widthRatio: 0.098,
    heightRatio: 0.365,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cotton.physics,
    pbr: MATERIAL_PROFILES.cotton.pbr
  }),
  Object.freeze({
    id: 'jacket',
    title: 'Espresso Calfskin Jacket',
    subtitle: 'Full-grain matte leather · structured',
    material: 'leather',
    cutoutUrl: './assets/studio-jacket.png',
    demoUrl: '../demo/garment-jacket.jpg',
    glbUrl: null,
    railNormX: 0.614,
    widthRatio: 0.098,
    heightRatio: 0.340,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.leather.physics,
    pbr: MATERIAL_PROFILES.leather.pbr
  }),
  Object.freeze({
    id: 'knit',
    title: 'Graphite Cashmere Knit',
    subtitle: 'Heavy brushed cashmere · plush sway',
    material: 'cashmere',
    cutoutUrl: './assets/studio-knit.png',
    demoUrl: '../demo/garment-knit.jpg',
    glbUrl: null,
    railNormX: 0.668,
    widthRatio: 0.098,
    heightRatio: 0.345,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cashmere.physics,
    pbr: MATERIAL_PROFILES.cashmere.pbr
  })
]);

const FORBIDDEN_CHARS_RE = /[\s\u0000-\u001f\u007f\\]|%(?:2e|2f|5c)/i;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|avif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_BLOB_RE = /^blob:(https?:\/\/[^/\s]+)\/[A-Za-z0-9._-]+$/i;
const WHITELISTED_STUDIO_ASSET_RE = /^\.\/assets\/studio-[a-z0-9-]+\.png(?:\?[A-Za-z0-9._=&-]+)?$/;
const WHITELISTED_DEMO_REL_RE = /^\.\.\/demo\/garment-[a-z0-9-]+\.jpg(?:\?[A-Za-z0-9._=&-]+)?$/;
const WHITELISTED_ABS_PREVIEW_RE =
  /^\/(?:(?:b\/demo\/[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|avif)|b\/rack\/assets\/[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|avif)|api\/profile\/media\/[A-Za-z0-9._/-]+\.(?:png|jpe?g|webp|avif))(?:\?[A-Za-z0-9._=&-]+)?|api\/runs\/[A-Za-z0-9._-]+\/garments\/\d+(?:\?preview=1)?)$/i;

export function isSafeGarmentUrl(url) {
  if (typeof url !== 'string' || !url.length) return false;
  if (FORBIDDEN_CHARS_RE.test(url)) return false;

  if (WHITELISTED_DEMO_REL_RE.test(url)) {
    return true;
  }

  if (url.includes('..')) return false;

  if (/^data:/i.test(url)) {
    return SAFE_DATA_IMAGE_RE.test(url);
  }

  if (/^blob:/i.test(url)) {
    const match = SAFE_BLOB_RE.exec(url);
    if (!match) return false;
    const origin =
      typeof globalThis !== 'undefined' &&
      globalThis.location &&
      typeof globalThis.location.origin === 'string' &&
      /^https?:\/\//i.test(globalThis.location.origin)
        ? globalThis.location.origin
        : null;
    if (origin && match[1] !== origin) return false;
    return true;
  }

  if (WHITELISTED_STUDIO_ASSET_RE.test(url)) return true;
  if (WHITELISTED_ABS_PREVIEW_RE.test(url)) return true;

  return false;
}

export function normalizeUserGarments(rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) return [];

  const normalized = [];
  const seenIds = new Set();

  for (let i = 0; i < rawItems.length && normalized.length < MAX_USER_GARMENTS; i++) {
    const raw = rawItems[i];
    if (!raw || typeof raw !== 'object') continue;
    if (raw.fromStudioRack) continue;

    const previewUrl = typeof raw.previewUrl === 'string' ? raw.previewUrl : '';
    if (!isSafeGarmentUrl(previewUrl)) continue;

    const id =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `user-garment-${normalized.length + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const title =
      typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim()
        : `Your garment ${normalized.length + 1}`;

    normalized.push({
      id,
      title,
      subtitle: 'Your uploaded piece · studio cotton drape',
      material: 'cotton',
      cutoutUrl: previewUrl,
      previewUrl,
      demoUrl: null,
      glbUrl: null,
      railNormX: 0.5,
      widthRatio: 0.096,
      heightRatio: 0.385,
      isUserUpload: true,
      needsMatting: true,
      physics: { ...MATERIAL_PROFILES.cotton.physics },
      pbr: { ...MATERIAL_PROFILES.cotton.pbr }
    });
  }

  return normalized;
}

export function resolveRackGarments(userItems = []) {
  const userList = normalizeUserGarments(userItems);
  const usedIds = new Set(userList.map((g) => g.id));
  const studioPool = STUDIO_GARMENTS.filter((g) => !usedIds.has(g.id)).map((g) => ({
    ...g,
    physics: { ...g.physics },
    pbr: { ...g.pbr }
  }));

  const targetCount = userList.length > 0 ? MAX_RACK_GARMENTS : STUDIO_GARMENTS.length;
  const combined = [...userList, ...studioPool].slice(0, targetCount);
  const count = combined.length;

  return combined.map((garment, idx) => {
    const railNormX =
      count <= 1
        ? +((RAIL_MIN_X + RAIL_MAX_X) / 2).toFixed(4)
        : +(RAIL_MIN_X + ((RAIL_MAX_X - RAIL_MIN_X) * idx) / (count - 1)).toFixed(4);
    return { ...garment, railNormX };
  });
}
