import { redirect } from "next/navigation";
import { isSignedIn } from "@/lib/auth";
import { InstagramPage } from "@/components/instagram/InstagramPage";

// Sign-in check must run on every visit, never at build time.
export const dynamic = "force-dynamic";

export default async function Page() {
  if (!(await isSignedIn())) redirect("/login");
  return <InstagramPage />;
}
