/**
 * Gets the current platform.
 *
 * The renderer runs with `contextIsolation: true` / `nodeIntegration: false`,
 * so the Node `process` global does not exist here — it lives only in the
 * preload's isolated world. `electron/preload.ts` snapshots `process.platform`
 * once and exposes it as a plain string, which is what we read.
 *
 * Browser mode (`src/native/browserShim.ts`, `?browser`) has no `electronAPI`,
 * so fall back to sniffing `navigator` rather than throwing.
 */
export function getPlatform(): NodeJS.Platform {
	const fromPreload = window.electronAPI?.getPlatform?.();
	if (fromPreload) return fromPreload as NodeJS.Platform;

	if (typeof navigator !== "undefined") {
		const ua = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
		if (/Mac|iPhone|iPad|iPod/.test(ua)) return "darwin";
		if (/Linux|Android/.test(ua)) return "linux";
	}
	return "win32";
}

/**
 * Detects if the current platform is macOS.
 */
export const isMac = (): boolean => getPlatform() === "darwin";

/**
 * Whether a take can record the microphone on this machine.
 *
 * Every macOS take goes through the ScreenCaptureKit helper, which records the
 * microphone with `captureMicrophone`: macOS 15 API. On 13 and 14 the take came
 * out without the voice and without a word (#700), so the microphone is not
 * offered there. A version that does not parse keeps it: the helper still says
 * when it records without the microphone.
 */
export function canRecordMicrophone(): boolean {
	// This used to answer "does the native ScreenCaptureKit mic path work", which
	// is macOS 15+ only, and 12–14 tooks offered no microphone at all (issue #700's
	// hard disable). The renderer-side fallback changed that: below 15 the take's
	// mic is captured with a browser MediaRecorder and muxed into the screen file
	// at finalize (see micRecorder in useScreenRecorder), so a microphone can be
	// offered on every macOS the app supports.
	return true;
}

/** Whether the NATIVE ScreenCaptureKit helper can take the microphone. This is
 *  a macOS 15 API — on 12–14 the renderer-side browser recorder owns the voice
 *  track instead. Keep this separate from {@link canRecordMicrophone}: that one
 *  gates the UI (mic offered everywhere), this one gates the native request
 *  (sending `microphone.enabled: true` to the helper on 12–14 makes it record
 *  no voice and — worse — makes the take skip the browser recorder entirely). */
export function canRecordSckMicrophone(): boolean {
	if (getPlatform() !== "darwin") return true;
	const major = Number.parseInt(window.electronAPI?.getSystemVersion?.() ?? "", 10);
	return Number.isNaN(major) || major >= 15;
}
