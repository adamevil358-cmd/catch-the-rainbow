'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const config = require('./config');

const localDir = path.join(__dirname, '..', 'uploads');
let s3, sdk, presign;
if (config.useB2) {
  sdk = require('@aws-sdk/client-s3');
  presign = require('@aws-sdk/s3-request-presigner').getSignedUrl;
  s3 = new sdk.S3Client({
    endpoint: config.b2.endpoint,
    region: config.b2.region,
    credentials: { accessKeyId: config.b2.keyId, secretAccessKey: config.b2.applicationKey },
    // Backblaze does not accept the SDK's newer default checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

async function save(key, buffer, mime) {
  if (!s3) {
    await fs.mkdir(localDir, { recursive: true });
    return fs.writeFile(path.join(localDir, key), buffer);
  }
  return s3.send(new sdk.PutObjectCommand({ Bucket: config.b2.bucket, Key: key, Body: buffer, ContentType: mime }));
}

async function remove(key) {
  if (!s3) return fs.rm(path.join(localDir, key), { force: true });
  // B2 keeps old versions, so delete every version of the file.
  const list = await s3.send(new sdk.ListObjectVersionsCommand({ Bucket: config.b2.bucket, Prefix: key }));
  for (const v of [...(list.Versions || []), ...(list.DeleteMarkers || [])]) {
    await s3.send(new sdk.DeleteObjectCommand({ Bucket: config.b2.bucket, Key: v.Key, VersionId: v.VersionId }));
  }
}

// Send an already-authorised viewer to the file.
async function serve(res, key, mime) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!s3) return res.type(mime).sendFile(path.join(localDir, key));
  const url = await presign(s3, new sdk.GetObjectCommand({ Bucket: config.b2.bucket, Key: key }), { expiresIn: 600 });
  return res.redirect(302, url);
}

module.exports = { save, remove, serve };
