// Preloaded through NODE_OPTIONS (see mnema-bridge.mjs) into node processes
// that Mnema starts, such as its detached upkeep, freshness, and auto-review
// runs, so they receive AW brand defaults before Mnema modules evaluate.
import './aw-brand-env.mjs';
