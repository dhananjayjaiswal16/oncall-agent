import { returnTo } from "../../lib/return-to";
import { SignInForm } from "./form";

export const metadata = { title: "Sign in" };

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  return (
    <>
      <h1>Sign in</h1>
      <p className="lead">
        Only the operator can change settings, approve actions and rate reports.
      </p>
      <SignInForm next={returnTo((await searchParams).next)} />
    </>
  );
}
