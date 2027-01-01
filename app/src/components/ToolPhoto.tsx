/** A tool's photo, or a quiet empty tile when it has none. */
export default function ToolPhoto({ url, name, size = "sm" }: { url?: string; name: string; size?: "sm" | "lg" }) {
  if (!url) return <span className={`itemphoto ${size} none`} aria-hidden="true" />;
  return <img className={`itemphoto ${size}`} src={url} alt={`Photo of ${name}`} loading="lazy" />;
}
