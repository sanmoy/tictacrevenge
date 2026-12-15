// Node helper: load a registered engine version and its book (see docs/ENGINE_VERSIONING.md).
//   const { load } = require('./engines'); const v = load('v2'); v.E.createEngine(...); v.book
// Default version: env ENGINE, else the champion. A version with sha256 in the registry is frozen:
// loading fails if any of its files changed, and writers (build/export) refuse to touch it.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const DIR = path.join(__dirname, '..', 'engines');
const REG = require('../engines/registry.js');

const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function info(version = process.env.ENGINE || REG.CHAMPION) {
  const v = REG.versions[version];
  if (!v) throw new Error(`unknown engine ${version}; registered: ${Object.keys(REG.versions).join(', ')}`);
  return { version, ...v, frozen: !!v.sha256,
    enginePath: path.join(DIR, v.engine), bookPath: path.join(DIR, v.book), bookDataPath: path.join(DIR, v.bookData) };
}
function verify(i) {
  if (!i.frozen) return;
  for (const [f, h] of Object.entries(i.sha256))
    if (sha(path.join(DIR, f)) !== h) throw new Error(`frozen engine ${i.version}: ${f} was modified (sha256 mismatch). Frozen versions are never edited.`);
}
function load(version) {
  const i = info(version); verify(i);
  const E = require(i.enginePath);
  const bookData = fs.existsSync(i.bookDataPath) ? JSON.parse(fs.readFileSync(i.bookDataPath, 'utf8')) : {};
  const book = {}; for (const [k, e] of Object.entries(bookData)) book[k] = e.m;
  return { ...i, E, bookData, book };
}
function assertWritable(i) {
  if (i.frozen) throw new Error(`engine ${i.version} is frozen; build a new version instead`);
}
module.exports = { REG, info, load, verify, assertWritable, sha, DIR };
