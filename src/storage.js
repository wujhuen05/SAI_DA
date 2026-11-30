const { createClient } = require('@supabase/supabase-js');

let storageClient;
function check(error) {
  if (!error) return;
  const safe = new Error('Supabase Storage request failed');
  safe.code = 'OBJECT_STORAGE_FAILED';
  safe.statusCode = error.statusCode;
  throw safe;
}
function storageConfig() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim();
  if (!url || !key || !bucket) return null;
  return { url, key, bucket };
}
function client() {
  const config = storageConfig();
  if (!config) {
    const error = new Error('Supabase Storage is not configured');
    error.code = 'OBJECT_STORAGE_REQUIRED';
    throw error;
  }
  if (!storageClient) storageClient = createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return { ...config, client: storageClient };
}
async function createUploadUrl(path) {
  const s = client();
  const { data, error } = await s.client.storage.from(s.bucket).createSignedUploadUrl(path, { upsert: false });
  check(error);
  return { path, token: data.token, signedUrl: data.signedUrl };
}
async function objectInfo(path) {
  const s = client();
  const slash = path.lastIndexOf('/');
  const folder = slash < 0 ? '' : path.slice(0, slash);
  const name = path.slice(slash + 1);
  const { data, error } = await s.client.storage.from(s.bucket).list(folder, { search: name, limit: 2 });
  check(error);
  return data.find((item) => item.name === name) || null;
}
async function downloadObject(path) {
  const s = client();
  const { data, error } = await s.client.storage.from(s.bucket).download(path);
  check(error);
  return Buffer.from(await data.arrayBuffer());
}
async function signedDownloadUrl(path, downloadName) {
  const s = client();
  const { data, error } = await s.client.storage.from(s.bucket).createSignedUrl(path, 120, { download: downloadName });
  check(error);
  return data.signedUrl;
}
async function deleteObject(path) {
  const s = client();
  const { error } = await s.client.storage.from(s.bucket).remove([path]);
  check(error);
}
module.exports = { storageConfig, createUploadUrl, objectInfo, downloadObject, signedDownloadUrl, deleteObject };
