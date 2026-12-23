import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { uploadReservations, type Reservation } from './infrastructure/upload-reservations.js';
import { requestUploads } from './upload-storage.js';
import type { Observable } from 'rxjs';
import { finalize } from 'rxjs';
import { ApiError } from './safe-exception.filter.js';
import { type UploadConfig } from './upload-config.js';
import { resolveApiRuntimeConfig } from './runtime-config.js';
import { assertExactQuery } from './http-validation.js';

let activeUploads = 0;

export function tryAcquireUploadSlot(maximum: number): (() => void) | null {
  if (activeUploads >= maximum) return null;
  activeUploads += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeUploads -= 1;
  };
}

export function activeUploadCount(): number { return activeUploads; }

@Injectable()
export class UploadAdmissionInterceptor implements NestInterceptor {
  constructor(
    private readonly uploadDirectory: string,
    private readonly config: UploadConfig
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<Request>();
    assertExactQuery(request, []);
    const release = tryAcquireUploadSlot(resolveApiRuntimeConfig().maxConcurrentUploads);
    if (!release) throw new ApiError('UPLOAD_BUSY', 'Сервер уже принимает максимальное число загрузок.', 429);
    let reservation: Reservation | undefined;
    const stopRequest = () => {
      // Multer drains rejected bodies. Stop the socket too, including a stalled multipart preamble.
      if (!request.complete && !request.destroyed) {
        request.destroy(new ApiError('STORAGE_UNAVAILABLE', 'Upload reservation expired.', 507));
      }
    };
    const finish = () => {
      reservation?.signal.removeEventListener('abort', stopRequest);
      requestUploads.delete(request);
      release();
      return reservation?.release();
    };
    try {
      reservation = await uploadReservations.reserve(this.uploadDirectory, this.config, request.headers);
      if (reservation.signal.aborted) throw new ApiError('STORAGE_UNAVAILABLE', 'Upload reservation expired.', 507);
      requestUploads.set(request, reservation);
      reservation.signal.addEventListener('abort', stopRequest, { once: true });
      return next.handle().pipe(finalize(() => { void finish(); }));
    } catch (error) {
      await finish();
      throw error;
    }
  }
}
