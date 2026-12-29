import type { NextAuthConfig } from "next-auth";
import type { Role } from "@prisma/client";
import { NextResponse } from "next/server";

export const authConfig: NextAuthConfig = {
  pages: {
    signIn: "/login",
  },
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 7,
  },
  callbacks: {
    jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.roleCode = user.roleCode;
        token.sessionVersion = user.sessionVersion;
        token.mustChangePassword = user.mustChangePassword;
        token.phone = user.phone ?? null;
        token.issuedAtMs = Date.now();
      }
      if (trigger === "update" && session) {
        if (typeof session.mustChangePassword === "boolean") {
          token.mustChangePassword = session.mustChangePassword;
        }
        if (typeof session.sessionVersion === "number") {
          token.sessionVersion = session.sessionVersion;
        }
        if (typeof session.roleCode === "string") {
          token.roleCode = session.roleCode;
        }
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as Role;
        session.user.roleCode = (token.roleCode as string) || String(token.role);
        session.user.sessionVersion = (token.sessionVersion as number) ?? 1;
        session.user.mustChangePassword = Boolean(token.mustChangePassword);
        session.user.phone = (token.phone as string | null) ?? null;
      }
      return session;
    },
    authorized({ auth, request }) {
      const { nextUrl } = request;
      const path = nextUrl.pathname;
      const isPublicRoute =
        path === "/login" ||
        (path === "/api/website/inquiries" && ["POST", "OPTIONS"].includes(request.method)) ||
        path === "/set-password" ||
        path === "/forbidden" ||
        path.startsWith("/api/auth/") ||
        path === "/api/health";

      const isLoggedIn = Boolean(auth?.user?.id);
      if (request.headers.get("x-joyous-workspace") === "1" && isLoggedIn &&
          auth?.user?.roleCode !== "ADMIN") {
        return path.startsWith("/api/")
          ? NextResponse.json({ error: "Admin sign-in required" }, { status: 403 })
          : Response.redirect(new URL("/employee", nextUrl));
      }

      if (!isLoggedIn) {
        if (isPublicRoute) return true;
        if (path.startsWith("/api/")) {
          return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const loginUrl = new URL("/login", nextUrl);
        if (path !== "/") {
          loginUrl.searchParams.set("callbackUrl", `${path}${nextUrl.search}`);
        }
        return Response.redirect(loginUrl);
      }

      // Enforce read-only preview mode across all API mutations while viewing as a role
      const viewAsCookie = request.cookies.get("joyus_view_as")?.value;
      const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(request.method);
      if (
        viewAsCookie &&
        isMutation &&
        path.startsWith("/api/") &&
        !path.startsWith("/api/settings/view-as") &&
        !path.startsWith("/api/auth/")
      ) {
        return NextResponse.json(
          { error: "Read-only preview mode active. Exit preview mode to modify data." },
          { status: 403 }
        );
      }

      if (isLoggedIn && auth?.user?.mustChangePassword && path !== "/change-password" && !path.startsWith("/api/")) {
        return Response.redirect(new URL("/change-password", nextUrl));
      }

      return true;
    },
  },
  providers: [],
};
