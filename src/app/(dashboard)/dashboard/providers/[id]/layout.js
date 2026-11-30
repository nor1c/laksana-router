import { notFound } from "next/navigation";
import { isCustomProvider } from "@/shared/constants/providers.js";

export default async function ProviderLayout({ children, params }) {
  const { id } = await params;
  if (!isCustomProvider(id)) notFound();
  return children;
}
