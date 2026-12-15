export function LoadError({ error, reload }: { error: string; reload: () => void }) {
  return <section className="shell narrow">
    <p className="say warn" role="alert">{error}</p>
    <button className="btn" onClick={reload}>Try again</button>
  </section>;
}
