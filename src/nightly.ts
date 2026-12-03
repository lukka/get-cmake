import * as tools from '@actions/tool-cache';
import * as fs from 'fs/promises';
import { CMakeFilters, PackageInfo } from './releases-collector';

const nightlyBaseUrl = 'https://cmake.org/files/dev/';
const nightlyArchivePattern =
  /cmake-(\d+)\.(\d+)\.(\d+)-g([0-9a-f]+)-([a-zA-Z0-9._+-]+(?:\.tar\.gz|\.zip))/gi;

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

function latestNightlyArchives(index: string): { name: string; version: number[] }[] {
  const archives = [...index.matchAll(nightlyArchivePattern)].map(match => ({
    name: match[0],
    version: match.slice(1, 4).map(Number),
  }));
  archives.sort((a, b) =>
    b.version[0] - a.version[0] ||
    b.version[1] - a.version[1] ||
    b.version[2] - a.version[2] ||
    b.name.localeCompare(a.name));
  return archives;
}

export async function getNightlyCMakePackage(platform: string): Promise<PackageInfo> {
  const index = await downloadText(nightlyBaseUrl);
  const archives = latestNightlyArchives(index);
  for (const filter of CMakeFilters.allFilters) {
    if (filter.platform !== platform)
      continue;
    const archive = archives.find(file => file.name.endsWith(filter.suffix));
    if (!archive)
      continue;

    const versionPrefix = /^(cmake-\d+\.\d+\.\d+-g[0-9a-f]+)-/.exec(archive.name)?.[1];
    if (!versionPrefix)
      throw new Error(`Invalid CMake nightly file name: '${archive.name}'.`);
    const url = nightlyUrl(archive.name);
    const checksums = await downloadText(nightlyUrl(`${versionPrefix}-SHA-256.txt`));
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
