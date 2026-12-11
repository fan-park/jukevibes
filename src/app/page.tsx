import JoinForm from "@/components/JoinForm";

export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="wrap">
      <div className="brand">
        <img src="/icon.svg" alt="" />
        Jukevibe
      </div>

      <h1>
        The room picks
        <br />
        <em>the music.</em>
      </h1>
      <p className="lead">
        Friends in the car or at the party request songs and vote on what plays next on your Spotify. No app or
        account needed for them.
      </p>

      {error && <p className="error card">{error}</p>}

      <section className="card stack">
        <div className="title">Join a session</div>
        <JoinForm />
      </section>

      <div className="divider">or</div>

      <form className="card stack" action="/api/rooms/create" method="get">
        <div className="title">Host with YouTube · free</div>
        <p className="sub" style={{ whiteSpace: "normal" }}>
          No account needed. Your phone, laptop or TV becomes the player, so keep it open and on.
        </p>
        <input className="input" name="name" placeholder="Your name" maxLength={24} autoComplete="given-name" />
        <div className="row">
          <button className="btn primary grow" name="mode" value="car">
            🚗 Car
          </button>
          <button className="btn primary grow" name="mode" value="party">
            🎉 Party
          </button>
        </div>
      </form>

      <div className="divider">or</div>

      <section className="card stack">
        <div className="title">Host with your Spotify</div>
        <p className="sub" style={{ whiteSpace: "normal" }}>
          Plays through your Spotify app, even with your phone locked. Needs Premium, and for now only invited
          Spotify accounts can host.
        </p>
        <div className="row">
          <a className="btn primary grow" href="/api/auth/login?mode=car">
            🚗 Car
          </a>
          <a className="btn primary grow" href="/api/auth/login?mode=party">
            🎉 Party
          </a>
        </div>
      </section>

      <h2>How it works</h2>
      <ol className="steps">
        <li>The host connects Spotify and gets a code and QR.</li>
        <li>Everyone scans it and picks a name.</li>
        <li>Request songs, vote them up or down, and vote to skip.</li>
        <li>Near the end of each song, the top-voted request gets queued.</li>
      </ol>

      <p className="footer">
        <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · Jukevibe by Super Fan
        <br />
        Uses Spotify and YouTube. Not made by or connected to either.
      </p>
    </main>
  );
}
