/** Where the application layer reads the current time; tests pass their own. */
export type Clock = () => Date;

export const systemClock: Clock = () => new Date();
