<script setup>
import { computed } from "vue";
const props = defineProps({
  name: String,
  size: { type: Number, default: 22 },
});
const icons = {
  phone:
    "M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2a14 14 0 0 1-7-7l2-2-2-5Z",
  hangup: "M3 14c5-5 13-5 18 0l-2 4-5-1v-3h-4v3l-5 1-2-4Z",
  clock: "M12 8v4l3 2|circle:12,12,9",
  settings: "M3 7h4m4 0h10M3 17h10m4 0h4|circle:9,7,2|circle:15,17,2",
  arrow: "M5 12h14m-5-5 5 5-5 5",
  back: "m15 5-7 7 7 7",
  up: "M6 18 18 6M6 6h12v12",
  close: "m6 6 12 12M6 18 18 6",
  check: "m5 12 4 4L19 6",
  mic: "M8 5a4 4 0 0 1 8 0v7a4 4 0 0 1-8 0V5ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8",
  micoff:
    "m3 3 18 18M8 8v4a4 4 0 0 0 6.5 3M16 9V5a4 4 0 0 0-7.7-1.5M5 10v2a7 7 0 0 0 12 5M12 19v3m-4 0h8",
  volume: "M11 4 6 8H3v8h3l5 4V4ZM15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14",
  volumeoff: "M11 4 6 8H3v8h3l5 4V4Zm5 5 6 6m0-6-6 6",
  captions: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM7 10h2m4 0h4M7 15h5m3 0h2",
  refresh: "M20 7v5h-5M4 17v-5h5M6.5 6a8 8 0 0 1 13 3M4.5 15a8 8 0 0 0 13 3",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5V10Zm7 4v3",
  link: "m10 13 4-4m-7 8-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m4-2 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0",
  shield: "M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6l-9-4Zm-4 9 3 3 5-5",
  trash: "M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  globe: "M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z|circle:12,12,9",
  sparkles: "m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z|circle:12,12,3",
};
const parts = computed(() => (icons[props.name] || icons.sparkles).split("|"));
</script>
<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-for="(part, index) in parts" :key="index">
      <circle
        v-if="part.startsWith('circle:')"
        :cx="part.slice(7).split(',')[0]"
        :cy="part.slice(7).split(',')[1]"
        :r="part.slice(7).split(',')[2]"
      />
      <path v-else :d="part" />
    </template>
  </svg>
</template>
