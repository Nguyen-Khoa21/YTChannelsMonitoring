import { redirect } from "next/navigation";
import { authMode, isSignedIn } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await isSignedIn()) redirect("/");
  return (
    <main className="login">
      <div className="login-card">
        <h1>Channel dashboard</h1>
        {authMode() === "unconfigured" ? (
          <p>
            No password is set yet. Add <code>DASHBOARD_PASSWORD</code> to your Vercel
            project&apos;s environment variables, then redeploy.
          </p>
        ) : (
          <LoginForm />
        )}
      </div>
    </main>
  );
}
