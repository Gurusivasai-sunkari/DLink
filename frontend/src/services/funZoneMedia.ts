import { sessionBoundary } from './sessionBoundary';

export type FunZoneUploadPurpose = 'campus_shot' | 'fun_zone';

export function createSessionMediaCleanup(remove: (id: string) => Promise<unknown>) {
  const { signal } = sessionBoundary.capture();
  return (id: string): Promise<unknown> => signal.aborted ? Promise.resolve() : remove(id);
}

export interface FunZoneMediaState {
  externalUrl: string;
  previewUrl: string | null;
  mediaId: string | null;
  reusableMediaId?: string | null;
  uploading: boolean;
  error: string | null;
  pendingFile: File | null;
}

export function createInitialFunZoneMediaState(): FunZoneMediaState {
  return {
    externalUrl: '',
    previewUrl: null,
    mediaId: null,
    reusableMediaId: null,
    uploading: false,
    error: null,
    pendingFile: null,
  };
}

export function isDataUrl(value: string): boolean {
  return /^data:/i.test(value.trim());
}

export function isBlobUrl(value: string): boolean {
  return /^blob:/i.test(value.trim());
}

export function buildFunZoneMediaPayload(state: FunZoneMediaState): {
  mediaIds?: string[];
  imageUrl?: string;
} {
  if (state.mediaId) {
    return { mediaIds: [state.mediaId] };
  }
  const trimmed = state.externalUrl.trim();
  if (!trimmed || isDataUrl(trimmed) || isBlobUrl(trimmed)) {
    return {};
  }
  return { imageUrl: trimmed };
}

export interface FunZoneUploadDeps {
  compressImage: (file: File, purpose: FunZoneUploadPurpose) => Promise<File>;
  readPreviewDataUrl: (file: File) => Promise<string>;
  createPreviewUrl?: (file: File) => string;
  revokePreviewUrl?: (url: string) => void;
  uploadToR2: (
    file: File,
    purpose: FunZoneUploadPurpose,
    options: { signal: AbortSignal; existingMediaId?: string }
  ) => Promise<{ media: { id: string } }>;
  deleteMedia?: (mediaId: string) => Promise<unknown>;
}

export class FunZoneMediaController {
  private state: FunZoneMediaState = createInitialFunZoneMediaState();
  private activeAbort: AbortController | null = null;
  private uploadGeneration = 0;
  private ownedPreviews = new Set<string>();
  private stopSession?: () => void;
  private readonly purpose: FunZoneUploadPurpose;
  private readonly deps: FunZoneUploadDeps;
  private readonly onChange: (next: FunZoneMediaState) => void;

  constructor(
    purpose: FunZoneUploadPurpose,
    deps: FunZoneUploadDeps,
    onChange: (next: FunZoneMediaState) => void
  ) {
    this.purpose = purpose;
    this.deps = deps;
    this.onChange = onChange;
  }

  getState(): FunZoneMediaState {
    return this.state;
  }

  // Called after the consumer commits its new preview, never while the old
  // image is still the committed consumer. Unmount disposes all remaining URLs.
  releasePreviewsExcept(current: string | null): void {
    for (const url of this.ownedPreviews) if (url !== current) {
      this.ownedPreviews.delete(url); this.deps.revokePreviewUrl?.(url);
    }
  }

  dispose(): void {
    this.uploadGeneration++;
    this.activeAbort?.abort(); this.activeAbort = null;
    this.stopSession?.(); this.stopSession = undefined;
    this.releasePreviewsExcept(null);
    this.state = createInitialFunZoneMediaState();
  }

  private emit(patch: Partial<FunZoneMediaState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  setExternalUrl(value: string): void {
    if (isDataUrl(value) || isBlobUrl(value)) {
      this.emit({ error: 'Please upload an image file or paste an https:// image URL.' });
      return;
    }
    this.cancelInFlight();
    const oldMediaId = this.state.mediaId ?? this.state.reusableMediaId;
    if (oldMediaId && this.deps.deleteMedia) {
      void this.deps.deleteMedia(oldMediaId).catch(() => {});
    }
    this.emit({
      externalUrl: value,
      previewUrl: value.trim() || null,
      mediaId: null,
      reusableMediaId: null,
      pendingFile: null,
      uploading: false,
      error: null,
    });
  }

  cancelInFlight(): void {
    this.uploadGeneration += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    if (this.state.uploading) {
      this.emit({ uploading: false });
    }
  }

  clear(deleteUploaded = true): void {
    this.cancelInFlight();
    const oldMediaId = this.state.mediaId ?? this.state.reusableMediaId;
    if (deleteUploaded && oldMediaId && this.deps.deleteMedia) {
      void this.deps.deleteMedia(oldMediaId).catch(() => {});
    }
    this.state = createInitialFunZoneMediaState();
    this.onChange(this.state);
  }

  async selectFile(file: File | undefined, externalSignal?: AbortSignal): Promise<boolean> {
    if (!file) return false;
    return this._uploadFile(file, externalSignal, undefined);
  }

  private async _uploadFile(
    file: File,
    externalSignal?: AbortSignal,
    existingMediaId?: string
  ): Promise<boolean> {
    this.cancelInFlight();
    const gen = ++this.uploadGeneration;
    const session = sessionBoundary.capture();
    this.stopSession?.();
    const dispose = () => this.dispose();
    session.signal.addEventListener('abort', dispose, { once: true });
    this.stopSession = () => session.signal.removeEventListener('abort', dispose);
    const controller = new AbortController();
    this.activeAbort = controller;
    const signal = AbortSignal.any([
      controller.signal,
      session.signal,
      ...(externalSignal ? [externalSignal] : []),
    ]);

    if (!existingMediaId) {
      const oldMediaId = this.state.mediaId ?? this.state.reusableMediaId;
      if (oldMediaId && this.deps.deleteMedia) {
        void this.deps.deleteMedia(oldMediaId).catch(() => {});
      }
    }

    this.emit({
      externalUrl: '',
      mediaId: null,
      reusableMediaId: existingMediaId ?? null,
      pendingFile: file,
      uploading: true,
      error: null,
    });

    try {
      const processed = existingMediaId
        ? file
        : await this.deps.compressImage(file, this.purpose);
      if (signal.aborted || gen !== this.uploadGeneration || session.signal.aborted) {
        return false;
      }
      if (processed.size > 4 * 1024 * 1024) {
        this.emit({
          uploading: false,
          reusableMediaId: null,
          error: 'Image should be under 4 MB after compression.',
        });
        return false;
      }

      if (!existingMediaId || !this.state.previewUrl) {
        const objectPreview = Boolean(this.deps.createPreviewUrl && this.deps.revokePreviewUrl);
        const preview = objectPreview
          ? this.deps.createPreviewUrl!(processed)
          : await this.deps.readPreviewDataUrl(processed);
        if (objectPreview) this.ownedPreviews.add(preview);
        if (signal.aborted || gen !== this.uploadGeneration || session.signal.aborted) {
          if (objectPreview) { this.ownedPreviews.delete(preview); this.deps.revokePreviewUrl?.(preview); }
          return false;
        }
        this.emit({ previewUrl: preview, pendingFile: processed });
      }

      const res = await this.deps.uploadToR2(processed, this.purpose, {
        signal,
        existingMediaId,
      });
      if (signal.aborted || gen !== this.uploadGeneration || session.signal.aborted) {
        void this.deps.deleteMedia?.(res.media.id).catch(() => {});
        return false;
      }
      this.emit({
        mediaId: res.media.id,
        reusableMediaId: null,
        uploading: false,
        error: null,
      });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (gen === this.uploadGeneration) {
          this.emit({ uploading: false });
        }
        return false;
      }
      if (gen !== this.uploadGeneration || session.signal.aborted) {
        return false;
      }
      const reusable =
        err &&
        typeof err === 'object' &&
        'mediaReusable' in err &&
        (err as { mediaReusable?: unknown }).mediaReusable === true &&
        'mediaId' in err &&
        typeof (err as { mediaId?: unknown }).mediaId === 'string' &&
        (err as { mediaId: string }).mediaId.length > 0
          ? (err as { mediaId: string }).mediaId
          : null;
      const msg = err instanceof Error ? err.message : 'Failed to upload image.';
      this.emit({
        uploading: false,
        mediaId: null,
        reusableMediaId: reusable,
        error: msg,
      });
      return false;
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }

  async retry(externalSignal?: AbortSignal): Promise<boolean> {
    if (this.state.uploading || !this.state.pendingFile) return false;
    return this._uploadFile(
      this.state.pendingFile,
      externalSignal,
      this.state.reusableMediaId ?? undefined
    );
  }
}
