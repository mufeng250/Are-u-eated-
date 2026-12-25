import { redirect } from "next/navigation";

export default function AgentPage() {
  // The former experimental URL remains as a compatibility alias only.
  redirect("/");
}
