// Types and constants shared by the server and the browser.

export const GENRES = [
  "amapiano",
  "gqom",
  "afrobeats",
  "hip hop",
  "r&b",
  "pop",
  "house",
  "deep house",
  "kwaito",
  "gospel",
  "soul",
  "rock",
  "dance",
  "reggae",
  "jazz",
  "bollywood",
] as const;

export type QueueItem = {
  id: string;
  track_id: string;
  name: string;
  artists: string;
  image: string | null;
  duration_ms: number | null;
  requested_by: string | null;
  source: "guest" | "genre";
  score: number;
  ups: number;
  downs: number;
  my_vote: -1 | 0 | 1;
  mine: boolean;
};

export type RoomState = {
  room: {
    code: string;
    name: string;
    mode: "car" | "party";
    provider: "spotify" | "youtube";
    /** YouTube rooms: the room voted (or the host chose) to skip the current video. */
    skip_signal: boolean;
    /** YouTube rooms: keep the player small so YouTube streams at low quality. */
    data_saver: boolean;
    /** Host locked the session: no new people can join. */
    locked: boolean;
    host_display_name: string | null;
    voting_open: boolean;
    skip_ratio: number;
    max_pending_per_guest: number;
    ended: boolean;
  };
  me: { id: string; nickname: string; is_host: boolean; genre_vote: string | null; pending: number };
  now_playing: {
    id: string;
    /** YouTube rooms: new each time a song plays, so the same song twice in a row counts as two. */
    play_id: string | null;
    name: string;
    artists: string;
    image: string | null;
    duration_ms: number;
    progress_ms: number;
    is_playing: boolean;
    fetched_at: string;
  } | null;
  up_next: {
    id: string;
    /** Spotify track id or YouTube video id, for the link back to the source. */
    track_id: string;
    name: string;
    artists: string;
    image: string | null;
    duration_ms: number | null;
    requested_by: string | null;
  } | null;
  queue: QueueItem[];
  skip: { votes: number; needed: number; mine: boolean };
  genres: { genre: string; votes: number }[];
  guests: { id: string; nickname: string; is_host: boolean }[];
};

/** Link back to the song on the service it plays from (Spotify and YouTube both require one). */
export function sourceUrl(provider: "spotify" | "youtube", trackId: string): string {
  return provider === "youtube"
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(trackId)}`
    : `https://open.spotify.com/track/${encodeURIComponent(trackId)}`;
}
