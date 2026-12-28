/** One tab at a time. A page without a secure address has no locks, and runs it at once. */
export const alone = async <T>(name: string, run: () => Promise<T>): Promise<T> =>
  navigator.locks ? navigator.locks.request(name, run) : run();
