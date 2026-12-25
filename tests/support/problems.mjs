/**
 * The app catches many errors and only logs them, so a broken test setup could look like a pass.
 * Everything logged as an error is kept here, and a test fails unless it said it expected some.
 */
export const problems = { logged: [], expected: false };

console.error = (...args) => {
  problems.logged.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "));
};
