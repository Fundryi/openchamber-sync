export interface FocusKey { owner: string; name: string }
export interface FocusCandidate<T> extends FocusKey { item: T; disabled: boolean }

export const chooseFocus = <T>(mark: FocusKey, candidates: readonly FocusCandidate<T>[]): T | undefined => {
  const same = candidates.filter((candidate) => !candidate.disabled && candidate.owner === mark.owner && candidate.name === mark.name);
  return same.length === 1 ? same[0]!.item : undefined;
};
