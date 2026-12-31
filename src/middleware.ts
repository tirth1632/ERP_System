import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth.config";

import { NextResponse } from "next/server";

export default NextAuth(authConfig).auth(req=>{
  const h=new Headers(req.headers);
  const code=req.auth?.user.company??"main";
  const source=h.get("x-workspace-source");
  if(source && source!==code && req.nextUrl.pathname.startsWith("/api/") && !req.nextUrl.pathname.startsWith("/api/auth/"))
    return NextResponse.json({error:"Company changed. Reload this page."},{status:409});
  h.set("x-joyous-company",req.nextUrl.pathname==="/api/website/inquiries"?"main":code);
  return NextResponse.next({request:{headers:h}});
});

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|images/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
