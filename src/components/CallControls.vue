<script setup>
import AppIcon from "./AppIcon.vue";
import { t } from "../composables/useSettings";
defineProps({
  active: Boolean,
  muted: Boolean,
  audio: Boolean,
});
defineEmits(["mute", "audio"]);
</script>
<template>
  <div class="call-controls" :aria-label="t('controls')">
    <button
      :disabled="!active"
      :class="{ selected: muted }"
      :aria-pressed="muted"
      @click="$emit('mute')"
    >
      <span><AppIcon :name="muted ? 'micoff' : 'mic'" :size="26" /></span
      >{{ t(muted ? "micUnmute" : "micMute") }}
    </button>
    <slot />
    <button
      :class="{ 'audio-off': !audio }"
      :aria-pressed="audio"
      @click="$emit('audio')"
    >
      <span><AppIcon :name="audio ? 'volume' : 'volumeoff'" :size="26" /></span
      >{{ t(audio ? "replyAudio" : "replyAudioOff") }}
    </button>
  </div>
</template>
