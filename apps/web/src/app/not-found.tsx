import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <h1>No such page</h1>
      <p>
        <Link href="/">See all incidents</Link>
      </p>
    </>
  );
}
