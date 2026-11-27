import type { CSSProperties } from 'react';
import { agentLook } from '@agentstat/shared';

/** CSS-only pixel character dressed in colours deterministically derived from the agent id. */
export function PixelCharacter({ agentId }: { agentId: string }) {
  const look = agentLook(agentId);
  const style = {
    '--hair': look.hair,
    '--skin': look.skin,
    '--shirt': look.shirt,
    '--pants': look.pants,
  } as CSSProperties;
  return (
    <span className="pixel-character" style={style} aria-hidden="true">
      <span className="character-hair" />
      <span className="character-head">
        <i />
        <b />
      </span>
      <span className="character-torso" />
      <span className="character-arm left" />
      <span className="character-arm right" />
      <span className="character-leg left" />
      <span className="character-leg right" />
    </span>
  );
}
