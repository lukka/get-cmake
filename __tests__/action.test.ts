// SPDX short identifier: MIT

import { EOL } from 'os';
import { main } from '../src/get-cmake';

jest.mock('../src/get-cmake', () => ({ main: jest.fn() }));

const originalExitCode = process.exitCode;

beforeEach(() => {
    jest.mocked(main).mockResolvedValue(0);
});

afterEach(() => {
    jest.restoreAllMocks();
    process.exitCode = originalExitCode;
});

function nextTurn(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

async function startAction(): Promise<void> {
    await jest.isolateModulesAsync(async () => {
        await import('../src/action');
    });
    await nextTurn();
}

test('flushes the complete sponsorship notice before exiting', async () => {
    const exit = jest.spyOn(process, 'exit').mockImplementation(jest.fn<never, []>());
    const write = jest.spyOn(process.stdout, 'write').mockImplementationOnce(() => false);

    await startAction();

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(
        'Consider sponsoring via the Open Source Maintenance Fee if you use this action commercially: https://github.com/sponsors/lukka (https://opensourcemaintenancefee.org)' + EOL,
        'utf8',
        expect.any(Function)
    );
    expect(exit).not.toHaveBeenCalled();

    const callback = write.mock.calls[0]?.[2];
    if (!callback) {
        throw new Error('Expected a stdout write callback');
    }
    callback();
    await nextTurn();

    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
});

test.each(['write callback error', 'stdout error event', 'synchronous write error'] as const)(
    'preserves the installation exit code on a %s',
    async failure => {
        const error = new Error('stdout failed');
        const listenerCount = process.stdout.listenerCount('error');
        const exit = jest.spyOn(process, 'exit').mockImplementation(jest.fn<never, []>());
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(process.stdout, 'write').mockImplementationOnce((_chunk, _encoding, callback) => {
            if (failure === 'synchronous write error') {
                throw error;
            }
            if (failure === 'write callback error') {
                setImmediate(() => callback?.(error));
            }
            return false;
        });

        await startAction();
        if (failure === 'stdout error event') {
            process.stdout.emit('error', error);
        }
        await nextTurn();

        expect(exit).toHaveBeenCalledTimes(1);
        expect(exit).toHaveBeenCalledWith(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith('Could not write sponsorship notice:', error);
        expect(process.stdout.listenerCount('error')).toBe(listenerCount);
    }
);
