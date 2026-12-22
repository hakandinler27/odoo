// Pencerenin tamamını kaplayan ekranlar (kart tekrarı, sunum). #modal-root içinde durur: açıkken uygulama
// kısayolları çalışmaz ve Android geri tuşu onu Escape ile kapatır (src/mobile/shell.ts).
import './styles/screen.css';
import { h } from './ui';

export interface Screen {
  el: HTMLElement;
  close(): void;
}

/**
 * @param onKey tuşu işlediyse true döner. Escape'i işlemezse ekran kapanır.
 * @param onClose ekran kapanınca (nasıl kapanırsa kapansın) bir kez çağrılır.
 */
export function openScreen(className: string, label: string, onKey: (e: KeyboardEvent) => boolean, onClose: () => void = () => {}): Screen {
  const root = document.getElementById('modal-root')!;
  const prevFocus = document.activeElement as HTMLElement | null;
  const el = h('div', { className: `overlay screen ${className}`, tabIndex: -1 });
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', label);
  const key = (e: KeyboardEvent) => {
    if (root.lastElementChild !== el || e.isComposing) return; // Üstte başka bir pencere var.
    const typing = (e.target as HTMLElement | null)?.closest?.('input, select, textarea');
    if (typing && e.key !== 'Escape') return;
    if (!onKey(e)) {
      if (e.key !== 'Escape') return;
      close();
    }
    e.preventDefault();
    e.stopPropagation();
  };
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    window.removeEventListener('keydown', key, true);
    el.remove();
    prevFocus?.focus?.();
    onClose();
  };
  window.addEventListener('keydown', key, true);
  root.append(el);
  el.focus();
  return { el, close };
}
