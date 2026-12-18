import { api, ApiError } from './api';
import type { App } from './apps';
import { toast } from './toast.svelte';
import { showCredentials } from './credentials.svelte';
import { chooseVaultItem } from './vaultPick.svelte';

let clearSeconds: number | null = null;

async function clipboardSeconds(): Promise<number> {
	if (clearSeconds === null) {
		try {
			clearSeconds = (await api.get<{ clipboard_clear_seconds: number }>('/me')).clipboard_clear_seconds || 30;
		} catch {
			return 30;
		}
	}
	return clearSeconds;
}

/**
 * One click on a vault tile: a sheet with the username and the password
 * (never shown, only copied) and a button to open the app. The password is
 * loaded first (after a confirmation when the last one is too old), so the
 * copy button works inside its own click, on http as well as https.
 */
export async function openVaultApp(app: App, href: string): Promise<void> {
	try {
		await open(app, href);
	} catch (err) {
		// A personal app asks once which item from your own vault it uses.
		if (err instanceof ApiError && err.code === 'no_item') {
			if (await chooseVaultItem(app)) await open(app, href).catch(failed(app));
		} else failed(app)(err);
	}
}

function failed(app: App) {
	return (err: unknown) => {
		if (err instanceof ApiError && err.code === 'no_password') toast(`No password is stored for ${app.name}.`, 'error');
		else if (err instanceof ApiError) toast(err.message, 'error');
		else if (!(err instanceof Error && err.message === 'cancelled')) toast(`Opening ${app.name} failed.`, 'error');
	};
}

async function open(app: App, href: string): Promise<void> {
	const mode = app.config?.vault?.mode;
	if (mode === 'form' || mode === 'json') {
		// Keystone posts the app's login form for us (vault_launch.go).
		const { url } = await api.send<{ url: string }>('POST', `/apps/${app.id}/vault/launch`);
		location.assign(url);
		return;
	}
	// The password first: a personal app without an item answers no_item here.
	const secret = await api.send<{ password: string }>('POST', `/apps/${app.id}/vault/password`);
	const entry = await api.get<{ username: string }>(`/apps/${app.id}/vault`);
	showCredentials({ title: app.name, username: entry.username, password: secret.password, href, clearAfter: await clipboardSeconds() });
}
