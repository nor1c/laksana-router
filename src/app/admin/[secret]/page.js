import { notFound } from "next/navigation";
import { hasAdminLoginSecret } from "@/lib/auth/adminLogin.js";
import AdminLoginForm from "./AdminLoginForm.js";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({ params }) {
  const { secret } = await params;
  if (!hasAdminLoginSecret(secret)) notFound();
  return <AdminLoginForm secret={secret} />;
}
