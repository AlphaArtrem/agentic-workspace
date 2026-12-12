// Preloaded through NODE_OPTIONS (see mnema-bridge.mjs) into node processes
// that Mnema starts, such as its detached upkeep, freshness, and auto-review
// runs, so they load AW's own modules exactly like the foreground CLI.
import { installModuleRedirect } from './mnema-bridge.mjs';

installModuleRedirect();
