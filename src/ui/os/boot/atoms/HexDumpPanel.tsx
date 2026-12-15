import { memo } from 'react';
import { buildHexDump } from '../data/bootContent';
import { BootPanelFrame } from './BootPanelFrame';

// Built once at module load: deterministic, so it is identical on every render.
const HEX_ROWS = buildHexDump(24, 10);

const HexLines = memo(() => (
  <>
    {HEX_ROWS.map((row, i) => (
      <div key={i} className="flex gap-2 whitespace-pre h-[16px] leading-[16px]">
        <span className="text-latent-purple-light">{row.addr}</span>
        <span className="text-primary-green/90">{row.bytes}</span>
        <span className="text-gray-300">{row.ascii}</span>
      </div>
    ))}
  </>
));
HexLines.displayName = 'HexLines';

/** Scrolling memory dump: two stacked copies translate by -50% for a seamless loop. */
export const HexDumpPanel = ({ accent }: { accent: string }) => (
  <BootPanelFrame
    title="MEM_DUMP"
    accent={accent}
    right={<span>0x7F3A0000 <span className="text-primary-green-light">R/O</span></span>}
    className="h-[190px]"
    bodyClassName="overflow-hidden"
    delay={0.2}
  >
    <div className="absolute inset-0 px-3 py-1.5 font-tech text-[11px]">
      <div className="boot-hex-scroll will-change-transform">
        <HexLines />
        <HexLines />
      </div>
    </div>
    {/* Read head highlight + edge fades */}
    <div aria-hidden="true" className="absolute left-0 right-0 top-[44%] h-[18px] pointer-events-none border-y" style={{ borderColor: `${accent}55`, background: `${accent}1A` }} />
    <div aria-hidden="true" className="absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-black to-transparent pointer-events-none" />
    <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-black to-transparent pointer-events-none" />
  </BootPanelFrame>
);
