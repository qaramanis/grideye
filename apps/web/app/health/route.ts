// Liveness check for Docker and gate G1 (TASKS.md). It needs no database.
export function GET() {
  return Response.json({ status: "ok" });
}
