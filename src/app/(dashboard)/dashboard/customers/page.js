import { redirect } from "next/navigation";

export default function CustomersRoute() {
  redirect("/dashboard/endpoint#require-api-key");
}
