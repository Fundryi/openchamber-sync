import { openSync as e2eOpenSync, writeSync as e2eWriteSync } from 'node:fs';
import { join as e2eJoin } from 'node:path';

{
  const log = e2eOpenSync(e2eJoin(process.env.OPENCHAMBER_SERVICE_DATA_DIR, 'e2e-service.log'), 'a', 0o600);
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write;
    stream.write = function (chunk, ...args) {
      if (typeof chunk === 'string') {
        e2eWriteSync(log, chunk, undefined, typeof args[0] === 'string' ? args[0] : 'utf8');
      } else {
        e2eWriteSync(log, chunk);
      }
      return write.call(this, chunk, ...args);
    };
  }
}
