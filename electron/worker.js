import { Worker } from 'node:worker_threads';

/**
 * electron/import-worker.js'i çalıştırır.
 * @param {object} data işçiye verilecek iş
 * @param {{ progress?: (p: any) => void, timeout?: number }} [opts]
 * @returns {{ promise: Promise<any>, cancel: () => Promise<unknown> }}
 */
export function startWorker(data, { progress = () => {}, timeout = 0 } = {}) {
  const worker = new Worker(new URL('./import-worker.js', import.meta.url), { workerData: data, resourceLimits: { maxOldGenerationSizeMb: 3072 } });
  let timer;
  const promise = new Promise((resolve, reject) => {
    worker.on('message', (m) => (m.progress ? progress(m.progress) : m.error != null ? reject(new Error(m.error)) : resolve(m.result)));
    worker.on('error', (err) => reject(new Error(err?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'Kaynak belleğe sığmayacak kadar büyük; daha küçük parçalar halinde dene.' : String(err?.message ?? err))));
    worker.on('exit', () => reject(new Error('İptal edildi')));
    if (timeout) timer = setTimeout(() => (reject(new Error('İşlem çok uzun sürdü.')), void worker.terminate()), timeout);
  }).finally(() => {
    clearTimeout(timer);
    void worker.terminate();
  });
  promise.catch(() => {});
  return { promise, cancel: () => worker.terminate() };
}
