import { LyriBotixLogo } from "../components/LyriBotixLogo";

export default function Splash() {
  return (
    <div className="splash" role="status" aria-label="Loading LyriBotix">
      <LyriBotixLogo size="lg" showSub={false} />
    </div>
  );
}
