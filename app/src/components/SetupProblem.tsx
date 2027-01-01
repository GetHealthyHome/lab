/** Shown instead of the app when it can't start, so a bad deploy is never just a blank page. */
export default function SetupProblem({ missing, error }: { missing?: string[]; error?: string }) {
  return (
    <div className="center">
      <div className="card narrow stack">
        <h1>Lab Toolbox can't start</h1>
        {missing && missing.length > 0 ? (
          <>
            <p>This copy of the app was built without {missing.length === 1 ? "a setting" : "settings"} it needs:</p>
            <ul>{missing.map((m) => <li key={m}><span className="code">{m}</span></li>)}</ul>
            <p className="subtle">
              In Vercel, open the project → Settings → Environment Variables, add {missing.length === 1 ? "it" : "them"} for
              Production, then Deployments → ⋯ → Redeploy. The values are in the README.
            </p>
          </>
        ) : (
          <>
            <p>Something went wrong while loading. Try reloading the page.</p>
            {error && <p className="subtle code">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}
