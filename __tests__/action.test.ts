// SPDX short identifier: MIT

import { EOL } from 'os';
import { main } from '../src/get-cmake';

jest.mock('../src/get-cmake', () => ({ main: jest.fn() }));

test('flushes the complete sponsorship notice before exiting', async () => {
    jest.mocked(main).mockResolvedValue(0);
    const exit = jest.spyOn(process, 'exit').mockImplementation(jest.fn<never, []>());
    const write = jest.spyOn(process.stdout, 'write').mockImplementationOnce(() => false);

    try {
        await import('../src/action');
        await new Promise<void>(resolve => setImmediate(resolve));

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
        await new Promise<void>(resolve => setImmediate(resolve));

        expect(exit).toHaveBeenCalledTimes(1);
        expect(exit).toHaveBeenCalledWith(0);
    } finally {
        write.mockRestore();
        exit.mockRestore();
    }
});
