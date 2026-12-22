import { redirect } from "next/navigation";
import { Dashboard } from "@/components/Dashboard";
import { isSignedIn } from "@/lib/auth";

// The sign-in check must run on every visit, never at build time.
export const dynamic = "force-dynamic";

export default async function Page() {
  if (!(await isSignedIn())) redirect("/login");
  return <Dashboard />;
}
