import type { FontFace } from './font.ts';

/**
 * Get-or-create cache per font. With `limit`, the oldest entry is dropped once the
 * per-font map is full, so caches keyed by free text cannot grow for the whole session.
 */
export function fontCache<K, V>(limit = Infinity): (face: FontFace, key: K, make: () => V) => V {
  const maps = new WeakMap<FontFace, Map<K, V>>();
  return (face, key, make) => {
    let map = maps.get(face);
    if (!map) {
      map = new Map();
      maps.set(face, map);
    }
    const hit = map.get(key);
    if (hit !== undefined) return hit;
    const value = make();
    if (map.size >= limit) map.delete(map.keys().next().value as K);
    map.set(key, value);
    return value;
  };
}
