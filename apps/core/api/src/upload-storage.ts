import type { StorageEngine } from 'multer';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const RETRY_DELAYS_MS = [0, 50, 250, 1_000] as const;

export async function removePartialUpload(filePath: string): Promise<void> {
  for (const delay of RETRY_DELAYS_MS) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await rm(filePath, { force: true });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    }
  }
  console.error(JSON.stringify({ level: 'error', event: 'upload_cleanup_failed', code: 'TEMPORARY_FILE_REMOVE_FAILED' }));
}

export function uploadDigest() {
  const hash = createHash('sha256');
  const digesting = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      hash.update(chunk);
      next(null, chunk);
    },
  });
  return { hash, digesting };
}

export const requestUploads = new WeakMap<Express.Request, { id: string; signal: AbortSignal }>();

export function createAbortSafeDiskStorage(directory: string): StorageEngine {
  return {
    _handleFile(request, file, callback) {
      const reservation = requestUploads.get(request);
      const reservationId = reservation?.id;
      const reservationSignal = reservation?.signal;
      const filename = `${reservationId ?? randomUUID()}.dem`;
      const target = path.join(directory, filename);
      const abort = new AbortController();
      const cancel = () => abort.abort();
      const { hash, digesting } = uploadDigest();
      const output = createWriteStream(target, { flags: 'wx' });
      let created = false;
      output.once('open', () => { created = true; });
      request.once('aborted', cancel);
      request.once('error', cancel);
      if (request.aborted) cancel();
      const detach = () => {
        request.removeListener('aborted', cancel);
        request.removeListener('error', cancel);
      };
      const signal = reservationSignal ? AbortSignal.any([reservationSignal, abort.signal]) : abort.signal;
      void pipeline(file.stream, digesting, output, { signal }).then(
        () => {
          detach();
          const info = { reservationId, reservationSignal, destination: directory, filename, path: target, size: output.bytesWritten, fileSha256: hash.digest('hex') };
          callback(null, info);
        },
        async (error: unknown) => {
          if (created) await removePartialUpload(target);
          detach();
          callback(error);
        }
      );
    },
    _removeFile(_request, file, callback) {
      void rm(file.path, { force: true }).then(() => callback(null), callback);
    }
  };
}
