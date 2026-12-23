const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

/** URL of a file in /public. Next prefixes its own bundles with basePath, but not plain strings. */
export const assetUrl = (path: string): string => `${BASE_PATH}${path}`;
