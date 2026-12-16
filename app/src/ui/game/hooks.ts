import { useSession } from '../../net/session';
import type { GameState, PlayerState } from '../../engine/types';
import type { GameView } from '../../engine/view';

export function useView(): GameView {
  return useSession((s) => s.view)!;
}

export function useMe(): PlayerState {
  const v = useView();
  return v.players.find((p) => p.id === v.me)!;
}

/** Engine helpers accept a GameState; a view has everything they need for checks. */
export const asState = (v: GameView) => v as unknown as GameState;
