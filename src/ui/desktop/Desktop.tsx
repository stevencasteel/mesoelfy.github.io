import { SocialRow } from '@/ui/kit/molecules/SocialRow';
import { LiveArtGrid } from '@/ui/kit/molecules/LiveArtGrid';
import { HoloCommLog } from '@/ui/kit/molecules/HoloCommLog';
import { PanelId } from '@/engine/config/PanelConfig';
import { Window } from './Window';
import { CoreWindow } from './CoreWindow';
import { Hero } from './Hero';
import { LogWindow } from './LogWindow';

/**
 * The level. Windows dock along the left, right and bottom edges and leave the middle of the screen
 * empty: that open space is the arena, so the fight never happens on top of text.
 */
export const Desktop = ({ live, on, browsing, onDefend }: { live: boolean; on: boolean; browsing: boolean; onDefend: () => void }) => (
  <div className="desk" data-live={live ? 1 : 0} data-on={on ? 1 : 0}>
    <div className="desk-col">
      <Window id={PanelId.IDENTITY} title="IDENTITY_CORE" style={{ flex: '1.9 1 0' }}>
        <CoreWindow />
      </Window>
      <Window id={PanelId.SOCIAL} title="SOCIAL_UPLINK" style={{ flex: '1 1 0' }}>
        <SocialRow />
      </Window>
    </div>

    <div className="desk-mid">
      {browsing && <Hero onDefend={onDefend} />}
      <Window id={PanelId.FEED} title="LATEST_LOGS" style={{ height: 'clamp(96px, 16vh, 150px)', margin: '0 clamp(0px, 4vw, 90px)' }}>
        <LogWindow />
      </Window>
    </div>

    <div className="desk-col">
      <Window id={PanelId.ART} title="ART_DB" style={{ flex: '1.45 1 0' }}>
        <LiveArtGrid />
      </Window>
      <Window id={PanelId.VIDEO} title="HOLO_COMM" style={{ flex: '1 1 0' }}>
        <HoloCommLog />
      </Window>
    </div>
  </div>
);
