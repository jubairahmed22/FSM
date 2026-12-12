import 'server-only';

/**
 * ADR-0006: the base map is a deployment setting. MAP_TILES_URL is an https XYZ template with
 * {z}, {x} and {y}; MAP_ATTRIBUTION is the credit line its provider requires. Unset or invalid
 * means maps draw places without a base map.
 */
export function mapConfig(): { tilesUrl: string | null; attribution: string | null } {
  const url = process.env.MAP_TILES_URL?.trim() ?? '';
  const valid =
    url.startsWith('https://') && url.includes('{z}') && url.includes('{x}') && url.includes('{y}');
  return {
    tilesUrl: valid ? url : null,
    attribution: valid ? process.env.MAP_ATTRIBUTION?.trim() || null : null,
  };
}
