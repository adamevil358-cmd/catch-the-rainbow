'use strict';
const int = (v, d) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : d);
const env = process.env;
const isProd = env.NODE_ENV === 'production';
const maxCapacity = Math.min(int(env.MAX_ROOM_CAPACITY, 100), 144);
const b2 = {
  endpoint: env.B2_ENDPOINT, region: env.B2_REGION, bucket: env.B2_BUCKET,
  keyId: env.B2_KEY_ID, applicationKey: env.B2_APPLICATION_KEY,
};
const useB2 = Object.values(b2).every(Boolean);

const config = {
  isProd,
  port: int(env.PORT, 3000),
  appUrl: (env.APP_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''),
  databaseUrl: env.DATABASE_URL,
  adminUsername: env.ADMIN_USERNAME || 'admin',
  adminPasswordHash: env.ADMIN_PASSWORD_HASH || '',
  b2, useB2,
  maxCapacity,
  defaultCapacity: Math.max(2, Math.min(int(env.DEFAULT_ROOM_CAPACITY, 20), maxCapacity)),
  maxImageBytes: int(env.MAX_IMAGE_MB, 8) * 1024 * 1024,
  maxVideoBytes: int(env.MAX_VIDEO_MB, 25) * 1024 * 1024,
  maxTextLength: 1000,
  graceSeconds: 30,
};

config.check = () => {
  if (!config.databaseUrl) throw new Error('DATABASE_URL is missing. See .env.example.');
  if (isProd && !useB2) throw new Error('All B2_* variables are required in production.');
  if (isProd && !config.appUrl) throw new Error('APP_URL is required in production.');
};
module.exports = config;
