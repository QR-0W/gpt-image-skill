#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Zero-dependency CLI for GPT Image generation, editing, and multi-turn refinement.
 * Works with any OpenAI-compatible /v1/images/generations & /v1/images/edits endpoint.
 * Requires Node.js 20+.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const VERSION = '1.0.0';
export const DEFAULT_MODEL = 'gpt-image-2.6-flare';
export const DEFAULT_QUALITY = 'auto';
export const DEFAULT_TIMEOUT_MS = 300_000;

export const SIZE_ALIASES = {
  auto: 'auto',
  '1k': '1024x1024',
  square: '1024x1024',
  landscape: '1536x1024',
  portrait: '1024x1536',
  '2k': '2048x2048',
  '2k-wide': '2048x1152',
  '2k-tall': '1152x2048',
  '4k': '2048x2048',
  '4k-wide': '3840x2160',
  '4k-tall': '2160x3840',
};

const VALID_QUALITIES = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'auto']);
const VALID_COMPLEXITIES = new Set(['low', 'medium', 'high']);
const VALID_BACKGROUNDS = new Set(['auto', 'opaque', 'transparent']);
const VALID_FORMATS = new Set(['png', 'jpeg', 'webp', 'gif']);
const VALID_MODERATIONS = new Set(['auto', 'low']);

export function expandHome(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

export function normalizeBaseUrl(raw) {
  if (!raw || !String(raw).trim()) return '';
  const trimmed = String(raw).trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid base URL: "${raw}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Base URL must use http or https: "${raw}"`);
  }
  if (parsed.pathname === '' || parsed.pathname === '/') {
    return `${trimmed}/v1`;
  }
  return trimmed;
}

export function normalizeSize(raw) {
  if (!raw || !String(raw).trim()) return undefined;
  const s = String(raw).trim().toLowerCase();
  if (SIZE_ALIASES[s]) return SIZE_ALIASES[s];
  if (/^\d+x\d+$/.test(s)) return s;
  throw new Error(`Invalid size "${raw}". Use auto, 1k/2k/landscape/portrait/4k-wide, or WIDTHxHEIGHT.`);
}

export function defaultConfigPath(env = process.env) {
  if (env.IMAGEGEN_CONFIG && env.IMAGEGEN_CONFIG.trim()) {
    return path.resolve(expandHome(env.IMAGEGEN_CONFIG.trim()));
  }
  return path.join(os.homedir(), '.ai-proxy-imagegen', 'config.json');
}

export function loadConfig(cliOverrides = {}, env = process.env) {
  const cfgPath = defaultConfigPath(env);
  let fileCfg = {};
  if (fs.existsSync(cfgPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch (err) {
      throw new Error(`Failed to parse config file ${cfgPath}: ${err.message}`);
    }
  }

  const apiKey = (
    cliOverrides.apiKey ||
    env.IMAGEGEN_API_KEY ||
    env.OPENAI_API_KEY ||
    fileCfg.api_key ||
    ''
  ).trim();

  const rawBaseUrl = (
    cliOverrides.baseUrl ||
    env.IMAGEGEN_BASE_URL ||
    env.OPENAI_BASE_URL ||
    fileCfg.base_url ||
    ''
  ).trim();

  const outputDirRaw = (
    cliOverrides.outDir ||
    env.IMAGEGEN_OUTPUT_DIR ||
    fileCfg.output_dir ||
    path.join(os.homedir(), 'generated-images')
  ).trim();

  const defaultModel = (
    env.IMAGEGEN_DEFAULT_MODEL ||
    fileCfg.default_model ||
    DEFAULT_MODEL
  ).trim();

  const defaultQuality = (
    env.IMAGEGEN_DEFAULT_QUALITY ||
    fileCfg.default_quality ||
    DEFAULT_QUALITY
  ).trim();

  const timeoutMs = Number(
    cliOverrides.timeoutMs ||
      env.IMAGEGEN_TIMEOUT_MS ||
      fileCfg.timeout_ms ||
      DEFAULT_TIMEOUT_MS
  );

  return {
    configPath: cfgPath,
    apiKey,
    baseUrl: rawBaseUrl ? normalizeBaseUrl(rawBaseUrl) : '',
    outputDir: path.resolve(expandHome(outputDirRaw)),
    defaultModel,
    defaultQuality,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs >= 10_000 ? timeoutMs : DEFAULT_TIMEOUT_MS,
  };
}

export function redactSecrets(text, secret) {
  let out = String(text ?? '');
  if (secret && secret.length >= 6) {
    out = out.split(secret).join('[REDACTED]');
  }
  out = out.replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]');
  return out;
}

export function sanitizeSessionId(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (cleaned) return cleaned;
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const rand = crypto.randomBytes(2).toString('hex');
  return `${stamp}-${rand}`;
}

export function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  const multi = new Set(['in', 'ref']);

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const eqIdx = token.indexOf('=');
    let key;
    let val;
    if (eqIdx !== -1) {
      key = token.slice(2, eqIdx);
      val = token.slice(eqIdx + 1);
    } else {
      key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        val = true;
      } else {
        val = next;
        i++;
      }
    }
    if (multi.has(key)) {
      if (!Array.isArray(flags[key])) flags[key] = [];
      if (typeof val === 'string' && val.trim() !== '') {
        flags[key].push(val.trim());
      }
    } else {
      flags[key] = val;
    }
  }
  return { command: positional[0] || 'help', rest: positional.slice(1), flags };
}

function optStr(val) {
  if (val === undefined || val === null || val === false || val === true) return undefined;
  const s = String(val).trim();
  return s === '' ? undefined : s;
}

function optInt(val, name) {
  const s = optStr(val);
  if (s === undefined) return undefined;
  const n = Number(s);
  if (!Number.isInteger(n)) {
    throw new Error(`--${name} must be an integer, got "${val}"`);
  }
  return n;
}

export function resolveSharedOptions(flags, cfg, mode) {
  const model = optStr(flags.model) || cfg.defaultModel || DEFAULT_MODEL;
  const size = normalizeSize(optStr(flags.size));
  const quality = optStr(flags.quality);
  if (quality && !VALID_QUALITIES.has(quality)) {
    throw new Error(`Invalid --quality "${quality}". Allowed: ${[...VALID_QUALITIES].join(', ')}`);
  }
  const complexity = optStr(flags.complexity);
  if (complexity && !VALID_COMPLEXITIES.has(complexity)) {
    throw new Error(`Invalid --complexity "${complexity}". Allowed: ${[...VALID_COMPLEXITIES].join(', ')}`);
  }
  const background = optStr(flags.background);
  if (background && !VALID_BACKGROUNDS.has(background)) {
    throw new Error(`Invalid --background "${background}". Allowed: ${[...VALID_BACKGROUNDS].join(', ')}`);
  }
  let format = optStr(flags.format)?.toLowerCase();
  if (format === 'jpg') format = 'jpeg';
  if (format && !VALID_FORMATS.has(format)) {
    throw new Error(`Invalid --format "${format}". Allowed: png, jpeg, webp, gif`);
  }
  if ((mode === 'edit' || mode === 'refine') && format === 'gif') {
    throw new Error('gif format is only supported by generate, not edit/refine');
  }
  const effectiveFormat = format || 'png';
  if (background === 'transparent' && effectiveFormat === 'jpeg') {
    throw new Error('background=transparent cannot be used with format=jpeg');
  }

  let n = optInt(flags.n, 'n');
  if (n !== undefined && n <= 0) n = undefined;
  if (n !== undefined && n > 4) {
    throw new Error('--n must be between 1 and 4');
  }

  let compression = optInt(flags.compression, 'compression');
  if (effectiveFormat !== 'jpeg' && effectiveFormat !== 'webp') {
    compression = undefined;
  } else if (compression !== undefined && (compression < 0 || compression > 100)) {
    throw new Error('--compression must be between 0 and 100');
  }

  let frameCount = optInt(flags['frame-count'], 'frame-count');
  let frameDurationMs = optInt(flags['frame-duration-ms'], 'frame-duration-ms');
  if (mode !== 'generate' || effectiveFormat !== 'gif') {
    frameCount = undefined;
    frameDurationMs = undefined;
  } else {
    if (frameCount !== undefined && (frameCount < 2 || frameCount > 16)) {
      throw new Error('--frame-count must be between 2 and 16');
    }
    if (frameDurationMs !== undefined && frameDurationMs < 20) {
      throw new Error('--frame-duration-ms must be >= 20');
    }
  }

  const moderation = optStr(flags.moderation);
  if (moderation && !VALID_MODERATIONS.has(moderation)) {
    throw new Error(`Invalid --moderation "${moderation}". Allowed: auto, low`);
  }

  const mask = optStr(flags.mask);
  const markup = optStr(flags.markup);
  if (mask && markup) {
    throw new Error('--mask and --markup cannot be combined');
  }

  return {
    model,
    size,
    quality,
    complexity,
    background,
    output_format: format,
    effectiveFormat,
    n,
    output_compression: compression,
    frame_count: frameCount,
    frame_duration_ms: frameDurationMs,
    moderation,
    mask,
    markup,
  };
}

function readPrompt(flags) {
  const inline = optStr(flags.prompt);
  const filePath = optStr(flags['prompt-file']);
  if (inline && filePath) {
    throw new Error('Pass either --prompt or --prompt-file, not both');
  }
  if (filePath) {
    const resolved = path.resolve(expandHome(filePath));
    if (!fs.existsSync(resolved)) {
      throw new Error(`Prompt file not found: ${resolved}`);
    }
    const content = fs.readFileSync(resolved, 'utf8').trim();
    if (!content) throw new Error(`Prompt file is empty: ${resolved}`);
    return content;
  }
  if (!inline) {
    throw new Error('Missing required --prompt "..." (or --prompt-file <path>)');
  }
  return inline;
}

function detectMimeAndExt(buffer, filenameHint = '') {
  if (buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  if (buffer.length >= 6 && buffer.subarray(0, 6).toString('ascii').startsWith('GIF8')) {
    return { mime: 'image/gif', ext: '.gif' };
  }
  const lower = filenameHint.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return { mime: 'image/jpeg', ext: '.jpg' };
  if (lower.endsWith('.webp')) return { mime: 'image/webp', ext: '.webp' };
  if (lower.endsWith('.gif')) return { mime: 'image/gif', ext: '.gif' };
  return { mime: 'image/png', ext: '.png' };
}

async function loadImageBlob(rawPath, label, pngOnly = false) {
  const resolved = path.resolve(expandHome(rawPath));
  if (!fs.existsSync(resolved)) {
    throw new Error(`${label} file not found: ${resolved}`);
  }
  const buf = await fsp.readFile(resolved);
  const { mime, ext } = detectMimeAndExt(buf, resolved);
  if (pngOnly && mime !== 'image/png') {
    throw new Error(`${label} must be a PNG image: ${resolved}`);
  }
  const baseName = path.basename(resolved).includes('.') ? path.basename(resolved) : `${label}${ext}`;
  return { resolved, blob: new Blob([buf], { type: mime }), filename: baseName, mime };
}

async function decodeApiImages(payload, timeoutMs) {
  const items = Array.isArray(payload?.data) ? payload.data : [];
  if (items.length === 0) {
    throw new Error('API returned no images. Check base_url (must include /v1) and model access.');
  }
  const buffers = [];
  const revisedPrompts = [];
  for (const item of items) {
    if (item.revised_prompt) revisedPrompts.push(item.revised_prompt);
    if (item.b64_json) {
      const clean = item.b64_json.replace(/^data:[^,]*;base64,/, '');
      buffers.push(Buffer.from(clean, 'base64'));
    } else if (item.url) {
      const r = await fetch(item.url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`Failed to download generated image (HTTP ${r.status})`);
      buffers.push(Buffer.from(await r.arrayBuffer()));
    } else {
      throw new Error('API image entry had neither b64_json nor url');
    }
  }
  return { buffers, revisedPrompts, usage: payload.usage || null };
}

async function parseErrorResponse(res, apiKey) {
  const text = await res.text().catch(() => '');
  let detail = text || res.statusText || `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(text);
    detail = parsed?.error?.message || parsed?.message || detail;
  } catch {
    // keep raw text
  }
  return new Error(`API error (${res.status}): ${redactSecrets(detail.slice(0, 500), apiKey)}`);
}

async function callGenerateApi(cfg, prompt, opts) {
  const body = { model: opts.model, prompt };
  if (opts.size) body.size = opts.size;
  if (opts.quality) body.quality = opts.quality;
  if (opts.complexity) body.complexity = opts.complexity;
  if (opts.background) body.background = opts.background;
  if (opts.output_format) body.output_format = opts.output_format;
  if (opts.n) body.n = opts.n;
  if (opts.output_compression !== undefined) body.output_compression = opts.output_compression;
  if (opts.frame_count !== undefined) body.frame_count = opts.frame_count;
  if (opts.frame_duration_ms !== undefined) body.frame_duration_ms = opts.frame_duration_ms;
  if (opts.moderation) body.moderation = opts.moderation;

  const res = await fetch(`${cfg.baseUrl}/images/generations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(cfg.timeoutMs),
  });
  if (!res.ok) throw await parseErrorResponse(res, cfg.apiKey);
  return decodeApiImages(await res.json(), cfg.timeoutMs);
}

async function callEditApi(cfg, prompt, inputPaths, opts) {
  if (!inputPaths || inputPaths.length === 0) {
    throw new Error('edit/refine requires at least one input image (--in <path>)');
  }
  if (inputPaths.length > 16) {
    throw new Error('At most 16 input images are supported');
  }

  const loaded = await Promise.all(
    inputPaths.map((p, idx) => loadImageBlob(p, `image[${idx}]`))
  );
  const form = new FormData();
  form.append('model', opts.model);
  form.append('prompt', prompt);
  if (opts.size) form.append('size', opts.size);
  if (opts.quality) form.append('quality', opts.quality);
  if (opts.complexity) form.append('complexity', opts.complexity);
  if (opts.background) form.append('background', opts.background);
  if (opts.output_format) form.append('output_format', opts.output_format);
  if (opts.n) form.append('n', String(opts.n));
  if (opts.output_compression !== undefined) {
    form.append('output_compression', String(opts.output_compression));
  }
  if (opts.moderation) form.append('moderation', opts.moderation);

  const fieldName = loaded.length === 1 ? 'image' : 'image[]';
  for (const item of loaded) {
    form.append(fieldName, item.blob, item.filename);
  }
  if (opts.mask) {
    const maskImg = await loadImageBlob(opts.mask, 'mask', true);
    form.append('mask', maskImg.blob, maskImg.filename);
  }
  if (opts.markup) {
    const markupImg = await loadImageBlob(opts.markup, 'markup', true);
    form.append('markup', markupImg.blob, markupImg.filename);
  }

  const res = await fetch(`${cfg.baseUrl}/images/edits`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: form,
    signal: AbortSignal.timeout(cfg.timeoutMs),
  });
  if (!res.ok) throw await parseErrorResponse(res, cfg.apiKey);
  return {
    ...(await decodeApiImages(await res.json(), cfg.timeoutMs)),
    resolvedInputs: loaded.map((x) => x.resolved),
  };
}

export async function saveSessionTurn({
  outputDir,
  sessionId,
  mode,
  parentVersion,
  inputImages,
  model,
  prompt,
  options,
  buffers,
  revisedPrompts,
  usage,
  elapsedSeconds,
  copyOut,
  overwrite,
}) {
  const safeId = sanitizeSessionId(sessionId);
  const sessionDir = path.join(outputDir, safeId);
  await fsp.mkdir(sessionDir, { recursive: true });

  const sessionFile = path.join(sessionDir, 'session.json');
  let sessionData = {
    version: 1,
    session_id: safeId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    default_model: model,
    turns: [],
  };
  if (fs.existsSync(sessionFile)) {
    sessionData = JSON.parse(await fsp.readFile(sessionFile, 'utf8'));
  }

  const turnNum = (sessionData.turns?.length || 0) + 1;
  const versionTag = `v${turnNum}`;
  const savedFiles = [];

  for (let i = 0; i < buffers.length; i++) {
    const buf = buffers[i];
    const { ext, mime } = detectMimeAndExt(buf, `.${options.effectiveFormat || 'png'}`);
    const fileName = buffers.length === 1 ? `${versionTag}${ext}` : `${versionTag}_${i + 1}${ext}`;
    const fullPath = path.join(sessionDir, fileName);
    await fsp.writeFile(fullPath, buf);
    savedFiles.push({ path: fullPath, bytes: buf.length, mime_type: mime });
  }

  let copiedTo = null;
  if (copyOut) {
    let dest = path.resolve(expandHome(copyOut));
    if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) {
      dest = path.join(dest, path.basename(savedFiles[0].path));
    }
    if (fs.existsSync(dest) && !overwrite) {
      const parsed = path.parse(dest);
      let idx = 2;
      while (fs.existsSync(path.join(parsed.dir, `${parsed.name}-v${idx}${parsed.ext}`))) {
        idx++;
      }
      dest = path.join(parsed.dir, `${parsed.name}-v${idx}${parsed.ext}`);
    }
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(savedFiles[0].path, dest);
    copiedTo = dest;
  }

  const turnRecord = {
    version: versionTag,
    mode,
    parent_version: parentVersion || null,
    input_images: inputImages || [],
    model,
    prompt,
    options: {
      size: options.size || 'auto',
      quality: options.quality || 'auto',
      complexity: options.complexity || null,
      background: options.background || null,
      format: options.effectiveFormat || 'png',
    },
    files: savedFiles,
    copied_to: copiedTo,
    usage,
    revised_prompts: revisedPrompts,
    elapsed_seconds: elapsedSeconds,
    created_at: new Date().toISOString(),
  };

  sessionData.turns.push(turnRecord);
  sessionData.default_model = model;
  sessionData.updated_at = turnRecord.created_at;
  await fsp.writeFile(sessionFile, JSON.stringify(sessionData, null, 2) + '\n', 'utf8');

  const latestPointer = {
    session_id: safeId,
    session_dir: sessionDir,
    latest_version: versionTag,
    latest_file: savedFiles[0].path,
    default_model: model,
    updated_at: turnRecord.created_at,
  };
  await fsp.writeFile(
    path.join(outputDir, '.latest-session.json'),
    JSON.stringify(latestPointer, null, 2) + '\n',
    'utf8'
  );

  return { session_id: safeId, session_dir: sessionDir, turn: turnRecord };
}

export function resolveRefineSource(outputDir, { sessionId, useLast, fromVersion }) {
  let targetSessionId = optStr(sessionId);
  if (!targetSessionId) {
    const latestFile = path.join(outputDir, '.latest-session.json');
    if (!fs.existsSync(latestFile)) {
      throw new Error(`No previous imagegen session found in ${outputDir}. Run generate or edit first.`);
    }
    const latest = JSON.parse(fs.readFileSync(latestFile, 'utf8'));
    targetSessionId = latest.session_id;
  }

  const sessionDir = path.join(outputDir, targetSessionId);
  const sessionFile = path.join(sessionDir, 'session.json');
  if (!fs.existsSync(sessionFile)) {
    throw new Error(`Session not found: ${targetSessionId} (${sessionFile})`);
  }
  const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  const turns = Array.isArray(session.turns) ? session.turns : [];
  if (turns.length === 0) {
    throw new Error(`Session ${targetSessionId} has no recorded versions`);
  }

  let sourceTurn = turns[turns.length - 1];
  const wantVer = optStr(fromVersion);
  if (wantVer) {
    const normalized = wantVer.startsWith('v') ? wantVer : `v${wantVer}`;
    const found = turns.find((t) => t.version === normalized);
    if (!found) {
      throw new Error(`Version ${normalized} not found in session ${targetSessionId}`);
    }
    sourceTurn = found;
  }

  const sourceImage = sourceTurn.files?.[0]?.path;
  if (!sourceImage || !fs.existsSync(sourceImage)) {
    throw new Error(`Source image for ${sourceTurn.version} is missing on disk: ${sourceImage}`);
  }

  return {
    sessionId: session.session_id,
    parentVersion: sourceTurn.version,
    sourceImage,
    inheritedModel: sourceTurn.model || session.default_model || DEFAULT_MODEL,
  };
}

function requireCredentials(cfg) {
  if (!cfg.baseUrl) {
    throw new Error(
      `Missing base_url. Run: node imagegen.mjs config --base-url https://<your-gateway>/v1 --api-key <key> (or set OPENAI_BASE_URL)`
    );
  }
  if (!cfg.apiKey) {
    throw new Error(
      `Missing api_key. Run: node imagegen.mjs config --base-url ${cfg.baseUrl} --api-key <key> (or set OPENAI_API_KEY)`
    );
  }
}

async function cmdModels(cfg) {
  requireCredentials(cfg);
  const res = await fetch(`${cfg.baseUrl}/models`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw await parseErrorResponse(res, cfg.apiKey);
  const data = await res.json();
  const all = (data.data || []).map((m) => m.id).filter(Boolean);
  const imageModels = all.filter((id) => /image|dall-e|flux|imagen|banana/i.test(id)).sort();
  return {
    status: 'ok',
    base_url: cfg.baseUrl,
    total_models: all.length,
    image_models: imageModels,
  };
}

async function cmdDoctor(cfg) {
  const checks = {
    version: VERSION,
    node: process.version,
    config_path: cfg.configPath,
    config_exists: fs.existsSync(cfg.configPath),
    base_url: cfg.baseUrl || null,
    api_key_set: Boolean(cfg.apiKey),
    output_dir: cfg.outputDir,
    default_model: cfg.defaultModel,
    default_quality: cfg.defaultQuality,
    gateway_reachable: false,
    image_models: [],
  };
  await fsp.mkdir(cfg.outputDir, { recursive: true });
  checks.output_dir_writable = true;

  if (cfg.baseUrl && cfg.apiKey) {
    try {
      const m = await cmdModels(cfg);
      checks.gateway_reachable = true;
      checks.image_models = m.image_models;
    } catch (err) {
      checks.gateway_error = redactSecrets(err.message, cfg.apiKey);
    }
  }
  return checks;
}

async function cmdConfig(flags, env = process.env) {
  const cfgPath = defaultConfigPath(env);
  let current = {};
  if (fs.existsSync(cfgPath)) {
    current = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
  const next = { ...current };
  const baseUrl = optStr(flags['base-url']);
  if (baseUrl) next.base_url = normalizeBaseUrl(baseUrl);
  const apiKey = optStr(flags['api-key']);
  if (apiKey) next.api_key = apiKey;
  const outDir = optStr(flags['out-dir']);
  if (outDir) next.output_dir = path.resolve(expandHome(outDir));
  const defaultModel = optStr(flags['default-model']);
  if (defaultModel) next.default_model = defaultModel;
  const defaultQuality = optStr(flags['default-quality']);
  if (defaultQuality) {
    if (!VALID_QUALITIES.has(defaultQuality)) {
      throw new Error(`Invalid --default-quality "${defaultQuality}"`);
    }
    next.default_quality = defaultQuality;
  }

  await fsp.mkdir(path.dirname(cfgPath), { recursive: true });
  await fsp.writeFile(cfgPath, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    await fsp.chmod(cfgPath, 0o600).catch(() => {});
  }
  return {
    status: 'saved',
    config_path: cfgPath,
    base_url: next.base_url || null,
    api_key_set: Boolean(next.api_key),
    output_dir: next.output_dir || null,
    default_model: next.default_model || DEFAULT_MODEL,
    default_quality: next.default_quality || DEFAULT_QUALITY,
  };
}

async function cmdHistory(cfg, flags) {
  const sid = optStr(flags.session);
  if (sid) {
    const file = path.join(cfg.outputDir, sid, 'session.json');
    if (!fs.existsSync(file)) throw new Error(`Session not found: ${sid}`);
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  }
  if (!fs.existsSync(cfg.outputDir)) {
    return { output_dir: cfg.outputDir, sessions: [] };
  }
  const entries = await fsp.readdir(cfg.outputDir, { withFileTypes: true });
  const sessions = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const sf = path.join(cfg.outputDir, ent.name, 'session.json');
    if (!fs.existsSync(sf)) continue;
    try {
      const data = JSON.parse(await fsp.readFile(sf, 'utf8'));
      const last = data.turns?.[data.turns.length - 1];
      sessions.push({
        session_id: data.session_id,
        turns: data.turns?.length || 0,
        latest_version: last?.version || null,
        latest_file: last?.files?.[0]?.path || null,
        model: data.default_model,
        updated_at: data.updated_at,
      });
    } catch {
      // skip corrupt folder
    }
  }
  sessions.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  return { output_dir: cfg.outputDir, sessions: sessions.slice(0, 20) };
}

function printHelp() {
  const txt = `gpt-image CLI v${VERSION} (zero-dependency Node.js 20+)

Subcommands:
  generate   --prompt "..." [--model gpt-image-2.6-flare|gpt-image-2.6-sunburst]
             [--size auto|1k|2k|landscape|portrait|4k-wide|WIDTHxHEIGHT]
             [--quality low|medium|high|xhigh|max|auto] [--complexity low|medium|high]
             [--background auto|opaque|transparent] [--format png|jpeg|webp|gif]
             [--n 1..4] [--session <id>] [--out <copy_path>]

  edit       --in <img1> [--in <img2> ...] --prompt "..." [--mask <png> | --markup <png>]
             [--model ...] [--size ...] [--quality ...] [--complexity ...] [--session <id>] [--out <path>]

  refine     (--last | --session <id>) [--from v1] --prompt "..." [--ref <img2> ...]
             [--mask <png> | --markup <png>] [--model ...] [--quality ...] [--out <path>]

  models     List available image models on the configured gateway
  history    [--session <id>] Show recent sessions or versions in one session
  config     [--base-url <url>] [--api-key <key>] [--out-dir <dir>] [--default-model <m>]
  doctor     Verify Node, config, output dir, and live gateway reachability
`;
  process.stdout.write(txt);
}

export async function runCli(argv = process.argv.slice(2)) {
  const { command, flags } = parseCliArgs(argv);
  if (command === 'help' || flags.help || flags.h) {
    printHelp();
    return;
  }

  const cfg = loadConfig({
    baseUrl: optStr(flags['base-url']),
    outDir: optStr(flags['out-dir']),
    timeoutMs: optInt(flags['timeout-ms'], 'timeout-ms'),
  });

  if (command === 'config') {
    const res = await cmdConfig(flags);
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    return;
  }
  if (command === 'doctor') {
    const res = await cmdDoctor(cfg);
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    return;
  }
  if (command === 'models') {
    const res = await cmdModels(cfg);
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    return;
  }
  if (command === 'history') {
    const res = await cmdHistory(cfg, flags);
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    return;
  }

  if (command === 'generate') {
    requireCredentials(cfg);
    const prompt = readPrompt(flags);
    const opts = resolveSharedOptions(flags, cfg, 'generate');
    const t0 = Date.now();
    process.stderr.write(`[gpt-image] generate model=${opts.model} size=${opts.size || 'auto'} quality=${opts.quality || 'auto'}...\n`);
    const apiRes = await callGenerateApi(cfg, prompt, opts);
    const elapsedSeconds = Number(((Date.now() - t0) / 1000).toFixed(1));
    const saved = await saveSessionTurn({
      outputDir: cfg.outputDir,
      sessionId: optStr(flags.session),
      mode: 'generate',
      parentVersion: null,
      inputImages: [],
      model: opts.model,
      prompt,
      options: opts,
      buffers: apiRes.buffers,
      revisedPrompts: apiRes.revisedPrompts,
      usage: apiRes.usage,
      elapsedSeconds,
      copyOut: optStr(flags.out),
      overwrite: flags.overwrite === true,
    });
    process.stdout.write(JSON.stringify({ status: 'completed', ...saved }, null, 2) + '\n');
    return;
  }

  if (command === 'edit') {
    requireCredentials(cfg);
    const prompt = readPrompt(flags);
    const inputs = Array.isArray(flags.in) ? flags.in : [];
    const opts = resolveSharedOptions(flags, cfg, 'edit');
    const t0 = Date.now();
    process.stderr.write(`[gpt-image] edit model=${opts.model} inputs=${inputs.length} quality=${opts.quality || 'auto'}...\n`);
    const apiRes = await callEditApi(cfg, prompt, inputs, opts);
    const elapsedSeconds = Number(((Date.now() - t0) / 1000).toFixed(1));
    const saved = await saveSessionTurn({
      outputDir: cfg.outputDir,
      sessionId: optStr(flags.session),
      mode: 'edit',
      parentVersion: null,
      inputImages: apiRes.resolvedInputs,
      model: opts.model,
      prompt,
      options: opts,
      buffers: apiRes.buffers,
      revisedPrompts: apiRes.revisedPrompts,
      usage: apiRes.usage,
      elapsedSeconds,
      copyOut: optStr(flags.out),
      overwrite: flags.overwrite === true,
    });
    process.stdout.write(JSON.stringify({ status: 'completed', ...saved }, null, 2) + '\n');
    return;
  }

  if (command === 'refine') {
    requireCredentials(cfg);
    const prompt = readPrompt(flags);
    const src = resolveRefineSource(cfg.outputDir, {
      sessionId: flags.session,
      useLast: flags.last === true,
      fromVersion: flags.from,
    });
    const effectiveFlags = { ...flags };
    if (!optStr(effectiveFlags.model)) {
      effectiveFlags.model = src.inheritedModel;
    }
    const opts = resolveSharedOptions(effectiveFlags, cfg, 'refine');
    const refs = Array.isArray(flags.ref) ? flags.ref : [];
    const inputs = [src.sourceImage, ...refs];
    const t0 = Date.now();
    process.stderr.write(`[gpt-image] refine session=${src.sessionId} from=${src.parentVersion} model=${opts.model}...\n`);
    const apiRes = await callEditApi(cfg, prompt, inputs, opts);
    const elapsedSeconds = Number(((Date.now() - t0) / 1000).toFixed(1));
    const saved = await saveSessionTurn({
      outputDir: cfg.outputDir,
      sessionId: src.sessionId,
      mode: 'refine',
      parentVersion: src.parentVersion,
      inputImages: apiRes.resolvedInputs,
      model: opts.model,
      prompt,
      options: opts,
      buffers: apiRes.buffers,
      revisedPrompts: apiRes.revisedPrompts,
      usage: apiRes.usage,
      elapsedSeconds,
      copyOut: optStr(flags.out),
      overwrite: flags.overwrite === true,
    });
    process.stdout.write(JSON.stringify({ status: 'completed', ...saved }, null, 2) + '\n');
    return;
  }

  throw new Error(`Unknown command "${command}". Run with --help to see usage.`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runCli().catch((err) => {
    const cfg = (() => {
      try {
        return loadConfig();
      } catch {
        return { apiKey: '' };
      }
    })();
    const message = redactSecrets(err instanceof Error ? err.message : String(err), cfg.apiKey);
    process.stdout.write(JSON.stringify({ status: 'failed', error: message }, null, 2) + '\n');
    process.exit(1);
  });
}
