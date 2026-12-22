import { isSignedIn } from "@/lib/auth";
import { errorResponse, json, removeChannel } from "@/lib/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await isSignedIn())) return json({ error: "Please sign in." }, 401);
    await removeChannel((await params).id);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
