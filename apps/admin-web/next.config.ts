import type { NextConfig } from 'next';

const apiUrl =
  process.env.NEXT_PUBLIC_API_URL ??
  (process.env.NODE_ENV === 'production'
    ? 'https://quickdoc-fwuf.onrender.com/api/v1'
    : 'http://localhost:3001/api/v1');

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_API_URL: apiUrl,
    // Shown in Settings so a stale API or portal deploy is easy to spot.
    NEXT_PUBLIC_BUILD_VERSION: (process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7),
  },
};

export default nextConfig;
