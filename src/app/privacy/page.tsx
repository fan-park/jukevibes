import type { Metadata } from "next";
import { Brand } from "@/components/Arch";

export const metadata: Metadata = { title: "Privacy · Jukevibe" };

export default function Privacy() {
  return (
    <main className="wrap legal">
      <Brand home />
      <h1>What Jukevibe keeps</h1>
      <p className="lead">Jukevibe is run by Super Fan (Pty) Ltd. This is what we store and for how long.</p>

      <section>
        <h2>Guests</h2>
        <p>
          The name you type, the songs you request, your votes and your genre pick, tied to that one session. No
          account, email or phone number. A cookie on your phone remembers which guest you are in that session.
        </p>
      </section>

      <section>
        <h2>Hosts</h2>
        <p>
          Spotify hosts: your Spotify display name, your Spotify user id and an encrypted Spotify login, used only
          to see what&apos;s playing and add songs to your queue. The login and user id are deleted within an hour
          of the session ending (when you end it, start a new Spotify session, or nobody has used it for a few hours), and the whole session,
          display name included, within 5 days. YouTube hosts: just the name you type.
        </p>
      </section>

      <section>
        <h2>How long</h2>
        <p>
          Sessions end automatically once nobody has used them for a few hours (12 hours at most), or when the host starts a new Spotify session. Everything about a session (names, requests,
          votes) is deleted 5 days after it ends for Spotify sessions, and 30 days after it ends for YouTube
          sessions. To stop abuse we keep short-lived counters keyed to a scrambled
          version of your network address, cleared within a day. We don&apos;t sell or share any of it.
        </p>
      </section>

      <section>
        <h2>Music services</h2>
        <p>
          Songs come from Spotify or YouTube, whose own privacy policies apply when their players run. YouTube
          sessions use the YouTube API Services; see Google&apos;s privacy policy at policies.google.com/privacy.
        </p>
      </section>

      <p className="small">
        Questions or a request to delete something: officialsuperfanhq@gmail.com · <a href="/terms">Terms</a>
      </p>
    </main>
  );
}
