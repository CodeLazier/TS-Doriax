// Lua global utility declarations for TS-Doriax.
// Add additional Lua-only global helpers here as needed.

/**
 * Prints any number of values to the Output panel / standard output using Lua's `print`.
 */
declare function print(this: void, ...args: any[]): void;

/**
 * Calls Lua's `assert`: raises an error when `value` is falsy, otherwise returns `value`.
 */
declare function assert<T>(this: void, value: T, message?: any): NonNullable<T>;
