import { notFound } from "next/navigation";
import { LiveIncident } from "../../../components/incident";
import { readIncident } from "../../../lib/api";
import { currentOperator } from "../../../lib/session-cookie";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  return { title: `Incident ${(await params).id}` };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  const incident = await readIncident(id);
  if (incident === "missing") notFound();
  return <LiveIncident id={id} initial={incident} operator={await currentOperator()} />;
}
