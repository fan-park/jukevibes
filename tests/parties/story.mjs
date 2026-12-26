/** Prints a party as a timeline, to see how a rule was broken. */
export function tellStory(print) {
  let began = null;
  const name = (p) => (p ? `${p.id} (${p.by})` : "nothing");
  const lines = {
    play: (e) => `♪ ${name(e.play)} starts`,
    stop: (e) => `  ${name(e.play)} stops: ${e.play.why}`,
    press: (e) => `${e.press.by} presses skip (${e.press.how}) while seeing ${e.press.song}; playing: ${name(e.press.play)}`,
    answered: (e) => `  ${e.press.by} is told ${e.answer.status} ${e.answer.skipped ?? ""}`,
    queue: (e) => `→ Spotify's queue gets ${e.id}`,
    skip: (e) => `→ Spotify is told to skip, during ${name(e.play)}`,
    request: (e) => `${e.by} asks for ${e.id}`,
    "page asks": (e) => `  host's page asks for the next song${e.play ? `, cutting off ${name(e.play)}` : ""}`,
    "page plays": (e) => `  host's page loads ${e.id}`,
    "page has nothing to play": () => "  host's page has nothing to play",
    "page heard nothing": () => "  host's page got no answer",
    "spotify failed": (e) => `  Spotify refuses ${e.path}`,
    removed: (e) => `Host removes ${e.song}`,
    pause: () => "  paused",
    resume: () => "  playing again",
    "host in spotify": () => "Host does something in Spotify itself",
    write: (e) => {
      const said = [];
      e.rows.forEach((r, i) => {
        const b = e.before?.[i];
        if (e.table === "requests" && b && b.status !== r.status) said.push(`${r.track_id}: ${b.status} > ${r.status}`);
        if (e.table === "rooms" && b?.now_playing?.id !== r.now_playing?.id) said.push(`phones will show ${r.now_playing?.id ?? "nothing"}`);
        if (e.table === "rooms" && b && b.locked_request_id !== r.locked_request_id) said.push(r.locked_request_id ? "locked in" : "lock cleared");
      });
      return said.length ? `    [${said.join("; ")}]` : null;
    },
  };
  let told = 0;
  return (e, referee) => {
    began ??= e.t;
    const line = lines[e.kind]?.(e);
    const at = ((e.t - began) / 1000).toFixed(2).padStart(8);
    if (line) print(`${at}  ${line}`);
    for (; told < referee.broken.length; told++) print(`${at}  !!! ${referee.broken[told].rule}: ${referee.broken[told].detail}`);
  };
}
