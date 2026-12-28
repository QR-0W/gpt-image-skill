#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Cross-platform zero-dependency installer for gpt-image-skill.
 * Installs the `gpt-image` skill into ~/.agents/skills/gpt-image (auto-discovered
 * by DeepSeek Harness Desktop/CLI, Codex, and other Agent Skills clients).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILL_SRC = path.join(__dirname, 'skill');

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq !== -1) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[k] = true;
      } else {
        flags[k] = next;
        i++;
      }
    }
  }
  return flags;
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function main() {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.help || flags.h) {
    console.log(`gpt-image-skill installer

Usage:
  node install.mjs [options]

Options:
  --target <agents|dsh|both>   Skill install root (default: agents -> ~/.agents/skills/gpt-image)
  --base-url <url>             Optional: write gateway base_url into ~/.ai-proxy-imagegen/config.json
  --api-key <key>              Optional: write api_key into ~/.ai-proxy-imagegen/config.json
  --out-dir <dir>              Optional: write output_dir into ~/.ai-proxy-imagegen/config.json
  --default-model <model>      Optional: default model (default: gpt-image-2.6-flare)
`);
    return;
  }

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    console.error(`Error: Node.js 20+ is required (detected ${process.version}).`);
    process.exit(1);
  }

  const targetMode = String(flags.target || 'agents').toLowerCase();
  const home = os.homedir();
  const destinations = [];
  if (targetMode === 'agents' || targetMode === 'both') {
    destinations.push(path.join(home, '.agents', 'skills', 'gpt-image'));
  }
  if (targetMode === 'dsh' || targetMode === 'both') {
    destinations.push(path.join(home, '.dsh', 'skills', 'gpt-image'));
  }
  if (destinations.length === 0) {
    console.error(`Invalid --target "${targetMode}". Use agents, dsh, or both.`);
    process.exit(1);
  }

  const licenseSrc = path.join(__dirname, 'LICENSE');
  for (const dst of destinations) {
    copyDirRecursive(SKILL_SRC, dst);
    if (fs.existsSync(licenseSrc)) {
      fs.copyFileSync(licenseSrc, path.join(dst, 'LICENSE'));
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(path.join(dst, 'scripts', 'imagegen.mjs'), 0o755);
    }
    console.log(`Installed skill -> ${dst}`);
  }

  const cliPath = path.join(destinations[0], 'scripts', 'imagegen.mjs');

  // Optionally configure ~/.ai-proxy-imagegen/config.json if any config flag was supplied.
  const cfgArgs = ['config'];
  let hasCfgFlag = false;
  for (const k of ['base-url', 'api-key', 'out-dir', 'default-model', 'default-quality']) {
    if (typeof flags[k] === 'string' && flags[k].trim()) {
      cfgArgs.push(`--${k}`, flags[k].trim());
      hasCfgFlag = true;
    }
  }
  if (hasCfgFlag) {
    const out = execFileSync(process.execPath, [cliPath, ...cfgArgs], { encoding: 'utf8' });
    console.log('Config updated:', out.trim());
  }

  // Run doctor check
  const doctorOut = execFileSync(process.execPath, [cliPath, 'doctor'], { encoding: 'utf8' });
  console.log('\nDoctor check:\n' + doctorOut.trim());
  console.log('\nDone! Restart DeepSeek Harness Desktop or open a new Codex session to use the `gpt-image` skill.');
}

main();
