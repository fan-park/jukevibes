import type { ReactNode } from "react";

/** The logo's bars on their own, in the colour of the text beside them. */
function Mark() {
  return (
    <svg className="mark" viewBox="104 112 368 296" aria-hidden="true">
      <rect x="112" y="268" width="56" height="132" rx="28" />
      <rect x="200" y="188" width="56" height="212" rx="28" />
      <rect x="288" y="128" width="56" height="272" rx="28" />
      <path d="M376 210l40-46 40 46" />
    </svg>
  );
}

/** Jukevibe's name and mark. With `home`, it links to the home page. */
export function Brand({ home }: { home?: boolean }) {
  const name = (
    <>
      <Mark />
      Jukevibe
    </>
  );
  return home ? (
    <a className="brand" href="/">
      {name}
    </a>
  ) : (
    <p className="brand">{name}</p>
  );
}

/** The jukebox's arch of three neon tubes. They're off when no music is playing. */
export default function Arch({ off, children }: { off?: boolean; children: ReactNode }) {
  return (
    <div className={`arch${off ? " off" : ""}`}>
      <div className="tube orange">
        <div className="gap">
          <div className="tube pink">
            <div className="gap">
              <div className="tube yellow">
                <div className="inside">{children}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
