<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		open = $bindable(false),
		title,
		wide = false,
		onclose,
		children
	}: {
		open?: boolean;
		title: string;
		/** Room for two columns on a wide screen. */
		wide?: boolean;
		/** Called once whenever the sheet closes (button, Esc, backdrop or open = false). */
		onclose?: () => void;
		children: Snippet;
	} = $props();

	let dialog: HTMLDialogElement;
	const uid = $props.id();
	const titleId = `dlg-${uid}`;

	// Native <dialog>: focus trap, Esc, inert background and focus restore for free.
	$effect(() => {
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});

	function onBackdrop(e: MouseEvent) {
		if (e.target === dialog) open = false;
	}
</script>

<!-- A sheet: centred on wide screens, rising from the bottom edge on phones. -->
<dialog class:wide bind:this={dialog} aria-labelledby={titleId} onclose={() => ((open = false), onclose?.())} onclick={onBackdrop}>
	<div class="panel">
		<header>
			<h2 id={titleId}>{title}</h2>
			<button type="button" class="close" aria-label="Close" onclick={() => (open = false)}>
				<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
			</button>
		</header>
		<div class="body">{@render children()}</div>
	</div>
</dialog>

<style>
	/* Desktop: a centred sheet that grows out of the page. Phone: a sheet that
	   rises from the bottom edge and leaves the same way. */
	dialog {
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		max-width: none;
		max-height: none;
		width: min(540px, 100vw - 32px);
		overflow: visible;
	}
	dialog.wide {
		width: min(1080px, 100vw - 32px);
	}
	dialog.wide .panel {
		max-height: min(92dvh, 960px);
	}
	dialog::backdrop {
		background: var(--scrim);
	}
	.panel {
		display: flex;
		flex-direction: column;
		max-height: min(86dvh, 760px);
		border-radius: var(--radius-sheet);
		border: 1px solid var(--c-border);
		background: var(--c-bg-card);
		box-shadow: var(--shadow-lg);
	}
	dialog[open]::backdrop {
		animation: overlay-in var(--dur-3) var(--ease) both;
	}
	dialog[open] .panel {
		animation: sheet-in var(--dur-4) var(--ease-out) both;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 14px 14px 6px 24px;
	}
	h2 {
		margin: 0;
		font-size: 1.25rem;
		line-height: 1.4;
	}
	.body {
		padding: 10px 24px 24px;
		overflow: auto;
	}
	.close {
		display: grid;
		place-items: center;
		flex: none;
		width: 32px;
		height: 32px;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-text);
		cursor: pointer;
	}
	.close:hover {
		background: var(--c-hover);
	}
	.close svg {
		width: 14px;
		height: 14px;
		stroke: currentColor;
		stroke-width: 1.4;
		stroke-linecap: round;
	}
	@media (max-width: 599px) {
		dialog {
			width: 100vw;
			margin: auto 0 0;
		}
		.panel {
			max-height: 92dvh;
			border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
			padding-bottom: env(safe-area-inset-bottom);
		}
		dialog[open] .panel {
			animation-name: sheet-up;
		}
		header {
			padding: 12px 10px 4px 18px;
		}
		.body {
			padding: 8px 18px 20px;
		}
	}
	@keyframes overlay-in {
		from {
			opacity: 0;
		}
	}
	@keyframes sheet-in {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
	}
	@keyframes sheet-up {
		from {
			transform: translateY(100%);
		}
	}
</style>
