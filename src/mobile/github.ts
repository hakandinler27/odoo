// Telefonda GitHub ile eşitleme: motor (shared/github/) WebView'de çalışır; istekleri ve anahtarı ortam (Platform.github)
// sağlar. window.api'ye masaüstüyle aynı github* çağrılarını ve kaydet/yeniden oku isteklerini (onGitFlush, onGitMerged) ekler.
import { L } from '../../shared/i18n.js';
import type { VaultCore } from '../../shared/core/vault.js';
import { GitHubSync } from '../../shared/github/service.js';
import type { Api, DataFile, GithubState } from '../types';
import type { Platform } from './platform';

type Vault = InstanceType<typeof VaultCore>;

export function mobileGitHub(platform: Platform, need: () => Vault) {
  // Kasa kapatılıp yeniden açılsa da tek hizmet kalır: aynı kasada iki eşitleme birden sürmesin.
  const services = new Map<string, { vault: Vault; service: GitHubSync }>();
  const states = new Set<(s: GithubState) => void>();
  const datas = new Set<(name: DataFile) => void>();
  let onFlush: ((req: { id: number; block: boolean }) => void) | null = null;
  let onMerged: ((req: { id: number; files: string[] }) => void) | null = null;
  let seq = 0;
  const waiting = new Map<number, () => void>();
  /** Arayüze bir istek verir ve `gitFlushed(id)` yanıtını bekler (masaüstündeki IPC ile aynı düzen). */
  const ask = (send: (id: number) => void) =>
    new Promise<void>((resolve) => {
      const id = ++seq;
      const timer = setTimeout(() => (waiting.delete(id), resolve()), 10_000);
      waiting.set(id, () => (clearTimeout(timer), waiting.delete(id), resolve()));
      send(id);
    });

  const get = () => {
    const vault = need();
    let entry = services.get(vault.name);
    if (entry) entry.vault = vault;
    else {
      const { transport, store, tokens, maxSize } = platform.github(vault.name);
      const made = (entry = { vault, service: null as unknown as GitHubSync });
      made.service = new GitHubSync({
        fs: vault.fs,
        transport,
        store,
        tokens,
        maxSize,
        history: vault.history,
        onState: (s) => states.forEach((cb) => cb(s as GithubState)),
        flush: async (block) => void (onFlush && (await ask((id) => onFlush!({ id, block })))),
        async merged(files) {
          // Dosya izleyici yok: indeks burada güncellenir.
          for (const rel of files) {
            if (rel.split('/').some((p) => p.startsWith('.'))) continue;
            if (await made.vault.fs.exists(rel)) await made.vault.indexFile(rel).catch(() => {});
            else made.vault.index.remove(rel);
          }
          if (onMerged) await ask((id) => onMerged!({ id, files }));
          for (const name of ['bookmarks.json', 'workspaces.json', 'cards.json'] as const) if (files.includes(`.defter/${name}`)) datas.forEach((cb) => cb(name));
        },
      });
      services.set(vault.name, made);
    }
    return entry.service;
  };
  /** Kasa silinmeden önce: süren eşitleme varken silinen dosyalar GitHub'dan da silinmesin. */
  const forget = (name: string) => {
    if (services.get(name)?.service.busy) throw new Error(L('Bu kasa şu anda eşitleniyor; bitince yeniden dene.'));
    services.delete(name);
  };

  const api = {
    githubStatus: async () => {
      await get().recover().catch(() => {});
      return get().status() as ReturnType<NonNullable<Api['githubStatus']>>;
    },
    githubRepos: (token: string) => get().repos(token),
    githubConnect: (input: { token: string; repo: string }) => get().connect(input),
    githubDisconnect: () => get().disconnect(),
    githubSync: (confirm?: { key: string; choice: 'delete' | 'restore' } | null) => get().sync({ confirm: confirm ?? null }),
    onGithubState: (cb: (s: GithubState) => void) => (states.add(cb), () => void states.delete(cb)),
    onDataChanged: (cb: (name: DataFile) => void) => (datas.add(cb), () => void datas.delete(cb)),
    gitFlushed: async (id: number) => waiting.get(id)?.(),
    onGitFlush: (cb: NonNullable<typeof onFlush>) => ((onFlush = cb), () => {}),
    onGitMerged: (cb: NonNullable<typeof onMerged>) => ((onMerged = cb), () => {}),
  } satisfies Partial<Api>;
  return { api, forget };
}
