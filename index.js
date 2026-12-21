/**
 * dsh-scratchpad — Host half.
 *
 * The whole feature lives in the client bundle (`lib/client.js`). This entry
 * exists only so the package is a row in the cordis tree: the Host loader
 * discovers `dsh.client` from loaded rows and ships `lib/client.js` to the
 * web GUI. It declares no services and does nothing, so `apply()` cannot
 * fail or leave the tree pending.
 */

export const name = 'dsh-scratchpad'

export function apply() {}

export default { apply }
