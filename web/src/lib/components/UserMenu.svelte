<script lang="ts">
	import { tick } from 'svelte';
	import { fade } from 'svelte/transition';
	import { rise } from '$lib/motion';
	import { initials } from '$lib/nav';

	let {
		name,
		username,
		settingsHref,
		onlogout
	}: { name: string; username: string; settingsHref: string; onlogout: () => void } = $props();

	let open = $state(false);
	let root: HTMLDivElement;
	let button: HTMLButtonElement;
	let menu = $state<HTMLDivElement>();

	function items(): HTMLElement[] {
		return Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
	}

	async function toggle() {
		open = !open;
		if (open) {
			await tick();
			items()[0]?.focus();
		}
	}

	function close(refocus = true) {
		if (!open) return;
		open = false;
		if (refocus) button.focus();
	}

	function onMenuKey(e: KeyboardEvent) {
		const list = items();
		const i = list.indexOf(document.activeElement as HTMLElement);
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const d = e.key === 'ArrowDown' ? 1 : -1;
			list[(i + d + list.length) % list.length]?.focus();
		} else if (e.key === 'Home' || e.key === 'End') {
			e.preventDefault();
			list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
		} else if (e.key === 'Tab') {
			close(false);
		}
	}

	function onWindowPointer(e: PointerEvent) {
		if (open && !root.contains(e.target as Node)) close(false);
	}
</script>

<svelte:window onpointerdown={onWindowPointer} />

<div class="wrap" bind:this={root}>
	<button
		bind:this={button}
		type="button"
		class="trigger"
		aria-haspopup="menu"
		aria-expanded={open}
		aria-label="Account of {name}"
		onclick={toggle}
	>
		<span class="avatar" aria-hidden="true">{initials(name)}</span>
		<span class="who" aria-hidden="true">
			<strong>{name}</strong>
			<span>{username}</span>
		</span>
		<svg class="caret" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 8l4 4 4-4" /></svg>
	</button>

	{#if open}
		<div
			bind:this={menu}
			class="menu"
			role="menu"
			tabindex="-1"
			aria-label="Account"
			onkeydown={onMenuKey}
			in:rise={{ y: -4, scale: 0.98, duration: 200 }}
			out:fade={{ duration: 100 }}
		>
			<div class="head">
				<strong>{name}</strong>
				<span>{username}</span>
			</div>
			<a role="menuitem" href={settingsHref} onclick={() => close(false)}>
				<svg viewBox="0 0 20 20" aria-hidden="true">
					<circle cx="10" cy="10" r="2.6" />
					<path
						d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"
					/>
				</svg>
				Settings
			</a>
			<button
				role="menuitem"
				type="button"
				onclick={() => {
					close(false);
					onlogout();
				}}
			>
				<svg viewBox="0 0 20 20" aria-hidden="true">
					<path d="M8 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h3M13 13.5L16.5 10 13 6.5M16.5 10H8" />
				</svg>
				Sign out
			</button>
		</div>
	{/if}
</div>

<style>
	.wrap {
		position: relative;
		flex: none;
	}
	.trigger {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 48px;
		padding: 0 10px;
		border: 0;
		background: transparent;
		color: var(--topbar-ink);
		text-align: left;
		cursor: pointer;
	}
	.trigger:hover,
	.trigger[aria-expanded='true'] {
		background: var(--topbar-hover);
	}
	.trigger .avatar {
		width: 28px;
		height: 28px;
		font-size: 0.75rem;
	}
	.who {
		display: flex;
		flex-direction: column;
		min-width: 0;
		max-width: 180px;
		line-height: 1.2;
	}
	.who strong {
		font-size: 0.875rem;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.who span {
		display: none;
	}
	.caret {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: var(--topbar-ink-2);
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	@media (max-width: 767px) {
		.who,
		.caret {
			display: none;
		}
	}

	.menu {
		position: absolute;
		top: 100%;
		right: 0;
		z-index: var(--z-dropdown);
		width: 260px;
		padding: 4px 0;
		background: var(--c-elevated);
		box-shadow: var(--shadow-lg);
		color: var(--color-text);
		transform-origin: top right;
	}
	.head {
		display: grid;
		gap: 2px;
		margin-bottom: 4px;
		padding: 12px 16px;
		border-bottom: 1px solid var(--c-border);
	}
	.head strong {
		font-weight: 600;
	}
	.head span {
		color: var(--color-text-muted);
		font-size: 0.75rem;
	}
	[role='menuitem'] {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		height: 36px;
		padding: 0 16px;
		border: 0;
		background: transparent;
		color: var(--color-text);
		text-align: left;
		text-decoration: none;
		cursor: pointer;
	}
	[role='menuitem']:hover,
	[role='menuitem']:focus-visible {
		background: var(--c-hover);
		text-decoration: none;
	}
	[role='menuitem']:focus-visible {
		outline-color: var(--focus-ring);
	}
	[role='menuitem'] svg {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: var(--primary-ink);
		stroke-width: 1.6;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	@media (pointer: coarse) {
		[role='menuitem'] {
			height: 44px;
		}
	}
</style>
