import JoinForm from "@/components/JoinForm";
import StartSession from "@/components/StartSession";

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
        Friends request songs and vote on what plays next. They don&apos;t need an app or an account.
      </p>

      {error && <p className="error card">{error}</p>}

      <section className="card stack">
        <div className="title">Join a session</div>
        <JoinForm />
      </section>

      <div className="divider">or</div>

      <StartSession startOpen={Boolean(error)} />

      <h2>How it works</h2>
      <ol className="steps">
        <li>Start a session and share its code or QR.</li>
        <li>Friends open it on their phones and pick a name.</li>
        <li>Everyone requests songs and votes. The top song plays next.</li>
      </ol>

      <p className="footer">
        <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · Jukevibe by Super Fan
        <br />
        Uses Spotify and YouTube. Not made by or connected to either.
      </p>
    </main>
  );
}
