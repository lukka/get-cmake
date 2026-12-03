import * as tools from '@actions/tool-cache';
import * as fs from 'fs/promises';
import { CMakeFilters, PackageInfo } from './releases-collector';

const nightlyBaseUrl = 'https://cmake.org/files/dev/';
const nightlyManifestPattern = /cmake-(\d+)\.(\d+)\.(\d+)-g([0-9a-f]+)-files-v1\.json/gi;

interface NightlyManifest {
  files: { name: string; class: string }[];
  hashFiles: { name: string; algorithm: string[] }[];
}

async function downloadText(url: string): Promise<string> {
  const downloaded = await tools.downloadTool(url);
  try {
    return await fs.readFile(downloaded, 'utf8');
  } finally {
    await fs.rm(downloaded, { force: true });
  }
}

function nightlyUrl(fileName: string): string {
  if (!/^cmake-[a-zA-Z0-9._+-]+$/.test(fileName)) {
    throw new Error(`Invalid CMake nightly file name: '${fileName}'.`);
  }
  return nightlyBaseUrl + fileName;
}

function latestNightlyManifestName(index: string): string {
  const manifests = [...index.matchAll(nightlyManifestPattern)].map(match => ({
    name: match[0],
    version: match.slice(1, 4).map(Number),
  }));
  manifests.sort((a, b) =>
    b.version[0] - a.version[0] ||
    b.version[1] - a.version[1] ||
    b.version[2] - a.version[2] ||
    b.name.localeCompare(a.name));
  if (manifests.length === 0)
    throw new Error('Cannot find a CMake nightly file table.');
  return manifests[0].name;
}

export async function getNightlyCMakePackage(platform: string): Promise<PackageInfo> {
  const index = await downloadText(nightlyBaseUrl);
  const manifestName = latestNightlyManifestName(index);
  const manifest: NightlyManifest = JSON.parse(
    await downloadText(nightlyUrl(manifestName)));
  for (const filter of CMakeFilters.allFilters) {
    if (filter.platform !== platform)
      continue;
    const archive = manifest.files.find(file =>
      file.class === 'archive' && file.name.endsWith(filter.suffix));
    if (!archive)
      continue;

    const url = nightlyUrl(archive.name);
    const hashFile = manifest.hashFiles.find(file => file.algorithm.includes('SHA-256'));
    if (!hashFile)
      throw new Error('SHA-256 checksum file not available for CMake nightly.');
    const checksums = await downloadText(nightlyUrl(hashFile.name));
    const checksum = checksums.split(/\r?\n/).map(line =>
      /^([0-9a-f]{64})[ \t]+\*?(.+)$/i.exec(line))
      .find(match => match?.[2] === archive.name);
    if (!checksum)
      throw new Error(`SHA-256 checksum not available for CMake nightly archive '${archive.name}'.`);

    return {
      url,
      fileName: archive.name,
      binPath: filter.binPath,
      dropSuffix: filter.dropSuffix,
      sha256: checksum[1].toLowerCase(),
    };
  }
  throw new Error(`Cannot find CMake nightly for the '${platform}' platform.`);
}
