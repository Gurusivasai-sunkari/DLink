import { apiClient, ApiError } from './api';
import { revokeContentMedia, revokePost } from './contentRevocation';
import { mergeRecoveryRecords } from './feedReconciliation';
import { funZoneUnseen, type FunContent } from './funZoneUnseen';
import { mapBackendOpenMic } from './mappers';
import { realtimeClient } from './realtime';
import { sessionBoundary } from './sessionBoundary';
import { readSessionCollection, writeSessionCollection } from './sessionStoragePolicy';

type Source = 'meme' | 'creative';
const collection = (source: Source) => source === 'meme' ? 'dlink_v1_memes' : 'dlink_v1_open_mic';
export function publishFunMetadata(source: Source, items: Array<{ id: string; kind?: string; isOwn?: boolean; authorId?: string; author?: { id: string } }>) {
  const viewer = sessionBoundary.capture().viewer;
  const metadata: FunContent[] = items.map((item) => ({ key: source + ':' + item.id,
    categories: [source === 'meme' ? 'memes' : item.kind === 'Photography' ? 'shots' : 'creativity'],
    own: Boolean(item.isOwn || (viewer && (item.authorId === viewer || item.author?.id === viewer))),
  }));
  funZoneUnseen.publish(source, metadata);
}

function store(source: Source, items: any[]) {
  const allowed = items.filter((item) => !funZoneUnseen.isRemoved(source + ':' + item.id) &&
    (!item.moderationStatus || item.moderationStatus === 'PUBLISHED' || item.moderationStatus === 'published'));
  const bounded = allowed.slice(-150);
  writeSessionCollection(collection(source), bounded);
  publishFunMetadata(source, bounded);
}

export async function loadFunZoneContent(after?: number) {
  const { signal } = sessionBoundary.capture();
  const load = async (source: Source) => {
    const current = (readSessionCollection(collection(source)) as any[] | undefined) ?? [];
    const baseline = new Map(current.map((item) => [item.id, item]));
    let result: any[];
    try {
      result = source === 'meme' ? (await apiClient.listMemes({ after })).memes
        : (await apiClient.listCreativeEntries({ after })).entries.map(mapBackendOpenMic);
    } catch (error) {
      if (!signal.aborted && error instanceof ApiError && [401, 403].includes(error.status)) {
        funZoneUnseen.deny();
        for (const kind of ['meme', 'creative'] as const) {
          for (const item of (readSessionCollection(collection(kind)) as any[] | undefined) ?? []) {
            revokePost('fun:' + kind + ':' + item.id); revokeContentMedia(item);
          }
          writeSessionCollection(collection(kind), []);
        }
      }
      throw error;
    }
    if (signal.aborted) return;
    // Reconciliation can retain a concurrent public event; independently apply
    // authoritative ownership even when its private marker was lost or delayed.
    funZoneUnseen.ownMany(result.filter((item) => item.isOwn).map((item) => source + ':' + item.id));
    store(source, mergeRecoveryRecords((readSessionCollection(collection(source)) as any[] | undefined) ?? [], result, baseline));
  };
  const results = await Promise.allSettled([load('meme'), load('creative')]);
  if (results.some((result) => result.status === 'rejected' && result.reason instanceof ApiError && [401, 403].includes(result.reason.status))) throw new Error('Fun Zone access unavailable.');
  if (results.every((result) => result.status === 'rejected')) throw new Error('Unable to load Fun Zone data from backend.');
}

export function listenFunZoneContent(events: Pick<typeof realtimeClient, 'subscribe'> = realtimeClient) {
  const { signal } = sessionBoundary.capture();
  const own = events.subscribe<{ kind: Source; id: string }>('fun_zone:content_owned', (event) => {
    if (!signal.aborted && ['meme', 'creative'].includes(event?.kind) && event.id) funZoneUnseen.own(event.kind + ':' + event.id);
  });
  const created = events.subscribe<{ kind: Source; item: any }>('fun_zone:content_created', (event) => {
    if (signal.aborted || !['meme', 'creative'].includes(event?.kind) || !event.item?.id) return;
    if (event.item.moderationStatus && event.item.moderationStatus.toLowerCase() !== 'published') return;
    const item = event.kind === 'creative' ? mapBackendOpenMic(event.item) : event.item;
    const previous = (readSessionCollection(collection(event.kind)) as any[] | undefined) ?? [];
    if (previous.some((entry) => entry.id === item.id)) return;
    store(event.kind, [...previous, item]);
  });
  const removed = events.subscribe<{ kind: Source; id: string }>('fun_zone:content_removed', (event) => {
    if (signal.aborted || !['meme', 'creative'].includes(event?.kind) || !event.id) return;
    funZoneUnseen.remove(event.kind + ':' + event.id);
    revokePost('fun:' + event.kind + ':' + event.id);
    const item = ((readSessionCollection(collection(event.kind)) as any[] | undefined) ?? []).find((row) => row.id === event.id);
    if (item) revokeContentMedia(item);
    store(event.kind, ((readSessionCollection(collection(event.kind)) as any[] | undefined) ?? []).filter((item) => item.id !== event.id));
  });
  return () => { own(); created(); removed(); };
}
