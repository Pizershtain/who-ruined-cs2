import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { ImportFailure } from '../application/import-source.js';

export function byteLimit(max: number) {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, next) {
      total += chunk.length;
      if (total > max) next(new ImportFailure('SIZE_LIMIT'));
      else next(null, chunk);
    },
  });
}

// Never extract filenames from an archive. Only one raw compressed stream reaches stdout.
// Node 22.17 can silently accept a truncated Zstandard frame.
async function* decode(path: string, format: 'bzip2' | 'zstd', signal: AbortSignal) {
  const windows = process.platform === 'win32';
  const exe = windows ? join(process.env.ProgramFiles ?? 'C:/Program Files', '7-Zip', '7z.exe') : format;
  const args = windows ? ['x', '-so', '-t' + format, '-bd', '-y', '--', path]
    : [...(format === 'zstd' ? ['-M128MB'] : []), '-dc', '--', path];
  const child = spawn(exe, args, {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
  let warning = false;
  let failed = false;
  const exit = new Promise<number | null>(resolve => {
    child.once('error', () => { failed = true; });
    child.stderr.on('data', () => { warning = true; });
    child.once('close', resolve);
  });
  try {
    yield* child.stdout;
    const code = await exit;
    if (failed) throw new ImportFailure('DECODER_UNAVAILABLE');
    if (code !== 0 || warning) throw new ImportFailure('BAD_ARCHIVE');
  } finally {
    if (child.exitCode === null) child.kill();
    await exit;
  }
}

export async function openDemo(path: string, suffix: string, signal: AbortSignal) {
  const input = await open(path, 'r');
  const header = Buffer.alloc(8);
  try { await input.read(header); } finally { await input.close(); }
  if (suffix === 'dem' && header.subarray(0, 7).equals(Buffer.from('PBDEMS2'))) return [createReadStream(path)] as const;
  if (suffix === 'gz' && header.readUInt16BE() === 0x1f8b) return [createReadStream(path), createGunzip()] as const;
  if (suffix === 'bz2' && header.toString('latin1', 0, 3) === 'BZh') {
    return [Readable.from(decode(path, 'bzip2', signal), { objectMode: false })] as const;
  }
  if ((suffix === 'zst' || suffix === 'zstd') && header.readUInt32LE() === 0xfd2fb528) {
    return [Readable.from(decode(path, 'zstd', signal), { objectMode: false })] as const;
  }
  throw new ImportFailure(suffix === 'dem' ? 'INVALID_DEMO' : 'BAD_ARCHIVE');
}
