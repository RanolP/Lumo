import { readInvocation, validate } from "#src/invocation.ts";
import { actions } from "#src/commands.ts";
import { compiled } from "#src/compiled.ts";
import { remembering } from "#src/liblumoc/index.ts";

try {
  const request = validate(readInvocation(process.argv));
  await actions[request.command](await compiled(request, remembering()), request);
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
