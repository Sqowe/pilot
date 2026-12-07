#!/usr/bin/env node

/**
 * electron-builder afterAllArtifactBuild hook.
 *
 * Creates ULMO (LZMA) compressed DMG files from the `dir` target output.
 * We bypass electron-builder's built-in dmgbuild because it has two issues:
 * 1. Temporary DMG size estimation is too small for large apps
 * 2. Spotlight indexing causes "resource busy" on unmount
 *
 * Creating the ULMO image from the folder directly is more reliable.
 * LZMA achieves ~85-87% compression ratio vs ~79% for zlib.
 *
 * The image is made with `diskutil image create from`. macOS 27 deprecates
 * hdiutil in its favour, and `hdiutil create` there prints a deprecation
 * warning on every build. Where `diskutil image` does not exist (older macOS)
 * the hook falls back to hdiutil. `diskutil image` takes no compression level;
 * on the 1.7.2 app it still made a smaller image than `hdiutil` at
 * lzma-level=5 (198 MB vs 227 MB), with the same files, APFS and ULMO.
 *
 * The DMG includes an Applications symlink for drag-to-install UX.
 *
 * Requirements:
 * - macOS only (uses diskutil or hdiutil)
 * - macOS 10.15 Catalina+ for ULMO support (already met by this project)
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

/**
 * Whether this macOS has `diskutil image` (the replacement for hdiutil).
 * Its help exits 0; an unknown verb or subcommand exits non-zero.
 */
function hasDiskutilImage() {
  try {
    execFileSync('diskutil', ['image', 'create', 'from', '--help'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Makes a ULMO (LZMA) image of `source` — a folder, or an existing image to
 * convert — at `dmgPath`, replacing any file already there.
 * `volumeName` names the volume when the source is a folder.
 */
function createUlmoImage(source, dmgPath, { volumeName, useDiskutil }) {
  if (fs.existsSync(dmgPath)) fs.unlinkSync(dmgPath);
  if (useDiskutil) {
    const args = ['image', 'create', 'from', '--format', 'ULMO'];
    if (volumeName) args.push('--volumeName', volumeName);
    execFileSync('diskutil', [...args, source, dmgPath], { stdio: 'inherit' });
    return;
  }
  const compression = ['-format', 'ULMO', '-imagekey', 'lzma-level=5'];
  const args = volumeName
    ? ['create', '-volname', volumeName, '-srcfolder', source, ...compression, dmgPath]
    : ['convert', source, ...compression, '-o', dmgPath];
  execFileSync('hdiutil', args, { stdio: 'inherit' });
}

/**
 * @param {import('electron-builder').BuildResult} buildResult
 * @returns {string[]} Additional artifact paths
 */
module.exports = async function afterAllArtifactBuild(buildResult) {
  // Only run on macOS — hdiutil is macOS-only
  if (process.platform !== 'darwin') {
    return [];
  }

  const { outDir, configuration } = buildResult;
  const productName = configuration.productName || 'Sqowe Pilot';
  const version = buildResult.configuration.buildVersion ||
    require(path.join(process.cwd(), 'package.json')).version;

  // Find the .app directory in the dir target output
  const macOutDirs = fs.readdirSync(outDir)
    .filter(d => d.startsWith('mac-'))
    .map(d => path.join(outDir, d));

  const createdDmgs = [];
  const useDiskutil = hasDiskutilImage();
  const tool = useDiskutil ? 'diskutil image' : 'hdiutil';

  for (const macDir of macOutDirs) {
    const arch = path.basename(macDir).replace('mac-', ''); // e.g. "arm64"
    const appName = `${productName}.app`;
    const appPath = path.join(macDir, appName);

    if (!fs.existsSync(appPath)) {
      console.log(`[create-dmg] No .app found in ${macDir}, skipping.`);
      continue;
    }

    const dmgName = `${productName}-${version}-mac-${arch}.dmg`;
    const dmgPath = path.join(outDir, dmgName);
    const applicationsLink = path.join(macDir, 'Applications');

    console.log(`\n[create-dmg] Creating ULMO DMG: ${dmgName}`);

    try {
      // Add Applications symlink for drag-to-install (temporary, removed after DMG creation)
      if (!fs.existsSync(applicationsLink)) {
        fs.symlinkSync('/Applications', applicationsLink);
        console.log(`  Added Applications symlink for drag-to-install UX`);
      }

      // Create ULMO DMG directly (no intermediate UDZO → convert step)
      console.log(`  Creating ULMO DMG with ${tool} (this may take a few minutes)...`);
      createUlmoImage(macDir, dmgPath, { volumeName: productName, useDiskutil });

      const dmgSize = fs.statSync(dmgPath).size;
      console.log(`  ✓ DMG created: ${(dmgSize / 1024 / 1024).toFixed(1)}MB (ULMO/LZMA compressed)`);

      createdDmgs.push(dmgPath);
    } catch (err) {
      console.error(`[create-dmg] Failed: ${err.message}`);
      if (fs.existsSync(dmgPath)) fs.unlinkSync(dmgPath);
    } finally {
      // Remove temporary Applications symlink from the dir output
      if (fs.existsSync(applicationsLink) && fs.lstatSync(applicationsLink).isSymbolicLink()) {
        fs.unlinkSync(applicationsLink);
      }
    }
  }

  // Also handle any pre-existing DMGs (if `dmg` target is used on other platforms/configs)
  const existingDmgs = (buildResult.artifactPaths || []).filter(f => f.endsWith('.dmg'));
  for (const dmgPath of existingDmgs) {
    if (!fs.existsSync(dmgPath) || createdDmgs.includes(dmgPath)) continue;

    const tmpPath = dmgPath.replace('.dmg', '.ulmo.dmg');
    const originalSize = fs.statSync(dmgPath).size;

    console.log(
      `\n[compress-dmg] Converting existing DMG to ULMO with ${tool}: ${path.basename(dmgPath)}`
    );
    try {
      createUlmoImage(dmgPath, tmpPath, { useDiskutil });
      fs.unlinkSync(dmgPath);
      fs.renameSync(tmpPath, dmgPath);
      const newSize = fs.statSync(dmgPath).size;
      console.log(`  ✓ ${(originalSize / 1024 / 1024).toFixed(1)}MB → ${(newSize / 1024 / 1024).toFixed(1)}MB`);
    } catch (err) {
      console.error(`[compress-dmg] Failed: ${err.message}`);
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    }
  }

  return createdDmgs;
};
