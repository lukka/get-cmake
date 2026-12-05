
// Copyright (c) 2020-2021-2022-2023 Luca Cappa
// Released under the term specified in file LICENSE.txt
// SPDX short identifier: MIT

import { EOL } from 'os';
import * as getter from './get-cmake';

// Main entry point of the task.
getter.main().then(async exitCode => {
  const stdout = process.stdout;
  let onStdoutError: ((error: Error) => void) | undefined;

  try {
    if (exitCode === 0) {
      const notice = 'Consider sponsoring via the Open Source Maintenance Fee if you use this action commercially: https://github.com/sponsors/lukka (https://opensourcemaintenancefee.org)';
      // A forced exit can truncate stdout when it is piped.
      await new Promise<void>((resolve, reject) => {
        onStdoutError = reject;
        stdout.on('error', onStdoutError);
        stdout.write(notice + EOL, 'utf8', error => error ? reject(error) : resolve());
      }).catch(error => {
        console.warn('Could not write sponsorship notice:', error);
      });
    }

    // Workaround for https://github.com/lukka/get-cmake/issues/136
    // and https://github.com/nodejs/node/issues/47228.
    process.exit(exitCode);
  } finally {
    // Node can emit 'error' after reporting it to the write callback.
    if (onStdoutError) {
      stdout.off('error', onStdoutError);
    }
  }
}).catch(error => {
  process.exitCode = 1;
  console.error('get-cmake action execution failed:', error);
});