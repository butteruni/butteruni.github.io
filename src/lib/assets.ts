/**
 * Resolves a 3D asset or texture path to a full URL.
 * - Full URLs (http/https), root-relative paths (/...), and procedural demos pass through.
 * - Bucket-relative paths (e.g. "models/hero.glb") join with PUBLIC_ASSET_BASE_URL (GCS / R2).
 */
export function resolveAssetUrl(path?: string): string {
  if (!path) return '';
  if (
    path.startsWith('http://') ||
    path.startsWith('https://') ||
    path.startsWith('/') ||
    path.startsWith('procedural:')
  ) {
    return path;
  }

  const base = (import.meta.env.PUBLIC_ASSET_BASE_URL || '').trim().replace(/\/+$/, '');
  const cleanPath = path.replace(/^\/+/, '');
  if (!base) {
    return `/models-local/${cleanPath}`;
  }
  return `${base}/${cleanPath}`;
}

export function getAssetBaseUrl(): string {
  return (import.meta.env.PUBLIC_ASSET_BASE_URL || '').trim().replace(/\/+$/, '');
}
