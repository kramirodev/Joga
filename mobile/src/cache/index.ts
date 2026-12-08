import { recordCacheEvent } from '../perf/metrics';
import { createSecureStoreCacheStorage } from './secureStore';
import { createSwrCache } from './swr';

export { CACHE_TTL, safeCacheKey, userCacheKey } from './keys';

export const cache = createSwrCache({
  storage: createSecureStoreCacheStorage(),
  onEvent: recordCacheEvent,
});
