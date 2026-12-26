import Arch, { Brand } from "@/components/Arch";
import JoinForm from "@/components/JoinForm";
import StartSession from "@/components/StartSession";

export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="wrap">
      <Arch>
        <Brand />
        <h1>The room picks the music</h1>
      </Arch>

      <p className="lead">
        Friends request songs and vote on what plays next. They don&apos;t need an app or an account.
      </p>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <JoinForm />
      <StartSession startOpen={Boolean(error)} />

      <footer className="footer">
        <a href="/terms">Terms</a>
        <a href="/privacy">Privacy</a>
        <p>Jukevibe by Super Fan. Uses Spotify and YouTube, but not made by or connected to either.</p>
      </footer>
    </main>
  );
}
