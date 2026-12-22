import { isSignedIn } from "@/lib/auth";
import { errorResponse, getDashboard, json } from "@/lib/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    if (!(await isSignedIn())) return json({ error: "Please sign in." }, 401);
    return json(await getDashboard());
  } catch (error) {
    return errorResponse(error);
  }
}
