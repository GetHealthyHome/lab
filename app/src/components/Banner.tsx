export function ErrorBanner({ error }: { error: string | null }) {
  return error ? <div className="banner bad" role="alert">{error}</div> : null;
}
