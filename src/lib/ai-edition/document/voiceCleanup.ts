import type { AxcutTranscript } from "../schema";

/**
 * Deterministic voiceover cleanup: the "one-click cut" for talking-head takes.
 *
 * Plans the time ranges to drop from a recording so a spoken take reads tight:
 * filler sounds (嗯 / 呃 / um / uh …) go entirely, and any pause longer than
 * `maxPauseSec` shrinks to `keepPauseSec`. No LLM in the loop — the transcript's
 * word timestamps are the whole input, so the result is reproducible, instant,
 * and free.
 *
 * The caller applies the planned ranges as `drop_range` timeline operations (see
 * `applyTimelineOperation`), so every cut stays individually inspectable in the
 * editor's trim list and the whole batch is one undo step when applied in one
 * queued write.
 */

/** Words that are pure disfluency. Matched against the normalized word text. */
const FILLER_WORDS: ReadonlySet<string> = new Set([
	// Mandarin — Whisper emits these as standalone tokens constantly.
	"嗯",
	"呃",
	"啊",
	"哦",
	"噢",
	"喔",
	"哎",
	"唉",
	"诶",
	"欸",
	"呀",
	"哈",
	"唔",
	"妈呀",
	"那个那个",
	"就是说",
	// English.
	"um",
	"uh",
	"erm",
	"uhh",
	"umm",
	"ummh",
	"hmm",
	"hm",
	"mm",
	"mmm",
	"mhm",
	"mm-hmm",
	"uh-huh",
	"uhhuh",
	"eh",
	"ah",
]);

/**
 * Multi-character Mandarin runs that are still disfluency when a word consists
 * only of these characters ("嗯嗯", "呃…", "哦哦哦"). Single characters are in
 * the set above; this catches Whisper's run-together repeats without touching
 * real words (那个 as a demonstrative is NOT here — that那个 would delete sense).
 */
const FILLER_CHARACTERS = /^[嗯呃啊哦噢喔哎唉诶欸唔哈]+$/;

export interface VoiceCleanupOptions {
	/** Pauses longer than this (seconds) are cut. Default 0.7. */
	maxPauseSec: number;
	/** How much of a cut pause to leave in (seconds), split evenly across the join. Default 0.25. */
	keepPauseSec: number;
	/** Padding trimmed off either side of a filler word (seconds). Default 0.02. */
	fillerPaddingSec: number;
}

export const DEFAULT_VOICE_CLEANUP_OPTIONS: VoiceCleanupOptions = {
	maxPauseSec: 0.7,
	keepPauseSec: 0.25,
	fillerPaddingSec: 0.02,
};

export interface VoiceCleanupDrop {
	startSec: number;
	endSec: number;
	/** Shown in the editor's trim list / undo entry. */
	reason: string;
}

export interface VoiceCleanupPlan {
	drops: VoiceCleanupDrop[];
	/** How many filler words are inside `drops`. */
	fillers: number;
	/** How many pauses are inside `drops`. */
	pauses: number;
	/** Total source seconds `drops` remove, before interval merging. */
	removedSec: number;
}

function normalizeWordText(text: string): string {
	return text
		.trim()
		.toLowerCase()
		.replace(/[.,!?;:、。！？；：，…"'"（）()[\]{}]+$/g, "")
		.replace(/^["'"（[{]+/g, "")
		.trim();
}

function isFiller(text: string): boolean {
	const normalized = normalizeWordText(text);
	if (!normalized) return false;
	return FILLER_WORDS.has(normalized) || FILLER_CHARACTERS.test(normalized);
}

/**
 * Merge drops that touch or overlap, so a filler sitting inside a pause does not
 * produce two ranges with a sliver between them. Reasons are concatenated.
 */
function mergeDrops(drops: VoiceCleanupDrop[]): VoiceCleanupDrop[] {
	const sorted = [...drops].sort((a, b) => a.startSec - b.startSec);
	const out: VoiceCleanupDrop[] = [];
	for (const drop of sorted) {
		const last = out.at(-1);
		if (last && drop.startSec <= last.endSec + 1e-6) {
			last.endSec = Math.max(last.endSec, drop.endSec);
			if (!last.reason.includes(drop.reason)) {
				last.reason = `${last.reason} + ${drop.reason}`;
			}
			continue;
		}
		out.push({ ...drop });
	}
	return out;
}

/**
 * Plan the ranges to drop. `transcript.words` must be the word-level rows the
 * transcriber produced (`startSec`/`endSec` absolute on the asset); a transcript
 * without words plans nothing and the caller skips the whole pass.
 */
export function planVoiceCleanup(
	transcript: AxcutTranscript,
	options: Partial<VoiceCleanupOptions> = {},
): VoiceCleanupPlan {
	const { maxPauseSec, keepPauseSec, fillerPaddingSec } = {
		...DEFAULT_VOICE_CLEANUP_OPTIONS,
		...options,
	};

	const words = [...transcript.words]
		.filter((w) => Number.isFinite(w.startSec) && Number.isFinite(w.endSec))
		.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

	const raw: VoiceCleanupDrop[] = [];
	let fillers = 0;
	let pauses = 0;

	for (const word of words) {
		if (!isFiller(word.text)) continue;
		fillers++;
		const startSec = Math.max(0, word.startSec - fillerPaddingSec);
		const endSec = Math.max(startSec, word.endSec + fillerPaddingSec);
		raw.push({ startSec, endSec, reason: `口癖 "${normalizeWordText(word.text)}"` });
	}

	for (let i = 1; i < words.length; i++) {
		const previous = words[i - 1]!;
		const current = words[i]!;
		const gap = current.startSec - previous.endSec;
		if (gap <= maxPauseSec) continue;
		pauses++;
		// Keep `keepPauseSec` of the pause, split evenly across the join, so the
		// cut doesn't glue two sentences into one breathless run-on.
		const keep = Math.min(keepPauseSec, gap);
		const startSec = previous.endSec + keep / 2;
		const endSec = current.startSec - keep / 2;
		if (endSec <= startSec) continue;
		raw.push({ startSec, endSec, reason: "停顿" });
	}

	const drops = mergeDrops(raw);
	const removedSec = drops.reduce((total, drop) => total + (drop.endSec - drop.startSec), 0);
	return { drops, fillers, pauses, removedSec };
}
