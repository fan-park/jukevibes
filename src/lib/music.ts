import "server-only";
import type { Room } from "./server";
import { getTrack, searchTracks, type Track } from "./spotify";
import { ytGetVideo, ytSearch } from "./youtube";

/** Provider-neutral catalogue access for a room. */
export function searchFor(room: Room, query: string, network: string): Promise<Track[]> {
  return room.provider === "youtube" ? ytSearch(query, room.id, network) : searchTracks(room.id, query);
}

export function trackFor(room: Room, id: string): Promise<Track | null> {
  return room.provider === "youtube" ? ytGetVideo(id) : getTrack(room.id, id);
}

export function validTrackId(room: Room, id: string): boolean {
  return room.provider === "youtube" ? /^[A-Za-z0-9_-]{11}$/.test(id) : /^[A-Za-z0-9]{10,40}$/.test(id);
}

/** Songs for a genre when nobody has requested anything. */
export async function genreTracks(room: Room, genre: string): Promise<Track[]> {
  if (room.provider === "youtube") return ytSearch(`${genre} music`, room.id);
  const offset = Math.floor(Math.random() * 5) * 10;
  return searchTracks(room.id, `genre:"${genre}"`, offset);
}
