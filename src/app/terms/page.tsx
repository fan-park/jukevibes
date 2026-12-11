import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms · Jukevibe" };

export default function Terms() {
  return (
    <main className="wrap stack">
      <div className="brand">
        <img src="/icon.svg" alt="" />
        <a href="/" style={{ textDecoration: "none" }}>
          Jukevibe
        </a>
      </div>
      <h1>Terms of use</h1>
      <p className="lead">
        Jukevibe is run by Super Fan (Pty) Ltd, South Africa. By hosting or joining a session you agree to these
        terms.
      </p>

      <section className="card stack">
        <div className="title">What Jukevibe is</div>
        <p className="muted" style={{ margin: 0 }}>
          A free way for people in a car or at a party to request songs and vote on what plays next. Jukevibe
          doesn&apos;t play or store music itself. Spotify sessions play through the host&apos;s own Spotify app,
          and YouTube sessions play through YouTube&apos;s player on the host&apos;s device.
        </p>
      </section>

      <section className="card stack">
        <div className="title">Personal use only</div>
        <p className="muted" style={{ margin: 0 }}>
          Use Jukevibe for your own rides and get-togethers. Don&apos;t use it to play music in a shop, bar,
          restaurant, gym, venue or any other business, or at a public event. Spotify and YouTube don&apos;t allow
          their music to be played publicly that way.
        </p>
      </section>

      <section className="card stack">
        <div className="title">Hosts</div>
        <p className="muted" style={{ margin: 0 }}>
          Spotify hosts need their own Spotify Premium account, and Spotify&apos;s own terms apply to it. You can
          end a session at any time, which disconnects your Spotify account straight away. You can also remove
          Jukevibe&apos;s access in your Spotify account settings under Apps. As host you choose who joins and can
          remove songs and people.
        </p>
      </section>

      <section className="card stack">
        <div className="title">Guests</div>
        <p className="muted" style={{ margin: 0 }}>
          Pick a name that isn&apos;t offensive and don&apos;t pretend to be someone else. Don&apos;t try to break,
          overload or get around the limits of the service. The host or we can remove you from a session.
        </p>
      </section>

      <section className="card stack">
        <div className="title">Not for children</div>
        <p className="muted" style={{ margin: 0 }}>
          Jukevibe isn&apos;t made for children. Hosts must be old enough to hold their own Spotify or YouTube
          account.
        </p>
      </section>

      <section className="card stack">
        <div className="title">Spotify and YouTube</div>
        <p className="muted" style={{ margin: 0 }}>
          Song names, artists and cover art come from Spotify or YouTube, and each song links back to where it
          came from. Jukevibe isn&apos;t made, endorsed or sponsored by Spotify or YouTube. Spotify is a trademark
          of Spotify AB, and YouTube is a trademark of Google LLC.
        </p>
      </section>

      <section className="card stack">
        <div className="title">No guarantees</div>
        <p className="muted" style={{ margin: 0 }}>
          Jukevibe is provided as it is. It may be down, change or stop, and Spotify or YouTube may change what it
          can do. As far as the law allows, Super Fan (Pty) Ltd isn&apos;t responsible for losses from using it.
        </p>
      </section>

      <section className="card stack">
        <div className="title">Your data</div>
        <p className="muted" style={{ margin: 0 }}>
          What we keep and for how long is on the <a href="/privacy">privacy page</a>.
        </p>
      </section>

      <p className="muted small">Questions: officialsuperfanhq@gmail.com · Last updated 11 December 2026</p>
    </main>
  );
}
