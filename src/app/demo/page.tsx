import QRCode from "qrcode";
import Demo from "./Demo";
import Home from "../page";

/** Temporary: made-up session data, to look at the session screens on a preview. Removed before merge. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams;
  const qrSvg = await QRCode.toString("https://jukevibes.vercel.app/", { type: "svg", margin: 0 });
  return (
    <Demo params={params} qrSvg={qrSvg}>
      <Home searchParams={Promise.resolve({})} />
    </Demo>
  );
}
