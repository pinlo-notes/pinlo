/**
 * The guide read aloud, by Pinlo's maker. Off until the user turns it on, each
 * time the guide opens.
 *
 * A line is `assets/guide/voice/<step id>.mp3`. A step without a file is
 * silent: adding the recording is all it takes.
 */
const LINES = import.meta.glob<string>("../../assets/guide/voice/*.mp3", {
  eager: true,
  query: "?url",
  import: "default",
});

export function lineFor(step: string): string | undefined {
  return LINES[`../../assets/guide/voice/${step}.mp3`];
}

let playing: HTMLAudioElement | null = null;

export function hush(): void {
  playing?.pause();
  playing = null;
}

/** Plays the step's line from its start, in place of any other. */
export function say(step: string): void {
  hush();
  const url = lineFor(step);
  if (!url) return;
  playing = new Audio(url);
  // No speakers, or none free: the card says it in writing.
  void playing.play()?.catch(() => undefined);
}
