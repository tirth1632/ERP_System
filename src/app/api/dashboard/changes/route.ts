import { dashboardVersion } from "@/lib/dashboard-version";
import { getCurrentUser } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // Re-authorize on each short stream without extending the user's idle session.
  const user = await getCurrentUser("passive");
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout>;
  let closed = false;
  function stop() {
    closed = true;
    clearTimeout(timer);
    request.signal.removeEventListener("abort", stop);
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      request.signal.addEventListener("abort", stop, { once: true });
      const expires = Date.now() + 55000;
      let previous = "";
      async function check() {
        try {
          const version = user && !user.mustChangePassword ? await dashboardVersion(user) : "expired";
          if (closed) return;
          if (!version) throw new Error("Change counters unavailable");
          controller.enqueue(encoder.encode(version === previous ? ": keepalive\n\n" : "data: " + version + "\n\n"));
          previous = version;
          if (version === "expired" || Date.now() >= expires) {
            stop();
            controller.close();
          } else timer = setTimeout(check, 2500);
        } catch (error) {
          if (closed) return;
          stop();
          controller.error(error);
        }
      }
      void check();
    },
    cancel: stop,
  });
  return new Response(body, { headers: {
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  } });
}
