/** What went wrong, in the API's words, read out by screen readers when it appears. */
export function Problems({ messages }: { messages: string[] }) {
  return (
    <div role="alert" className="admin__problems">
      {messages.length === 1 && <p>{messages[0]}</p>}
      {messages.length > 1 && (
        <ul>
          {messages.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
