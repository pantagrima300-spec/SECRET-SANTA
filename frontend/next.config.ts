import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  // The matching engine and service layer live in ../backend/src and are shared verbatim.
  experimental: { externalDir: true },
  turbopack: { root: path.join(__dirname, '..') },
};

export default config;
