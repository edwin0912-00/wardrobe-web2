/* WARDROBE — 4D Rack Garment Catalog & User Sync Normalization (ESM)
 * Single source of truth for studio garments, category-aware physical mounting,
 * material physics/PBR profiles, hardened URL/GLB allowlisting, and rail
 * distribution across Tier-0 & Tier-1.
 */

export const RAIL_MIN_X = 0.435;
export const RAIL_MAX_X = 0.672;
export const MAX_USER_GARMENTS = 5;
export const MAX_RACK_GARMENTS = 6;

export const GARMENT_CATEGORIES = Object.freeze([
  'top',
  'outerwear',
  'dress',
  'bottom',
  'headwear',
  'accessory',
  'footwear'
]);

export const CATEGORY_MOUNT_TYPE = Object.freeze({
  top: 'hanger',
  outerwear: 'hanger',
  dress: 'hanger',
  bottom: 'hanger',
  headwear: 'shelf',
  accessory: 'shelf',
  footwear: 'plinth'
});

// Physical real-world target & cap dimensions (meters) per garment category.
// Headwear & accessories stay compact (<= 0.28m / <= 0.34m) on the upper shelf;
// footwear rests compactly on the floor plinth.
export const CATEGORY_DIMENSIONS = Object.freeze({
  top: Object.freeze({
    targetHeight: 0.74,
    minHeight: 0.68,
    maxHeight: 0.90,
    maxWidth: 0.62,
    maxDepth: 0.34,
    tier0HeightRatio: 0.365,
    tier0WidthRatio: 0.098
  }),
  outerwear: Object.freeze({
    targetHeight: 0.86,
    minHeight: 0.68,
    maxHeight: 0.92,
    maxWidth: 0.64,
    maxDepth: 0.36,
    tier0HeightRatio: 0.430,
    tier0WidthRatio: 0.102
  }),
  dress: Object.freeze({
    targetHeight: 0.90,
    minHeight: 0.72,
    maxHeight: 0.92,
    maxWidth: 0.58,
    maxDepth: 0.34,
    tier0HeightRatio: 0.515,
    tier0WidthRatio: 0.072
  }),
  bottom: Object.freeze({
    targetHeight: 0.84,
    minHeight: 0.68,
    maxHeight: 0.92,
    maxWidth: 0.54,
    maxDepth: 0.30,
    tier0HeightRatio: 0.425,
    tier0WidthRatio: 0.084
  }),
  headwear: Object.freeze({
    targetHeight: 0.18,
    minHeight: 0.15,
    maxHeight: 0.24,
    maxWidth: 0.28,
    maxDepth: 0.34,
    tier0HeightRatio: 0.125,
    tier0WidthRatio: 0.056
  }),
  accessory: Object.freeze({
    targetHeight: 0.28,
    minHeight: 0.24,
    maxHeight: 0.34,
    maxWidth: 0.34,
    maxDepth: 0.28,
    tier0HeightRatio: 0.165,
    tier0WidthRatio: 0.068
  }),
  footwear: Object.freeze({
    targetHeight: 0.18,
    minHeight: 0.14,
    maxHeight: 0.22,
    maxWidth: 0.32,
    maxDepth: 0.34,
    tier0HeightRatio: 0.120,
    tier0WidthRatio: 0.068
  })
});

const MATERIAL_DRAPE_LABEL = Object.freeze({
  wool: 'tailored wool drape',
  silk: 'liquid silk drape',
  cotton: 'crisp cotton drape',
  leather: 'structured leather drape',
  cashmere: 'plush cashmere drape'
});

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
    id: 'navy-longsleeve',
    title: 'Navy Pocket Long-Sleeve',
    subtitle: 'Heavyweight cotton jersey · volumetric 3D',
    material: 'cotton',
    category: 'top',
    mountType: 'hanger',
    swatch: '#1f2839',
    cutoutUrl: './assets/studio-navy-longsleeve.png',
    demoUrl: '../demo/garment-navy-longsleeve.jpg',
    glbUrl: './assets/demo-navy-longsleeve.glb',
    railNormX: 0.435,
    widthRatio: 0.098,
    heightRatio: 0.365,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cotton.physics,
    pbr: MATERIAL_PROFILES.cotton.pbr
  }),
  Object.freeze({
    id: 'blazer',
    title: 'Double-Breasted Wool Coat',
    subtitle: 'Taupe brushed wool · tailored drape',
    material: 'wool',
    category: 'outerwear',
    mountType: 'hanger',
    cutoutUrl: './assets/studio-blazer.png',
    demoUrl: '../demo/garment-blazer.jpg',
    glbUrl: null,
    railNormX: 0.482,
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
    category: 'dress',
    mountType: 'hanger',
    cutoutUrl: './assets/studio-dress.png',
    demoUrl: '../demo/garment-dress.jpg',
    glbUrl: null,
    railNormX: 0.530,
    widthRatio: 0.072,
    heightRatio: 0.515,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.silk.physics,
    pbr: MATERIAL_PROFILES.silk.pbr
  }),
  Object.freeze({
    id: 'jacket',
    title: 'Espresso Leather Jacket',
    subtitle: 'Full-grain matte leather · structured',
    material: 'leather',
    category: 'outerwear',
    mountType: 'hanger',
    cutoutUrl: './assets/studio-jacket.png',
    demoUrl: '../demo/garment-jacket.jpg',
    glbUrl: null,
    railNormX: 0.577,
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
    category: 'top',
    mountType: 'hanger',
    cutoutUrl: './assets/studio-knit.png',
    demoUrl: '../demo/garment-knit.jpg',
    glbUrl: null,
    railNormX: 0.625,
    widthRatio: 0.098,
    heightRatio: 0.345,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cashmere.physics,
    pbr: MATERIAL_PROFILES.cashmere.pbr
  }),
  Object.freeze({
    id: 'palm-cap',
    title: 'Charcoal Palm Baseball Cap',
    subtitle: 'Structured cotton twill · volumetric 3D',
    material: 'cotton',
    category: 'headwear',
    mountType: 'shelf',
    swatch: '#3a3e42',
    cutoutUrl: './assets/studio-palm-cap.png',
    demoUrl: '../demo/garment-palm-cap.jpg',
    glbUrl: './assets/demo-palm-cap.glb',
    railNormX: 0.672,
    widthRatio: 0.056,
    heightRatio: 0.125,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cotton.physics,
    pbr: MATERIAL_PROFILES.cotton.pbr
  })
]);

export const STUDIO_ARCHIVE_GARMENTS = Object.freeze([
  Object.freeze({
    id: 'overshirt',
    title: 'Ivory Brushed Overshirt',
    subtitle: 'Brushed cotton twill · relaxed drape',
    material: 'cotton',
    category: 'top',
    mountType: 'hanger',
    swatch: '#e8e3d8',
    cutoutUrl: './assets/studio-overshirt.png',
    demoUrl: '../demo/garment-overshirt.jpg',
    glbUrl: null,
    railNormX: 0.435,
    widthRatio: 0.098,
    heightRatio: 0.375,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cotton.physics,
    pbr: MATERIAL_PROFILES.cotton.pbr
  }),
  Object.freeze({
    id: 'trench',
    title: 'Stone Gabardine Trench',
    subtitle: 'Water-repellent cotton gabardine · belted',
    material: 'cotton',
    category: 'outerwear',
    mountType: 'hanger',
    swatch: '#c6bcab',
    cutoutUrl: './assets/studio-trench.png',
    demoUrl: '../demo/garment-trench.jpg',
    glbUrl: null,
    railNormX: 0.482,
    widthRatio: 0.102,
    heightRatio: 0.455,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cotton.physics,
    pbr: MATERIAL_PROFILES.cotton.pbr
  }),
  Object.freeze({
    id: 'trousers',
    title: 'Charcoal Wool Trousers',
    subtitle: 'Pleated virgin wool · tailored drape',
    material: 'wool',
    category: 'bottom',
    mountType: 'hanger',
    swatch: '#3c3f44',
    cutoutUrl: './assets/studio-trousers.png',
    demoUrl: '../demo/garment-trousers.jpg',
    glbUrl: null,
    railNormX: 0.530,
    widthRatio: 0.084,
    heightRatio: 0.425,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.wool.physics,
    pbr: MATERIAL_PROFILES.wool.pbr
  }),
  Object.freeze({
    id: 'hoodie',
    title: 'Forest Graphic Hoodie',
    subtitle: 'Heavyweight brushed knit · soft sway',
    material: 'cashmere',
    category: 'top',
    mountType: 'hanger',
    swatch: '#1d3528',
    cutoutUrl: './assets/studio-hoodie.png',
    demoUrl: '../demo/garment-hoodie.jpg',
    glbUrl: null,
    railNormX: 0.577,
    widthRatio: 0.098,
    heightRatio: 0.365,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.cashmere.physics,
    pbr: MATERIAL_PROFILES.cashmere.pbr
  }),
  Object.freeze({
    id: 'tote',
    title: 'Espresso Leather Tote',
    subtitle: 'Full-grain calfskin · architectural carry',
    material: 'leather',
    category: 'accessory',
    mountType: 'shelf',
    swatch: '#44322a',
    cutoutUrl: './assets/studio-tote.png',
    demoUrl: '../demo/garment-tote.jpg',
    glbUrl: null,
    railNormX: 0.625,
    widthRatio: 0.068,
    heightRatio: 0.165,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.leather.physics,
    pbr: MATERIAL_PROFILES.leather.pbr
  }),
  Object.freeze({
    id: 'boots',
    title: 'Obsidian Chelsea Boots',
    subtitle: 'Polished calfskin · stacked sole',
    material: 'leather',
    category: 'footwear',
    mountType: 'plinth',
    swatch: '#1c1d1f',
    cutoutUrl: './assets/studio-boots.png',
    demoUrl: '../demo/garment-boots.jpg',
    glbUrl: null,
    railNormX: 0.672,
    widthRatio: 0.068,
    heightRatio: 0.120,
    isUserUpload: false,
    needsMatting: false,
    physics: MATERIAL_PROFILES.leather.physics,
    pbr: MATERIAL_PROFILES.leather.pbr
  })
]);

export const STUDIO_CAPSULES = Object.freeze({
  signature: STUDIO_GARMENTS,
  archive: STUDIO_ARCHIVE_GARMENTS
});

export function getCapsuleGarments(capsule = 'signature') {
  const key = typeof capsule === 'string' ? capsule.toLowerCase().trim() : 'signature';
  return STUDIO_CAPSULES[key] || STUDIO_GARMENTS;
}

const FORBIDDEN_CHARS_RE = /[\s\u0000-\u001f\u007f\\]|%(?:2e|2f|5c)/i;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|avif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_BLOB_RE = /^blob:(https?:\/\/[^/\s]+)\/[A-Za-z0-9._-]+$/i;
const WHITELISTED_STUDIO_ASSET_RE = /^\.\/assets\/studio-[a-z0-9-]+\.png(?:\?[A-Za-z0-9._=&-]+)?$/;
const WHITELISTED_DEMO_REL_RE = /^\.\.\/demo\/garment-[a-z0-9-]+\.jpg(?:\?[A-Za-z0-9._=&-]+)?$/;
const WHITELISTED_ABS_PREVIEW_RE =
  /^\/(?:(?:b\/demo\/(?:sample\/)?[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|avif)|b\/rack\/assets\/[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|avif))(?:\?[A-Za-z0-9._=&-]+)?|api\/profile\/looks\/[A-Za-z0-9._-]+\/garments\/\d+(?:\?preview=1)?|api\/runs\/[A-Za-z0-9._-]+\/garments\/\d+(?:\?preview=1)?|api\/runs\/[A-Za-z0-9._-]+\/visual-assets\/[A-Za-z0-9._-]+(?:\?preview=1)?)$/i;

const WHITELISTED_GLB_REL_RE = /^(?:\.\/)?assets\/[A-Za-z0-9._-]+\.glb(?:\?[A-Za-z0-9._=&-]+)?$/;
const WHITELISTED_GLB_ABS_RE =
  /^\/(?:b\/rack\/assets\/[A-Za-z0-9._-]+\.glb|api\/profile\/garments\/[A-Za-z0-9._-]+\/model\.glb|api\/runs\/[A-Za-z0-9._-]+\/garments\/\d+\/model\.glb)(?:\?[A-Za-z0-9._=&-]+)?$/;

export function normalizeCategory(rawCategory, hintText = '') {
  const raw = typeof rawCategory === 'string' ? rawCategory.toLowerCase().trim() : '';
  if (raw === 'top' || raw === 'tops' || raw === 'shirt' || raw === 'knit') return 'top';
  if (raw === 'outerwear' || raw === 'coat' || raw === 'jacket' || raw === 'blazer') return 'outerwear';
  if (raw === 'dress' || raw === 'one_piece' || raw === 'one-piece' || raw === 'gown') return 'dress';
  if (raw === 'bottom' || raw === 'bottoms' || raw === 'trousers' || raw === 'pants' || raw === 'skirt') return 'bottom';
  if (raw === 'headwear' || raw === 'hat' || raw === 'cap' || raw === 'beanie') return 'headwear';
  if (raw === 'accessory' || raw === 'accessories' || raw === 'bag' || raw === 'handbag' || raw === 'scarf') return 'accessory';
  if (raw === 'footwear' || raw === 'shoes' || raw === 'shoe' || raw === 'boots' || raw === 'sneakers') return 'footwear';

  const hint = String(hintText || '').toLowerCase();
  if (/\b(?:cap|hat|beanie|beret|fedora|bucket\s*hat|visor|headwear|snapback|baseball\s*cap)\b/.test(hint)) {
    return 'headwear';
  }
  if (/\b(?:shoe|shoes|boot|boots|sneaker|sneakers|loafer|loafers|heel|heels|sandal|sandals|mule|mules|footwear|trainer|trainers)\b/.test(hint)) {
    return 'footwear';
  }
  if (/\b(?:bag|handbag|tote|clutch|crossbody|backpack|belt|scarf|sunglasses|glasses|watch|jewelry|wallet|pouch|accessory)\b/.test(hint)) {
    return 'accessory';
  }
  if (/\b(?:one_piece|dress|gown|jumpsuit|slip)\b/.test(hint)) {
    return 'dress';
  }
  if (/\b(?:outerwear|coat|trench|overcoat|blazer|jacket|biker|moto|bomber|parka|peacoat)\b/.test(hint)) {
    return 'outerwear';
  }
  if (/\b(?:bottom|trouser|trousers|pant|pants|jean|jeans|skirt|shorts|leggings)\b/.test(hint)) {
    return 'bottom';
  }
  return 'top';
}

export function getMountTypeForCategory(category) {
  const norm = normalizeCategory(category);
  return CATEGORY_MOUNT_TYPE[norm] || 'hanger';
}

export function getPhysicalDimensionsForCategory(category) {
  const norm = normalizeCategory(category);
  return CATEGORY_DIMENSIONS[norm] || CATEGORY_DIMENSIONS.top;
}

export function isSafeGlbUrl(url) {
  if (typeof url !== 'string' || !url.length) return false;
  if (FORBIDDEN_CHARS_RE.test(url)) return false;
  if (url.includes('..')) return false;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return false;
  return WHITELISTED_GLB_REL_RE.test(url) || WHITELISTED_GLB_ABS_RE.test(url);
}

const WHITELISTED_GLB_NESTED_ASSET_RE =
  /^(?:(?:\.\/)?assets\/|\/b\/rack\/assets\/)[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|avif|bin)(?:\?[A-Za-z0-9._=&-]+)?$/i;

export function isSafeGlbNestedUri(url, currentOrigin = null) {
  if (typeof url !== 'string' || !url.length) return false;
  if (FORBIDDEN_CHARS_RE.test(url)) return false;

  const resolvedOrigin =
    typeof currentOrigin === 'string' && /^https?:\/\//i.test(currentOrigin)
      ? currentOrigin
      : (typeof globalThis !== 'undefined' &&
         globalThis.location &&
         typeof globalThis.location.origin === 'string' &&
         /^https?:\/\//i.test(globalThis.location.origin)
           ? globalThis.location.origin
           : null);

  // Allow internal blob: URLs created by GLTFLoader for embedded GLB buffers/textures (same-origin only)
  if (/^blob:/i.test(url)) {
    const match = SAFE_BLOB_RE.exec(url);
    if (!match) return false;
    if (resolvedOrigin && match[1] !== resolvedOrigin) return false;
    return true;
  }

  let pathCandidate = url;
  if (/^https?:\/\//i.test(url)) {
    if (!resolvedOrigin || !url.startsWith(`${resolvedOrigin}/`)) return false;
    pathCandidate = url.slice(resolvedOrigin.length);
  }

  if (pathCandidate.includes('..')) return false;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(pathCandidate)) return false;
  if (isSafeGlbUrl(pathCandidate)) return true;
  return WHITELISTED_GLB_NESTED_ASSET_RE.test(pathCandidate);
}

export function planLiveReferenceCells(count, width = 1024, height = 1024) {
  const n = Math.trunc(Number(count) || 0);
  if (n <= 0) return [];
  const padding = 48;
  const gap = 24;
  const columns = n <= 1 ? 1 : n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / columns);
  const usableWidth = width - padding * 2 - gap * (columns - 1);
  const usableHeight = height - padding * 2 - gap * (rows - 1);
  const cellWidth = Math.floor(usableWidth / columns);
  const cellHeight = Math.floor(usableHeight / rows);
  if (cellWidth < 1 || cellHeight < 1) return [];
  return Array.from({ length: n }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      left: padding + column * (cellWidth + gap),
      top: padding + row * (cellHeight + gap),
      width: cellWidth,
      height: cellHeight
    };
  });
}

export function pieceOrigin(g) {
  if (g.sourceKind === 'saved-profile' || g.sourceKind === 'saved-look') return 'From your looks';
  return g.isUserUpload ? 'Your piece' : 'Studio collection';
}

export function inferGarmentProfile(raw) {
  const explicit = typeof raw?.material === 'string' ? raw.material.toLowerCase().trim() : '';
  const obs = raw?.observed && typeof raw.observed === 'object' ? raw.observed : null;
  const obsMat = Array.isArray(obs?.material) ? obs.material.join(' ') : typeof obs?.material === 'string' ? obs.material : '';
  const hint = [
    raw?.title || '',
    raw?.category || '',
    obs?.garment_type || '',
    obsMat
  ].join(' ').toLowerCase();

  let material = MATERIAL_PROFILES[explicit] ? explicit : 'cotton';
  if (!MATERIAL_PROFILES[explicit]) {
    if (/\b(?:leather|suede|calfskin|sheepskin|biker|moto)\b|faux.?leather/.test(hint)) {
      material = 'leather';
    } else if (/\b(?:silk|satin|chiffon|slip|charmeuse|organza|velvet)\b/.test(hint)) {
      material = 'silk';
    } else if (/\b(?:cashmere|knit|sweater|cardigan|pullover|mohair|merino|jumper|hoodie|fleece)\b/.test(hint)) {
      material = 'cashmere';
    } else if (/\b(?:wool|coat|blazer|trench|tweed|tailored|overcoat|peacoat|outerwear|jacket)\b/.test(hint)) {
      material = 'wool';
    } else {
      material = 'cotton';
    }
  }

  const category = normalizeCategory(raw?.category, hint);
  const mountType = getMountTypeForCategory(category);
  const dims = getPhysicalDimensionsForCategory(category);

  let silhouette = 'user';
  let widthRatio = dims.tier0WidthRatio;
  let heightRatio = dims.tier0HeightRatio;
  if (category === 'headwear') {
    silhouette = 'headwear';
  } else if (category === 'accessory') {
    silhouette = 'accessory';
  } else if (category === 'footwear') {
    silhouette = 'footwear';
  } else if (category === 'dress') {
    silhouette = 'dress';
    widthRatio = 0.078;
    heightRatio = 0.495;
  } else if (/\b(?:outerwear|coat|trench|overcoat|blazer)\b/.test(hint)) {
    silhouette = 'blazer';
    widthRatio = 0.100;
    heightRatio = 0.430;
  } else if (/\b(?:jacket|biker|moto|bomber)\b/.test(hint)) {
    silhouette = 'jacket';
    widthRatio = 0.098;
    heightRatio = 0.355;
  } else if (category === 'bottom') {
    silhouette = 'bottom';
    widthRatio = 0.084;
    heightRatio = 0.425;
  } else if (/\b(?:knit|sweater|cardigan|pullover|hoodie)\b/.test(hint)) {
    silhouette = 'knit';
    widthRatio = 0.098;
    heightRatio = 0.355;
  } else {
    widthRatio = 0.096;
    heightRatio = 0.385;
  }

  return { material, silhouette, category, mountType, widthRatio, heightRatio };
}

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
        : `Your Piece ${normalized.length + 1}`;

    const inferred = inferGarmentProfile(raw);
    const matProfile = MATERIAL_PROFILES[inferred.material] || MATERIAL_PROFILES.cotton;
    const sourceKind =
      raw.sourceKind === 'saved-profile' || raw.sourceKind === 'saved-look'
        ? raw.sourceKind
        : 'upload';
    const sourcePrefix =
      sourceKind === 'saved-profile'
        ? 'Saved in profile'
        : sourceKind === 'saved-look'
          ? 'From your look'
          : 'Your piece';
    const subtitle =
      typeof raw.subtitle === 'string' && raw.subtitle.trim()
        ? raw.subtitle.trim()
        : `${sourcePrefix} · ${MATERIAL_DRAPE_LABEL[inferred.material] || 'studio cotton drape'}`;
    const rawSourceUrl = typeof raw.sourceUrl === 'string' && isSafeGarmentUrl(raw.sourceUrl) ? raw.sourceUrl : previewUrl;
    const safeGlbUrl = typeof raw.glbUrl === 'string' && isSafeGlbUrl(raw.glbUrl.trim()) ? raw.glbUrl.trim() : null;

    normalized.push({
      id,
      title,
      subtitle,
      material: inferred.material,
      silhouette: inferred.silhouette,
      category: inferred.category,
      mountType: inferred.mountType,
      sourceKind,
      cutoutUrl: previewUrl,
      previewUrl,
      sourceUrl: rawSourceUrl,
      demoUrl: null,
      glbUrl: safeGlbUrl,
      railNormX: 0.5,
      widthRatio: inferred.widthRatio,
      heightRatio: inferred.heightRatio,
      isUserUpload: true,
      needsMatting: raw.needsMatting === false ? false : true,
      swatch: typeof raw.swatch === 'string' && /^#[0-9a-f]{3,6}$/i.test(raw.swatch.trim()) ? raw.swatch.trim() : null,
      physics: { ...matProfile.physics },
      pbr: { ...matProfile.pbr }
    });
  }

  return normalized;
}

export function resolveRackGarments(userItems = [], options = {}) {
  const capsuleKey = typeof options?.capsule === 'string' ? options.capsule : 'signature';
  const baseCapsule = getCapsuleGarments(capsuleKey);
  const userList = normalizeUserGarments(userItems);
  const usedIds = new Set(userList.map((g) => g.id));
  const studioPool = baseCapsule.filter((g) => !usedIds.has(g.id)).map((g) => ({
    ...g,
    physics: { ...g.physics },
    pbr: { ...g.pbr }
  }));

  const targetCount = userList.length > 0 ? MAX_RACK_GARMENTS : baseCapsule.length;
  const combined = [...userList, ...studioPool].slice(0, targetCount);
  const count = combined.length;

  return combined.map((garment, idx) => {
    const railNormX =
      count <= 1
        ? +((RAIL_MIN_X + RAIL_MAX_X) / 2).toFixed(4)
        : +(RAIL_MIN_X + ((RAIL_MAX_X - RAIL_MIN_X) * idx) / (count - 1)).toFixed(4);
    const category = normalizeCategory(garment.category, garment.title);
    const mountType = garment.mountType || getMountTypeForCategory(category);
    return { ...garment, category, mountType, railNormX };
  });
}
