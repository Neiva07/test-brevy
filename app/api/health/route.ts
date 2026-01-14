export function GET() {
  return Response.json({
    ok: true,
    service: "api",
    timestamp: new Date().toISOString(),
  });
}

