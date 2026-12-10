import RequestsView from "./requests-view";

// Gated on the Clerk session in the parent layout; nothing here can prerender.
export const instant = false;

export default function Page() {
  return <RequestsView />;
}
