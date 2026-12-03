import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as cache from '@actions/cache';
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

function setNightlyVersion(version: string): void {
    nightlyVersion = version;
    const archiveNames = platforms.map(([, suffix]) => `cmake-${version}-${suffix}`);
    const previousArchive = `cmake-4.3.20260101-g111111-${platforms[0][1]}`;
    nightlyIndex = [previousArchive, ...archiveNames]
        .map(name => `<a href="${name}">${name}</a>`).join('\n');
    checksums = archiveNames.map(name => `${sha256}  ${name}`).join('\n');
}

beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cmake-nightly-test-'));
    setNightlyVersion('4.3.20260102-gabcdef');
    checksumFileAvailable = true;
    downloadTool = jest.spyOn(tools, 'downloadTool').mockImplementation(async (url: string) => {
        const downloaded = path.join(tmpDir, `download-${downloadTool.mock.calls.length}`);
        if (url === indexUrl)
            await fs.writeFile(downloaded, nightlyIndex);
        else if (url === baseUrl + `cmake-${nightlyVersion}-SHA-256.txt` && checksumFileAvailable)
            await fs.writeFile(downloaded, checksums);
        else
            throw new Error('Unexpected HTTP response: 404');
        return downloaded;
    });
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

test('refuses nightly archives without a SHA-256 hash file', async () => {
    checksumFileAvailable = false;
    await expect(getNightlyCMakePackage('linux')).rejects.toThrow('Unexpected HTTP response: 404');
    expect(downloadTool).toBeCalledTimes(2);
});

test.each([
    '',
    `${'a'.repeat(63)}  cmake-4.3.20260102-gabcdef-linux-x86_64.tar.gz`,
    `${sha256}  cmake-other-linux-x86_64.tar.gz`,
    `${sha256}  cmake-4.3.20260102-gabcdef-linux-x86_64.tar.gz.extra`,
])('refuses missing, malformed or mismatched checksums (%s)', async (text) => {
    checksums = text;
    await expect(getNightlyCMakePackage('linux')).rejects.toThrow('SHA-256 checksum not available');
    expect(await fs.readdir(tmpDir)).toEqual([]);
});

test('uses validated file names from the nightly index', async () => {
    const fileName = `cmake-${nightlyVersion}-linux-x86_64.tar.gz`;
    nightlyIndex = `<a href="https://example.com/${fileName}">${fileName}</a>`;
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
    process.env.RUNNER_TEMP = tmpDir;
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
    checksums = '';
    await expect(new ToolsGetter('nightly').run()).rejects.toThrow('SHA-256 checksum not available');
    expect(get).not.toBeCalled();
});

test.each(['latest', 'latestrc', '3.25.0-rc4', '~3.25.0'])('keeps %s catalog selection offline', async (version) => {
    const get = jest.spyOn(ToolsGetter.prototype as any, 'get').mockResolvedValue(undefined);
    await new ToolsGetter(version).run();
    expect(get).toBeCalledTimes(1);
    expect(downloadTool).not.toBeCalled();
});
