let analyser: AnalyserNode | null = null;

/** The microphone capture publishes its analyser so the composer glow can draw real frequencies. */
export function attachVoiceSpectrum(node: AnalyserNode | null) {
  analyser = node;
}

export function voiceSpectrumBinCount() {
  return analyser?.frequencyBinCount ?? 0;
}

/** Fills `into` with byte magnitudes; false when no microphone is live. */
export function readVoiceSpectrum(into: Uint8Array<ArrayBuffer>) {
  if (!analyser) return false;
  analyser.getByteFrequencyData(into);
  return true;
}
