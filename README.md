# Joyous Industries — Internal Operations, CRM & HRM Portal

Internal ERP / Operations Portal built with Next.js 15, PostgreSQL, Prisma, and NextAuth v5 for **Joyous Industries (Ahmedabad, Gujarat)**.

## Windows launchers

Use `run.bat` for optimized local use. The first start after source changes builds the portal and public site. Later starts reuse those builds.

For seeded development data only, close the regular server and run `run-demo.bat`. Sign in as admin on the PC, start **Phone sync**, and expand **Show admin demo code**. Pair the phone with that code and tap **Demo admin**. The employee code only offers employee accounts. Stop and restart sync when changing pairing levels. Demo actions write to the configured database. Never use demo accounts or the seed script on a production database.

## Getting Started

1. Ensure PostgreSQL / Prisma DB and `.env` are configured.
2. Push schema & run database seed:

```bash
npm run db:push
npm run db:seed
```

3. Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and sign in once at `/login`.

---

## Demo Portal Logins (Password for all: `Joyous@123`)

Users can sign in using **either** their Work Email or their 10-digit Mobile Number:

| Role | Name | Email | Mobile Login | Employee Code | Department |
|---|---|---|---|---|---|
| **Admin** | Rajesh Patel | `admin@joyousindustries.in` | `9727590994` | `JI-EMP-001` | Sales & Marketing (MD & HR Head) |
| **Admin** | Kinjal Bhatt | `kinjal.b@joyousindustries.in` | `9825410018` | `JI-EMP-018` | Accounts & Finance |
| **Admin** | Amit Joshi | `viewer@joyousindustries.in` | `9824077889` | `JI-EMP-005` | Accounts & Finance |
| **Sales Head** | Neha Desai | `manager@joyousindustries.in` | `9825011223` | `JI-EMP-002` | Sales & Marketing |
| **Production Head** | Mahesh Prajapati | `mahesh.p@joyousindustries.in` | `9825410006` | `JI-EMP-006` | Plant & Production |
| **Store Head** | Chirag Modi | `chirag.m@joyousindustries.in` | `9825410020` | `JI-EMP-020` | Field Technical & Dispatch (Naroda Godown) |
| **Employee (Sales)** | Karan Shah | `exec@joyousindustries.in` | `9898033445` | `JI-EMP-003` | Sales & Marketing |
| **Employee (Sales)** | Priya Mehta | `exec2@joyousindustries.in` | `9879055667` | `JI-EMP-004` | Sales & Marketing |
| **Employee (Sales)** | Siddharth Trivedi | `siddharth.t@joyousindustries.in` | `9825410016` | `JI-EMP-016` | Sales & Marketing |
| **Employee (Sales)** | Riddhi Pandya | `riddhi.p@joyousindustries.in` | `9825410017` | `JI-EMP-017` | Sales & Marketing |
| **Employee (Production)** | Suresh Thakor | `suresh.t@joyousindustries.in` | `9825410007` | `JI-EMP-007` | Plant & Production |
| **Employee (Production)** | Ramesh Solanki | `ramesh.s@joyousindustries.in` | `9825410008` | `JI-EMP-008` | Plant & Production |
| **Employee (Store)** | Yash Kansara | `yash.k@joyousindustries.in` | `9825410021` | `JI-EMP-021` | Field Technical & Dispatch |
| **Employee (Store)** | Manish Dabhi | `manish.d@joyousindustries.in` | `9825410024` | `JI-EMP-024` | Field Technical & Dispatch |

---

## Testing

```bash
npx tsc --noEmit
npm run lint
npm test
```
