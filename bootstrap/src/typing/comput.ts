import { elaborateAbort, elaborateWith } from "#src/typing/with.ts";
import { elaborateBundle, elaborateBundleAccess } from "#src/typing/bundle.ts";
import { elaborateCall, elaboratePerform } from "#src/typing/apply.ts";
import { elaborateDrop, elaborateDup, elaborateJoin, elaborateJump, elaborateLet, elaborateReturn } from "#src/typing/control.ts";
import type { ComputRules } from "#src/typing/elaboration.ts";
import { assertComput } from "#src/typing/assert.ts";
import { elaborateForce } from "#src/typing/thunk.ts";
import { elaborateFunction } from "#src/typing/function.ts";
import { elaborateHandler } from "#src/typing/handler.ts";
import { elaborateMatch } from "#src/typing/match.ts";

const computRules: ComputRules = {
  force: elaborateForce,
  return: elaborateReturn,
  dup: elaborateDup,
  drop: elaborateDrop,
  assertComput,
  call: elaborateCall,
  perform: elaboratePerform,
  bundleAccess: elaborateBundleAccess,
  bundle: elaborateBundle,
  handler: elaborateHandler,
  function: elaborateFunction,
  let: elaborateLet,
  match: elaborateMatch,
  join: elaborateJoin,
  jump: elaborateJump,
  with: elaborateWith,
  abort: elaborateAbort,
};

export { computRules };
