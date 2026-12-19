<script setup>
import { ref, watch } from "vue";
import { t } from "../composables/useSettings";
import AppIcon from "./AppIcon.vue";
const props = defineProps({
  sessions: Array,
  modelValue: String,
  loading: Boolean,
  disabled: Boolean,
});
const emit = defineEmits(["update:modelValue", "refresh"]);
const dialog = ref(null);
defineExpose({
  close() {
    if (!dialog.value?.open) return false;
    dialog.value.close();
    return true;
  },
});
function choose(id) {
  emit("update:modelValue", id);
  dialog.value.close();
}
watch(
  () => props.disabled,
  (value) => {
    if (value) dialog.value?.close();
  },
);
</script>
<template>
  <div class="session-picker">
    <div class="session-row">
      <button
        class="session-trigger"
        :disabled="disabled || loading"
        aria-haspopup="dialog"
        :aria-label="t('sessionLabel')"
        @click="dialog.showModal()"
      >
        <span>{{
          loading
            ? t("sessionsLoading")
            : sessions.find((item) => item.id === modelValue)?.title ||
              modelValue ||
              t("selectSession")
        }}</span
        ><AppIcon name="back" :size="16" />
      </button>
      <button
        class="refresh-session"
        :disabled="disabled || loading"
        :aria-label="t('refreshSessions')"
        @click="emit('refresh')"
      >
        <AppIcon name="refresh" :size="18" />
      </button>
    </div>
    <p v-if="!loading && !sessions.length" class="session-hint">
      {{ t("noSessions") }}
    </p>
    <dialog
      ref="dialog"
      class="session-dialog"
      :aria-label="t('selectSession')"
      @click="
        (event) => {
          if (event.target === dialog) dialog.close();
        }
      "
    >
      <header>
        <h2>{{ t("selectSession") }}</h2>
        <button :aria-label="t('close')" @click="dialog.close()">
          <AppIcon name="close" />
        </button>
      </header>
      <p v-if="sessions.length" class="session-hint">{{ t("sessionHintCall") }}</p>
      <div class="session-list">
        <button
          v-for="session in sessions"
          :key="session.id"
          :aria-pressed="session.id === modelValue"
          @click="choose(session.id)"
        >
          <strong>{{ session.title || session.id }}</strong
          ><small v-if="session.title">{{ session.id }}</small>
        </button>
        <p v-if="!sessions.length">{{ t("noSessions") }}</p>
      </div>
    </dialog>
  </div>
</template>
