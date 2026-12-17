<script lang="ts">
	import { brand, logoSrc } from '$lib/brand.svelte';
</script>

<!-- The left half of the sign-in and setup card. -->
<div class="auth-brand">
	<div class="auth-name"><img class="mark" src={logoSrc()} alt="" width="32" height="32" /><span>{brand.name}</span></div>
	<p class="auth-welcome">Welcome to {brand.name}</p>
	<p class="auth-text">One sign-in for all your apps. Sign in here once and open them without another password.</p>
</div>
