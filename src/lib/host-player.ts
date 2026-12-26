import type { RoomState } from "./shared";

/** What the host's page needs to know about a song. `play_id` is new each time a song plays. */
export type HostTrack = { id: string; play_id?: string | null; duration_ms: number; progress_ms?: number };

type Answer = { status: number; track?: HostTrack | null; moved?: boolean; error?: string };

/** The parts of the page that really play, ask and show things. */
type Page = {
  /** Asks the server for the next song, saying which play it's moving on from. */
  ask: (after: string | null) => Promise<Answer>;
  play: (track: HostTrack, startMs: number) => void;
  /** There's nothing to play right now. */
  stop: () => void;
  flash: (message: string) => void;
  refresh: () => void;
};

/** With nothing playing, look for a new song at most this often. */
const IDLE_TRY_MS = 10_000;
/** After a failed ask, try again this soon, then wait twice as long each time, up to a minute. */
const FIRST_RETRY_MS = 3_000;
const LAST_RETRY_MS = 60_000;

/**
 * Decides what the host's YouTube page plays, and when it moves on. It's kept apart from
 * YouTubeHost.tsx so the tests and the pretend parties run this same code.
 */
export class HostPlayer {
  private page: Page;
  private playing: HostTrack | null = null;
  private open = false;
  private started = false;
  private busy = false;
  private failures = 0;
  /** The last ask that found nothing playing, or failed. */
  private lastTry = 0;
  /** The play whose skip we've already asked about, so a failed one doesn't ask non-stop. */
  private skipping: string | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private idleTry: ReturnType<typeof setTimeout> | null = null;

  constructor(page: Page) {
    this.page = page;
  }

  /** The video that's on, if any. */
  get videoId(): string | null {
    return this.playing?.id ?? null;
  }

  get playId(): string | null {
    return this.playing?.play_id ?? null;
  }

  mount() {
    this.open = true;
  }
  unmount() {
    this.open = false;
    this.cancel();
  }
  private cancel() {
    if (this.retry) clearTimeout(this.retry);
    if (this.idleTry) clearTimeout(this.idleTry);
    this.retry = this.idleTry = null;
  }

  /** The host pressed Start. Resumes where the room left off (e.g. after a page reload). */
  start(track: HostTrack | null, positionMs = 0) {
    this.started = true;
    if (track) this.play(track, positionMs);
    else void this.advance();
  }

  private play(track: HostTrack, startMs = 0) {
    this.playing = track;
    this.page.play(track, startMs);
  }

  /** Moves on to the next song: the video ended, can't play here, or was skipped. */
  async advance(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.cancel();
    if (!this.playing) this.lastTry = Date.now();
    let tryAgain = true;
    try {
      const { status, track, moved, error } = await this.page.ask(this.playId);
      // Asking again won't help if, say, the session has ended.
      tryAgain = status < 400 || status === 429 || status >= 500;
      if (status !== 200 || track === undefined) throw new Error(error || "Couldn't get the next song");
      this.failures = 0;
      if (!track) {
        this.playing = null;
        this.page.stop();
      } else if (moved !== false || !this.isOn(track)) this.play(track);
      // Otherwise this was an old question, and the right video is already on.
    } catch (e) {
      this.lastTry = Date.now();
      this.page.flash((e as Error).message);
      // Without this, one lost answer on a bad signal would stop the music for good.
      if (tryAgain && this.open) {
        const wait = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.failures++);
        this.retry = setTimeout(() => this.advance(), wait);
      }
    } finally {
      this.busy = false;
      this.page.refresh();
    }
  }

  private isOn(track: HostTrack): boolean {
    return track.id === this.playing?.id && (track.play_id ?? null) === this.playId;
  }

  /** The session changed: a skip, or a request arriving while nothing is playing. */
  react(state: RoomState) {
    if (this.idleTry) clearTimeout(this.idleTry);
    this.idleTry = null;
    if (!this.started || this.busy) return;
    // Screens can arrive late, so check that the skip is for the play that's on now.
    const skip = state.room.skip_signal && !!state.now_playing && this.isOn(state.now_playing);
    if (skip && !(this.retry && this.skipping === this.playId)) {
      this.skipping = this.playId;
      void this.advance();
      return;
    }
    const songWaiting = !!state.up_next || state.queue.some((q) => q.score >= 0);
    // After a failed ask, only a waiting song is a reason not to sit out the longer wait.
    const look = this.retry ? songWaiting : !this.playing && (songWaiting || state.genres.length > 0);
    if (!look) return;
    // If the last try was too recent, wait out the rest.
    this.idleTry = setTimeout(() => this.advance(), Math.max(0, this.lastTry + IDLE_TRY_MS - Date.now()));
  }
}
