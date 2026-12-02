export const RESERVED_CLIP_NAMES = new Set(['unknown', 'null', 'undefined', 'none']);
export const CLIP_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,159}$/;
export const CLIP_TOTAL_KEYS = ['views', 'likes', 'comments', 'shares', 'saved', 'interactions'];
export const PLATFORM_COUNT_KEYS = ['views', 'likes', 'comments', 'shares', 'reach', 'saved', 'total_interactions'];
export const OVERVIEW_SUMMARY_INT_KEYS = [
  'total_tracked_clips',
  'live_clips',
  'total_views',
  'total_likes',
  'total_comments',
  'total_shares',
  'total_saved',
  'total_interactions',
];
export const OVERVIEW_RANKING_FIELDS = {
  archetype_rankings: 'archetype',
  hook_template_rankings: 'template',
  streamer_breakdown: 'streamer',
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Checks whether a clip folder/feed name is safe, non-empty, and not a placeholder.
 */
export function isValidClipName(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed || trimmed !== name || trimmed.length > 160) return false;
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  if (!CLIP_NAME_RE.test(trimmed)) return false;
  if (RESERVED_CLIP_NAMES.has(trimmed.toLowerCase())) return false;
  return true;
}

/**
 * Checks whether a value is a finite non-negative integer.
 */
export function isNonNegInt(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isNonNegFinite(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/**
 * Validates a single clip analytics JSON payload (`analytics/clips/<name>.json`).
 */
export function validateClipAnalytics(raw) {
  if (!isPlainObject(raw) || !isValidClipName(raw.clip_name)) {
    return { ok: false, data: null, errors: ['invalid or missing clip_name'] };
  }

  const errors = [];
  const hasTotals = raw.totals !== undefined;
  const hasPlatforms = raw.platforms !== undefined;

  if (!hasTotals && !hasPlatforms) {
    errors.push('missing totals and platforms');
  }

  let cleanTotals;
  if (hasTotals) {
    if (!isPlainObject(raw.totals)) {
      errors.push('invalid totals');
    } else {
      cleanTotals = { ...raw.totals };
      for (const k of CLIP_TOTAL_KEYS) {
        if (cleanTotals[k] === undefined) {
          cleanTotals[k] = 0;
        } else if (!isNonNegInt(cleanTotals[k])) {
          errors.push(`invalid totals.${k}`);
        }
      }
    }
  }

  let cleanPlatforms;
  if (hasPlatforms) {
    if (!isPlainObject(raw.platforms)) {
      errors.push('invalid platforms');
    } else {
      cleanPlatforms = {};
      for (const [plat, pVal] of Object.entries(raw.platforms)) {
        if (!isPlainObject(pVal)) {
          errors.push(`invalid platforms.${plat}`);
          continue;
        }
        for (const k of PLATFORM_COUNT_KEYS) {
          if (pVal[k] !== undefined && !isNonNegInt(pVal[k])) {
            errors.push(`invalid platforms.${plat}.${k}`);
          }
        }
        cleanPlatforms[plat] = { ...pVal };
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, data: null, errors };
  }

  const data = { ...raw, clip_name: raw.clip_name.trim() };
  if (cleanTotals !== undefined) data.totals = cleanTotals;
  if (cleanPlatforms !== undefined) data.platforms = cleanPlatforms;
  return { ok: true, data, errors: [] };
}

function filterRankingRows(rawList, fieldName, keyProp, errors) {
  if (!Array.isArray(rawList)) {
    errors.push(`dropped ${fieldName}: expected array`);
    return [];
  }
  const kept = [];
  for (let i = 0; i < rawList.length; i++) {
    const row = rawList[i];
    if (!isPlainObject(row)) {
      errors.push(`dropped ${fieldName}[${i}]: expected object`);
      continue;
    }
    if (typeof row[keyProp] !== 'string' || !row[keyProp].trim()) {
      errors.push(`dropped ${fieldName}[${i}]: missing or invalid ${keyProp}`);
      continue;
    }
    if (!isNonNegInt(row.clip_count)) {
      errors.push(`dropped ${fieldName}[${i}]: invalid clip_count`);
      continue;
    }
    if (!isNonNegFinite(row.avg_views)) {
      errors.push(`dropped ${fieldName}[${i}]: invalid avg_views`);
      continue;
    }
    if (row.total_views !== undefined && !isNonNegInt(row.total_views)) {
      errors.push(`dropped ${fieldName}[${i}]: invalid total_views`);
      continue;
    }
    if (row.total_interactions !== undefined && !isNonNegInt(row.total_interactions)) {
      errors.push(`dropped ${fieldName}[${i}]: invalid total_interactions`);
      continue;
    }
    kept.push({ ...row });
  }
  return kept;
}

/**
 * Validates and cleans an analytics `overview.json` payload, dropping invalid rows cleanly.
 */
export function validateOverview(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, data: null, errors: ['invalid overview object'] };
  }

  const fatal = [];
  if (typeof raw.generated_at !== 'string' || !Number.isFinite(Date.parse(raw.generated_at))) {
    fatal.push('invalid or missing generated_at');
  }
  if (!isPlainObject(raw.summary)) {
    fatal.push('invalid or missing summary');
  } else {
    if (!isNonNegInt(raw.summary.total_views)) {
      fatal.push('invalid or missing summary.total_views');
    }
    for (const k of OVERVIEW_SUMMARY_INT_KEYS) {
      if (k !== 'total_views' && raw.summary[k] !== undefined && !isNonNegInt(raw.summary[k])) {
        fatal.push(`invalid summary.${k}`);
      }
    }
  }
  if (fatal.length > 0) {
    return { ok: false, data: null, errors: fatal };
  }

  const errors = [];
  const data = { ...raw, summary: { ...raw.summary } };

  if (raw.top_clips !== undefined) {
    if (!Array.isArray(raw.top_clips)) {
      errors.push('dropped top_clips: expected array');
      data.top_clips = [];
    } else {
      data.top_clips = [];
      for (let i = 0; i < raw.top_clips.length; i++) {
        const row = raw.top_clips[i];
        if (!isPlainObject(row)) {
          errors.push(`dropped top_clips[${i}]: expected object`);
          continue;
        }
        if (!isValidClipName(row.clip_name)) {
          errors.push(`dropped top_clips[${i}]: missing or invalid clip_name`);
          continue;
        }
        if (!isNonNegInt(row.views)) {
          errors.push(`dropped top_clips[${i}]: invalid views`);
          continue;
        }
        data.top_clips.push({ ...row, clip_name: row.clip_name.trim() });
      }
    }
  }

  if (raw.archetype_rankings !== undefined) {
    data.archetype_rankings = filterRankingRows(raw.archetype_rankings, 'archetype_rankings', 'archetype', errors);
  }
  if (raw.hook_template_rankings !== undefined) {
    data.hook_template_rankings = filterRankingRows(raw.hook_template_rankings, 'hook_template_rankings', 'template', errors);
  }
  if (raw.streamer_breakdown !== undefined) {
    data.streamer_breakdown = filterRankingRows(raw.streamer_breakdown, 'streamer_breakdown', 'streamer', errors);
  }

  if (raw.recommendations_for_clipper !== undefined) {
    if (!Array.isArray(raw.recommendations_for_clipper)) {
      errors.push('dropped recommendations_for_clipper: expected array');
      data.recommendations_for_clipper = [];
    } else {
      data.recommendations_for_clipper = [];
      for (let i = 0; i < raw.recommendations_for_clipper.length; i++) {
        const rec = raw.recommendations_for_clipper[i];
        if (typeof rec !== 'string') {
          errors.push(`dropped recommendations_for_clipper[${i}]: expected string`);
          continue;
        }
        data.recommendations_for_clipper.push(rec);
      }
    }
  }

  return { ok: true, data, errors };
}

// Plan alias matching docs/handovers/antigravity-build-plan-2026-11-26.md
export const validateClipStats = validateClipAnalytics;
