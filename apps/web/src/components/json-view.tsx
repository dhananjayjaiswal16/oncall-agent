/** A string (and the colon, when it names a field), a number, or one of the three words. */
const TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

function coloured(text: string) {
  const parts: React.ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(TOKEN)) {
    const [whole, string, colon, number, word] = match;
    const kind = string ? (colon ? "key" : "string") : number ? "number" : word;
    parts.push(
      text.slice(end, match.index),
      <span key={match.index} className={`json-${kind}`}>
        {string ?? whole}
      </span>,
      colon,
    );
    end = match.index + whole.length;
  }
  parts.push(text.slice(end));
  return parts;
}

/** JSON in colour, even when it was cut short. Anything else, such as an error, stays plain. */
export function JsonView({ text }: { text: string }) {
  return <pre>{/^\s*[{[]/.test(text) ? coloured(text) : text}</pre>;
}
