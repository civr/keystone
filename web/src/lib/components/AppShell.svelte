<script lang="ts">
	import type { Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, ApiError, type Me } from '$lib/api';
	import { applyTheme, isDark } from '$lib/appearance';
	import { firstName } from '$lib/greeting';
	import { ADMIN_NAV, USER_NAV, navFor, isActive, searchHref } from '$lib/nav';
	import { toast } from '$lib/toast.svelte';
	import { brand, logoSrc } from '$lib/brand.svelte';
	import TopbarSearch from './TopbarSearch.svelte';
	import UserMenu from './UserMenu.svelte';

	let {
		me,
		query = $bindable(''),
		onsearch,
		full = false,
		portal = 'user',
		children
	}: {
		/** Which portal: the user portal or /admin. */
		portal?: 'user' | 'admin';
		/** The page fills the window edge to edge (no padding, no max width). */
		full?: boolean;
		me: Me | null;
		/** The top-bar search text; home binds it to filter the grid. */
		query?: string;
		/** Enter in the search. Default: go to home with the query. */
		onsearch?: () => void;
		children: Snippet;
	} = $props();

	const groups = $derived(
		navFor(portal === 'admin' ? ADMIN_NAV : USER_NAV, { permissions: me?.permissions ?? [], owner: me?.role === 'owner', appAdmin: (me?.app_admin_of ?? []).length > 0 })
	);

	// Admin groups fold away; the one with the current page stays open.
	const FOLD_KEY = 'keystone.admin.folded';
	let folded = $state<string[]>(readFolded());
	function readFolded(): string[] {
		try {
			return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]');
		} catch {
			return [];
		}
	}
	function toggleGroup(title: string) {
		folded = folded.includes(title) ? folded.filter((t) => t !== title) : [...folded, title];
		try {
			localStorage.setItem(FOLD_KEY, JSON.stringify(folded));
		} catch {
			/* not remembered */
		}
	}

	const NAV_KEY = 'keystone.nav';
	let iconsOnly = $state(readNav());
	let drawer: HTMLDialogElement;
	let drawerOpen = $state(false);

	function readNav(): boolean {
		try {
			return localStorage.getItem(NAV_KEY) === 'icons';
		} catch {
			return false;
		}
	}
	function toggleNav() {
		iconsOnly = !iconsOnly;
		try {
			localStorage.setItem(NAV_KEY, iconsOnly ? 'icons' : 'full');
		} catch {
			/* not remembered */
		}
	}

	function openDrawer() {
		drawerOpen = true;
		drawer.showModal();
	}
	function closeDrawer() {
		if (drawer.open) drawer.close();
	}

	// Widening past the phone breakpoint closes the drawer.
	$effect(() => {
		const mq = matchMedia('(min-width: 768px)');
		const onchange = () => mq.matches && closeDrawer();
		mq.addEventListener('change', onchange);
		return () => mq.removeEventListener('change', onchange);
	});

	// A navigation closes the phone drawer.
	$effect(() => {
		page.url.pathname;
		if (drawer?.open) drawer.close();
	});

	function search() {
		if (onsearch) onsearch();
		else goto(searchHref(query));
	}

	async function logout() {
		try {
			await api.send('POST', '/auth/logout');
			location.assign('/login');
		} catch (e) {
			toast(e instanceof ApiError ? e.message : 'Signing out failed.', 'error');
		}
	}

	let dark = $state(isDark());
	function flipTheme() {
		dark = !dark;
		applyTheme(dark ? 'dark' : 'light');
	}

	const path = $derived(page.url.pathname);
</script>

{#snippet menu(collapsed: boolean, id: string, onpick?: () => void)}
	<nav aria-label="Main menu">
		{#each groups as g, gi (gi)}
			{@const open = !g.title || collapsed || portal !== 'admin' || !folded.includes(g.title) || g.items.some((i) => isActive(path, i.href))}
			{#if g.title}
				{#if collapsed}
					<div class="nav-rule" role="presentation"></div>
				{:else if portal === 'admin'}
					<button type="button" class="nav-group fold" id="nav-{id}-g-{gi}" aria-expanded={open} onclick={() => toggleGroup(g.title!)}>
						{g.title}
						<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 8l3 3 3-3" /></svg>
					</button>
				{:else}
					<p class="nav-group" id="nav-{id}-g-{gi}">{g.title}</p>
				{/if}
			{/if}
			<ul aria-labelledby={g.title && !collapsed ? `nav-${id}-g-${gi}` : undefined} hidden={!open}>
				{#each g.items as item (item.href)}
					{@const active = isActive(path, item.href)}
					<li>
						<a
							class="nav-link"
							class:active
							class:icon-only={collapsed}
							href={item.href}
							aria-current={active ? 'page' : undefined}
							aria-label={collapsed ? item.label : undefined}
							title={collapsed ? item.label : undefined}
							onclick={onpick}
						>
							<span class="glyph" style:--tint={item.tint} aria-hidden="true">
								<svg viewBox="0 0 20 20"><path d={item.icon} /></svg>
							</span>
							{#if !collapsed}<span>{item.label}</span>{/if}
						</a>
					</li>
				{/each}
			</ul>
		{/each}
	</nav>
{/snippet}

{#snippet brandLogo()}
	<!-- A logo drawn for a white page gets a white plate on the dark bar. -->
	<img class="brand-mark" class:plate={!!brand.logo} src={logoSrc()} alt="" width="24" height="24" />
	<span class="brand-name">{brand.name}</span>
{/snippet}

<div class="shell" class:icons={iconsOnly}>
	<header class="topbar">
		<button type="button" class="topbar-btn menu-btn" aria-label="Open menu" aria-expanded={drawerOpen} onclick={openDrawer}>
			<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" /></svg>
		</button>
		<a class="brand" href="/" aria-label="{brand.name}, my apps">{@render brandLogo()}</a>
		<div class="search">
			<TopbarSearch bind:value={query} onsubmit={search} />
		</div>
		{#if me?.admin}
			<a class="switch-portal" href={portal === 'admin' ? '/' : '/admin'}>{portal === 'admin' ? 'User portal' : 'Admin'}</a>
		{/if}
		<button type="button" class="topbar-btn" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'} onclick={flipTheme}>
			<svg viewBox="0 0 20 20" aria-hidden="true">
				{#if dark}
					<circle cx="10" cy="10" r="3.2" /><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />
				{:else}
					<path d="M16.5 12A7 7 0 0 1 8 3.5a7 7 0 1 0 8.5 8.5z" />
				{/if}
			</svg>
		</button>
		{#if me}
			<UserMenu name={me.display_name?.trim() || firstName(me)} username={me.username} settingsHref="/account" onlogout={logout} />
		{:else}
			<div class="user-ghost" aria-hidden="true"><span class="ghost"></span></div>
		{/if}
	</header>

	<aside class="rail">
		<div class="rail-inner">
			{@render menu(iconsOnly, 'rail')}
			<button
				type="button"
				class="nav-foot"
				aria-label={iconsOnly ? 'Expand menu' : 'Collapse menu'}
				aria-pressed={iconsOnly}
				onclick={toggleNav}
			>
				<svg viewBox="0 0 20 20" aria-hidden="true">
					<path d="M3.5 4.5h13v11h-13zM8 4.5v11" />
				</svg>
				{#if !iconsOnly}<span>Hide sidebar</span>{/if}
			</button>
		</div>
	</aside>

	<main class="content" class:full>
		<div class="inner">{@render children()}</div>
	</main>
</div>

<dialog class="drawer" bind:this={drawer} aria-label="Menu" onclose={() => (drawerOpen = false)} onclick={(e) => e.target === drawer && closeDrawer()}>
	<div class="drawer-panel">
		<div class="drawer-head">
			<span class="brand">{@render brandLogo()}</span>
			<button type="button" class="topbar-btn" aria-label="Close menu" onclick={closeDrawer}>
				<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
			</button>
		</div>
		{@render menu(false, 'drawer', closeDrawer)}
	</div>
</dialog>

<style>
	/* As the Remote Desktop web client: a dark bar across the top, the menu
	   below it on the left. Only the content scrolls; the page never does. */
	.shell {
		--menu-w: var(--nav-w);
		display: grid;
		grid-template-columns: var(--menu-w) minmax(0, 1fr);
		grid-template-rows: 48px minmax(0, 1fr);
		height: 100dvh;
		overflow: hidden;
		background: var(--color-bg);
	}
	.shell.icons {
		--menu-w: var(--nav-w-icons);
	}

	/* ── The bar ── */
	.topbar {
		grid-column: 1 / -1;
		z-index: var(--z-sticky);
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 0 8px 0 18px;
		background: var(--topbar-bg);
		box-shadow: 0 1px 0 var(--topbar-stroke);
		color: var(--topbar-ink);
	}
	.topbar :global(:focus-visible) {
		outline-color: #fff;
		outline-offset: -2px;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
		color: var(--topbar-ink);
		text-decoration: none;
	}
	.brand:hover {
		text-decoration: none;
	}
	/* Fixed height, own width: a wide logo stays readable instead of shrinking into a square. */
	.brand-mark {
		flex: none;
		width: auto;
		max-width: 160px;
		height: 28px;
		object-fit: contain;
	}
	.brand-mark.plate {
		padding: 2px;
		border-radius: var(--radius-xs);
		background: #fff;
	}
	.brand-name {
		overflow: hidden;
		font-size: 1rem;
		font-weight: 600;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.search {
		flex: 1;
		min-width: 0;
		display: flex;
		justify-content: flex-end;
		margin: 0 8px 0 16px;
	}
	.switch-portal {
		display: flex;
		align-items: center;
		flex: none;
		height: 48px;
		padding: 0 12px;
		color: var(--topbar-ink);
		text-decoration: none;
	}
	.switch-portal:hover {
		background: var(--topbar-hover);
		text-decoration: none;
	}
	.user-ghost {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
	}
	.user-ghost .ghost {
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--topbar-hover);
	}
	.topbar-btn {
		display: grid;
		place-items: center;
		flex: none;
		width: 48px;
		height: 48px;
		border: 0;
		background: transparent;
		color: inherit;
		cursor: pointer;
	}
	.topbar-btn:hover {
		background: var(--topbar-hover);
	}
	.topbar-btn svg {
		width: 20px;
		height: 20px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.menu-btn {
		display: none;
	}

	.nav-group.fold {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		border: 0;
		background: none;
		text-align: left;
		cursor: pointer;
	}
	.nav-group.fold svg {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		transition: transform var(--dur-2) var(--ease);
	}
	.nav-group.fold[aria-expanded='false'] svg {
		transform: rotate(-90deg);
	}
	ul[hidden] {
		display: none;
	}

	/* ── The navigation pane ── */
	.rail {
		min-height: 0;
		background: var(--nav-bg);
		border-right: 1px solid var(--nav-rule);
		color: var(--nav-ink);
	}
	.rail-inner {
		display: flex;
		flex-direction: column;
		height: 100%;
		overflow-y: auto;
		overflow-x: hidden;
		padding: 6px 0;
	}
	nav {
		flex: 1;
	}
	nav ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.nav-group {
		margin: 0;
		padding: 14px 18px 4px;
		font-size: 0.75rem;
		font-weight: 600;
		line-height: 1.43;
		color: var(--nav-ink-2);
	}
	.nav-rule {
		height: 1px;
		margin: 8px 0;
		background: var(--nav-rule);
	}
	/* The current item: a grey fill and an accent mark on its left. */
	.nav-link {
		position: relative;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 34px;
		margin: 1px 6px;
		padding: 0 12px;
		border-radius: var(--radius-sm);
		color: var(--nav-ink);
		font-size: 0.875rem;
		text-decoration: none;
		white-space: nowrap;
	}
	.nav-link:hover {
		background: var(--nav-hover);
		color: var(--nav-active-ink);
		text-decoration: none;
	}
	@media (pointer: coarse) {
		.nav-link {
			height: 44px;
		}
	}
	.glyph {
		display: grid;
		place-items: center;
		flex: none;
	}
	.nav-link.active,
	.nav-link.active:hover {
		background: var(--nav-active);
		color: var(--nav-active-ink);
		font-weight: 600;
	}
	.nav-link.active::before {
		content: '';
		position: absolute;
		left: 0;
		top: 9px;
		bottom: 9px;
		width: 3px;
		border-radius: 2px;
		background: var(--primary-ink);
	}
	.nav-link.active .glyph {
		color: var(--primary-ink);
	}
	.nav-link.icon-only {
		justify-content: center;
		padding: 0;
	}
	.nav-link svg,
	.nav-foot svg {
		flex: none;
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.6;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.nav-foot {
		display: flex;
		align-items: center;
		flex: none;
		gap: 10px;
		height: 34px;
		margin: 8px 6px 0;
		padding: 0 12px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--nav-ink-2);
		cursor: pointer;
	}
	.nav-foot:hover {
		background: var(--nav-hover);
		color: var(--nav-ink);
	}
	.icons .nav-foot {
		justify-content: center;
		padding: 0;
	}

	.content {
		min-width: 0;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 24px 32px 32px;
	}
	.content.full {
		padding: 0;
		overflow: hidden;
	}
	.content.full .inner {
		height: 100%;
	}

	/* ── Phone and small tablet: the sidebar becomes a sheet from the bar ── */
	@media (max-width: 767px) {
		.shell,
		.shell.icons {
			grid-template-columns: minmax(0, 1fr);
		}
		.topbar {
			gap: 0;
			padding: 0 env(safe-area-inset-right) 0 env(safe-area-inset-left);
		}
		.menu-btn {
			display: grid;
		}
		.topbar .brand-name {
			display: none;
		}
		.search {
			margin: 0 4px 0 12px;
		}
		.search :global(.search) {
			width: 100%;
		}
		.rail {
			display: none;
		}
		.content {
			padding: 20px max(16px, env(safe-area-inset-right)) 56px max(16px, env(safe-area-inset-left));
		}
	}

	.drawer {
		margin: 0;
		padding: 0;
		border: 0;
		width: min(84vw, 300px);
		max-width: none;
		height: 100dvh;
		max-height: none;
		background: transparent;
		color: inherit;
	}
	.drawer::backdrop {
		background: var(--scrim);
	}
	.drawer[open]::backdrop {
		animation: overlay-in var(--dur-3) var(--ease) both;
	}
	.drawer-panel {
		height: 100%;
		overflow-y: auto;
		padding: 0 0 max(16px, env(safe-area-inset-bottom));
		background: var(--nav-bg);
		color: var(--nav-ink);
	}
	/* Enters from the left and leaves the same way. */
	.drawer[open] .drawer-panel {
		animation: drawer-in var(--dur-4) var(--ease-out) both;
	}
	.drawer-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 48px;
		padding: 0 0 0 18px;
		background: var(--topbar-bg);
		color: var(--topbar-ink);
	}
	@keyframes overlay-in {
		from {
			opacity: 0;
		}
	}
	@keyframes drawer-in {
		from {
			transform: translateX(-100%);
		}
	}
</style>
