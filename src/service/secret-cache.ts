import type { Secret, SecretName, Secrets } from './secure-file.ts';

const copy = (secret: Secret): Secret => ({ ...secret });

export const cacheSecrets = (secrets: Secrets): Secrets => {
  const cache = new Map<SecretName, Promise<Secret | undefined>>();

  return {
    get(name) {
      let hit = cache.get(name);
      if (!hit) {
        const read = secrets.get(name);
        hit = read;
        cache.set(name, read);
        read.catch(() => {
          if (cache.get(name) === read) cache.delete(name);
        });
      }
      return hit.then((secret) => (secret ? copy(secret) : undefined));
    },
    async set(name, value) {
      cache.delete(name);
      await secrets.set(name, value);
      cache.set(name, Promise.resolve(copy(value)));
    },
    async delete(name) {
      cache.delete(name);
      await secrets.delete(name);
      cache.set(name, Promise.resolve(undefined));
    },
  };
};
