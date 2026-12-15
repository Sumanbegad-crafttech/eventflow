import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (url.searchParams.get("check") === "db") {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return Response.json(
        { ok: true, service: "eventflow", database: "ok" },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    } catch {
      return Response.json(
        { ok: false, service: "eventflow", database: "error" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  return Response.json(
    { ok: true, service: "eventflow" },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
};
