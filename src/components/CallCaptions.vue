<script setup>
import { computed, ref, watch, onMounted, onUnmounted } from "vue";
import AppIcon from "./AppIcon.vue";
import { t } from "../composables/useSettings";

const props = defineProps({
  messages: Array,
  name: String,
  expanded: Boolean,
  live: Boolean,
  active: Boolean,
  record: Boolean,
});
defineEmits(["close"]);
const log = ref(null);
const caller = ref(null);
const reply = ref(null);
let pinned = true;

function messageText(text) {
  return text === "(no speech detected)" ? t("noSpeech") : text;
}
const latest = computed(() => {
  // Reconnection notices can follow a draft that is still streaming.
  let index = props.messages.length - 1;
  const previous = () => {
    while (index >= 0 && props.messages[index].role === "system") index--;
    return props.messages[index--];
  };
  const last = previous();
  const assistant = last?.role === "assistant" ? last.text : "";
  const user = last?.role === "assistant" ? previous() : last;
  return {
    user: user?.role === "user" ? messageText(user.text) : "",
    assistant,
  };
});
function trackScroll() {
  const el = log.value;
  if (el) pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
}
function follow() {
  if (props.record) return;
  if (log.value && pinned) log.value.scrollTop = log.value.scrollHeight;
  for (const el of [caller.value, reply.value]) {
    if (!el) continue;
    el.scrollTop = el.scrollHeight;
    el.classList.toggle("overflow", el.scrollHeight > el.clientHeight);
  }
}
watch(
  [latest, log, caller, () => props.expanded],
  () => {
    if (props.record) return;
    if (!props.expanded || !props.messages.length) pinned = true;
    follow();
  },
  { flush: "post" },
);
onMounted(() => window.addEventListener("resize", follow));
onUnmounted(() => window.removeEventListener("resize", follow));
</script>
<template>
  <div
    v-if="active"
    :aria-hidden="!live"
    class="live-captions"
    :class="{ paired: latest.assistant }"
  >
    <template v-if="live">
      <p ref="caller">{{ latest.user }}</p>
      <p ref="reply">{{ latest.assistant }}</p>
    </template>
  </div>
  <section
    v-if="expanded || record"
    :class="record ? 'record-content' : 'caption-panel'"
  >
    <header v-if="!record" class="sheet-header">
      <h2>{{ t("captionsTitle") }}</h2>
      <button :aria-label="t('close')" @click="$emit('close')">
        <AppIcon name="close" />
      </button>
    </header>
    <div ref="log" class="transcript" @scroll="trackScroll">
      <p v-if="!messages.length" class="empty-captions">
        {{ t(record ? "noSavedCaptions" : "captionEmpty") }}
      </p>
      <div
        v-for="message in messages"
        :key="message.id"
        class="transcript-message"
        :class="message.role"
      >
        <span v-if="message.role !== 'system'">{{
          message.role === "user" ? t("you") : name
        }}</span>
        <p>{{ messageText(message.text) }}</p>
      </div>
    </div>
  </section>
</template>
