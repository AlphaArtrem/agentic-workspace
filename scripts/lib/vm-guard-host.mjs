// Decides whether THIS machine has a tor-vm to guard. The VM guard is local to the machine that
// runs the VM: everywhere else the installer must not register it (its hook blocks every call when
// it cannot run) and swarm workers must not require it.
//
// Only directory existence is checked (never a listing or a read) so detection itself never
// touches the VM or its shared folders' contents.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// AW_VM_GUARD=on|1|true forces the guard, off|0|false disables it, anything else detects.
function envOverride(env) {
  const v = String(env.AW_VM_GUARD ?? '').trim().toLowerCase();
  if (['on', '1', 'true', 'yes'].includes(v)) return true;
  if (['off', '0', 'false', 'no'].includes(v)) return false;
  return null;
}

// The VM's footprint on a machine: the tor_vm project, UTM's container, the handoff folder.
export function torVmFootprint(home) {
  return [
    join(home, 'Desktop', 'workspace', 'tor_vm'),
    join(home, 'Library', 'Containers', 'com.utmapp.UTM'),
    '/Users/Shared/torvm-handoff',
  ];
}

export function machineHasTorVm({ home = homedir(), env = process.env, exists = existsSync } = {}) {
  const forced = envOverride(env);
  if (forced !== null) return forced;
  return torVmFootprint(resolve(home)).some((p) => exists(p));
}
