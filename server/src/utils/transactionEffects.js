// Reset by each transaction attempt; never publish effects from an aborted try.
export const afterCommitEffects = Symbol('afterCommitEffects');
