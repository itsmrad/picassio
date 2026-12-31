import { create } from "zustand";
import type { Film } from "./use-films.ts";

interface Draft {
  filmId: string;
  shotId: string;
  /** Only this shot, because it is being changed, and not the film from here on. */
  isAlone: boolean;
}
interface DraftState {
  /** What plays in place of the timeline's picture. */
  open: Draft | null;
  isPlaying: boolean;
  isLoading: boolean;
  problem: string | null;
  /** Where in the shot it starts. */
  atS: number;
  /** The drafts that somebody does not want to be asked about. */
  refused: string | null;
}
const CLOSED = { open: null, isPlaying: false, isLoading: false, problem: null, atS: 0 };
export const useDraft = create<DraftState>()(() => ({ ...CLOSED, refused: null }));

export const closeDraft = () => useDraft.getState().open && useDraft.setState(CLOSED);
export const watchFilm = ({ id, shots }: Film) => {
  const first = shots.find(({ canPlay }) => canPlay);
  if (first) showShot({ filmId: id, shotId: first.id, isAlone: false }, { isPlaying: true });
};
export const showShot = (open: Draft, { atS = 0, isPlaying = false } = {}) =>
  useDraft.setState({ ...CLOSED, open, atS, isPlaying });

/** Shots that can be watched and are not on the timeline as they are now. */
export const draftsOf = (film: Film) =>
  film.shots.filter(({ canPlay, isDraft }) => canPlay && isDraft);

/** The shot that is open, for as long as there is a draft to see. */
export function openShot(films: Film[], open: Draft | null) {
  const film = films.find(({ id }) => id === open?.filmId);
  const shot = film?.shots.find(({ id }) => id === open?.shotId);
  if (!open || !film || !shot?.canPlay) return null;
  if (open.isAlone ? !shot.isDraft : !draftsOf(film).length) return null;
  return { film, shot };
}
