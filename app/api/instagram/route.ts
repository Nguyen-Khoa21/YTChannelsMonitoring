import { after } from "next/server";
import { workDeadline } from "@/lib/instagram/live";
import { respond } from "./respond";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  const deadline = workDeadline();
  return respond((service) => after(() => service.sweepIfDue(deadline)));
}
