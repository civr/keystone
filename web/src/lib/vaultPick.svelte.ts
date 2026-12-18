import type { App } from './apps';

/**
 * Choosing which item from your own vault a personal vault app signs in with
 * (VaultItemPicker). Resolves with the chosen item id, or null when closed.
 */
export const pick = $state<{ open: boolean; app: App | null }>({ open: false, app: null });

let pending: ((id: string | null) => void) | null = null;

export function chooseVaultItem(app: App): Promise<string | null> {
	pending?.(null);
	pick.app = app;
	pick.open = true;
	return new Promise((resolve) => (pending = resolve));
}

export function settlePick(id: string | null): void {
	const p = pending;
	pending = null;
	pick.open = false;
	p?.(id);
}
