<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import { fade } from 'svelte/transition';
	import { api, ApiError } from '$lib/api';
	import { hostOf, type App } from '$lib/apps';
	import { appFormError, iconError, moveItem, targetIndex, ICON_TYPES, type AppForm } from '$lib/appEdit';
	import { easeOut, reducedMotion } from '$lib/motion';
	import { toast } from '$lib/toast.svelte';
	import { latestQueue } from '$lib/serial';
	import Sheet from '$lib/components/Sheet.svelte';
	import { TEMPLATES, type AppTemplate } from '$lib/appTemplates';
	import AppProtocol from '$lib/components/settings/AppProtocol.svelte';
	import { protocolError, protocolForm, protocolPayload, type ProtocolForm } from '$lib/protocols';
	import { checkTargets, oidcChecks, type AppCheck } from '$lib/appCheck';

	const COLORS = ['#007aff', '#5856d6', '#af52de', '#ff2d55', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#30b0c7', '#8e8e93'];

	let apps = $state<App[] | null>(null);
	let loadError = $state('');
	let announce = $state('');

	async function load() {
		loadError = '';
		try {
			apps = (await api.get<{ apps: App[] }>('/apps')).apps;
		} catch (e) {
			loadError = e instanceof ApiError ? e.message : 'The apps could not be loaded.';
		}
	}
	onMount(load);

	// ---------- Reorder ----------

	// Saves run one at a time in move order, each with the order as it was at
	// that move. Only a failure of the latest save is shown; the list is then
	// reloaded so it matches what Keystone stored.
	const orderQueue = latestQueue();
	function saveOrder() {
		const ids = apps!.map((a) => a.id);
		orderQueue(
			() => api.send('PUT', '/apps/order', { ids }),
			(e) => {
				toast(e instanceof ApiError ? e.message : 'The order could not be saved.', 'error');
				load();
			}
		);
	}

	/** Keyboard and button path: move one step and keep focus on the moved row's control. */
	async function move(i: number, to: number, focusSel?: string) {
		if (!apps || to < 0 || to >= apps.length || to === i) return;
		const app = apps[i];
		apps = moveItem(apps, i, to);
		announce = `${app.name} is now at position ${to + 1} of ${apps.length}.`;
		if (focusSel) {
			await tick();
			document.querySelector<HTMLElement>(`[data-id="${app.id}"] ${focusSel}`)?.focus();
		}
		saveOrder();
	}

	let list = $state<HTMLElement | null>(null);
	let drag = $state<{ from: number; to: number; dy: number; rowH: number; id: string } | null>(null);
	let settling = $state(false);
	let committing = $state(false);
	let mids: number[] = [];
	let startY = 0;

	function dragStart(e: PointerEvent, i: number) {
		if (!apps || e.button !== 0 || settling) return;
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		const rows = [...list!.querySelectorAll<HTMLElement>(':scope > li')];
		mids = rows.map((r) => {
			const b = r.getBoundingClientRect();
			return b.top + b.height / 2;
		});
		const rowH = rows.length > 1 ? mids[1] - mids[0] : rows[0].offsetHeight;
		startY = e.clientY;
		drag = { from: i, to: i, dy: 0, rowH, id: apps[i].id };
	}

	function dragMove(e: PointerEvent) {
		if (!drag || settling) return;
		// 1:1 with the finger, with rubber-band resistance past the ends of the list.
		const raw = e.clientY - startY;
		const min = mids[0] - mids[drag.from];
		const max = mids[mids.length - 1] - mids[drag.from];
		const band = (o: number) => (o * drag!.rowH * 0.55) / (drag!.rowH + 0.55 * Math.abs(o));
		drag.dy = raw < min ? min + band(raw - min) : raw > max ? max + band(raw - max) : raw;
		drag.to = targetIndex(mids, drag.from, mids[drag.from] + drag.dy);
	}

	async function dragEnd() {
		if (!drag || settling) return;
		const { from, to, rowH } = drag;
		// Glide into the new slot, then commit the order without animation.
		settling = true;
		drag.dy = (to - from) * rowH;
		await new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 200));
		committing = true;
		apps = moveItem(apps!, from, to);
		drag = null;
		settling = false;
		await tick();
		requestAnimationFrame(() => (committing = false));
		if (from !== to) {
			announce = `${apps[to].name} is now at position ${to + 1} of ${apps.length}.`;
			saveOrder();
		}
	}

	function shift(i: number): number {
		if (!drag || i === drag.from) return 0;
		if (drag.from < drag.to && i > drag.from && i <= drag.to) return -drag.rowH;
		if (drag.to < drag.from && i >= drag.to && i < drag.from) return drag.rowH;
		return 0;
	}

	function handleKey(e: KeyboardEvent, i: number) {
		if (e.key === 'ArrowUp') (e.preventDefault(), move(i, i - 1, '.handle'));
		if (e.key === 'ArrowDown') (e.preventDefault(), move(i, i + 1, '.handle'));
	}

	// ---------- Add / edit ----------

	let sheetOpen = $state(false);
	let editing = $state<App | null>(null);
	let form = $state<AppForm & { icon: string | null }>({ name: '', url: '', color: COLORS[0], icon: null });
	let fieldErrors = $state<Partial<Record<'name' | 'url' | 'color' | 'icon', string>>>({});
	let formError = $state('');
	let saving = $state(false);
	let confirmDelete = $state(false);

	// Connection test: run by hand, and before saving a new address or sign-in.
	let checks = $state<AppCheck[] | null>(null);
	let checking = $state(false);
	let saveAnyway = $state(false);
	async function runCheck(): Promise<AppCheck[]> {
		checking = true;
		try {
			const disc = await fetch('/.well-known/openid-configuration').then((r) => (r.ok ? r.json() : null)).catch(() => null);
			const found = await api
				.send<{ checks: AppCheck[] }>('POST', '/apps/check', { targets: checkTargets(form.url, proto) })
				.then((r) => r.checks)
				.catch((e) => [{ label: 'Test', state: 'fail' as const, detail: e instanceof ApiError ? e.message : 'The test could not run.' }]);
			checks = [...found, ...oidcChecks(disc?.issuer ?? location.origin, form.url, proto)];
			return checks;
		} finally {
			checking = false;
		}
	}
	let fileInput = $state<HTMLInputElement | null>(null);
	let proto = $state<ProtocolForm>(protocolForm(null));
	let protoErrors = $state<Record<string, string>>({});
	let secret = $state('');
	let vault = $state({ username: '', password: '', hasPassword: false });
	// Who can use the app: null is everyone.
	let access = $state<string[] | null>(null);
	// Who an app is for: people and groups ("group:<id>").
	let people = $state<{ id: string; label: string; group: boolean }[]>([]);
	onMount(async () => {
		const [u, g] = await Promise.all([
			api.get<{ users: { id: string; username: string; display_name: string }[] }>('/admin/users').catch(() => ({ users: [] })),
			api.get<{ groups: { id: string; name: string }[] }>('/admin/groups').catch(() => ({ groups: [] }))
		]);
		people = [
			...g.groups.map((x) => ({ id: `group:${x.id}`, label: x.name, group: true })),
			...u.users.map((x) => ({ id: x.id, label: x.display_name || x.username, group: false }))
		];
	});

	async function loadVault(app: App) {
		try {
			const v = await api.get<{ username: string; has_password: boolean }>(`/apps/${app.id}/vault`);
			if (editing?.id === app.id) vault = { username: v.username, password: '', hasPassword: v.has_password };
		} catch {
			/* shown as empty; saving still works */
		}
	}

	// A template fills in the protocol and addresses from the app's address.
	let template = $state<AppTemplate | null>(null);
	let base = $state('');
	function useTemplate(t: AppTemplate) {
		template = t;
		if (t.id !== 'app') form.name = form.name || t.name;
		form.color = t.color;
	}
	$effect(() => {
		// Once saved, what the person changed stays.
		if (!template || editing) return;
		const b = base.trim().replace(/\/+$/, '');
		if (!/^https?:\/\/[^/]+/.test(b)) return;
		template.apply(b, proto);
		form.url = template.tile ? template.tile(b) : b;
	});

	function openEditor(app: App | null) {
		template = null;
		base = '';
		editing = app;
		proto = protocolForm(app);
		protoErrors = {};
		secret = '';
		vault = { username: '', password: '', hasPassword: false };
		access = app?.access ? [...app.access] : null;
		if (app?.protocol === 'vault' || (app?.protocol === 'gate' && app.config.gate?.sign_in)) loadVault(app);
		form = app
			? { name: app.name, url: app.url, color: app.color, icon: app.icon || null }
			: { name: '', url: 'https://', color: COLORS[(apps?.length ?? 0) % COLORS.length], icon: null };
		fieldErrors = {};
		formError = '';
		checks = null;
		saveAnyway = false;
		confirmDelete = false;
		sheetOpen = true;
	}

	let fetchingIcon = $state(false);

	/** Asks Keystone for the icon the app offers itself; quiet when asked to be. */
	async function fetchIcon(quiet = false): Promise<void> {
		if (fetchingIcon || !/^https?:\/\/./i.test(form.url.trim())) return;
		fetchingIcon = true;
		try {
			form.icon = (await api.send<{ icon: string }>('POST', '/apps/icon', { url: form.url.trim() })).icon;
			delete fieldErrors.icon;
		} catch (e) {
			if (!quiet) fieldErrors.icon = e instanceof ApiError ? e.message : 'The icon could not be fetched.';
		} finally {
			fetchingIcon = false;
		}
	}

	function pickIcon(e: Event & { currentTarget: HTMLInputElement }) {
		const file = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (!file) return;
		const bad = iconError(file);
		if (bad) return void (fieldErrors.icon = bad);
		const reader = new FileReader();
		reader.onload = () => {
			const url = String(reader.result);
			const tooBig = iconError(file, url);
			if (tooBig) fieldErrors.icon = tooBig;
			else {
				form.icon = url;
				delete fieldErrors.icon;
			}
		};
		reader.onerror = () => (fieldErrors.icon = 'This file could not be read.');
		reader.readAsDataURL(file);
	}

	async function saveApp(e: SubmitEvent) {
		e.preventDefault();
		if (saving) return;
		const bad = appFormError(form);
		fieldErrors = bad ? { [bad.field]: bad.message } : {};
		formError = '';
		if (bad) return void document.getElementById(`app-${bad.field}`)?.focus();
		const pbad = protocolError(proto);
		protoErrors = pbad ? { [pbad.field]: pbad.message } : {};
		if (pbad) return void document.getElementById(pbad.field)?.focus();
		// A new address or another way of signing in is tested first; a failure asks once more.
		const changed = !editing || editing.url !== form.url.trim() || editing.protocol !== proto.protocol || (editing.config?.vault?.mode ?? 'copy') !== proto.vault.mode;
		if (changed && !saveAnyway) {
			const res = await runCheck();
			if (res.some((c) => c.state === 'fail')) {
				saveAnyway = true;
				formError = 'Keystone can’t reach the app, so this won’t work yet. Fix the address, or save anyway.';
				return void tick().then(() => document.querySelector('.checks')?.scrollIntoView({ block: 'nearest' }));
			}
		}
		saveAnyway = false;
		saving = true;
		// A new app without an icon gets the one it offers itself, if any.
		if (!editing && !form.icon) await fetchIcon(true);
		const body = {
			name: form.name.trim(),
			url: form.url.trim(),
			color: form.color.toLowerCase(),
			icon: form.icon ?? '',
			access,
			...protocolPayload(proto)
		};
		try {
			if (editing) {
				const updated = await api.send<App>('PUT', `/apps/${editing.id}`, body);
				apps = apps!.map((a) => (a.id === updated.id ? updated : a));
				toast('Saved');
			} else {
				const created = await api.send<App>('POST', '/apps', body);
				apps = [...apps!, created];
				editing = created;
				toast(`${created.name} added`);
			}
			if ((proto.protocol === 'vault' && !proto.vault.personal) || (proto.protocol === 'gate' && proto.gate.sign_in)) {
				const v: { username: string; password?: string } = { username: vault.username.trim() };
				if (vault.password) v.password = vault.password;
				await api.send('PUT', `/apps/${editing!.id}/vault`, v);
			}
			// A web app cannot sign in without its secret, so it gets one right away.
			if (proto.protocol === 'oidc' && !proto.oidc.public && !editing!.has_secret) {
				secret = (await api.send<{ secret: string }>('POST', `/apps/${editing!.id}/secret`)).secret;
				apps = apps!.map((a) => (a.id === editing!.id ? { ...a, has_secret: true } : a));
			}
			// Protocols with connection details stay open so they can be copied.
			const showInfo = ['saml', 'oidc', 'ldap', 'gate'].includes(proto.protocol);
			if (showInfo) {
				editing = apps!.find((a) => a.id === editing!.id) ?? editing;
				proto = protocolForm(editing);
				await tick();
				document.getElementById('app-conn')?.scrollIntoView({ block: 'start' });
			} else sheetOpen = false;
		} catch (err) {
			if (err instanceof ApiError && err.code === 'invalid' && typeof err.data.field === 'string') {
				const f = err.data.field;
				if (f.startsWith('config.') || f === 'protocol') protoErrors = { [f]: err.message };
				else fieldErrors = { [f]: err.message };
			}
			else formError = err instanceof ApiError ? err.message : 'Saving failed.';
		} finally {
			saving = false;
		}
	}

	async function deleteApp() {
		if (!editing) return;
		if (!confirmDelete) return void (confirmDelete = true);
		saving = true;
		try {
			await api.send('DELETE', `/apps/${editing.id}`);
			apps = apps!.filter((a) => a.id !== editing!.id);
			toast(`${editing.name} deleted`);
			sheetOpen = false;
		} catch (err) {
			formError = err instanceof ApiError ? err.message : 'Deleting failed.';
		} finally {
			saving = false;
		}
	}

	const initial = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? '?';
	const iconSrc = (icon: string | null | undefined) => (icon?.startsWith('data:image/') ? icon : null);
</script>

{#snippet tile(name: string, color: string, icon: string | null | undefined, size: number)}
	<span class="tile" style:--tile-color={color} style:--size="{size}px" aria-hidden="true">
		{#if iconSrc(icon)}
			<!-- Icons are only ever rendered through <img src>, never inlined. -->
			<img src={iconSrc(icon)} alt="" draggable="false" />
		{:else}
			<span>{initial(name)}</span>
		{/if}
	</span>
{/snippet}

<div class="pane-head">
	<h1 class="pane-title">Apps</h1>
	{#if apps}
		<button type="button" class="btn btn-primary btn-sm" onclick={() => openEditor(null)}>
			<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11" /></svg>
			Add
		</button>
	{/if}
</div>
<p class="pane-intro">The tiles on the home page. Drag the handle to change the order.</p>

{#if loadError}
	<div class="empty-note">
		<p>{loadError}</p>
		<button type="button" class="btn btn-secondary btn-sm" onclick={load}>Try again</button>
	</div>
{:else if !apps}
	<div class="loading-note" aria-label="Loading"><span class="spinner"></span></div>
{:else if apps.length === 0}
	<div class="group empty">
		<p class="empty-title">No apps yet</p>
		<p>Add your first app; it shows up on the home page right away.</p>
		<button type="button" class="btn btn-primary" onclick={() => openEditor(null)}>Add your first app</button>
	</div>
{:else}
	<section class="group apps-group" aria-label="Apps on the home page">
		<ul class="card list" class:dragging={drag} class:committing bind:this={list} aria-describedby="reorder-help">
			{#each apps as app, i (app.id)}
				<li
					data-id={app.id}
					class="app-row"
					class:lifted={drag?.id === app.id}
					class:settling={settling && drag?.id === app.id}
					style:transform={drag?.id === app.id
						? `translateY(${drag.dy}px)${settling ? '' : ' scale(1.02)'}`
						: shift(i)
							? `translateY(${shift(i)}px)`
							: undefined}
					animate:flip={{ duration: committing || reducedMotion() ? 0 : 200, easing: easeOut }}
					out:fade={{ duration: reducedMotion() ? 0 : 150 }}
				>
					<button
						type="button"
						class="handle"
						aria-label="Move {app.name} (arrow keys up and down)"
						onpointerdown={(e) => dragStart(e, i)}
						onpointermove={dragMove}
						onpointerup={dragEnd}
						onpointercancel={dragEnd}
						onkeydown={(e) => handleKey(e, i)}
					>
						<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7h10M5 10h10M5 13h10" /></svg>
					</button>
					<button type="button" class="open" onclick={() => openEditor(app)}>
						{@render tile(app.name, app.color, app.icon, 40)}
						<span class="text">
							<span class="label">{app.name}</span>
							<span class="host">{hostOf(app.url) || app.url}</span>
						</span>
					</button>
					<span class="steps">
						<button type="button" class="step up" aria-label="Move {app.name} up" disabled={i === 0} onclick={() => move(i, i - 1, '.up')}>
							<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 12.5 10 8l4.5 4.5" /></svg>
						</button>
						<button
							type="button"
							class="step down"
							aria-label="Move {app.name} down"
							disabled={i === apps.length - 1}
							onclick={() => move(i, i + 1, '.down')}
						>
							<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 7.5 10 12l4.5-4.5" /></svg>
						</button>
					</span>
					<svg class="chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5" /></svg>
				</li>
			{/each}
		</ul>
		<p class="foot reorder-help" id="reorder-help">Tip: with the keyboard, move an app with the arrow keys on its handle.</p>
	</section>
{/if}
<p class="visually-hidden" role="status" aria-live="polite">{announce}</p>

<Sheet wide bind:open={sheetOpen} title={editing ? 'Edit app' : 'New app'}>
	<form class="form" onsubmit={saveApp} novalidate>
		{#if !editing}
			<div class="field">
				<span class="field-label">Start from</span>
				<div class="templates">
					{#each TEMPLATES as t (t.id)}
						<button type="button" class="tpl" class:on={template?.id === t.id} onclick={() => useTemplate(t)}>
							<span class="dot" style:background={t.color}></span>{t.name}
						</button>
					{/each}
				</div>
				{#if template}
					<label class="field tpl-base">
						<span>{template.name} address</span>
						<input class="input" type="url" bind:value={base} placeholder="https://{template.id}.home.lan" />
						<small>{template.hint}</small>
					</label>
				{/if}
			</div>
		{/if}
		<div class="cols">
			<div class="col">
				<div class="preview">
					{@render tile(form.name || '?', form.color, form.icon, 48)}
					<span class="preview-name">{form.name.trim() || 'Name'}</span>
				</div>

				<label class="field">
					<span>Name</span>
					<input
						id="app-name"
						class="input"
						maxlength="40"
						placeholder="Jellyfin"
						aria-invalid={fieldErrors.name ? 'true' : undefined}
						bind:value={form.name}
					/>
					{#if fieldErrors.name}<small class="field-error" role="alert">{fieldErrors.name}</small>{/if}
				</label>
				<label class="field">
					<span>Address</span>
					<input
						id="app-url"
						class="input"
						type="url"
						inputmode="url"
						autocapitalize="none"
						spellcheck="false"
						placeholder="https://jellyfin.home.lan"
						aria-invalid={fieldErrors.url ? 'true' : undefined}
						bind:value={form.url}
					/>
					{#if fieldErrors.url}<small class="field-error" role="alert">{fieldErrors.url}</small>{/if}
				</label>

				<fieldset class="field">
					<legend class="field-label">Colour</legend>
					<div class="swatches">
						{#each COLORS as c}
							<label class="swatch" style:--c={c} title={c}>
								<input type="radio" name="color" value={c} bind:group={form.color} aria-label="Colour {c}" />
							</label>
						{/each}
						<label class="swatch custom" title="Custom colour" style:--c={COLORS.includes(form.color) ? 'transparent' : form.color}>
							<input id="app-color" type="color" bind:value={form.color} aria-label="Custom colour" />
						</label>
					</div>
					{#if fieldErrors.color}<small class="field-error" role="alert">{fieldErrors.color}</small>{/if}
				</fieldset>

				<div class="field">
					<span class="field-label">Icon</span>
					<div class="icon-row">
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => fetchIcon()} disabled={fetchingIcon}>
							{#if fetchingIcon}<span class="spinner" aria-hidden="true"></span>{/if}
							Fetch from the app
						</button>
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => fileInput?.click()}>
							{form.icon ? 'Other file' : 'Choose file'}
						</button>
						{#if form.icon}
							<button type="button" class="btn btn-secondary btn-sm danger-ink" onclick={() => (form.icon = null)}>Remove icon</button>
						{/if}
						<input
							id="app-icon"
							class="visually-hidden"
							type="file"
							accept={ICON_TYPES.join(',')}
							bind:this={fileInput}
							onchange={pickIcon}
							tabindex="-1"
						/>
					</div>
					{#if fieldErrors.icon}
						<small class="field-error" role="alert">{fieldErrors.icon}</small>
					{:else}
						<small>Keystone fetches the app’s own icon when you add an app. Or choose a PNG, SVG or WebP (at most 64 kB).</small>
					{/if}
				</div>

				{#if people.length > 1}
					<fieldset class="field">
						<legend class="field-label">Who can use it</legend>
						<div class="segmented">
							<label><input type="radio" checked={access === null} onchange={() => (access = null)} /><span>Everyone</span></label>
							<label><input type="radio" checked={access !== null} onchange={() => (access = ['owner'])} /><span>Only…</span></label>
						</div>
						{#if access !== null}
							<div class="people">
								{#each people as p (p.id)}
									<label class="check">
										<input
											type="checkbox"
											checked={access.includes(p.id)}
											onchange={(e) =>
												(access = e.currentTarget.checked ? [...(access ?? []), p.id] : (access ?? []).filter((x) => x !== p.id))}
										/>
										<span>{p.label}{#if p.group}<small>Group</small>{/if}</span>
									</label>
								{/each}
							</div>
						{/if}
					</fieldset>
				{/if}

			</div>
			<div class="col">
				<AppProtocol bind:form={proto} bind:vault bind:secret steps={template?.steps} app={editing} name={form.name} appUrl={form.url} errors={protoErrors} />
			</div>
		</div>

		{#if formError}<p class="error" role="alert">{formError}</p>{/if}

		{#if checks}
			<ul class="checks" aria-label="Connection test">
				{#each checks as c, i (i)}
					<li class={c.state}>
						<span class="mark" aria-hidden="true">{c.state === 'ok' ? '✓' : c.state === 'warn' ? '!' : '✕'}</span>
						<span><strong>{c.label}</strong> {c.detail}</span>
					</li>
				{/each}
			</ul>
		{/if}
		<div class="sheet-actions">
			<button type="button" class="btn btn-secondary test" onclick={runCheck} disabled={checking || !form.url.trim()}>
				{#if checking}<span class="spinner" aria-hidden="true"></span>{/if}Test connection
			</button>
			{#if editing}
				<button type="button" class="btn {confirmDelete ? 'btn-danger' : 'btn-secondary danger-ink'}" onclick={deleteApp} disabled={saving}>
					{confirmDelete ? 'Delete for good?' : 'Delete'}
				</button>
			{/if}
			<button class="btn btn-primary" disabled={saving}>
				{#if saving}<span class="spinner" aria-hidden="true"></span>{/if}
				{saveAnyway ? (editing ? 'Save anyway' : 'Add anyway') : editing ? 'Save' : 'Add'}
			</button>
		</div>
	</form>
</Sheet>

<style>
	.checks {
		display: grid;
		gap: 6px;
		margin: 0;
		padding: 12px 14px;
		list-style: none;
		border-radius: var(--radius, 8px);
		background: var(--c-bg-sunken);
		font-size: 0.875rem;
	}
	.checks li {
		display: flex;
		gap: 8px;
		align-items: baseline;
	}
	.checks .mark {
		flex: none;
		width: 1.2em;
		font-weight: 700;
		text-align: center;
	}
	.checks .ok .mark {
		color: var(--color-success-text);
	}
	.checks .warn .mark {
		color: var(--color-warning-text);
	}
	.checks .fail .mark {
		color: var(--color-danger-text);
	}
	.test {
		margin-right: auto;
	}
	/* Wide screens: the app on the left, how it signs in on the right. */
	.cols,
	.col {
		display: grid;
		gap: 14px;
		align-content: start;
	}
	@media (min-width: 900px) {
		.cols {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
			column-gap: 32px;
		}
	}
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	/* Apps sit in one inset grouped card; each is a row. */
	.app-row {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 60px;
		padding: 0 4px 0 0;
		background: var(--c-bg-card);
		transition:
			transform var(--dur-3) var(--ease-out),
			background-color var(--dur-1) var(--ease);
	}
	.app-row:hover {
		background: var(--c-hover);
	}
	.app-row.lifted {
		z-index: 2;
		transition: none;
		border-radius: var(--radius-md);
		background: var(--c-bg-card);
		box-shadow: var(--shadow-md);
	}
	.list .app-row.lifted,
	.list.dragging .app-row,
	.list.dragging .app-row + .app-row {
		border-top-color: transparent;
	}
	.app-row.settling {
		transition: transform var(--dur-3) var(--ease-out);
	}
	.committing .app-row {
		transition: none;
	}

	.handle {
		flex: none;
		display: grid;
		place-items: center;
		width: 36px;
		height: 48px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-faint);
		cursor: grab;
		touch-action: none;
	}
	.handle:hover {
		color: var(--color-text);
	}
	.handle:active,
	.lifted .handle {
		cursor: grabbing;
		color: var(--color-text);
	}
	.handle svg,
	.step svg,
	.chev {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.open {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 4px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		text-align: left;
		cursor: pointer;
	}
	.text {
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.label {
		font-size: 0.875rem;
		font-weight: 400;
		line-height: 1.35;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.host {
		font-size: 0.8125rem;
		color: var(--color-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* Disclosure chevron in the tertiary grey, as in Settings. */
	.chev {
		flex: none;
		color: #c4c4c7;
		width: 14px;
		height: 14px;
		stroke-width: 2.4;
		margin-right: 8px;
	}

	/* Move buttons: for keyboard and switch users; appear when the row has focus. */
	.steps {
		display: flex;
		gap: 2px;
		opacity: 0;
		width: 0;
		overflow: hidden;
	}
	.app-row:focus-within .steps {
		opacity: 1;
		width: auto;
	}
	.step {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border: 0;
		border-radius: 50%;
		background: rgba(118, 118, 128, 0.12);
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.step:hover:not(:disabled) {
		background: rgba(118, 118, 128, 0.2);
		color: var(--color-text);
	}
	.step:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	/* The app's icon, as on the start page: a flat tile in its colour, a white initial. */
	.tile {
		flex: none;
		display: grid;
		place-items: center;
		width: var(--size);
		height: var(--size);
		border-radius: var(--radius-icon);
		background: var(--tile-color);
		color: #fff;
		font-family: var(--font-display);
		font-size: calc(var(--size) * 0.45);
		font-weight: 600;
		letter-spacing: -0.02em;
		overflow: hidden;
		transition:
			background-color var(--dur-3) var(--ease),
			color var(--dur-3) var(--ease);
	}
	.tile img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		color: var(--color-text-muted);
	}
	.empty p {
		margin: 0;
	}
	.empty-title {
		color: var(--color-text);
		font-size: 1rem;
		font-weight: 600;
	}
	.empty .btn {
		margin-top: 10px;
	}
	@media (pointer: coarse) {
		.reorder-help {
			display: none;
		}
	}

	.preview {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px;
		border-radius: var(--radius-md);
		background: var(--color-bg);
	}
	.preview-name {
		font-size: 1rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	legend {
		margin-bottom: 8px;
	}
	.swatches {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.swatch {
		position: relative;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--c);
		box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.08);
		cursor: pointer;
		transition: transform var(--dur-1) var(--ease);
	}
	.swatch:has(input:checked) {
		box-shadow:
			0 0 0 2px var(--c-bg-card),
			0 0 0 4px var(--c);
	}
	.swatch:has(input:focus-visible) {
		outline: 2px solid var(--primary);
		outline-offset: 5px;
	}
	.swatch:active {
		transform: scale(0.94);
	}
	.swatch input {
		position: absolute;
		inset: 0;
		opacity: 0;
		margin: 0;
		cursor: pointer;
	}
	/* Own colour: an empty dashed ring with a plus until a colour is picked. */
	.swatch.custom {
		box-shadow: inset 0 0 0 1.5px var(--c-400);
	}
	.swatch.custom::after {
		content: '+';
		color: var(--color-text-muted);
		font-size: 0.875rem;
		font-weight: 600;
		line-height: 1;
		pointer-events: none;
	}
	.swatch.custom:not([style*='transparent']) {
		box-shadow:
			0 0 0 2px var(--c-bg-card),
			0 0 0 4px var(--c);
	}
	.swatch.custom:not([style*='transparent'])::after {
		content: none;
	}
	.templates {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 6px;
	}
	.tpl {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		padding: 0 12px;
		border: 1px solid var(--c-border);
		border-radius: var(--radius-pill);
		background: var(--c-bg-card);
		color: var(--color-text);
		font: inherit;
		font-size: 0.875rem;
		cursor: pointer;
	}
	.tpl.on {
		border-color: var(--primary);
		background: var(--c-selected-mid);
	}
	.tpl .dot {
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.tpl-base {
		margin-top: 12px;
	}
	.people {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: 8px 16px;
		margin-top: 10px;
	}
	.icon-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
</style>
