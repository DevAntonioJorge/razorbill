import { HealthResponseSchema } from "@razorbill/protocol";

export const handleHealth = (journalMode: string): Response => {
  const payload = HealthResponseSchema.parse({
    ok: true,
    runtime: `bun/${Bun.version}`,
    journalMode,
  });
  return Response.json(payload);
};
