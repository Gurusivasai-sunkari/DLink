export function claimChatArrival(id: string, history: readonly { id: string }[], seen: Set<string>, limit = 1000) {
  if (seen.has(id) || history.some((message) => message.id === id)) return false;
  seen.add(id);
  if (seen.size > limit) seen.delete(seen.values().next().value!);
  return true;
}

export function isUnreadChatArrival(section: string, activeRoom: string | null, room: string, own: boolean) {
  return !own && !(section === 'communities' && activeRoom === room);
}
