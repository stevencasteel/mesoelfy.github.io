const { execSync } = require('child_process');

let commitHash = 'DEV_BUILD';
try {
  commitHash = execSync('git rev-parse --short HEAD').toString().trim();
} catch {
  console.warn('Warning: Could not determine git commit hash.');
}

// '' at a domain root; '/<repo>' when GitHub Pages serves the site from a project sub-path.
// The deploy workflow passes the real value.
const basePath = (process.env.PAGES_BASE_PATH || '').replace(/\/$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  basePath,
  images: {
    unoptimized: true,
  },
  reactStrictMode: true,
  devIndicators: false,
  env: {
    NEXT_PUBLIC_COMMIT_HASH: commitHash,
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
};

module.exports = nextConfig;
