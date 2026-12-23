const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const CLOUD_MODE =
  process.env.CLOUD_MODE === '1' ||
  process.env.CLOUD_MODE === 'true' ||
  Boolean(process.env.K_SERVICE);
const PORT = parseInt(process.env.PORT || (CLOUD_MODE ? '8080' : '3847'), 10);
const HOST = process.env.HOST || (CLOUD_MODE ? '0.0.0.0' : '127.0.0.1');
const ACCESS_PASSPHRASE = (process.env.ACCESS_PASSPHRASE || '').trim();
const AUTH_REQUIRED = Boolean(ACCESS_PASSPHRASE);
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update(`video-splitter:${ACCESS_PASSPHRASE || 'local'}`).digest('hex');
const GCS_BUCKET = (process.env.GCS_BUCKET || '').trim();
const GCS_DIRECT_UPLOAD = Boolean(GCS_BUCKET) && process.env.GCS_DIRECT_UPLOAD !== '0';
const SESSION_TTL_HOURS = Math.max(0.5, parseFloat(process.env.SESSION_TTL_HOURS || '6') || 6);
const MAX_UPLOAD_MB = Math.max(100, parseInt(process.env.MAX_UPLOAD_MB || '15360', 10) || 15360);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const AUTH_COOKIE_NAME = 'vs_auth';
const AUTH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const CLOUD_WORK_DIR = path.resolve(
  process.env.CLOUD_WORK_DIR || (CLOUD_MODE ? '/tmp/video-splitter' : path.join(ROOT_DIR, '.cloud-work'))
);
const SESSIONS_DIR = path.join(CLOUD_WORK_DIR, 'sessions');
const DEFAULT_OUTPUT_DIR = path.join(ROOT_DIR, 'output');
const CACHE_DIR = CLOUD_MODE
  ? path.join(CLOUD_WORK_DIR, 'cache', 'thumbs')
  : path.join(ROOT_DIR, '.cache', 'thumbs');
const WAVEFORM_CACHE_DIR = CLOUD_MODE
  ? path.join(CLOUD_WORK_DIR, 'cache', 'waveforms')
  : path.join(ROOT_DIR, '.cache', 'waveforms');

if (CLOUD_MODE) {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
} else {
  fs.mkdirSync(DEFAULT_OUTPUT_DIR, { recursive: true });
}
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(WAVEFORM_CACHE_DIR, { recursive: true });

// Locate ffmpeg & ffprobe reliably even when launched from Finder without Homebrew in PATH
function findBinary(name) {
  const candidates = [
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return name;
}

const FFMPEG_BIN = findBinary('ffmpeg');
const FFPROBE_BIN = findBinary('ffprobe');

// Track active background jobs & cloud uploads
const thumbJobs = new Map();
const waveformJobs = new Map();
const splitJobs = new Map();
const cloudUploads = new Map();
const loginAttempts = new Map(); // ip -> { count, resetAt }

// --- Cloud Auth, Session Isolation, GCS Upload & Streaming ZIP Helpers ---
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createAuthToken() {
  const ts = String(Date.now());
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(ts).digest('hex');
  return `${ts}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== 'string') return false;
  const dot = token.indexOf('.');
  if (dot === -1) return false;
  const tsStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const ts = parseInt(tsStr, 10);
  if (!Number.isFinite(ts) || Date.now() - ts > AUTH_TTL_MS) return false;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(tsStr).digest('hex');
  return timingSafeEqualStr(sig, expected);
}

function isRequestAuthenticated(req) {
  if (!AUTH_REQUIRED) return true;
  const cookies = parseCookies(req);
  return verifyAuthToken(cookies[AUTH_COOKIE_NAME]);
}

function isHttpsRequest(req) {
  return (
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(req.socket && req.socket.encrypted)
  );
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) return { allowed: true };
  if (rec.count >= 10) {
    const waitSec = Math.ceil((rec.resetAt - now) / 1000);
    return { allowed: false, waitSec };
  }
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    rec.count += 1;
  }
}

function resolveAllowedPath(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  if (!CLOUD_MODE) return resolved;
  const base = SESSIONS_DIR + path.sep;
  if (!resolved.startsWith(base)) {
    const err = new Error('Access denied: path is outside the active upload session.');
    err.statusCode = 403;
    throw err;
  }
  return resolved;
}

function getSessionDirForPath(filePath) {
  const resolved = resolveAllowedPath(filePath);
  const rel = path.relative(SESSIONS_DIR, resolved);
  const sessionId = rel.split(path.sep)[0];
  if (!sessionId || sessionId === '..' || sessionId === '.') {
    const err = new Error('Invalid session path.');
    err.statusCode = 400;
    throw err;
  }
  return path.join(SESSIONS_DIR, sessionId);
}

function fetchMetadataAccessToken() {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: 'metadata.google.internal',
        path: '/computeMetadata/v1/instance/service-accounts/default/token',
        method: 'GET',
        headers: { 'Metadata-Flavor': 'Google' },
        timeout: 2500,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode !== 200) {
            return reject(new Error(`Metadata token HTTP ${res.statusCode}`));
          }
          try {
            const parsed = JSON.parse(data);
            if (!parsed.access_token) return reject(new Error('Missing access_token'));
            resolve(parsed.access_token);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Metadata token timeout'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function initiateGcsResumableUpload({ objectName, contentType, size, origin }) {
  const token = await fetchMetadataAccessToken();
  return new Promise((resolve, reject) => {
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Length': '0',
      'X-Upload-Content-Type': contentType || 'application/octet-stream',
    };
    if (Number.isFinite(size) && size > 0) {
      headers['X-Upload-Content-Length'] = String(size);
    }
    if (origin) {
      headers.Origin = origin;
    }
    const req = https.request(
      {
        hostname: 'storage.googleapis.com',
        path: `/upload/storage/v1/b/${encodeURIComponent(GCS_BUCKET)}/o?uploadType=resumable&name=${encodeURIComponent(objectName)}`,
        method: 'POST',
        headers,
        timeout: 10000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          if (res.statusCode === 200 && res.headers.location) {
            resolve(res.headers.location);
          } else {
            reject(new Error(`GCS resumable init failed (${res.statusCode}): ${body.slice(0, 200)}`));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('GCS resumable init timeout')));
    req.on('error', reject);
    req.end();
  });
}

// CRC32 table for zero-dependency streaming store-mode ZIP
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc, buf) {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function streamZipArchive(res, files, zipFilename) {
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${sanitizeFilename(zipFilename) || 'split-clips.zip'}"`,
    'Cache-Control': 'no-store',
  });

  const centralRecords = [];
  let offset = 0;

  const writeChunk = (buf) =>
    new Promise((resolve, reject) => {
      if (res.destroyed) return reject(new Error('Client disconnected'));
      if (res.write(buf)) return resolve();
      res.once('drain', resolve);
      res.once('error', reject);
    });

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const localHeaderOffset = offset;

    // Local File Header (30 bytes + filename), bit 3 = data descriptor, bit 11 = UTF-8
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0008 | 0x0800, 6); // general purpose flags
    lfh.writeUInt16LE(0, 8); // compression method: 0 (store)
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0, 12); // mod date
    lfh.writeUInt32LE(0, 14); // crc32 (in data descriptor)
    lfh.writeUInt32LE(0, 18); // compressed size (in data descriptor)
    lfh.writeUInt32LE(0, 22); // uncompressed size (in data descriptor)
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra length

    await writeChunk(lfh);
    await writeChunk(nameBuf);
    offset += lfh.length + nameBuf.length;

    let crc = 0;
    let size = 0;
    const readStream = fs.createReadStream(file.fullPath);
    for await (const chunk of readStream) {
      crc = crc32Update(crc, chunk);
      size += chunk.length;
      await writeChunk(chunk);
    }
    offset += size;

    // Data Descriptor (16 bytes)
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(crc >>> 0, 4);
    dd.writeUInt32LE(size >>> 0, 8);
    dd.writeUInt32LE(size >>> 0, 12);
    await writeChunk(dd);
    offset += dd.length;

    centralRecords.push({
      nameBuf,
      crc: crc >>> 0,
      size: size >>> 0,
      localHeaderOffset: localHeaderOffset >>> 0,
    });
  }

  const centralStart = offset;
  let centralSize = 0;

  for (const rec of centralRecords) {
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // signature
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0008 | 0x0800, 8); // flags
    cdh.writeUInt16LE(0, 10); // compression: store
    cdh.writeUInt16LE(0, 12); // mod time
    cdh.writeUInt16LE(0, 14); // mod date
    cdh.writeUInt32LE(rec.crc, 16);
    cdh.writeUInt32LE(rec.size, 20);
    cdh.writeUInt32LE(rec.size, 24);
    cdh.writeUInt16LE(rec.nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(rec.localHeaderOffset, 42);

    await writeChunk(cdh);
    await writeChunk(rec.nameBuf);
    centralSize += cdh.length + rec.nameBuf.length;
  }

  // End of Central Directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centralRecords.length, 8);
  eocd.writeUInt16LE(centralRecords.length, 10);
  eocd.writeUInt32LE(centralSize >>> 0, 12);
  eocd.writeUInt32LE(centralStart >>> 0, 16);
  eocd.writeUInt16LE(0, 20);
  await writeChunk(eocd);
  res.end();
}

// Periodic cleanup of expired cloud sessions & caches
function cleanupExpiredCloudFiles() {
  if (!CLOUD_MODE) return;
  const cutoff = Date.now() - SESSION_TTL_HOURS * 3600 * 1000;
  const activeSessionDirs = new Set();
  for (const job of splitJobs.values()) {
    if (job.status === 'running' && job.sourcePath) {
      try {
        activeSessionDirs.add(getSessionDirForPath(job.sourcePath));
      } catch (_) {}
    }
  }
  for (const up of cloudUploads.values()) {
    if (Date.now() - up.updatedAt < 60 * 60 * 1000) {
      activeSessionDirs.add(path.join(SESSIONS_DIR, up.sessionId));
    }
  }

  const sweepDir = (dir, skipSet = null) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (skipSet && skipSet.has(full)) continue;
      try {
        const stat = fs.statSync(full);
        if (stat.mtimeMs < cutoff) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch (_) {}
    }
  };

  sweepDir(SESSIONS_DIR, activeSessionDirs);
  sweepDir(CACHE_DIR);
  sweepDir(WAVEFORM_CACHE_DIR);

  // Prune old finished splitJobs from memory
  for (const [id, job] of splitJobs.entries()) {
    if (job.finishedAt && job.finishedAt < cutoff) {
      splitJobs.delete(id);
    }
  }
  for (const [id, up] of cloudUploads.entries()) {
    if (up.updatedAt < cutoff) {
      cloudUploads.delete(id);
    }
  }
}

if (CLOUD_MODE) {
  setInterval(cleanupExpiredCloudFiles, 15 * 60 * 1000).unref();
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.flv': 'video/x-flv',
  '.wmv': 'video/x-ms-wmv',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.wma': 'audio/x-ms-wma',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function execFileAsync(bin, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 10 * 1024 * 1024, ...options }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        return reject(err);
      }
      resolve({ stdout, stderr });
    });
  });
}

async function checkFfmpegVersion() {
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version']);
    const firstLine = (stdout || '').split('\n')[0] || '';
    return { available: true, version: firstLine.trim(), path: FFMPEG_BIN };
  } catch (err) {
    return { available: false, version: null, error: err.message };
  }
}

function getFileHash(filePath, stat) {
  return crypto
    .createHash('sha1')
    .update(`${filePath}|${stat.size}|${stat.mtimeMs}`)
    .digest('hex')
    .slice(0, 16);
}

function parseFrameRate(rateStr) {
  if (!rateStr || rateStr === '0/0') return null;
  const parts = rateStr.split('/');
  if (parts.length === 2) {
    const num = parseFloat(parts[0]);
    const den = parseFloat(parts[1]);
    if (den > 0) return +(num / den).toFixed(3);
  }
  const val = parseFloat(rateStr);
  return Number.isFinite(val) ? val : null;
}

function sanitizeFilename(name) {
  return name
    .replace(/[\/\\:*?"<>|]/g, '-')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseFfmpegTime(line) {
  const match = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const s = parseFloat(match[3]);
  return h * 3600 + m * 60 + s;
}

// Native macOS file/folder pickers via osascript
async function pickMacFile() {
  const script = `
    try
      set chosenFile to choose file with prompt "Select a source video or audio file:" of type {"public.movie", "public.audiovisual-content", "public.audio", "mkv", "mp4", "mov", "webm", "avi", "m4v", "ts", "flv", "mp3", "wav", "m4a", "flac", "aac", "ogg", "opus", "aiff", "aif"}
      return POSIX path of chosenFile
    on error number -128
      return ""
    end try
  `;
  const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', script]);
  return stdout.trim();
}

async function pickMacFolder(defaultDir) {
  const safeDefault = fs.existsSync(defaultDir) ? defaultDir : ROOT_DIR;
  const escaped = safeDefault.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const script = `
    try
      set chosenFolder to choose folder with prompt "Select output folder for split videos:" default location (POSIX file "${escaped}")
      return POSIX path of chosenFolder
    on error number -128
      return ""
    end try
  `;
  const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', script]);
  return stdout.trim().replace(/\/+$/, '');
}

async function probeVideo(filePath) {
  const resolved = resolveAllowedPath(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`File not found: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Path is not a file: ${resolved}`);
  }

  const { stdout } = await execFileAsync(FFPROBE_BIN, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    resolved,
  ]);

  const info = JSON.parse(stdout);
  const streams = info.streams || [];
  // Ignore embedded album cover art (attached_pic) when checking for a real video stream
  const videoStream = streams.find(
    (s) => s.codec_type === 'video' && !(s.disposition && Number(s.disposition.attached_pic) === 1)
  ) || null;
  const audioStream = streams.find((s) => s.codec_type === 'audio') || null;
  const duration = parseFloat(
    (info.format && info.format.duration) ||
    (videoStream && videoStream.duration) ||
    (audioStream && audioStream.duration) ||
    '0'
  );

  if (!duration || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not determine media duration. Is this a valid video or audio file?');
  }

  const ext = path.extname(resolved).toLowerCase() || (videoStream ? '.mp4' : '.mp3');
  const mediaType = videoStream ? 'video' : 'audio';
  const videoCodec = videoStream ? videoStream.codec_name : null;
  const audioCodec = audioStream ? audioStream.codec_name : null;
  const hash = getFileHash(resolved, stat);

  const webVideoExtensions = new Set(['.mp4', '.m4v', '.mov', '.webm', '.ogv']);
  const webAudioExtensions = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.aiff', '.aif']);
  const webCodecs = new Set(['h264', 'vp8', 'vp9', 'av1', 'hevc']);
  const browserPlayable =
    mediaType === 'audio'
      ? webAudioExtensions.has(ext)
      : webVideoExtensions.has(ext) && (!videoCodec || webCodecs.has(videoCodec));

  return {
    path: resolved,
    name: path.basename(resolved),
    extension: ext,
    mediaType,
    defaultOutputDir: path.join(path.dirname(resolved), 'output'),
    hash,
    size: stat.size,
    duration,
    formatName: info.format ? info.format.format_long_name || info.format.format_name : ext,
    videoCodec,
    audioCodec,
    sampleRate: audioStream && audioStream.sample_rate ? parseInt(audioStream.sample_rate, 10) : null,
    channels: audioStream && audioStream.channels ? Number(audioStream.channels) : null,
    channelLayout: audioStream ? audioStream.channel_layout || null : null,
    bitRate: info.format && info.format.bit_rate ? parseInt(info.format.bit_rate, 10) : null,
    width: videoStream ? videoStream.width : null,
    height: videoStream ? videoStream.height : null,
    fps: videoStream ? parseFrameRate(videoStream.avg_frame_rate || videoStream.r_frame_rate) : null,
    browserPlayable,
  };
}

// Fast keyframe-seeking thumbnail extraction with concurrency pool
function startThumbnailJob(filePath, hash, duration, requestedCount) {
  // Determine ideal thumbnail count based on duration (scales cleanly from short clips to 3+ hours)
  let count = requestedCount;
  if (!count) {
    if (duration <= 60) count = 24;
    else if (duration <= 600) count = 48;
    else if (duration <= 3600) count = 72;
    else count = 96; // Up to 3+ hours: 96 evenly-spaced thumbnails (~1 per ~1.8 min)
  }
  count = Math.max(8, Math.min(120, Math.round(count)));

  const thumbDir = path.join(CACHE_DIR, `${hash}_${count}`);
  fs.mkdirSync(thumbDir, { recursive: true });

  const jobId = `${hash}_${count}`;
  const existing = thumbJobs.get(jobId);
  if (existing && (existing.status === 'running' || existing.status === 'done')) {
    return existing;
  }

  const items = [];
  for (let i = 0; i < count; i++) {
    // Center each thumbnail in its time slot so first & last frames aren't black/EOF
    const time = Math.min(
      Math.max(0, ((i + 0.5) / count) * duration),
      Math.max(0, duration - 0.1)
    );
    const filename = `thumb_${String(i).padStart(4, '0')}.jpg`;
    const fullPath = path.join(thumbDir, filename);
    const exists = fs.existsSync(fullPath) && fs.statSync(fullPath).size > 0;
    items.push({
      index: i,
      time,
      filename,
      fullPath,
      url: `/api/thumbnails/${encodeURIComponent(jobId)}/${filename}`,
      ready: exists,
    });
  }

  const job = {
    jobId,
    hash,
    count,
    duration,
    status: 'running',
    completed: items.filter((it) => it.ready).length,
    total: count,
    items,
    error: null,
  };
  thumbJobs.set(jobId, job);

  const pending = items.filter((it) => !it.ready);
  if (pending.length === 0) {
    job.status = 'done';
    return job;
  }

  // Worker pool of 4 concurrent fast-seek ffmpeg processes
  const CONCURRENCY = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < pending.length) {
      const item = pending[cursor++];
      try {
        await execFileAsync(FFMPEG_BIN, [
          '-hide_banner',
          '-loglevel', 'error',
          '-y',
          '-ss', item.time.toFixed(3),
          '-i', filePath,
          '-frames:v', '1',
          '-vf', 'scale=160:-2',
          '-q:v', '6',
          item.fullPath,
        ]);
        if (fs.existsSync(item.fullPath) && fs.statSync(item.fullPath).size > 0) {
          item.ready = true;
        }
      } catch (_) {
        // Skip failed frame gracefully
      } finally {
        job.completed++;
      }
    }
  }

  Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => worker()))
    .then(() => {
      job.status = 'done';
    })
    .catch((err) => {
      job.status = 'error';
      job.error = err.message;
    });

  return job;
}

function serializeThumbJob(job) {
  return {
    jobId: job.jobId,
    status: job.status,
    completed: job.completed,
    total: job.total,
    error: job.error,
    items: job.items.map((it) => ({
      index: it.index,
      time: it.time,
      url: it.url,
      ready: it.ready,
    })),
  };
}

// Fast audio waveform peak extraction (streams mono 1000Hz s16le PCM from ffmpeg)
function startWaveformJob(filePath, hash, duration, hasAudio) {
  const BUCKETS = 3000;
  const SAMPLE_RATE = 8000;
  const jobId = `${hash}_${BUCKETS}`;

  const existing = waveformJobs.get(jobId);
  if (existing && (existing.status === 'running' || existing.status === 'done' || existing.status === 'no_audio')) {
    return existing;
  }

  if (hasAudio === false) {
    const noAudioJob = {
      jobId,
      status: 'no_audio',
      progress: 1,
      peaks: [],
      error: null,
    };
    waveformJobs.set(jobId, noAudioJob);
    return noAudioJob;
  }

  const cacheFile = path.join(WAVEFORM_CACHE_DIR, `${jobId}.json`);
  if (fs.existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (Array.isArray(cached.peaks) && cached.peaks.length > 0) {
        const doneJob = {
          jobId,
          status: 'done',
          progress: 1,
          peaks: cached.peaks,
          error: null,
        };
        waveformJobs.set(jobId, doneJob);
        return doneJob;
      }
    } catch (_) {}
  }

  const job = {
    jobId,
    status: 'running',
    progress: 0,
    peaks: [],
    error: null,
  };
  waveformJobs.set(jobId, job);

  const expectedSamples = Math.max(1, Math.round(duration * SAMPLE_RATE));
  const samplesPerBucket = expectedSamples / BUCKETS;
  const rawPeaks = new Float32Array(BUCKETS);
  let sampleIndex = 0;
  let leftoverByte = null;

  const proc = spawn(FFMPEG_BIN, [
    '-hide_banner',
    '-loglevel', 'error',
    '-i', filePath,
    '-vn',
    '-map', '0:a:0',
    '-ac', '1',
    '-ar', String(SAMPLE_RATE),
    '-f', 's16le',
    'pipe:1',
  ]);

  let stderrTail = '';
  proc.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-1000);
  });

  proc.stdout.on('data', (chunk) => {
    let buf = chunk;
    if (leftoverByte !== null) {
      buf = Buffer.concat([leftoverByte, chunk]);
      leftoverByte = null;
    }
    if (buf.length % 2 === 1) {
      leftoverByte = buf.subarray(buf.length - 1);
      buf = buf.subarray(0, buf.length - 1);
    }

    for (let i = 0; i < buf.length; i += 2) {
      const val = Math.abs(buf.readInt16LE(i)) / 32768;
      const bucket = Math.min(BUCKETS - 1, Math.floor(sampleIndex / samplesPerBucket));
      if (val > rawPeaks[bucket]) rawPeaks[bucket] = val;
      sampleIndex++;
    }
    job.progress = Math.min(0.99, sampleIndex / expectedSamples);
  });

  proc.on('close', (code) => {
    if (sampleIndex === 0) {
      if (code === 0 || /matches no streams/i.test(stderrTail)) {
        job.status = 'no_audio';
        job.progress = 1;
        job.peaks = [];
      } else {
        job.status = 'error';
        job.error = stderrTail.trim() || `ffmpeg exited with code ${code}`;
      }
      return;
    }

    // Normalize peaks to 0..1 (rounded to 3 decimals for compact JSON)
    let maxPeak = 0;
    for (let i = 0; i < BUCKETS; i++) {
      if (rawPeaks[i] > maxPeak) maxPeak = rawPeaks[i];
    }
    const scale = maxPeak > 0.001 ? 1 / maxPeak : 1;
    const normalized = new Array(BUCKETS);
    for (let i = 0; i < BUCKETS; i++) {
      normalized[i] = Math.round(rawPeaks[i] * scale * 1000) / 1000;
    }

    job.peaks = normalized;
    job.progress = 1;
    job.status = 'done';

    try {
      fs.writeFileSync(cacheFile, JSON.stringify({ peaks: normalized }));
    } catch (_) {}
  });

  proc.on('error', (err) => {
    job.status = 'error';
    job.error = err.message;
  });

  return job;
}

function serializeWaveformJob(job) {
  return {
    jobId: job.jobId,
    status: job.status,
    progress: job.progress,
    peaks: job.status === 'done' ? job.peaks : [],
    error: job.error,
  };
}

// Stream video with HTTP Range support for instant seeking in multi-hour files
function handleVideoStream(req, res, filePath) {
  if (!filePath) {
    res.writeHead(400);
    return res.end('Missing path parameter');
  }
  let resolved;
  try {
    resolved = resolveAllowedPath(filePath);
  } catch (err) {
    res.writeHead(err.statusCode || 403);
    return res.end(err.message);
  }
  if (!fs.existsSync(resolved)) {
    res.writeHead(404);
    return res.end('Video file not found');
  }

  const stat = fs.statSync(resolved);
  const fileSize = stat.size;
  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      return res.end();
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;

    if (start >= fileSize || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      return res.end();
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });

    const stream = fs.createReadStream(resolved, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
    });
    const stream = fs.createReadStream(resolved);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  }
}

// On-demand single frame preview (for hover scrubbing or non-browser-native codecs)
function handleFramePreview(req, res, filePath, timeSec) {
  let resolved;
  try {
    resolved = filePath ? resolveAllowedPath(filePath) : '';
  } catch (err) {
    res.writeHead(err.statusCode || 403);
    return res.end(err.message);
  }
  if (!resolved || !fs.existsSync(resolved)) {
    res.writeHead(404);
    return res.end('File not found');
  }
  const safeTime = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0);
  const proc = spawn(FFMPEG_BIN, [
    '-hide_banner',
    '-loglevel', 'error',
    '-ss', safeTime.toFixed(3),
    '-i', resolved,
    '-frames:v', '1',
    '-vf', 'scale=640:-2',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-q:v', '5',
    'pipe:1',
  ]);

  const chunks = [];
  proc.stdout.on('data', (chunk) => chunks.push(chunk));
  proc.on('close', (code) => {
    if (code !== 0 || chunks.length === 0) {
      res.writeHead(500);
      return res.end('Could not extract frame');
    }
    const buf = Buffer.concat(chunks);
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=300',
    });
    res.end(buf);
  });
  proc.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
}

// Split job runner
function startSplitJob({ sourcePath, outputDir, segments, mode, overwrite, mediaType }) {
  const resolvedSource = resolveAllowedPath(sourcePath);
  if (!fs.existsSync(resolvedSource)) {
    throw new Error(`Source file not found: ${resolvedSource}`);
  }
  const jobId = crypto.randomBytes(8).toString('hex');
  const resolvedOutDir = CLOUD_MODE
    ? path.join(getSessionDirForPath(resolvedSource), 'output', jobId)
    : outputDir && outputDir.trim()
      ? path.resolve(outputDir.trim())
      : path.join(path.dirname(resolvedSource), 'output');
  fs.mkdirSync(resolvedOutDir, { recursive: true });

  const isAudioOnly = mediaType === 'audio';
  const sourceExt = path.extname(resolvedSource) || (isAudioOnly ? '.mp3' : '.mp4');

  const preparedSegments = segments.map((seg, idx) => {
    const start = Math.max(0, Number(seg.start) || 0);
    const end = Math.max(start, Number(seg.end) || 0);
    const duration = Math.max(0, end - start);
    let baseName = sanitizeFilename(seg.filename || `segment_${idx + 1}`);
    if (!baseName) baseName = `segment_${idx + 1}`;
    // Preserve original file extension
    if (path.extname(baseName).toLowerCase() !== sourceExt.toLowerCase()) {
      baseName = `${baseName}${sourceExt}`;
    }

    let outPath = path.join(resolvedOutDir, baseName);
    if (!overwrite && fs.existsSync(outPath)) {
      const stem = baseName.slice(0, -sourceExt.length);
      let suffix = 1;
      while (fs.existsSync(path.join(resolvedOutDir, `${stem} (${suffix})${sourceExt}`))) {
        suffix++;
      }
      baseName = `${stem} (${suffix})${sourceExt}`;
      outPath = path.join(resolvedOutDir, baseName);
    }

    return {
      index: idx,
      start,
      end,
      duration,
      filename: baseName,
      outputPath: outPath,
      status: 'pending',
      progress: 0,
      size: 0,
      error: null,
    };
  });

  const job = {
    jobId,
    sourcePath: resolvedSource,
    outputDir: resolvedOutDir,
    mode: mode === 'accurate' ? 'accurate' : 'copy',
    status: 'running',
    cancelled: false,
    currentIndex: 0,
    total: preparedSegments.length,
    completedCount: 0,
    overallProgress: 0,
    segments: preparedSegments,
    activeProcess: null,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  };
  splitJobs.set(jobId, job);

  (async () => {
    try {
      for (let i = 0; i < job.segments.length; i++) {
        if (job.cancelled) {
          job.segments[i].status = 'cancelled';
          continue;
        }
        const seg = job.segments[i];
        job.currentIndex = i;
        seg.status = 'running';

        if (seg.duration <= 0.05) {
          seg.status = 'skipped';
          seg.error = 'Segment duration too short';
          job.completedCount++;
          continue;
        }

        const args = ['-hide_banner', '-y'];
        if (isAudioOnly) {
          args.push(
            '-ss', seg.start.toFixed(3),
            '-i', resolvedSource,
            '-t', seg.duration.toFixed(3),
            '-vn',
            '-map', '0:a:0'
          );
          if (job.mode === 'copy') {
            args.push('-c:a', 'copy');
          }
          args.push('-avoid_negative_ts', 'make_zero', seg.outputPath);
        } else if (job.mode === 'copy') {
          // Fast input seek + lossless stream copy preserving original format & codecs
          args.push(
            '-ss', seg.start.toFixed(3),
            '-i', resolvedSource,
            '-t', seg.duration.toFixed(3),
            '-map', '0:v?',
            '-map', '0:a?',
            '-c', 'copy',
            '-avoid_negative_ts', 'make_zero',
            seg.outputPath
          );
        } else {
          // Frame-accurate cut: seek before input to get close, or accurate output seek
          args.push(
            '-ss', seg.start.toFixed(3),
            '-i', resolvedSource,
            '-t', seg.duration.toFixed(3),
            '-map', '0:v?',
            '-map', '0:a?',
            '-avoid_negative_ts', 'make_zero',
            seg.outputPath
          );
        }

        await new Promise((resolve) => {
          const proc = spawn(FFMPEG_BIN, args);
          job.activeProcess = proc;
          let stderrTail = '';

          proc.stderr.on('data', (chunk) => {
            const text = chunk.toString();
            stderrTail = (stderrTail + text).slice(-2000);
            const t = parseFfmpegTime(text);
            if (t !== null && seg.duration > 0) {
              seg.progress = Math.min(0.99, Math.max(0, t / seg.duration));
              job.overallProgress = (job.completedCount + seg.progress) / job.total;
            }
          });

          proc.on('close', (code) => {
            job.activeProcess = null;
            if (job.cancelled) {
              seg.status = 'cancelled';
              try {
                if (fs.existsSync(seg.outputPath)) fs.unlinkSync(seg.outputPath);
              } catch (_) {}
            } else if (code === 0 && fs.existsSync(seg.outputPath)) {
              seg.status = 'done';
              seg.progress = 1;
              seg.size = fs.statSync(seg.outputPath).size;
              job.completedCount++;
            } else {
              seg.status = 'error';
              const lines = stderrTail.trim().split('\n').filter(Boolean);
              seg.error = lines[lines.length - 1] || `ffmpeg exited with code ${code}`;
            }
            job.overallProgress = job.completedCount / job.total;
            resolve();
          });

          proc.on('error', (err) => {
            job.activeProcess = null;
            seg.status = 'error';
            seg.error = err.message;
            resolve();
          });
        });
      }

      if (job.cancelled) {
        job.status = 'cancelled';
      } else if (job.segments.some((s) => s.status === 'error')) {
        job.status = 'completed_with_errors';
      } else {
        job.status = 'done';
        job.overallProgress = 1;
      }
      job.finishedAt = Date.now();
    } catch (err) {
      job.status = 'error';
      job.error = err.message;
      job.finishedAt = Date.now();
    }
  })();

  return job;
}

function serializeSplitJob(job) {
  const doneCount = job.segments.filter((s) => s.status === 'done').length;
  return {
    jobId: job.jobId,
    sourcePath: job.sourcePath,
    outputDir: CLOUD_MODE ? '' : job.outputDir,
    mode: job.mode,
    status: job.status,
    currentIndex: job.currentIndex,
    total: job.total,
    completedCount: job.completedCount,
    overallProgress: job.overallProgress,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    error: job.error,
    zipUrl: CLOUD_MODE && doneCount > 0 ? `/api/cloud/download-zip/${encodeURIComponent(job.jobId)}` : null,
    segments: job.segments.map((s) => ({
      index: s.index,
      start: s.start,
      end: s.end,
      duration: s.duration,
      filename: s.filename,
      outputPath: CLOUD_MODE ? '' : s.outputPath,
      downloadUrl:
        CLOUD_MODE && s.status === 'done'
          ? `/api/cloud/download/${encodeURIComponent(job.jobId)}/${s.index}`
          : null,
      status: s.status,
      progress: s.progress,
      size: s.size,
      error: s.error,
    })),
  };
}

function serveStaticFile(res, urlPath) {
  const cleanPath = urlPath === '/' ? '/index.html' : urlPath;
  const safePath = path.normalize(cleanPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) {
    res.writeHead(404);
    return res.end('Not Found');
  }
  const stat = fs.statSync(fullPath);
  if (stat.isDirectory()) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = parsedUrl.pathname;

    // Health check for Cloud Run
    if (pathname === '/healthz' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, mode: CLOUD_MODE ? 'cloud' : 'local' });
    }

    // API Routes
    if (pathname === '/api/config' && req.method === 'GET') {
      const ffmpeg = await checkFfmpegVersion();
      return sendJson(res, 200, {
        mode: CLOUD_MODE ? 'cloud' : 'local',
        defaultOutputDir: CLOUD_MODE ? '' : DEFAULT_OUTPUT_DIR,
        platform: process.platform,
        authRequired: AUTH_REQUIRED,
        authenticated: isRequestAuthenticated(req),
        maxUploadBytes: MAX_UPLOAD_BYTES,
        sessionTtlHours: SESSION_TTL_HOURS,
        gcsDirectUpload: CLOUD_MODE && GCS_DIRECT_UPLOAD,
        ffmpeg,
      });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      if (!AUTH_REQUIRED) {
        return sendJson(res, 200, { ok: true, authenticated: true });
      }
      const ip = getClientIp(req);
      const rate = checkLoginRateLimit(ip);
      if (!rate.allowed) {
        return sendJson(res, 429, {
          error: `Too many failed attempts. Please try again in ${rate.waitSec}s.`,
        });
      }
      const body = await readJsonBody(req);
      const candidate = String(body.passphrase || '').trim();
      if (!candidate || !timingSafeEqualStr(candidate, ACCESS_PASSPHRASE)) {
        recordFailedLogin(ip);
        return sendJson(res, 401, { error: 'Incorrect passphrase.' });
      }
      loginAttempts.delete(ip);
      const token = createAuthToken();
      const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(AUTH_TTL_MS / 1000)}${secureFlag}`,
      });
      return res.end(JSON.stringify({ ok: true, authenticated: true }));
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    // Enforce passphrase auth on all remaining /api/* endpoints when enabled
    if (pathname.startsWith('/api/') && !isRequestAuthenticated(req)) {
      return sendJson(res, 401, { error: 'Passphrase required.', authRequired: true });
    }

    // Cloud Upload & Download Routes
    if (pathname === '/api/cloud/upload/init' && req.method === 'POST') {
      if (!CLOUD_MODE) {
        return sendJson(res, 400, { error: 'Upload endpoint is only active in cloud mode.' });
      }
      const body = await readJsonBody(req);
      const rawName = path.basename(String(body.filename || 'media.mp4'));
      const safeName = sanitizeFilename(rawName) || 'media.mp4';
      const size = Number(body.size) || 0;
      const contentType = String(body.contentType || 'application/octet-stream');
      if (size > MAX_UPLOAD_BYTES) {
        return sendJson(res, 413, {
          error: `File exceeds the ${Math.round(MAX_UPLOAD_MB / 1024 * 10) / 10} GB upload limit.`,
        });
      }

      const sessionId = crypto.randomBytes(12).toString('hex');
      const sourceDir = path.join(SESSIONS_DIR, sessionId, 'source');
      fs.mkdirSync(sourceDir, { recursive: true });
      const targetPath = path.join(sourceDir, safeName);

      let strategy = 'chunked';
      let uploadUrl = null;

      if (GCS_DIRECT_UPLOAD) {
        try {
          const objectName = `sessions/${sessionId}/source/${safeName}`;
          uploadUrl = await initiateGcsResumableUpload({
            objectName,
            contentType,
            size,
            origin: req.headers.origin || '',
          });
          strategy = 'gcs';
        } catch (err) {
          console.warn('[GCS Direct Upload Fallback -> chunked]:', err.message);
        }
      }

      const now = Date.now();
      cloudUploads.set(sessionId, {
        uploadId: sessionId,
        sessionId,
        targetPath,
        filename: safeName,
        size,
        strategy,
        receivedBytes: 0,
        createdAt: now,
        updatedAt: now,
      });

      return sendJson(res, 200, {
        uploadId: sessionId,
        strategy,
        uploadUrl,
        filePath: targetPath,
        chunkSize: strategy === 'gcs' ? 16 * 1024 * 1024 : 8 * 1024 * 1024,
      });
    }

    if (pathname === '/api/cloud/upload/chunk' && req.method === 'POST') {
      if (!CLOUD_MODE) {
        return sendJson(res, 400, { error: 'Upload endpoint is only active in cloud mode.' });
      }
      const uploadId = parsedUrl.searchParams.get('uploadId') || '';
      const offset = parseInt(parsedUrl.searchParams.get('offset') || '0', 10);
      const record = cloudUploads.get(uploadId);
      if (!record) {
        return sendJson(res, 404, { error: 'Upload session not found.' });
      }
      if (!Number.isFinite(offset) || offset < 0) {
        return sendJson(res, 400, { error: 'Invalid chunk offset.' });
      }

      const MAX_CHUNK_BYTES = 24 * 1024 * 1024;
      let chunkBytes = 0;

      await new Promise((resolve, reject) => {
        const flags = offset === 0 ? 'w' : 'r+';
        if (offset > 0 && !fs.existsSync(record.targetPath)) {
          return reject(new Error('Upload file missing for non-zero offset'));
        }
        const ws = fs.createWriteStream(record.targetPath, { flags, start: offset });
        req.on('data', (chunk) => {
          chunkBytes += chunk.length;
          if (chunkBytes > MAX_CHUNK_BYTES || offset + chunkBytes > MAX_UPLOAD_BYTES) {
            req.destroy();
            ws.destroy(new Error('Upload size limit exceeded'));
          }
        });
        req.on('error', (err) => {
          ws.destroy();
          reject(err);
        });
        ws.on('error', reject);
        ws.on('finish', resolve);
        req.pipe(ws);
      });

      record.receivedBytes = Math.max(record.receivedBytes, offset + chunkBytes);
      record.updatedAt = Date.now();
      return sendJson(res, 200, { ok: true, receivedBytes: record.receivedBytes });
    }

    if (pathname === '/api/cloud/upload/complete' && req.method === 'POST') {
      if (!CLOUD_MODE) {
        return sendJson(res, 400, { error: 'Upload endpoint is only active in cloud mode.' });
      }
      const body = await readJsonBody(req);
      const record = cloudUploads.get(String(body.uploadId || ''));
      if (!record) {
        return sendJson(res, 404, { error: 'Upload session not found.' });
      }
      // Wait briefly if GCS FUSE takes a moment to surface the finalized object
      let exists = fs.existsSync(record.targetPath);
      if (!exists && record.strategy === 'gcs') {
        for (let attempt = 0; attempt < 10 && !exists; attempt++) {
          await new Promise((r) => setTimeout(r, 300));
          exists = fs.existsSync(record.targetPath);
        }
      }
      if (!exists) {
        return sendJson(res, 404, { error: 'Uploaded file was not found on server.' });
      }
      const stat = fs.statSync(record.targetPath);
      record.updatedAt = Date.now();
      return sendJson(res, 200, {
        ok: true,
        path: record.targetPath,
        filename: record.filename,
        size: stat.size,
      });
    }

    if (pathname === '/api/cloud/upload/cancel' && req.method === 'POST') {
      if (!CLOUD_MODE) {
        return sendJson(res, 400, { error: 'Upload endpoint is only active in cloud mode.' });
      }
      const body = await readJsonBody(req);
      const uploadId = String(body.uploadId || '');
      const record = cloudUploads.get(uploadId);
      if (record) {
        cloudUploads.delete(uploadId);
        try {
          fs.rmSync(path.join(SESSIONS_DIR, record.sessionId), { recursive: true, force: true });
        } catch (_) {}
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/cloud/download/') && req.method === 'GET') {
      const parts = pathname.replace('/api/cloud/download/', '').split('/');
      if (parts.length !== 2) {
        res.writeHead(400);
        return res.end('Invalid download path');
      }
      const jobId = decodeURIComponent(parts[0]);
      const segIdx = parseInt(parts[1], 10);
      const job = splitJobs.get(jobId);
      const seg = job && job.segments[segIdx];
      if (!seg || seg.status !== 'done' || !fs.existsSync(seg.outputPath)) {
        res.writeHead(404);
        return res.end('Clip not found or expired');
      }
      const stat = fs.statSync(seg.outputPath);
      const ext = path.extname(seg.outputPath).toLowerCase();
      const safeName = sanitizeFilename(seg.filename) || `clip_${segIdx + 1}${ext}`;
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        'Cache-Control': 'no-store',
      });
      return fs.createReadStream(seg.outputPath).pipe(res);
    }

    if (pathname.startsWith('/api/cloud/download-zip/') && req.method === 'GET') {
      const jobId = decodeURIComponent(pathname.replace('/api/cloud/download-zip/', ''));
      const job = splitJobs.get(jobId);
      if (!job) {
        res.writeHead(404);
        return res.end('Split job not found or expired');
      }
      const readyFiles = job.segments
        .filter((s) => s.status === 'done' && fs.existsSync(s.outputPath))
        .map((s) => ({ name: s.filename, fullPath: s.outputPath }));
      if (readyFiles.length === 0) {
        res.writeHead(404);
        return res.end('No completed clips available');
      }
      const baseStem = path.basename(job.sourcePath, path.extname(job.sourcePath));
      return await streamZipArchive(res, readyFiles, `${baseStem}-clips.zip`);
    }

    if (pathname === '/api/pick-file' && req.method === 'POST') {
      if (CLOUD_MODE) {
        return sendJson(res, 400, { error: 'Native file picker is disabled in cloud mode. Please upload a file instead.' });
      }
      if (process.platform !== 'darwin') {
        return sendJson(res, 400, { error: 'Native picker is currently supported on macOS. Please enter the file path directly.' });
      }
      const selected = await pickMacFile();
      return sendJson(res, 200, { path: selected || null, cancelled: !selected });
    }

    if (pathname === '/api/pick-folder' && req.method === 'POST') {
      if (CLOUD_MODE) {
        return sendJson(res, 400, { error: 'Native folder picker is disabled in cloud mode.' });
      }
      if (process.platform !== 'darwin') {
        return sendJson(res, 400, { error: 'Native picker is currently supported on macOS. Please enter the folder path directly.' });
      }
      const body = await readJsonBody(req);
      const selected = await pickMacFolder(body.defaultDir || DEFAULT_OUTPUT_DIR);
      return sendJson(res, 200, { path: selected || null, cancelled: !selected });
    }

    if (pathname === '/api/open-folder' && req.method === 'POST') {
      if (CLOUD_MODE) {
        return sendJson(res, 400, { error: 'Opening local folders is disabled in cloud mode.' });
      }
      const body = await readJsonBody(req);
      const target = body.path ? path.resolve(body.path) : DEFAULT_OUTPUT_DIR;
      fs.mkdirSync(target, { recursive: true });
      if (process.platform === 'darwin') {
        spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
      }
      return sendJson(res, 200, { ok: true, path: target });
    }

    if (pathname === '/api/probe' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.path || !String(body.path).trim()) {
        return sendJson(res, 400, { error: 'Please provide a video file path.' });
      }
      const info = await probeVideo(String(body.path).trim());
      return sendJson(res, 200, info);
    }

    if (pathname === '/api/stream' && req.method === 'GET') {
      const filePath = parsedUrl.searchParams.get('path');
      return handleVideoStream(req, res, filePath);
    }

    if (pathname === '/api/frame' && req.method === 'GET') {
      const filePath = parsedUrl.searchParams.get('path');
      const timeSec = parseFloat(parsedUrl.searchParams.get('time') || '0');
      return handleFramePreview(req, res, filePath, timeSec);
    }

    if (pathname === '/api/thumbnails/start' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.path || !body.hash || !body.duration) {
        return sendJson(res, 400, { error: 'Missing required fields: path, hash, duration' });
      }
      const allowedPath = resolveAllowedPath(body.path);
      const job = startThumbnailJob(
        allowedPath,
        String(body.hash),
        Number(body.duration),
        body.count ? Number(body.count) : null
      );
      return sendJson(res, 200, serializeThumbJob(job));
    }

    if (pathname.startsWith('/api/thumbnails/status/') && req.method === 'GET') {
      const jobId = decodeURIComponent(pathname.replace('/api/thumbnails/status/', ''));
      const job = thumbJobs.get(jobId);
      if (!job) return sendJson(res, 404, { error: 'Thumbnail job not found' });
      return sendJson(res, 200, serializeThumbJob(job));
    }

    if (pathname.startsWith('/api/thumbnails/') && req.method === 'GET') {
      const parts = pathname.replace('/api/thumbnails/', '').split('/');
      if (parts.length !== 2) {
        res.writeHead(400);
        return res.end('Bad thumbnail path');
      }
      const jobId = path.basename(decodeURIComponent(parts[0]));
      const filename = path.basename(decodeURIComponent(parts[1]));
      const filePath = path.join(CACHE_DIR, jobId, filename);
      if (!filePath.startsWith(CACHE_DIR) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        return res.end('Thumbnail not ready');
      }
      const stat = fs.statSync(filePath);
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': stat.size,
        'Cache-Control': 'public, max-age=86400',
      });
      return fs.createReadStream(filePath).pipe(res);
    }

    if (pathname === '/api/waveform/start' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.path || !body.hash || !body.duration) {
        return sendJson(res, 400, { error: 'Missing required fields: path, hash, duration' });
      }
      const allowedPath = resolveAllowedPath(body.path);
      const job = startWaveformJob(
        allowedPath,
        String(body.hash),
        Number(body.duration),
        body.hasAudio !== false
      );
      return sendJson(res, 200, serializeWaveformJob(job));
    }

    if (pathname.startsWith('/api/waveform/status/') && req.method === 'GET') {
      const jobId = decodeURIComponent(pathname.replace('/api/waveform/status/', ''));
      const job = waveformJobs.get(jobId);
      if (!job) return sendJson(res, 404, { error: 'Waveform job not found' });
      return sendJson(res, 200, serializeWaveformJob(job));
    }

    if (pathname === '/api/split' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.sourcePath || !Array.isArray(body.segments) || body.segments.length === 0) {
        return sendJson(res, 400, { error: 'Missing sourcePath or segments' });
      }
      const job = startSplitJob({
        sourcePath: body.sourcePath,
        outputDir: body.outputDir,
        segments: body.segments,
        mode: body.mode || 'copy',
        overwrite: Boolean(body.overwrite),
        mediaType: body.mediaType || 'video',
      });
      return sendJson(res, 200, serializeSplitJob(job));
    }

    if (pathname.startsWith('/api/split/status/') && req.method === 'GET') {
      const jobId = pathname.replace('/api/split/status/', '');
      const job = splitJobs.get(jobId);
      if (!job) return sendJson(res, 404, { error: 'Split job not found' });
      return sendJson(res, 200, serializeSplitJob(job));
    }

    if (pathname.startsWith('/api/split/cancel/') && req.method === 'POST') {
      const jobId = pathname.replace('/api/split/cancel/', '');
      const job = splitJobs.get(jobId);
      if (!job) return sendJson(res, 404, { error: 'Split job not found' });
      job.cancelled = true;
      if (job.activeProcess) {
        try {
          job.activeProcess.kill('SIGTERM');
        } catch (_) {}
      }
      return sendJson(res, 200, serializeSplitJob(job));
    }

    // Static frontend files
    if (req.method === 'GET') {
      return serveStaticFile(res, pathname);
    }

    res.writeHead(405);
    res.end('Method Not Allowed');
  } catch (err) {
    console.error('[Server Error]', err);
    if (!res.headersSent) {
      sendJson(res, err.statusCode || 500, { error: err.message || 'Internal Server Error' });
    }
  }
});

function startServer(port) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && !CLOUD_MODE) {
      console.log(`Port ${port} is busy, trying ${port + 1}...`);
      startServer(port + 1);
    } else {
      throw err;
    }
  });
  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${port}`;
    console.log(`\n  Video Splitter (${CLOUD_MODE ? 'CLOUD MODE' : 'LOCAL MODE'}) is running at: ${url}`);
    if (CLOUD_MODE) {
      console.log(`  Cloud work directory:         ${CLOUD_WORK_DIR}`);
      console.log(`  Passphrase protection:        ${AUTH_REQUIRED ? 'ENABLED' : 'disabled'}`);
      console.log(`  GCS direct upload:            ${GCS_DIRECT_UPLOAD ? `ENABLED (${GCS_BUCKET})` : 'chunked via server'}`);
      console.log(`  Auto-cleanup TTL:             ${SESSION_TTL_HOURS}h`);
    } else {
      console.log(`  Default output folder:        ${DEFAULT_OUTPUT_DIR}`);
    }
    console.log(`  FFmpeg binary:                ${FFMPEG_BIN}\n`);
  });
}

startServer(PORT);
