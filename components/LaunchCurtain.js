// TEMPORARY pre-launch curtain. To remove: delete this file and the
// LaunchCurtain lines in pages/_app.js.
import { LogoMark } from './Logo';

export default function LaunchCurtain() {
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-6 bg-[#070707] text-ink px-6 text-center">
      <LogoMark size={96} />
      <h1 className="font-mono font-bold text-[40px] md:text-[56px] tracking-[0.08em]">APITRADEX</h1>
      <p className="font-mono text-xs md:text-sm uppercase tracking-[0.12em] text-ink-muted">
        Launching soon
      </p>
    </div>
  );
}
