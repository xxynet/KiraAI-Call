export function createRecorder({
  onUtterance,
  onActivity,
  onLevel,
  onError,
  externalClock = false,
  isReplying = () => false,
}) {
  let stream,
    recorder,
    context,
    analyser,
    samples,
    timer,
    chunks = [],
    epoch = 0;
  let listening = false,
    stopping = false,
    speech = false,
    loudAt,
    quietAt,
    speechAt,
    segmentAt,
    noise = 0.006;
  function reset() {
    speech = false;
    loudAt = quietAt = speechAt = null;
    segmentAt = null;
  }
  function segment() {
    if (
      !listening ||
      stopping ||
      !stream?.active ||
      recorder?.state === "recording"
    )
      return;
    chunks = [];
    reset();
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
    try {
      recorder = new MediaRecorder(stream, { mimeType });
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = (event) => {
        onError(event.error || new Error("recordingFailed"));
        pause();
      };
      recorder.start(250);
      segmentAt = performance.now();
    } catch (error) {
      pause();
      onError(error);
    }
  }
  function stop(emit) {
    if (stopping || recorder?.state !== "recording") return;
    stopping = true;
    const current = recorder;
    current.onstop = () => {
      const blob = new Blob(chunks, { type: current.mimeType });
      chunks = [];
      recorder = null;
      stopping = false;
      reset();
      if (emit && listening && blob.size) onUtterance(blob);
      if (listening) segment();
    };
    current.stop();
  }
  function detect() {
    if (!listening || !analyser || stopping) {
      onLevel(0);
      return;
    }
    if (recorder?.state !== "recording") {
      segment();
      return;
    }
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(
      samples.reduce((total, sample) => total + sample * sample, 0) /
        samples.length,
    );
    onLevel(Math.min(1, rms * 12));
    const now = performance.now();
    if (!speech) {
      const replying = isReplying();
      if (rms >= Math.max(replying ? 0.04 : 0.018, noise * 2.5)) {
        loudAt ??= now;
        if (now - loudAt >= (replying ? 200 : 100)) {
          speech = true;
          speechAt = now;
          quietAt = null;
          onActivity(true);
        }
      } else {
        noise = Math.min(0.03, noise * 0.95 + rms * 0.05);
        loudAt = null;
      }
      if (!speech && loudAt === null && segmentAt !== null && now - segmentAt >= 3000)
        stop(false);
    } else {
      if (rms <= Math.max(0.012, noise * 1.6)) quietAt ??= now;
      else quietAt = null;
      if (
        now - speechAt >= 30000 ||
        (now - speechAt >= 250 && quietAt !== null && now - quietAt >= 800)
      ) {
        onActivity(false);
        stop(true);
      }
    }
  }
  function pause() {
    listening = false;
    reset();
    stop(false);
    onLevel(0);
  }
  async function dispose() {
    epoch++;
    pause();
    clearInterval(timer);
    timer = null;
    if (recorder) {
      recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
      if (recorder.state === "recording") recorder.stop();
    }
    recorder = null;
    chunks = [];
    stopping = false;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    const old = context;
    context = analyser = samples = null;
    noise = 0.006;
    if (old && old.state !== "closed") await old.close();
  }
  return {
    async init() {
      const current = ++epoch;
      if (
        !globalThis.MediaRecorder ||
        !navigator.mediaDevices?.getUserMedia ||
        !MediaRecorder.isTypeSupported("audio/webm")
      )
        throw new Error("unsupportedAudio");
      const captured = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (current !== epoch) {
        captured.getTracks().forEach((track) => track.stop());
        return false;
      }
      stream = captured;
      try {
        context = new AudioContext();
        await context.resume();
        if (current !== epoch) return false;
        analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        context.createMediaStreamSource(stream).connect(analyser);
        samples = new Float32Array(analyser.fftSize);
        stream.getTracks().forEach((track) => {
          track.onended = () => onError(new Error("microphoneEnded"));
        });
        if (!externalClock) timer = setInterval(detect, 50);
        return true;
      } catch (error) {
        await dispose();
        throw error;
      }
    },
    resume() {
      if (!stream?.active || listening) return;
      listening = true;
      segment();
    },
    tick: detect,
    pause,
    mute(value) {
      stream?.getAudioTracks().forEach((track) => {
        track.enabled = !value;
      });
      if (value) pause();
    },
    dispose,
  };
}
