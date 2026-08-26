import { TARGET, rulingUrl } from "./ruling-adapter";

const app = document.querySelector<HTMLDivElement>("#app")!;

app.innerHTML = `
  <main style="font-family: system-ui, sans-serif; max-width: 42rem; margin: 4rem auto; padding: 0 1.5rem; line-height: 1.6;">
    <h1 style="font-size: 1.6rem;">LWI Definition Ledger</h1>
    <p><strong>Phase 0 scaffold.</strong> The review app is not built yet.</p>
    <p>This tool will let teams review ratification cards for the data
    concepts LWI's platforms use, and record rulings against accepted
    external frameworks.</p>
    <p style="color: #666; font-size: 0.9rem;">Deploy pipeline check:
    ruling adapter resolves &rarr; <code>${rulingUrl(TARGET, "TEST-000").slice(0, 40)}&hellip;</code></p>
  </main>
`;
