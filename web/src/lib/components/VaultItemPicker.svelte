<script lang="ts">
	import '$lib/settings.css';
	import { api, ApiError } from '$lib/api';
	import { filterItems, type VaultItem } from '$lib/vault';
	import { pick, settlePick } from '$lib/vaultPick.svelte';
	import Sheet from './Sheet.svelte';

	let items = $state<VaultItem[] | null>(null);
	let query = $state('');
	let error = $state('');
	let busy = $state(false);

	// Logins only: an item without a password can't sign anyone in.
	const logins = $derived(filterItems((items ?? []).filter((i) => i.kind === 'login' && i.has_password), query));

	$effect(() => {
		if (!pick.open) return;
		items = null;
		query = '';
		error = '';
		api.get<{ items: VaultItem[] }>('/vault')
			.then((r) => (items = r.items))
			.catch(() => (error = 'Your vault could not be loaded.'));
	});

	async function choose(item: VaultItem) {
		if (busy || !pick.app) return;
		busy = true;
		error = '';
		try {
			await api.send('PUT', `/apps/${pick.app.id}/vault/item`, { item_id: item.id });
			settlePick(item.id);
		} catch (err) {
			error = err instanceof ApiError ? err.message : 'Saving the choice failed.';
		} finally {
			busy = false;
		}
	}
</script>

<Sheet bind:open={pick.open} title={pick.app ? `Sign in to ${pick.app.name}` : ''} onclose={() => settlePick(null)}>
	<p class="sheet-msg">Choose your {pick.app?.name} login from your vault. Keystone uses it from now on; nobody else sees it.</p>
	{#if error}<p class="field-error" role="alert">{error}</p>{/if}
	{#if items === null && !error}
		<p class="loading-note" role="status">Loading…</p>
	{:else if items && !items.some((i) => i.kind === 'login' && i.has_password)}
		<div class="empty-note">
			<p>There is no login with a password in your vault yet.</p>
			<a class="btn btn-primary" href="/vault" onclick={() => settlePick(null)}>Add one in the vault</a>
		</div>
	{:else if items}
		{#if items.length > 6}
			<input class="input search" type="search" placeholder="Search your vault" aria-label="Search your vault" bind:value={query} />
		{/if}
		<ul class="card list">
			{#each logins as item (item.id)}
				<li>
					<button type="button" class="srow pick" disabled={busy} onclick={() => choose(item)}>
						<span class="text">
							<span class="label">{item.title}</span>
							<span class="help">{item.username || 'No username'}{item.url ? ` · ${item.url}` : ''}</span>
						</span>
					</button>
				</li>
			{:else}
				<li class="srow"><span class="help">Nothing matches.</span></li>
			{/each}
		</ul>
	{/if}
</Sheet>

<style>
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.pick {
		width: 100%;
		border: 0;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.pick:hover {
		background: var(--c-hover, rgba(0, 0, 0, 0.04));
	}
	.search {
		margin-bottom: 10px;
	}
	.help {
		overflow-wrap: anywhere;
	}
</style>
