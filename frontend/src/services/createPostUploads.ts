import { sessionBoundary } from './sessionBoundary';

export const MAX_POST_ATTACHMENTS = 4;

export type PostAttachmentStatus = 'compressing' | 'uploading' | 'done' | 'error';

export interface PostAttachmentItem {
  localId: string;
  file?: File;
  previewUrl: string;
  status: PostAttachmentStatus;
  progress: number;
  mediaId?: string;
  reusableMediaId?: string;
  error?: string;
  attempt: number;
}

export interface CreatePostUploadDeps {
  isBackendEnabled: () => boolean;
  compressImage: (file: File) => Promise<File>;
  createPreviewUrl?: (file: File) => string;
  revokePreviewUrl?: (url: string) => void;
  readPreviewDataUrl: (file: File) => Promise<string>;
  uploadToR2: (
    file: File,
    options: {
      signal: AbortSignal;
      existingMediaId?: string;
      onProgress?: (pct: number) => void;
    }
  ) => Promise<{
    media: {
      id: string;
      publicUrl?: string | null;
      accessUrl?: string | null;
      variants?: { feedUrl?: string | null } | null;
    };
  }>;
}

export function getVerifiedMediaIds(items: readonly PostAttachmentItem[]): string[] {
  return items
    .filter((item) => item.status === 'done' && Boolean(item.mediaId))
    .map((item) => item.mediaId as string);
}

export function hasActivePostUploads(items: readonly PostAttachmentItem[]): boolean {
  return items.some((item) => item.status === 'compressing' || item.status === 'uploading');
}

export function hasFailedPostUploads(items: readonly PostAttachmentItem[]): boolean {
  return items.some((item) => item.status === 'error');
}

export function validateCreatePostPublish(input: {
  content: string;
  isConfession: boolean;
  confessionTargetName: string;
  attachments: readonly PostAttachmentItem[];
}): { ok: true } | { ok: false; error: string } {
  if (!input.content.trim()) {
    return { ok: false, error: 'Please write something before publishing.' };
  }
  if (hasActivePostUploads(input.attachments)) {
    return { ok: false, error: 'Please wait for image uploads to finish before publishing.' };
  }
  if (!input.isConfession && hasFailedPostUploads(input.attachments)) {
    return { ok: false, error: 'Please retry or remove failed images before publishing.' };
  }
  if (input.isConfession && !input.confessionTargetName.trim()) {
    return { ok: false, error: 'Please enter the name of the person this confession is about.' };
  }
  return { ok: true };
}

export class CreatePostSubmitCoordinator {
  private session = 0;
  private activeSession: number | null = null;

  begin(): number | null {
    if (this.activeSession !== null) return null;
    this.activeSession = this.session;
    return this.activeSession;
  }

  isCurrent(token: number | null): boolean {
    return token !== null && token === this.session;
  }

  end(token: number | null): void {
    if (token !== null && this.activeSession === token) {
      this.activeSession = null;
    }
  }

  resetSession(): void {
    this.session += 1;
    this.activeSession = null;
  }
}

export function extractReusableMediaId(err: unknown): string | undefined {
  if (
    err &&
    typeof err === 'object' &&
    'mediaReusable' in err &&
    (err as { mediaReusable?: unknown }).mediaReusable === true &&
    'mediaId' in err &&
    typeof (err as { mediaId?: unknown }).mediaId === 'string' &&
    (err as { mediaId: string }).mediaId.length > 0
  ) {
    return (err as { mediaId: string }).mediaId;
  }
  return undefined;
}

export class CreatePostUploadController {
  private items: PostAttachmentItem[] = [];
  private generation = 0;
  private idSeq = 0;
  private controllers = new Map<string, AbortController>();
  private ownedObjectUrls = new Set<string>();
  private stopSession?: () => void;
  private readonly deps: CreatePostUploadDeps;
  private readonly onChange: (items: PostAttachmentItem[]) => void;

  constructor(
    deps: CreatePostUploadDeps,
    onChange: (items: PostAttachmentItem[]) => void
  ) {
    this.deps = deps;
    this.onChange = onChange;
  }

  getItems(): PostAttachmentItem[] {
    return this.items;
  }

  getActiveControllerCount(): number {
    return this.controllers.size;
  }

  getOwnedObjectUrlCount(): number {
    return this.ownedObjectUrls.size;
  }

  private emit(): void {
    this.onChange([...this.items]);
  }

  private bindSession(): AbortSignal {
    const session = sessionBoundary.capture();
    this.stopSession?.();
    const onAbort = () => this.reset();
    session.signal.addEventListener('abort', onAbort, { once: true });
    this.stopSession = () => session.signal.removeEventListener('abort', onAbort);
    return session.signal;
  }

  private revokeUrl(url: string | undefined): void {
    if (!url || !this.ownedObjectUrls.has(url)) return;
    this.ownedObjectUrls.delete(url);
    this.deps.revokePreviewUrl?.(url);
  }

  reset(): void {
    this.generation += 1;
    for (const controller of this.controllers.values()) {
      controller.abort();
    }
    this.controllers.clear();
    this.stopSession?.();
    this.stopSession = undefined;
    for (const url of this.ownedObjectUrls) {
      this.deps.revokePreviewUrl?.(url);
    }
    this.ownedObjectUrls.clear();
    this.items = [];
    this.emit();
  }

  dispose(): void {
    this.reset();
  }

  async addFiles(rawFiles: File[]): Promise<void> {
    const available = MAX_POST_ATTACHMENTS - this.items.length;
    if (available <= 0 || rawFiles.length === 0) return;
    const files = rawFiles.slice(0, available);
    const sessionSignal = this.bindSession();
    const gen = this.generation;

    const newItems: PostAttachmentItem[] = files.map((file) => {
      const localId = `post-att-${++this.idSeq}`;
      let previewUrl = '';
      if (this.deps.createPreviewUrl && this.deps.revokePreviewUrl) {
        previewUrl = this.deps.createPreviewUrl(file);
        this.ownedObjectUrls.add(previewUrl);
      }
      return {
        localId,
        file,
        previewUrl,
        status: 'compressing',
        progress: 0,
        attempt: 1,
      };
    });

    this.items = [...this.items, ...newItems].slice(0, MAX_POST_ATTACHMENTS);
    this.emit();

    for (const item of newItems) {
      if (gen !== this.generation || sessionSignal.aborted) return;
      await this.runUpload(item.localId, gen, sessionSignal, false);
    }
  }

  async retryItem(localId: string): Promise<boolean> {
    const existing = this.items.find((x) => x.localId === localId);
    if (!existing || !existing.file) return false;
    if (existing.status === 'compressing' || existing.status === 'uploading') {
      return false;
    }
    const sessionSignal = this.bindSession();
    const gen = this.generation;
    const hasReusable = Boolean(existing.reusableMediaId);
    this.items = this.items.map((x) =>
      x.localId === localId
        ? {
            ...x,
            status: hasReusable ? 'uploading' : 'compressing',
            progress: hasReusable ? 100 : 0,
            error: undefined,
            attempt: x.attempt + 1,
          }
        : x
    );
    this.emit();
    return this.runUpload(localId, gen, sessionSignal, hasReusable);
  }

  async replaceItem(localId: string, newFile: File): Promise<boolean> {
    const existing = this.items.find((x) => x.localId === localId);
    if (!existing) return false;
    this.controllers.get(localId)?.abort();
    this.controllers.delete(localId);

    const oldPreview = existing.previewUrl;
    let nextPreview = '';
    if (this.deps.createPreviewUrl && this.deps.revokePreviewUrl) {
      nextPreview = this.deps.createPreviewUrl(newFile);
      this.ownedObjectUrls.add(nextPreview);
    }

    const sessionSignal = this.bindSession();
    const gen = this.generation;
    this.items = this.items.map((x) =>
      x.localId === localId
        ? {
            localId,
            file: newFile,
            previewUrl: nextPreview,
            status: 'compressing',
            progress: 0,
            mediaId: undefined,
            reusableMediaId: undefined,
            error: undefined,
            attempt: x.attempt + 1,
          }
        : x
    );
    this.emit();
    this.revokeUrl(oldPreview);
    return this.runUpload(localId, gen, sessionSignal, false);
  }

  removeItem(localId: string): void {
    this.controllers.get(localId)?.abort();
    this.controllers.delete(localId);
    const target = this.items.find((x) => x.localId === localId);
    if (!target) return;
    this.items = this.items.filter((x) => x.localId !== localId);
    this.emit();
    this.revokeUrl(target.previewUrl);
  }

  private async runUpload(
    localId: string,
    gen: number,
    sessionSignal: AbortSignal,
    skipCompression: boolean
  ): Promise<boolean> {
    const current = this.items.find((x) => x.localId === localId);
    if (!current || !current.file) return false;
    const itemAttempt = current.attempt;

    const controller = new AbortController();
    this.controllers.set(localId, controller);
    const signal = AbortSignal.any([controller.signal, sessionSignal]);

    const isStillOwner = () =>
      gen === this.generation &&
      !signal.aborted &&
      !sessionSignal.aborted &&
      this.items.some((x) => x.localId === localId && x.attempt === itemAttempt);

    try {
      const processed = skipCompression
        ? current.file
        : await this.deps.compressImage(current.file);
      if (!isStillOwner()) return false;

      if (!this.deps.isBackendEnabled()) {
        const dataUrl = await this.deps.readPreviewDataUrl(processed);
        if (!isStillOwner()) return false;
        const oldPreview = this.items.find((x) => x.localId === localId)?.previewUrl;
        this.items = this.items.map((x) =>
          x.localId === localId && x.attempt === itemAttempt
            ? {
                ...x,
                file: undefined,
                previewUrl: dataUrl || x.previewUrl,
                status: 'done',
                progress: 100,
                error: undefined,
              }
            : x
        );
        this.emit();
        if (dataUrl && oldPreview && oldPreview !== dataUrl) {
          this.revokeUrl(oldPreview);
        }
        return true;
      }

      const reusableMediaId = this.items.find((x) => x.localId === localId)?.reusableMediaId;
      this.items = this.items.map((x) =>
        x.localId === localId && x.attempt === itemAttempt
          ? {
              ...x,
              file: processed,
              status: 'uploading',
              progress: reusableMediaId ? 100 : 5,
            }
          : x
      );
      this.emit();

      const res = await this.deps.uploadToR2(processed, {
        signal,
        existingMediaId: reusableMediaId,
        onProgress: (pct) => {
          if (!isStillOwner()) return;
          this.items = this.items.map((x) =>
            x.localId === localId && x.attempt === itemAttempt ? { ...x, progress: pct } : x
          );
          this.emit();
        },
      });
      if (!isStillOwner()) return false;

      const resolvedUrl =
        res.media.variants?.feedUrl || res.media.accessUrl || res.media.publicUrl || '';
      const oldPreview = this.items.find((x) => x.localId === localId)?.previewUrl;
      this.items = this.items.map((x) =>
        x.localId === localId && x.attempt === itemAttempt
          ? {
              ...x,
              file: undefined,
              status: 'done',
              progress: 100,
              mediaId: res.media.id,
              reusableMediaId: undefined,
              previewUrl: resolvedUrl || x.previewUrl,
              error: undefined,
            }
          : x
      );
      this.emit();
      if (resolvedUrl && oldPreview && oldPreview !== resolvedUrl) {
        this.revokeUrl(oldPreview);
      }
      return true;
    } catch (err) {
      if (signal.aborted || !isStillOwner()) return false;
      const reusableMediaId = extractReusableMediaId(err);
      const msg =
        err instanceof Error
          ? err.message
          : 'Image upload failed. Please wait a moment and try again.';
      this.items = this.items.map((x) =>
        x.localId === localId && x.attempt === itemAttempt
          ? {
              ...x,
              status: 'error',
              mediaId: undefined,
              reusableMediaId,
              error: msg,
            }
          : x
      );
      this.emit();
      return false;
    } finally {
      if (this.controllers.get(localId) === controller) {
        this.controllers.delete(localId);
      }
    }
  }
}
