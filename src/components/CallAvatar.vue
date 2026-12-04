<script setup>
import { ref, watch, computed } from "vue";
const props = defineProps({
  avatar: String,
  name: String,
  active: Boolean,
  level: { type: Number, default: 0 },
});
const failed = ref(false);
const initial = computed(() =>
  !props.name || props.name === "AI"
    ? "AI"
    : Array.from(props.name)[0].toUpperCase(),
);
watch(
  () => props.avatar,
  () => {
    failed.value = false;
  },
);
</script>
<template>
  <div class="avatar-ring" :class="{ active }" :style="{ '--voice': level }">
    <div class="avatar-inner">
      <img
        v-if="avatar && !failed"
        :src="avatar"
        :alt="name"
        @error="failed = true"
      /><span v-else class="avatar-fallback" aria-hidden="true">{{
        initial
      }}</span>
    </div>
  </div>
</template>
