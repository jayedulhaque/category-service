import Redis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://redis:6379';

let redisClient: Redis | null = null;

export function getRedisClient(): Redis {
  if (!redisClient) {
    redisClient = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
    });

    redisClient.on('error', (err) => {
      console.error('Redis connection error:', err);
    });
  }
  return redisClient;
}

export async function connectRedis(): Promise<void> {
  await getRedisClient().ping();
  console.log('Redis connected');
}

export async function disconnectRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    console.log('Redis disconnected');
  }
}

export async function getCache<T>(key: string): Promise<T | null> {
  const data = await getRedisClient().get(key);
  if (!data) return null;
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

export async function setCache(
  key: string,
  value: unknown,
  ttlSeconds = 300
): Promise<void> {
  await getRedisClient().setex(key, ttlSeconds, JSON.stringify(value));
}

export async function invalidateKeys(...keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await getRedisClient().del(...keys);
}

export async function invalidateByPattern(pattern: string): Promise<void> {
  const client = getRedisClient();
  let cursor = '0';

  do {
    const [nextCursor, keys] = await client.scan(
      cursor,
      'MATCH',
      pattern,
      'COUNT',
      100
    );
    cursor = nextCursor;
    if (keys.length > 0) {
      await client.del(...keys);
    }
  } while (cursor !== '0');
}

export async function bustAllCategoryCaches(): Promise<void> {
  await Promise.all([
    invalidateKeys('categories:all'),
    invalidateByPattern('category:*'),
    invalidateByPattern('search:*'),
  ]);
}
