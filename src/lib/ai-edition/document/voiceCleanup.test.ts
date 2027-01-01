import { describe, expect, it } from "vitest";
import type { AxcutTranscript } from "../schema";
import { DEFAULT_VOICE_CLEANUP_OPTIONS, planVoiceCleanup } from "./voiceCleanup";

let wordSeq = 0;
const word = (startSec: number, endSec: number, text: string) => ({
	id: `w${++wordSeq}`,
	segmentId: "s1",
	startSec,
	endSec,
	text,
});

const transcriptWith = (words: ReturnType<typeof word>[]): AxcutTranscript => ({
	assetId: "asset-1",
	language: "zh-CN",
	segments: [],
	words,
});

describe("planVoiceCleanup", () => {
	it("plans nothing for a transcript without words", () => {
		const plan = planVoiceCleanup(transcriptWith([]));
		expect(plan.drops).toEqual([]);
		expect(plan.fillers).toBe(0);
		expect(plan.pauses).toBe(0);
	});

	it("drops filler words whole, padded by fillerPaddingSec", () => {
		const words = [word(1, 1.5, "大家好"), word(1.5, 1.9, "嗯"), word(1.9, 2.4, "今天")];
		const plan = planVoiceCleanup(words.length ? transcriptWith(words) : transcriptWith([]));
		expect(plan.fillers).toBe(1);
		const drop = plan.drops[0]!;
		expect(drop.startSec).toBeCloseTo(1.5 - DEFAULT_VOICE_CLEANUP_OPTIONS.fillerPaddingSec, 6);
		expect(drop.endSec).toBeCloseTo(1.9 + DEFAULT_VOICE_CLEANUP_OPTIONS.fillerPaddingSec, 6);
	});

	it("cuts only pauses longer than maxPauseSec, keeping keepPauseSec of air", () => {
		const words = [
			word(1, 1.5, "第一"),
			word(1.6, 2.0, "句"), // 0.1s gap — below the threshold.
			word(3.0, 3.5, "第二"), // 1.0s gap — cut to 0.25s.
		];
		const plan = planVoiceCleanup(transcriptWith(words));
		expect(plan.pauses).toBe(1);
		const { keepPauseSec } = DEFAULT_VOICE_CLEANUP_OPTIONS;
		const drop = plan.drops[0]!;
		expect(drop.startSec).toBeCloseTo(2.0 + keepPauseSec / 2, 6);
		expect(drop.endSec).toBeCloseTo(3.0 - keepPauseSec / 2, 6);
	});

	it("matches run-together Mandarin filler repeats but not real words", () => {
		const words = [
			word(1, 1.2, "嗯嗯"),
			word(1.2, 1.6, "那个"),
			word(1.6, 1.8, "呃…"),
			word(1.8, 2.2, "计划"),
		];
		const plan = planVoiceCleanup(transcriptWith(words));
		expect(plan.fillers).toBe(2);
	});

	it("matches English fillers case-insensitively, punctuation stripped", () => {
		const words = [word(0.5, 0.7, "Um,"), word(0.7, 1.1, "hello")];
		const plan = planVoiceCleanup(transcriptWith(words));
		expect(plan.fillers).toBe(1);
	});

	it("merges overlapping filler words (ASR timestamp overlap) into one drop", () => {
		// Whisper commonly emits overlapping filler timestamps; both fillers'
		// padded spans overlap, so they must merge into one range.
		const words = [word(1.0, 1.5, "呃"), word(1.4, 1.8, "嗯"), word(1.8, 2.2, "计划")];
		const plan = planVoiceCleanup(transcriptWith(words));
		expect(plan.fillers).toBe(2);
		expect(plan.drops).toHaveLength(1);
		expect(plan.drops[0]!.reason).toContain("呃");
		expect(plan.drops[0]!.reason).toContain("嗯");
	});

	it("keeps a breath between a filler at the pause's edge and the pause cut", () => {
		const words = [word(1, 1.5, "好"), word(1.5, 1.8, "呃"), word(3.5, 4.0, "继续")];
		const plan = planVoiceCleanup(transcriptWith(words));
		// The filler's own cut and the pause's cut stay separate: each side of
		// every join keeps a little air, which is what breathes.
		expect(plan.drops).toHaveLength(2);
		expect(plan.drops[0]!.endSec).toBeLessThan(plan.drops[1]!.startSec);
	});
});
