import * as tools from '@actions/tool-cache';
import * as fs from 'fs/promises';
import { CMakeFilters, PackageInfo } from './releases-collector';

const nightlyBaseUrl = 'https://cmake.org/files/dev/';
const nightlyLinkPattern = /<a\b[^>]*\shref\s*=\s*["'](cmake-[a-zA-Z0-9._+-]+)["']/gi;
const nightlyArchivePattern =
  /^(cmake-(\d+)\.(\d+)\.(\d+)-g[0-9a-f]+)-[a-zA-Z0-9._+-]+\.(?:tar\.gz|zip)$/i;

async function downloadText(url: string): Promise<string> {
  const downloaded = await tools.downloadTool(url);
  try {
    return await fs.readFile(downloaded, 'utf8');
  } finally {
    await fs.rm(downloaded, { force: true });
  }
}

function latestNightlyArchives(files: Iterable<string>) {
  const archives = [];
  for (const name of files) {
    const match = nightlyArchivePattern.exec(name);
    if (match)
      archives.push({ name, version: match.slice(2, 5).map(Number), checksumFile: `${match[1]}-SHA-256.txt` });
  }
  return archives.sort((a, b) =>
    b.version[0] - a.version[0] ||
    b.version[1] - a.version[1] ||
    b.version[2] - a.version[2] ||
    b.name.localeCompare(a.name));
}

export async function getNightlyCMakePackage(platform: string, allowUnverified = false): Promise<PackageInfo> {
  const index = await downloadText(nightlyBaseUrl);
  const files = new Set([...index.matchAll(nightlyLinkPattern)].map(match => match[1]));
  const archives = latestNightlyArchives(files);
  for (const filter of CMakeFilters.allFilters) {
    if (filter.platform !== platform)
      continue;
    const archive = archives.find(file => file.name.endsWith(filter.suffix));
    if (!archive)
      continue;

    const pkg: PackageInfo = {
      url: nightlyBaseUrl + archive.name,
      fileName: archive.name,
      binPath: filter.binPath,
      dropSuffix: filter.dropSuffix,
    };
    if (!files.has(archive.checksumFile)) {
      if (!allowUnverified)
        throw new Error(`SHA-256 checksum not available for CMake nightly archive '${archive.name}'. ` +
          'Set allowUnverifiedNightly: true to install it without a published checksum.');
      return pkg;
    }

    const checksums = await downloadText(nightlyBaseUrl + archive.checksumFile);
    const checksum = checksums.split(/\r?\n/).map(line =>
      /^([0-9a-f]{64})[ \t]+\*?(.+)$/i.exec(line))
      .find(match => match?.[2] === archive.name);
    if (!checksum)
      throw new Error(`SHA-256 checksum not available for CMake nightly archive '${archive.name}'.`);

    return { ...pkg, sha256: checksum[1].toLowerCase() };
  }
  throw new Error(`Cannot find CMake nightly for the '${platform}' platform.`);
}
