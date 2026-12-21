// Retain up to ten loaded public-profile pages. Evicting the tail also rewinds
// the cached cursor, so returning never skips an evicted page.
export function retainProfilePages<T>(posts: T[], page: number, hasMore: boolean) {
  const limit = 100;
  return { posts: posts.slice(0, limit), page: Math.min(page, 10), hasMore: hasMore || posts.length > limit };
}
