// Desteklenmeyen API kullanımı uygulamayı düşürmesin diye "yumuşak" vekiller: bilinmeyen bir üyeye
// dokunulduğunda yol (ör. `app.plugins.plugins`) eklenti adına bir kez kaydedilir ve etkisiz bir değer döner.

export type Record_ = (path: string) => void;

const IGNORED = new Set(['then', 'toJSON', 'constructor', 'prototype', '__esModule', 'default', '$$typeof', 'nodeType', 'inspect', 'asymmetricMatch']);

/**
 * Etkisiz değer: çağrılabilir, `new` ile kurulabilir, `extends` edilebilir; her üyesi yine etkisiz değerdir.
 * Metne çevrilince boş metin, yinelenince boş dizi gibi davranır.
 */
export function inert(path: string, record: Record_, depth = 0): any {
  const target = function () {} as any;
  const cache = new Map<string, unknown>();
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'prototype') return t.prototype;
      if (prop === Symbol.toPrimitive) return (hint: string) => (hint === 'number' ? 0 : '');
      if (prop === Symbol.iterator) return function* () {};
      if (prop === Symbol.asyncIterator) return async function* () {};
      if (typeof prop === 'symbol' || IGNORED.has(prop)) return undefined;
      if (prop === 'length' || prop === 'size') return 0;
      if (prop === 'toString' || prop === 'valueOf') return () => '';
      if (!cache.has(prop)) {
        const next = `${path}.${prop}`;
        if (depth < 2) record(next);
        cache.set(prop, inert(next, record, depth + 1));
      }
      return cache.get(prop);
    },
    set: () => true,
    has: () => false,
    apply: () => inert(path + '()', record, 3),
    construct(t, _args, newTarget) {
      // `class X extends <etkisiz>`: alt sınıfın prototip zinciri korunur.
      return newTarget === undefined || newTarget === t ? inert(path, record, 3) : Reflect.construct(t, [], newTarget);
    },
  });
}

/**
 * Gerçek bir nesnenin eklentiye özel yüzü: var olan üyeler aynen geçer (yöntemler vekile bağlı çalışır),
 * olmayan üyeler kaydedilir ve etkisiz değer döner. `nested`: aynı biçimde sarılacak alt nesneler.
 */
export function facade<T extends object>(obj: T, path: string, record: Record_, nested: Record<string, unknown> = {}): T {
  const stubs = new Map<string, unknown>();
  const known = (obj as { knownEvents?: Set<string> }).knownEvents ?? null;
  return new Proxy(obj, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && Object.hasOwn(nested, prop)) return nested[prop];
      if (prop === 'on' && known) {
        // Bilinmeyen olay adına abonelik: kabul edilir ama hiç tetiklenmeyeceği için kaydedilir.
        return (name: string, ...rest: unknown[]) => {
          if (!known.has(name)) record(`${path}.on('${name}')`);
          return (target as any).on.call(receiver, name, ...rest);
        };
      }
      if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
      if (IGNORED.has(prop)) return undefined;
      if (!stubs.has(prop)) {
        record(`${path}.${prop}`);
        stubs.set(prop, inert(`${path}.${prop}`, record, 1));
      }
      return stubs.get(prop);
    },
  });
}
