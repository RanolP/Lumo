import { readInvocation, validate } from "#src/invocation.ts";
import { actions } from "#src/commands.ts";
import { ambient } from "#src/query.ts";
import { compiled } from "#src/compiled.ts";

try {
  const request = validate(readInvocation(process.argv));
  await actions[request.command](await compiled(request, ambient), request);
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
