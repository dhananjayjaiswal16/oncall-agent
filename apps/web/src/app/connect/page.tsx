import Link from "next/link";
import { notFound } from "next/navigation";
import { ChoosePassword } from "../../components/connect/choose-password";
import { ConnectApp } from "../../components/connect/connect-app";
import { readConnect, readConnectDetails } from "../../lib/api";
import { currentOperator, sessionToken } from "../../lib/session-cookie";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect your app" };

export default async function Connect() {
  const connect = await readConnect();
  if (!connect) notFound();
  const operator = await currentOperator();
  const details = operator.signedIn ? await readConnectDetails(await sessionToken()) : null;
  return (
    <>
      <h1>Connect your app</h1>
      <p className="lead">
        Give the agent your application&apos;s logs or metrics, then ask it what is wrong.
      </p>
      {details ? (
        <ConnectApp details={details} hasKey={connect.hasKey} />
      ) : !connect.hasPassword ? (
        <ChoosePassword />
      ) : (
        <p className="panel">
          <Link href="/login?next=/connect">Sign in</Link> to set this up.
        </p>
      )}
    </>
  );
}
