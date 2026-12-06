import * as fs from 'fs/promises';
import { IncomingMessage } from 'http';
import { Socket } from 'net';
import * as os from 'os';
import * as path from 'path';
import * as cache from '@actions/cache';
import * as core from '@actions/core';
import { HttpClient, HttpClientResponse } from '@actions/http-client';
import * as tools from '@actions/tool-cache';
import { getNightlyCMakePackage } from '../src/nightly';
import { ToolsGetter } from '../src/get-cmake';
import * as catalog from '../src/releases-catalog';
import * as shared from '../src/releases-collector';

const baseUrl = 'https://cmake.org/files/dev/';
const indexUrl = baseUrl;
const sha256 = 'a'.repeat(64);
const platforms = [
    ['linux', 'linux-x86_64.tar.gz', 'bin/', '.tar.gz'],
    ['linux-arm64', 'linux-aarch64.tar.gz', 'bin/', '.tar.gz'],
    ['darwin', 'macos-universal.tar.gz', 'CMake.app/Contents/bin/', '.tar.gz'],
    ['win32', 'windows-x86_64.zip', 'bin/', '.zip'],
    ['win32-arm64', 'windows-arm64.zip', 'bin/', '.zip'],
];
let tmpDir: string;
let nightlyVersion: string;
let nightlyIndex: string;
let checksums: string;
let checksumFileAvailable: boolean;
let downloadTool: jest.SpyInstance;

function setNightlyVersion(version: string, publishChecksum = true): void {
    nightlyVersion = version;
    const archiveNames = platforms.map(([, suffix]) => `cmake-${version}-${suffix}`);
    const previousArchive = `cmake-4.3.20260101-g111111-${platforms[0][1]}`;
    const listedFiles = [previousArchive, ...archiveNames];
    if (publishChecksum)
        listedFiles.push(`cmake-${version}-SHA-256.txt`);
    nightlyIndex = listedFiles
        .map(name => `<a href="${name}">${name}</a>`).join('\n');
    checksums = archiveNames.map(name => `${sha256}  ${name}`).join('\n');
    checksumFileAvailable = publishChecksum;
}

async function downloadMetadata(url: string): Promise<string> {
    const downloaded = path.join(tmpDir, `download-${downloadTool.mock.calls.length}`);
    if (url === indexUrl)
        await fs.writeFile(downloaded, nightlyIndex);
    else if (url === baseUrl + `cmake-${nightlyVersion}-SHA-256.txt` && checksumFileAvailable)
        await fs.writeFile(downloaded, checksums);
    else
        throw new Error('Unexpected HTTP response: 404');
    return downloaded;
}

beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cmake-nightly-test-'));
    setNightlyVersion('4.3.20260102-gabcdef');
    downloadTool = jest.spyOn(tools, 'downloadTool').mockImplementation(downloadMetadata);
});

afterEach(async () => {
    jest.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
});

test.each(platforms)('resolves nightly for %s with a published checksum', async (platform, suffix, binPath, dropSuffix) => {
    const fileName = `cmake-${nightlyVersion}-${suffix}`;
    await expect(getNightlyCMakePackage(platform)).resolves.toEqual({
        url: baseUrl + fileName, fileName, binPath, dropSuffix, sha256,
    });
    expect(downloadTool.mock.calls.map(call => call[0])).toEqual([
        indexUrl,
        baseUrl + `cmake-${nightlyVersion}-SHA-256.txt`,
    ]);
    expect(await fs.readdir(tmpDir)).toEqual([]);
});

describe('same-day nightly archives', () => {
    const olderArchive = 'cmake-4.3.20260102-gffffff-linux-x86_64.tar.gz';
    const newerArchive = 'cmake-4.3.20260102-g000000-linux-x86_64.tar.gz';

    beforeEach(() => {
        setNightlyVersion('4.3.20260102-g000000');
        nightlyIndex = `<a href="${olderArchive}">${olderArchive}</a>\n${nightlyIndex}`;
    });

    function archiveResponse(lastModified?: string): HttpClientResponse {
        const message = new IncomingMessage(new Socket());
        message.statusCode = 200;
        if (lastModified)
            message.headers['last-modified'] = lastModified;
        return new HttpClientResponse(message);
    }

    test('selects by modification time even when the older hash sorts first', async () => {
        const head = jest.spyOn(HttpClient.prototype, 'head').mockImplementation(async url =>
            archiveResponse(url === baseUrl + olderArchive ? 'Fri, 02 Jan 2026 10:00:00 GMT' : 'Fri, 02 Jan 2026 10:00:01 GMT'));

        await expect(getNightlyCMakePackage('linux')).resolves.toMatchObject({ fileName: newerArchive, sha256 });
        expect(head).toHaveBeenCalledTimes(2);
        expect(head).toHaveBeenCalledWith(baseUrl + olderArchive);
        expect(head).toHaveBeenCalledWith(baseUrl + newerArchive);
    });

    test('reports missing modification metadata rather than guessing', async () => {
        jest.spyOn(HttpClient.prototype, 'head').mockResolvedValue(archiveResponse());

        await expect(getNightlyCMakePackage('linux', true)).rejects.toThrow('no valid Last-Modified header');
        expect(downloadTool).toHaveBeenCalledTimes(1);
    });
});

test('ignores installers and source archives', async () => {
    nightlyIndex = `<a href="cmake-installer-linux-x86_64.tar.gz">installer</a>\n` +
        `<a href="cmake-4.3.20260101-gabcdef.tar.gz">source archive</a>\n${nightlyIndex}`;
    expect((await getNightlyCMakePackage('linux')).fileName)
        .toBe(`cmake-${nightlyVersion}-linux-x86_64.tar.gz`);
});

test('accepts uppercase hashes, binary checksum markers and CRLF', async () => {
    checksums = `${sha256.toUpperCase()} *cmake-${nightlyVersion}-linux-x86_64.tar.gz\r\n`;
    expect((await getNightlyCMakePackage('linux')).sha256).toBe(sha256);
});

test('fails clearly when a platform has no nightly archive', async () => {
    await expect(getNightlyCMakePackage('unsupported')).rejects.toThrow(
        "Cannot find CMake nightly for the 'unsupported' platform");
    expect(downloadTool).toBeCalledTimes(1);
});

test('requires opt-in when Kitware does not list a checksum and never requests a guessed URL', async () => {
    setNightlyVersion(nightlyVersion, false);
    const fileName = `cmake-${nightlyVersion}-linux-x86_64.tar.gz`;
    await expect(getNightlyCMakePackage('linux')).rejects.toThrow('Set allowUnverifiedNightly: true');
    await expect(getNightlyCMakePackage('linux', true)).resolves.toStrictEqual({
        url: baseUrl + fileName, fileName, binPath: 'bin/', dropSuffix: '.tar.gz',
    });
    expect(downloadTool.mock.calls).toEqual([[indexUrl], [indexUrl]]);
});

test('does not bypass an advertised checksum file that returns 404, even with opt-in', async () => {
    checksumFileAvailable = false;
    await expect(getNightlyCMakePackage('linux', true)).rejects.toThrow('Unexpected HTTP response: 404');
    expect(downloadTool).toBeCalledTimes(2);
});

test.each([
    '',
    `${'a'.repeat(63)}  cmake-4.3.20260102-gabcdef-linux-x86_64.tar.gz`,
    `${sha256}  cmake-other-linux-x86_64.tar.gz`,
    `${sha256}  cmake-4.3.20260102-gabcdef-linux-x86_64.tar.gz.extra`,
])('refuses missing, malformed or mismatched checksums (%s)', async (text) => {
    checksums = text;
    await expect(getNightlyCMakePackage('linux', true)).rejects.toThrow('SHA-256 checksum not available');
    expect(await fs.readdir(tmpDir)).toEqual([]);
});

test('ignores archive links outside the nightly directory', async () => {
    const fileName = `cmake-${nightlyVersion}-linux-x86_64.tar.gz`;
    const newerFile = 'cmake-4.3.20260103-gabcdef-linux-x86_64.tar.gz';
    nightlyIndex += `\n<a href="https://example.com/${newerFile}">${newerFile}</a>`;
    await expect(getNightlyCMakePackage('linux')).resolves.toMatchObject({
        url: baseUrl + fileName,
    });
    expect(downloadTool.mock.calls.map(call => call[0])).toEqual([
        indexUrl,
        baseUrl + `cmake-${nightlyVersion}-SHA-256.txt`,
    ]);
});

test('propagates metadata download failures', async () => {
    downloadTool.mockRejectedValue(new Error('Nightly server unavailable'));
    await expect(getNightlyCMakePackage('linux')).rejects.toThrow('Nightly server unavailable');
});

test('removes downloaded metadata when the nightly index has no archives', async () => {
    downloadTool.mockImplementation(async () => {
        const downloaded = path.join(tmpDir, 'index.html');
        await fs.writeFile(downloaded, '<html></html>');
        return downloaded;
    });
    await expect(getNightlyCMakePackage('linux')).rejects.toThrow(
        "Cannot find CMake nightly for the 'linux' platform");
    expect(await fs.readdir(tmpDir)).toEqual([]);
});

test('nightly uses existing caches, refreshes changed builds and preserves Ninja selection', async () => {
    jest.spyOn(shared, 'getArchitecturePlatform').mockReturnValue('linux');
    jest.spyOn(ToolsGetter.prototype as any, 'getOutputPath').mockReturnValue(tmpDir);
    const restoreCache = jest.spyOn(cache, 'restoreCache').mockImplementation(async (_paths, key) => key);
    const downloadTools = jest.spyOn(ToolsGetter.prototype as any, 'downloadTools').mockResolvedValue(undefined);
    const addToolsToPath = jest.spyOn(ToolsGetter.prototype as any, 'addToolsToPath').mockResolvedValue(undefined);
    const getter = new ToolsGetter('nightly', '1.11.1');
    await getter.run();
    await getter.run();
    checksums = checksums.replace(new RegExp(sha256, 'g'), 'b'.repeat(64));
    await getter.run();
    setNightlyVersion('4.3.20260103-gabcdef');
    checksums = checksums.replace(new RegExp(sha256, 'g'), 'b'.repeat(64));
    await getter.run();

    const keys = restoreCache.mock.calls.map(call => call[1]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(keys[3]).not.toBe(keys[2]);
    expect(downloadTools).not.toBeCalled();
    expect(addToolsToPath).toBeCalledWith(tmpDir,
        expect.objectContaining({ url: baseUrl + `cmake-${nightlyVersion}-linux-x86_64.tar.gz` }),
        (catalog.ninjaCatalog as shared.CatalogType)['1.11.1']['linux']);
});

test('nightly does not persist installations in the local tool cache', async () => {
    jest.spyOn(shared, 'getArchitecturePlatform').mockReturnValue('linux');
    jest.replaceProperty(process, 'env', { ...process.env, RUNNER_TEMP: tmpDir });
    const find = jest.spyOn(tools, 'find').mockReturnValue('');
    const cacheDir = jest.spyOn(tools, 'cacheDir');
    const downloadTools = jest.spyOn(ToolsGetter.prototype as any, 'downloadTools').mockResolvedValue(undefined);
    jest.spyOn(ToolsGetter.prototype as any, 'addToolsToPath').mockResolvedValue(undefined);

    await new ToolsGetter('nightly', '1.11.1', false, true).run();

    expect(find).not.toBeCalled();
    expect(cacheDir).not.toBeCalled();
    expect(downloadTools).toBeCalledTimes(1);
});

test('does not consult caches or install tools when nightly verification metadata is missing', async () => {
    jest.spyOn(shared, 'getArchitecturePlatform').mockReturnValue('linux');
    const get = jest.spyOn(ToolsGetter.prototype as any, 'get');
    setNightlyVersion(nightlyVersion, false);
    await expect(new ToolsGetter('nightly').run()).rejects.toThrow('SHA-256 checksum not available');
    expect(get).not.toBeCalled();
});

test('an opted-in nightly without a checksum bypasses both caches but still verifies Ninja', async () => {
    setNightlyVersion(nightlyVersion, false);
    jest.spyOn(shared, 'getArchitecturePlatform').mockReturnValue('linux');
    jest.replaceProperty(process, 'env', { ...process.env, RUNNER_TEMP: tmpDir });
    const restoreCache = jest.spyOn(cache, 'restoreCache');
    const saveCache = jest.spyOn(cache, 'saveCache');
    const find = jest.spyOn(tools, 'find');
    const cacheDir = jest.spyOn(tools, 'cacheDir');
    const warning = jest.spyOn(core, 'warning').mockImplementation(() => {});
    const cmakeUrl = baseUrl + `cmake-${nightlyVersion}-linux-x86_64.tar.gz`;
    const ninjaPackage = (catalog.ninjaCatalog as shared.CatalogType)['1.11.1']['linux'];
    const ninjaPath = path.join(tmpDir, 'ninja');
    downloadTool.mockImplementation(async (url: string) => {
        if (url === cmakeUrl)
            return path.join(tmpDir, 'cmake');
        if (url === ninjaPackage.url)
            return ninjaPath;
        return downloadMetadata(url);
    });

    const getter = new ToolsGetter('nightly', '1.11.1', true, true, true);
    const verifyChecksum = jest.fn().mockResolvedValue(undefined);
    getter['verifyChecksum'] = verifyChecksum;
    getter['extract'] = jest.fn().mockResolvedValue(tmpDir);
    const addToolsToPath = jest.fn().mockResolvedValue(undefined);
    getter['addToolsToPath'] = addToolsToPath;
    await getter.run();

    expect(downloadTool.mock.calls).toEqual([[indexUrl], [cmakeUrl], [ninjaPackage.url]]);
    expect(verifyChecksum.mock.calls).toEqual([[ninjaPath, ninjaPackage.sha256, 'ninja', ninjaPackage.url]]);
    expect(addToolsToPath).toBeCalledWith(expect.stringContaining(path.join(tmpDir, 'get-cmake-nightly-')),
        expect.objectContaining({ url: cmakeUrl }), ninjaPackage);
    expect(warning).toBeCalledWith(expect.stringContaining('without a published SHA-256 checksum'));
    for (const cacheOperation of [restoreCache, saveCache, find, cacheDir])
        expect(cacheOperation).not.toBeCalled();
});

test.each(['latest', 'latestrc', '3.25.0-rc4', '~3.25.0'])('keeps %s catalog selection offline', async (version) => {
    const get = jest.spyOn(ToolsGetter.prototype as any, 'get').mockResolvedValue(undefined);
    await new ToolsGetter(version).run();
    expect(get).toBeCalledTimes(1);
    expect(downloadTool).not.toBeCalled();
});
