import { Role } from "@prisma/client";
import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface User {
    id: string;
    role: Role;
    roleCode: string;
    company?: string;
    home?: string;
    homeVersion?: number;
    sessionVersion: number;
    mustChangePassword: boolean;
    phone?: string | null;
  }

  interface Session {
    user: {
      id: string;
      name: string;
      email: string;
      role: Role;
      roleCode: string;
      company?: string;
    home?: string;
    homeVersion?: number;
    sessionVersion: number;
      mustChangePassword: boolean;
      phone?: string | null;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: Role;
    roleCode: string;
    company?: string;
    home?: string;
    homeVersion?: number;
    sessionVersion: number;
    mustChangePassword: boolean;
    phone?: string | null;
    issuedAtMs?: number;
  }
}
