import { memo, useEffect, useRef, useState } from 'react';
import { buildHexDump } from '../data/bootContent';
import { BootPanelFrame } from './BootPanelFrame';

/** One dump row (px). Rows, read-head band and scroll steps all snap to this grid. */
const ROW_H = 16;
/** Rows per copy of the dump (the list is rendered twice for a seamless loop). */
const DUMP_ROWS = 24;
/** Minimum breathing room above / below the row window (px). */
const MIN_PAD = 4;
/**
 * Panel body height in the fixed 1600x900 boot stage: 190px panel - 2px frame - 32px header.
 * Used for the first render; the real height is re-measured so the window always holds whole rows.
 */
const DEFAULT_BODY_H = 156;

// Built once at module load: deterministic, so it is identical on every render.
const HEX_ROWS = buildHexDump(DUMP_ROWS, 10);

const HexLines = memo(() => (
  <>
    {HEX_ROWS.map((row) => (
      <div key={row.addr} className="flex gap-2 whitespace-pre" style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}>
        <span className="text-gray-500">{row.addr}</span>
        <span className="text-primary-green/90">{row.bytes}</span>
        <span className="text-gray-300">{row.ascii}</span>
      </div>
    ))}
  </>
));
HexLines.displayName = 'HexLines';

const fitRows = (bodyH: number) => {
  const rows = Math.max(1, Math.floor((bodyH - MIN_PAD * 2) / ROW_H));
  return { rows, top: Math.floor((bodyH - rows * ROW_H) / 2) };
};

/**
 * Scrolling memory dump. The visible window is sized to a whole number of rows (row count comes
 * from the measured body height), the list steps one full row at a time (CSS steps()), and the
 * read-head band sits on a row slot — so no row is ever sliced by the panel edge and the highlight
 * always frames exactly one row, in every frame.
 */
export const HexDumpPanel = ({ accent }: { accent: string }) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(() => fitRows(DEFAULT_BODY_H));

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Layout height (unaffected by the stage's transform scale); fires once on observe.
    const ro = new ResizeObserver(() => {
      const next = fitRows(el.clientHeight);
      setFit((prev) => (prev.rows === next.rows && prev.top === next.top ? prev : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const headRow = Math.floor(fit.rows / 2);
  const windowH = fit.rows * ROW_H;

  return (
    <BootPanelFrame
      title="MEM_DUMP"
      accent={accent}
      right={<span>0x7F3A0000 <span className="text-primary-green-light">R/O</span></span>}
      className="h-[190px]"
      bodyClassName="overflow-hidden"
      delay={0.2}
    >
      <div ref={bodyRef} className="absolute inset-0">
        {/* Row window: exactly `rows` rows tall, so the panel edge never cuts a row */}
        <div className="absolute inset-x-0 overflow-hidden px-3 font-tech text-[11px]" style={{ top: fit.top, height: windowH }}>
          <div className="boot-hex-scroll will-change-transform">
            <HexLines />
            <HexLines />
          </div>
          {/* Read head: snapped to one row slot */}
          <div
            aria-hidden="true"
            className="absolute left-0 right-0 pointer-events-none border-y"
            style={{ top: headRow * ROW_H, height: ROW_H, borderColor: `${accent}66`, background: `${accent}1F` }}
          />
          <div
            aria-hidden="true"
            className="absolute left-0 w-[3px] pointer-events-none"
            style={{ top: headRow * ROW_H, height: ROW_H, background: accent }}
          />
          {/* Soft edge vignette (rows stay fully legible underneath) */}
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-2 bg-gradient-to-b from-black/45 to-transparent pointer-events-none" />
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-2 bg-gradient-to-t from-black/45 to-transparent pointer-events-none" />
        </div>
      </div>
    </BootPanelFrame>
  );
};
